'use strict';
// Self-update test: runs a throwaway copy of the app against a fake GitHub release API,
// installs "v9.9.9" from a zipball and checks the app restarts on the new version.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const APP_PORT = 9795, API_PORT = 9794;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fail = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) fail++; };

function copyApp(dest, version, repo) {
  for (const d of ['src', 'public', 'extension']) fs.cpSync(path.join(ROOT, d), path.join(dest, d), { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  pkg.version = version; pkg.updateRepo = repo;
  fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify(pkg, null, 2));
}

function pidOnPort(port) {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue).OwningProcess`], { encoding: 'utf8' }).trim();
  return Number(out.split(/\s+/)[0]) || 0;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-upd-'));
  const app = path.join(tmp, 'app');
  copyApp(app, '1.0.0', 'tester/saifah');
  fs.mkdirSync(path.join(app, 'bin'));
  fs.writeFileSync(path.join(app, 'bin', 'keep.txt'), 'must survive');

  // the "new release": same code, newer version, plus a marker file, zipped like a GitHub zipball
  const rel = path.join(tmp, 'rel', 'tester-saifah-abc123');
  copyApp(rel, '9.9.9', 'tester/saifah');
  fs.writeFileSync(path.join(rel, 'public', 'marker.txt'), 'new version');
  fs.mkdirSync(path.join(rel, 'bin')); fs.writeFileSync(path.join(rel, 'bin', 'keep.txt'), 'overwritten!');
  const zip = path.join(tmp, 'release.zip');
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${path.join(tmp, 'rel', '*')}' -DestinationPath '${zip}'`]);

  const apiSrv = http.createServer((req, res) => {
    if (req.url === '/repos/tester/saifah/releases/latest') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ tag_name: 'v9.9.9', body: 'สิ่งที่เปลี่ยน', html_url: 'http://example/rel', zipball_url: `http://127.0.0.1:${API_PORT}/zip` }));
    }
    if (req.url === '/zip') { res.writeHead(200); return res.end(fs.readFileSync(zip)); }
    res.writeHead(404); res.end();
  }).listen(API_PORT, '127.0.0.1');

  const env = { ...process.env, SAIFAH_PORT: String(APP_PORT), SAIFAH_DATA: path.join(tmp, 'data'), SAIFAH_UPDATE_API: `http://127.0.0.1:${API_PORT}` };
  spawn(process.execPath, [path.join(app, 'src', 'server.js')], { env, stdio: 'ignore', detached: true }).unref();
  await sleep(1000);
  const api = async (p, method = 'GET') => (await fetch(`http://127.0.0.1:${APP_PORT}/api/${p}`, { method })).json();

  try {
    const u = await api('update?force=1');
    check('update detected', u.available === true && u.latest === '9.9.9' && u.current === '1.0.0', JSON.stringify({ a: u.available, l: u.latest, c: u.current }));
    const r = await api('update/install', 'POST');
    check('install accepted', r.ok && r.version === '9.9.9', r.error || '');
    let v = '';
    for (let i = 0; i < 40 && v !== '9.9.9'; i++) { await sleep(250); try { v = (await api('ping')).version; } catch {} }
    check('app restarted on new version', v === '9.9.9', `version=${v}`);
    check('new files copied', fs.existsSync(path.join(app, 'public', 'marker.txt')));
    check('bin folder kept', fs.readFileSync(path.join(app, 'bin', 'keep.txt'), 'utf8') === 'must survive');
    const again = await api('update?force=1');
    check('no further update', again.available === false);
  } finally {
    const pid = pidOnPort(APP_PORT);
    if (pid) try { process.kill(pid); } catch {}
    apiSrv.close();
    await sleep(500);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(fail ? `\n${fail} test(s) failed` : '\nall update tests passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
