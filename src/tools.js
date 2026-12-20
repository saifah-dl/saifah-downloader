'use strict';
// Locates helper programs (yt-dlp, ffmpeg) and runs yt-dlp to list a page's video qualities.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const APP_ROOT = path.join(__dirname, '..');
const cache = new Map();

function candidates(name) {
  const win = process.platform === 'win32';
  const exe = win ? name + '.exe' : name;
  const list = [path.join(APP_ROOT, 'bin', exe)];
  // apps started from Finder/launchd get a short PATH, so look in Homebrew's folders too
  if (!win) list.push(path.join('/opt/homebrew/bin', exe), path.join('/usr/local/bin', exe));
  const local = process.env.LOCALAPPDATA || '';
  if (local) {
    list.push(path.join(local, 'Microsoft', 'WinGet', 'Links', exe));
    // winget package folders (PATH of this process may predate the install)
    const pkgs = path.join(local, 'Microsoft', 'WinGet', 'Packages');
    try {
      for (const d of fs.readdirSync(pkgs)) {
        if (!d.toLowerCase().includes(name.replace('-', '').slice(0, 5))) continue;
        const base = path.join(pkgs, d);
        for (const sub of fs.readdirSync(base)) list.push(path.join(base, sub, 'bin', exe), path.join(base, sub, exe));
        list.push(path.join(base, exe));
      }
    } catch {}
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) if (dir) list.push(path.join(dir, exe));
  return list;
}

function findTool(name) {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.t < 30000) return hit.p;
  const p = candidates(name).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null;
  cache.set(name, { p, t: Date.now() });
  return p;
}

function run(bin, args, timeout = 60000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { windowsHide: true, timeout, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } },
      (err, out, errOut) => (err ? reject(new Error(cleanError(errOut) || err.message)) : resolve(out)));
  });
}

function cleanError(text) {
  const line = String(text || '').split(/\r?\n/).filter((l) => /ERROR/.test(l)).pop() || '';
  if (/DRM/i.test(line)) return 'วิดีโอนี้ป้องกันด้วย DRM จึงดาวน์โหลดไม่ได้';
  if (/Cloudflare|anti-bot|HTTP Error 403: Forbidden.*challenge|cf-mitigated/i.test(line)) return require('./botwall').BOT_WALL_MSG;
  if (/Unsupported URL/i.test(line)) return 'โปรแกรมยังไม่รองรับลิงก์หรือตัวเล่นนี้ ไม่ได้หมายความว่าวิดีโอถูกลบ';
  if (/Sign in|log ?in|age[- ]restrict|confirm your age|private video/i.test(line)) return 'วิดีโอนี้ต้องล็อกอินหรือเป็นวิดีโอส่วนตัว';
  return line.replace(/^.*?ERROR:\s*(\[[^\]]+\]\s*)?/, '').slice(0, 200);
}

// Sites that yt-dlp handles better than plain downloading.
const PAGE_SITES = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|facebook\.com|fb\.watch|instagram\.com|tiktok\.com|twitter\.com|x\.com|vimeo\.com|dailymotion\.com|twitch\.tv|bilibili\.com|soundcloud\.com|reddit\.com|bilibili\.tv|nicovideo\.jp)$/i;
function isPageSite(url) { try { return PAGE_SITES.test(new URL(url).hostname); } catch { return false; } }

// Turn a chosen quality into a yt-dlp format selector.
function formatFor(quality, hasFfmpeg) {
  const h = parseInt(quality, 10);
  if (quality === 'audio') return hasFfmpeg ? 'ba/b' : 'ba[ext=m4a]/ba/b';
  if (!hasFfmpeg) return h ? `b[height<=${h}][vcodec!=none][acodec!=none]/b` : 'b[vcodec!=none][acodec!=none]/b';
  return h ? `bv*[height<=${h}]+ba/b[height<=${h}]/bv*+ba/b` : 'bv*+ba/b';
}

const infoCache = new Map();
async function videoInfo(url) {
  const c = infoCache.get(url);
  if (c && Date.now() - c.t < 10 * 60000) return c.v;
  const bin = findTool('yt-dlp');
  if (!bin) throw new Error('ยังไม่ได้ติดตั้ง yt-dlp');
  const ff = !!findTool('ffmpeg');
  const j = JSON.parse(await run(bin, ['-J', '--no-playlist', '--no-warnings', url], 45000));
  const formats = j.formats || [];
  const heights = new Set();
  const sizeFor = {};
  for (const f of formats) {
    if (!f.height || !f.vcodec || f.vcodec === 'none') continue;
    if (!ff && (!f.acodec || f.acodec === 'none')) continue; // need audio in the same file
    heights.add(f.height);
    const s = f.filesize || f.filesize_approx || 0;
    if (s > (sizeFor[f.height] || 0)) sizeFor[f.height] = s;
  }
  const audio = formats.filter((f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'));
  const audioSize = Math.max(0, ...audio.map((f) => f.filesize || f.filesize_approx || 0));
  const items = [...heights].sort((a, b) => b - a).map((h) => ({
    key: 'ytdlp:' + h, url, kind: 'ytdlp', format: 'MP4', quality: `${h}p${h >= 2160 ? ' 4K' : h >= 720 ? ' HD' : ''}`, height: h,
    size: sizeFor[h] ? sizeFor[h] + (ff ? audioSize : 0) : 0,
  }));
  if (!items.length && (j.url || formats.length)) items.push({ key: 'ytdlp:best', url, kind: 'ytdlp', format: (j.ext || 'mp4').toUpperCase(), quality: 'ดีที่สุด' });
  if (audio.length) items.push({ key: 'ytdlp:audio', url, kind: 'ytdlp', format: ff ? 'MP3' : 'M4A', quality: 'เสียงอย่างเดียว', audio: true, size: audioSize });
  const v = { title: j.title || '', duration: j.duration || 0, items, ffmpeg: ff };
  infoCache.set(url, { v, t: Date.now() });
  return v;
}

module.exports = { findTool, run, videoInfo, isPageSite, formatFor, cleanError, APP_ROOT };
