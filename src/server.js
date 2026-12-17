'use strict';
// SaiFah DL local server: serves the UI and a JSON API on 127.0.0.1 only.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Manager, CATEGORIES } = require('./engine');
const tools = require('./tools');
const updater = require('./updater');
const platform = require('./platform');
const grabber = require('./grabber');
const feed = require('./feed');
const relaunched = process.argv.includes('--relaunch');

const PORT = Number(process.env.SAIFAH_PORT) || 9615;
const HOST = '127.0.0.1';
const APP_URL = `http://${HOST}:${PORT}/`;
const PUBLIC = path.join(__dirname, '..', 'public');
const DATA_DIR = process.env.SAIFAH_DATA || path.join(platform.dataRoot(), 'SaiFahDL');
// keep the download list of installs made under the app's earlier name
if (!process.env.SAIFAH_DATA) {
  const old = path.join(platform.dataRoot(), 'TurboDL');
  try { if (!fs.existsSync(DATA_DIR) && fs.existsSync(path.join(old, 'state.json'))) fs.renameSync(old, DATA_DIR); } catch {}
}
const shouldOpen = process.argv.includes('--open');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function openAppWindow() { platform.openAppWindow(APP_URL); }

const manager = new Manager({ dataDir: DATA_DIR });
const siteMem = new (require('./sitemem').SiteMemory)(DATA_DIR);
const clients = new Set();
const broadcast = (event, data) => { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); };
manager.on('update', (d) => broadcast('update', d));
manager.on('progress', (list) => broadcast('list', list));
manager.on('removed', (id) => broadcast('removed', { id }));

// Only our own page and browser extensions may call the API; this blocks random
// websites from adding downloads (CSRF) and DNS-rebinding tricks.
function allowedOrigin(req) {
  const host = req.headers.host || '';
  if (host !== `${HOST}:${PORT}` && host !== `localhost:${PORT}`) return null;
  const origin = req.headers.origin;
  if (!origin) return '';
  if (origin === `http://${HOST}:${PORT}` || origin === `http://localhost:${PORT}`) return origin;
  if (/^(chrome|moz|edge)-extension:\/\/[a-z0-9-]+$/i.test(origin)) return origin;
  return null;
}

function send(res, code, body, origin) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (origin) { headers['Access-Control-Allow-Origin'] = origin; headers['Vary'] = 'Origin'; }
  res.writeHead(code, headers);
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1e6) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('JSON ไม่ถูกต้อง')); } });
    req.on('error', reject);
  });
}

