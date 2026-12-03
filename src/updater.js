'use strict';
// Self-update from the project's GitHub releases.
// The repository is set in package.json -> "updateRepo": "owner/name".

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const APP_ROOT = path.join(__dirname, '..');
const API = process.env.SAIFAH_UPDATE_API || 'https://api.github.com'; // overridable for tests
const KEEP = new Set(['bin', '.git', 'node_modules']); // never overwritten by an update

function pkg() { return JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')); }
function currentVersion() { return pkg().version; }

function newer(a, b) { // is version a > b ?
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

let cached = null;
async function check(force) {
  if (!force && cached && Date.now() - cached.at < 30 * 60000) return cached.v;
  const current = currentVersion();
  const repo = pkg().updateRepo;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return { current, configured: false, available: false };
  const res = await fetch(`${API}/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'SaiFahDL-updater' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return { current, configured: true, available: false, latest: current };
  if (!res.ok) throw new Error(`ตรวจอัปเดตไม่สำเร็จ (HTTP ${res.status})`);
  const j = await res.json();
  const latest = String(j.tag_name || '').replace(/^v/, '');
  const v = {
    current, latest, configured: true, available: newer(latest, current),
    notes: String(j.body || '').slice(0, 4000), url: j.html_url, publishedAt: j.published_at, zip: j.zipball_url,
  };
  cached = { v, at: Date.now() };
  return v;
}

function expand(zip, dest) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:SF_ZIP -DestinationPath $env:SF_DEST -Force'],
      { windowsHide: true, env: { ...process.env, SF_ZIP: zip, SF_DEST: dest }, timeout: 120000 },
      (err, out, errOut) => (err ? reject(new Error('แตกไฟล์อัปเดตไม่สำเร็จ: ' + (errOut || err.message))) : resolve()));
  });
}

// Download the latest release and copy it over the app folder. Caller restarts the app.
async function install() {
  const info = await check(true);
  if (!info.available) throw new Error('ใช้เวอร์ชันล่าสุดอยู่แล้ว');
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'saifah-update-'));
  try {
    const res = await fetch(info.zip, { headers: { 'User-Agent': 'SaiFahDL-updater' }, redirect: 'follow', signal: AbortSignal.timeout(300000) });
    if (!res.ok) throw new Error(`ดาวน์โหลดอัปเดตไม่สำเร็จ (HTTP ${res.status})`);
    const zip = path.join(work, 'update.zip');
    await fsp.writeFile(zip, Buffer.from(await res.arrayBuffer()));
    const out = path.join(work, 'x');
    await expand(zip, out);
    // GitHub zipballs contain one top folder: owner-repo-<sha>/
    const tops = await fsp.readdir(out);
    const src = tops.length === 1 ? path.join(out, tops[0]) : out;
    const newPkg = JSON.parse(await fsp.readFile(path.join(src, 'package.json'), 'utf8'));
    if (!fs.existsSync(path.join(src, 'src', 'server.js')) || newPkg.version !== info.latest) throw new Error('ไฟล์อัปเดตไม่ถูกต้อง');
    for (const entry of await fsp.readdir(src)) {
      if (KEEP.has(entry)) continue;
      await fsp.cp(path.join(src, entry), path.join(APP_ROOT, entry), { recursive: true, force: true });
    }
    cached = null;
    return { version: newPkg.version };
  } finally {
    fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { check, install, currentVersion, newer };