async function api(req, res, origin, parts) {
  const method = req.method;
  const [, , resource, id, action] = parts; // ['', 'api', resource, id, action]

  if (resource === 'ping') return send(res, 200, { ok: true, app: 'SaiFah DL', version: updater.currentVersion() }, origin);

  if (resource === 'events' && method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`event: list\ndata: ${JSON.stringify(manager.list())}\n\n`);
    clients.add(res);
    const keep = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clearInterval(keep); clients.delete(res); });
    return;
  }

  if (resource === 'settings') {
    if (method === 'GET') return send(res, 200, { ...manager.settings, autoNow: manager.auto.limit, categories: Object.keys(CATEGORIES).concat('อื่นๆ') }, origin);
    if (method === 'POST') return send(res, 200, manager.updateSettings(await readBody(req)), origin);
  }

  if (resource === 'tools') {
    if (method === 'GET') {
      const yt = tools.findTool('yt-dlp');
      let version = '';
      if (yt) version = (await tools.run(yt, ['--version'], 15000).catch(() => '')).trim();
      return send(res, 200, { ytdlp: !!yt, ytdlpVersion: version, ffmpeg: !!tools.findTool('ffmpeg') }, origin);
    }
    if (method === 'POST' && id === 'update') {
      const yt = tools.findTool('yt-dlp');
      if (!yt) throw new Error('ยังไม่ได้ติดตั้ง yt-dlp');
      const out = await tools.run(yt, ['-U'], 120000);
      return send(res, 200, { message: /up to date/i.test(out) ? 'yt-dlp เป็นเวอร์ชันล่าสุดแล้ว' : 'อัปเดต yt-dlp แล้ว' }, origin);
    }
  }

  if (resource === 'video-info' && method === 'GET') {
    const target = new URL(req.url, APP_URL).searchParams.get('url') || '';
    if (!/^https?:\/\//i.test(target)) throw new Error('ลิงก์ไม่ถูกต้อง');
    return send(res, 200, await tools.videoInfo(target), origin);
  }

  if (resource === 'grab' && method === 'POST') {
    const body = await readBody(req);
    return send(res, 200, await grabber.grab(String(body.url || '').trim(), { cookie: body.cookie }), origin);
  }

  // เว็บวิดีโอ: read a page of a site; remember what was seen in the data folder (sites.json)
  if (resource === 'feed' && method === 'POST') {
    const body = await readBody(req);
    const url = String(body.url || '').trim();
    const site = String(body.site || url).trim();
    const r = await feed.feed(url);
    for (const it of r.items) it.downloaded = manager.wasDownloaded(it.url, it.title);
    r.firstVisit = siteMem.record(site, r.items, { firstPage: url === site, page: r.page, title: r.title, pager: r.pager, seenLocal: body.seenLocal });
    return send(res, 200, r, origin);
  }
  // the last clip list of a site (shown at once when its tab is opened) and the site open last time
  if (resource === 'feed' && method === 'GET') {
    const q = new URL(req.url, APP_URL).searchParams;
    const site = q.get('site') || '';
    if (!site) return send(res, 200, { last: siteMem.data.last || '' }, origin);
    siteMem.setLast(site);
    const e = siteMem.site(site);
    const snap = e && e.snap ? { ...e.snap, items: e.snap.items.map((it) => ({ ...it, downloaded: manager.wasDownloaded(it.url, it.title) })) } : null;
    return send(res, 200, { last: site, snap }, origin);
  }

  if (resource === 'open-url' && method === 'POST') {
    const url = String((await readBody(req)).url || '');
    if (!/^https?:\/\/\S+$/i.test(url)) throw new Error('ลิงก์ไม่ถูกต้อง');
    platform.openUrl(url);
    return send(res, 200, { ok: true }, origin);
  }

  if (resource === 'open-extension' && method === 'POST') {
    platform.openFolder(path.join(tools.APP_ROOT, 'extension'));
    platform.openExtensionsPage((await readBody(req)).browser === 'chrome' ? 'chrome' : 'edge');
    return send(res, 200, { ok: true }, origin);
  }

  if (resource === 'update') {
    if (method === 'GET') return send(res, 200, await updater.check(new URL(req.url, APP_URL).searchParams.get('force') === '1'), origin);
    if (method === 'POST' && id === 'install') {
      const r = await updater.install();
      send(res, 200, { ok: true, version: r.version }, origin);
      setTimeout(restart, 300);
      return;
    }
  }

  if (resource === 'pick-folder' && method === 'POST') {
    return send(res, 200, { path: await platform.pickFolder(manager.settings.downloadDir) }, origin);
  }

  if (resource === 'downloads') {
    if (!id && method === 'GET') return send(res, 200, manager.list(), origin);
    if (!id && method === 'POST') {
      const body = await readBody(req);
      const urls = Array.isArray(body.urls) ? body.urls : [body.url];
      const added = [];
      for (const url of urls.filter(Boolean).slice(0, 500)) added.push(manager.add({ ...body, url }));
      if (!added.length) throw new Error('ไม่มีลิงก์');
      if (body.focus && shouldFocus()) openAppWindow();
      return send(res, 200, added, origin);
    }
    if (id === 'all' && method === 'POST') {
      for (const d of manager.list()) {
        if (action === 'pause') manager.pause(d.id);
        if (action === 'resume' && d.status !== 'completed') manager.resume(d.id);
      }
      if (action === 'clear-completed') for (const d of manager.list()) if (d.status === 'completed') await manager.remove(d.id, false);
      return send(res, 200, { ok: true }, origin);
    }
    const d = manager.downloads.get(id);
    if (!d) return send(res, 404, { error: 'ไม่พบรายการนี้' }, origin);
    if (method === 'DELETE') { const q = new URL(req.url, APP_URL).searchParams; await manager.remove(id, q.get('file') === '1'); return send(res, 200, { ok: true }, origin); }
    if (method === 'POST') {
      if (action === 'pause') manager.pause(id);
      else if (action === 'resume') manager.resume(id);
      else if (action === 'redownload') return send(res, 200, await manager.redownload(id), origin);
      else if (action === 'open' && d.status === 'completed') platform.openFile(d.savePath);
      else if (action === 'folder') {
        const target = d.status === 'completed' ? d.savePath : (d.savePath ? d.savePath + '.tdl' : '');
        if (target && fs.existsSync(target)) platform.revealFile(target);
        else platform.openFolder(d.savePath ? path.dirname(d.savePath) : manager.settings.downloadDir);
      } else return send(res, 400, { error: 'คำสั่งไม่รู้จัก' }, origin);
      return send(res, 200, { ok: true }, origin);
    }
  }

  if (resource === 'open-dir' && method === 'POST') {
    fs.mkdirSync(manager.settings.downloadDir, { recursive: true });
    platform.openFolder(manager.settings.downloadDir);
    return send(res, 200, { ok: true }, origin);
  }

  send(res, 404, { error: 'not found' }, origin);
}

// Open the window when a link arrives from the browser extension and no window is open yet.
let lastFocus = 0;
function shouldFocus() {
  if (clients.size || Date.now() - lastFocus < 5000) return false;
  lastFocus = Date.now();
  return true;
}

const server = http.createServer(async (req, res) => {
  const origin = allowedOrigin(req);
  if (origin === null) { res.writeHead(403); return res.end('forbidden'); }
  const url = new URL(req.url, APP_URL);
  const parts = url.pathname.split('/');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
    return res.end();
  }

  if (parts[1] === 'api') {
    try { await api(req, res, origin, parts); }
    catch (e) { send(res, 400, { error: e.message || String(e) }, origin); }
    return;
  }

  // static files
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
});

// Start a fresh copy of the server (after an update) and exit this one.
function restart() {
  for (const d of manager.downloads.values()) if (d.running) { d.killProc(); for (const c of d.controllers) c.abort(); }
  manager.saveNow();
  for (const c of clients) c.end();
  server.close();
  spawn(process.execPath, [path.join(__dirname, 'server.js'), '--relaunch'], { cwd: path.join(__dirname, '..'), detached: true, stdio: 'ignore', windowsHide: true }).unref();
  setTimeout(() => process.exit(0), 200);
}

// Look for a new version shortly after start and then twice a day; the UI shows a badge.
let latestUpdate = null;
async function backgroundCheck() {
  try { latestUpdate = await updater.check(); if (latestUpdate.available) broadcast('update-available', latestUpdate); } catch {}
}
setTimeout(backgroundCheck, 15000).unref();
setInterval(backgroundCheck, 3600 * 1000).unref(); // every hour (GitHub allows 60 checks/hour per computer)

let listenTries = 0;
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && relaunched && listenTries++ < 40) {
    // the old copy is still shutting down
    return setTimeout(() => server.listen(PORT, HOST), 250);
  }
  if (err.code === 'EADDRINUSE') {
    // Already running: just bring up the window.
    console.log(`SaiFah DL is already running at ${APP_URL}`);
    if (shouldOpen) openAppWindow();
    setTimeout(() => process.exit(0), 500);
  } else { console.error(err); process.exit(1); }
});

manager.load().then(() => {
  server.listen(PORT, HOST, () => {
    console.log(`SaiFah DL running at ${APP_URL}`);
    console.log(`data: ${DATA_DIR}`);
    if (shouldOpen) openAppWindow();
  });
});

process.on('SIGINT', () => { manager.persist(); setTimeout(() => process.exit(0), 700); });
