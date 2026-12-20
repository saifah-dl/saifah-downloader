'use strict';
// SaiFah DL download engine: segmented (multi-connection) downloads with
// pause/resume, retries, dynamic segment splitting and a global speed limit.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const { findTool, isPageSite, formatFor, cleanError } = require('./tools');
const { resolveEmbedded } = require('./embed');
const platform = require('./platform');

const MIN_SPLIT = 512 * 1024;           // don't split segments smaller than this
const MAX_RETRIES = 8;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 SaiFahDL/1.2';

const CATEGORIES = {
  'วิดีโอ': ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg', '3gp', 'ts'],
  'เพลง': ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'opus'],
  'เอกสาร': ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'epub', 'odt', 'rtf'],
  'ไฟล์บีบอัด': ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso', 'tgz'],
  'โปรแกรม': ['exe', 'msi', 'msix', 'apk', 'dmg', 'appx', 'bat', 'jar'],
  'รูปภาพ': ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'tif', 'tiff', 'heic', 'psd'],
};

function categoryOf(filename) {
  const ext = path.extname(filename).slice(1).toLowerCase();
  for (const [cat, exts] of Object.entries(CATEGORIES)) if (exts.includes(ext)) return cat;
  return 'อื่นๆ';
}

function sanitizeName(name) {
  name = String(name || '').replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  if (!name) name = 'download';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) name = '_' + name;
  return name.slice(0, 200);
}

function nameFromHeaders(res, url) {
  const cd = res.headers.get('content-disposition') || '';
  let m = cd.match(/filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i);
  if (m) { try { return decodeURIComponent(m[2].trim().replace(/^"|"$/g, '')); } catch {} }
  m = cd.match(/filename\s*=\s*"([^"]+)"/i) || cd.match(/filename\s*=\s*([^;]+)/i);
  if (m) return m[1].trim();
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop();
    if (last) return decodeURIComponent(last);
    return u.hostname;
  } catch { return 'download'; }
}

// Display-only name for items that haven't contacted the server yet.
function guessName(url) {
  try { const last = new URL(url).pathname.split('/').filter(Boolean).pop(); return last ? decodeURIComponent(last) : ''; } catch { return ''; }
}

// ---------- HLS playlist parsing ----------
function attrs(s) {
  const o = {};
  for (const m of s.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) o[m[1]] = m[2].replace(/^"|"$/g, '');
  return o;
}

function parseMaster(text, base) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
    const a = attrs(lines[i].slice(18));
    let j = i + 1; while (j < lines.length && (!lines[j] || lines[j].startsWith('#'))) j++;
    if (j < lines.length) out.push({ url: new URL(lines[j], base).href, bandwidth: Number(a.BANDWIDTH) || 0, resolution: a.RESOLUTION || '' });
  }
  return out;
}

function parseMedia(text, base) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const segments = [];
  let key = null, map = null, seq = 0, live = true, nextRange = null, lastEnd = 0;
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = Number(line.split(':')[1]) || 0;
    else if (line.startsWith('#EXT-X-ENDLIST') || /^#EXT-X-PLAYLIST-TYPE:VOD/.test(line)) live = false;
    else if (line.startsWith('#EXT-X-KEY:')) {
      const a = attrs(line.slice(11));
      if (!a.METHOD || a.METHOD === 'NONE') key = null;
      else if (a.METHOD === 'AES-128') key = { uri: new URL(a.URI, base).href, iv: a.IV || '' };
      else throw new Error('วิดีโอนี้ป้องกันด้วย DRM จึงดาวน์โหลดไม่ได้');
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const a = attrs(line.slice(11));
      map = { url: new URL(a.URI, base).href, range: a.BYTERANGE ? byteRange(a.BYTERANGE, 0).header : '' };
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      const r = byteRange(line.slice(17), lastEnd); nextRange = r.header; lastEnd = r.end + 1;
    } else if (!line.startsWith('#')) {
      segments.push({ url: new URL(line, base).href, key, seq: seq++, range: nextRange || '' });
      nextRange = null;
    }
  }
  return { segments, map, live };
}

function byteRange(spec, defaultOffset) {
  const [len, off] = spec.split('@').map(Number);
  const start = Number.isFinite(off) ? off : defaultOffset;
  return { header: `bytes=${start}-${start + len - 1}`, end: start + len - 1 };
}

function seqIv(seq) { const b = Buffer.alloc(16); b.writeUInt32BE(seq >>> 0, 12); return b; }

// Copy streams into an .mp4 container (no re-encoding) if ffmpeg is available.
function remux(input, output) {
  return new Promise((resolve) => {
    require('child_process').execFile(findTool('ffmpeg') || 'ffmpeg', ['-v', 'error', '-y', '-i', input, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', output], { windowsHide: true, timeout: 600000 },
      (err) => { if (err) fs.rm(output, { force: true }, () => resolve(false)); else resolve(true); });
  });
}

async function exists(p) { try { await fsp.access(p); return true; } catch { return false; } }

async function uniquePath(dir, name, taken) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let i = 1; (await exists(candidate)) || (await exists(candidate + '.tdl')) || taken.has(candidate.toLowerCase()); i++) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
  }
  return candidate;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Shared token bucket so the speed limit applies across all downloads.
class Throttle {
  constructor() { this.limit = 0; this.allowance = 0; this.last = Date.now(); }
  async take(bytes) {
    if (!this.limit) return;
    for (;;) {
      const now = Date.now();
      this.allowance = Math.min(this.limit, this.allowance + ((now - this.last) / 1000) * this.limit);
      this.last = now;
      if (this.allowance >= bytes || this.allowance >= this.limit) { this.allowance -= bytes; return; }
      await sleep(Math.max(10, ((bytes - this.allowance) / this.limit) * 1000));
    }
  }
}

class Download extends EventEmitter {
  constructor(manager, data) {
    super();
    this.m = manager;
    Object.assign(this, {
      id: crypto.randomUUID(),
      url: '',
      finalUrl: '',
      referer: '',
      cookie: '',
      userAgent: '',
      filename: '',
      savePath: '',
      size: -1,
      resumable: false,
      segments: [],
      status: 'queued',
      error: '',
      connections: manager.settings.connections,
      category: 'อื่นๆ',
      createdAt: Date.now(),
      completedAt: 0,
      kind: '',       // '' = normal file, 'hls' = .m3u8 stream, 'ytdlp' = video page (YouTube etc.)
      hls: null,
      quality: '',    // ytdlp: 'best' | '1080' | '720' | ... | 'audio'
      ytd: null,
    }, data);
    this.speed = 0;
    this.controllers = new Set();
    this.running = false;
    this.speedSamples = [];
  }

  get downloaded() { return this.ytd ? this.ytd.bytes : this.hls ? this.hls.bytes : this.segments.reduce((a, s) => a + s.downloaded, 0); }

  toJSON() {
    const { id, url, pageUrl, finalUrl, referer, cookie, userAgent, filename, savePath, size, resumable, segments, status, error, connections, category, createdAt, completedAt, kind, hls, quality, ytd, encodedDomainMarkers } = this;
    return { id, url, pageUrl, finalUrl, referer, cookie, userAgent, filename, savePath, size, resumable, segments, status, error, connections, category, createdAt, completedAt, kind, hls, quality, ytd, encodedDomainMarkers };
  }

  view() {
    const downloaded = this.downloaded;
    let remaining = this.size > 0 ? this.size - downloaded : -1;
    let percent = this.size > 0 ? (downloaded / this.size) * 100 : this.status === 'completed' ? 100 : -1;
    if (this.hls && this.hls.segments.length) {
      const n = this.hls.segments.length, k = this.hls.done.length;
      percent = this.status === 'completed' ? 100 : (k / n) * 100;
      remaining = k ? Math.round((downloaded / k) * (n - k)) : -1;
    }
    if (this.ytd && this.kind === 'ytdlp' && this.status !== 'completed') {
      percent = this.ytd.total > 0 ? Math.min(99.9, (downloaded / this.ytd.total) * 100) : -1;
      remaining = this.ytd.total > 0 ? this.ytd.total - downloaded : -1;
    }
    return {
      kind: this.kind, percent, parts: this.hls ? [this.hls.done.length, this.hls.segments.length] : null,
      id: this.id, url: this.url, pageUrl: this.pageUrl || '', filename: this.filename || (this.kind === 'ytdlp' ? (this.status === 'error' ? 'ดึงข้อมูลวิดีโอไม่สำเร็จ' : 'กำลังดึงข้อมูลวิดีโอ…') : guessName(this.url)), savePath: this.savePath,
      size: this.ytd && this.kind === 'ytdlp' && this.status !== 'completed' ? this.ytd.total : this.size, quality: this.quality,
      downloaded, status: this.status, error: this.error, resumable: this.resumable, category: this.category,
      speed: this.status === 'downloading' ? this.speed : 0,
      eta: this.status === 'downloading' && this.speed > 0 && remaining >= 0 ? Math.round(remaining / this.speed) : -1,
      connections: this.connections,
      activeConnections: this.status === 'downloading' ? this.controllers.size : 0,
      segments: this.segments.map((s) => ({ start: s.start, end: s.end, downloaded: s.downloaded })),
      createdAt: this.createdAt, completedAt: this.completedAt,
      missing: this.status === 'completed' && this.m.missing.has(this.id), // file was deleted/moved from disk
    };
  }

  headers(extra) {
    const h = { 'User-Agent': this.userAgent || UA, 'Accept': '*/*', 'Accept-Encoding': 'identity', ...extra };
    if (this.referer) h['Referer'] = this.referer;
    if (this.cookie) h['Cookie'] = this.cookie;
    return h;
  }

  async probe() {
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    try {
      // some sites reset the first connection: try a few times before giving up
      let res;
      for (let i = 0; ; i++) {
        try { res = await fetch(this.url, { headers: this.headers({ Range: 'bytes=0-0' }), redirect: 'follow', signal: ctrl.signal }); break; }
        catch (e) { if (ctrl.signal.aborted || i >= 3) throw e; await new Promise((ok) => setTimeout(ok, 1000 * (i + 1))); }
      }
      // Only retry the initial probe, never replace a partial download with a full response.
      if (res.status === 416) {
        await res.body?.cancel();
        res = await fetch(this.url, { headers: this.headers(), redirect: 'follow', signal: ctrl.signal });
        if (res.status === 206) throw new Error('เซิร์ฟเวอร์ส่งไฟล์มาไม่ครบ (HTTP 206)');
      }
      if (require('./botwall').isBotWall(res)) throw new Error(require('./botwall').BOT_WALL_MSG);
      if (!res.ok) {
        const hint = [403, 404].includes(res.status) && new URL(this.url).pathname.endsWith('/')
          ? ' กรุณาตรวจสิทธิ์และใช้ลิงก์เต็มของคลิปที่ต้องการ' : '';
        throw new Error(`เซิร์ฟเวอร์ตอบกลับ HTTP ${res.status}${hint}`);
      }
      this.finalUrl = res.url || this.url;
      const cr = res.headers.get('content-range');
      const total = cr && cr.match(/\/(\d+)\s*$/);
      if (res.status === 206 && total) {
        this.size = Number(total[1]);
        this.resumable = true;
      } else {
        const len = Number(res.headers.get('content-length'));
        this.size = Number.isFinite(len) && len > 0 ? len : -1;
        this.resumable = false;
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const cd = res.headers.get('content-disposition') || '';
      if (!this.filename) {
        const name = sanitizeName(nameFromHeaders(res, this.finalUrl));
        const ext = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' }[ct.split(';')[0].trim()];
        this.filename = ext && typeof ext === 'string' && !path.extname(name) ? name + ext : name;
      }
      if (/mpegurl/.test(ct) || /\.m3u8$/i.test(new URL(this.finalUrl).pathname)) this.kind = 'hls';
      else if ((ct.startsWith('text/plain') || /\.txt$/i.test(new URL(this.finalUrl).pathname)) && !/^attachment\b/i.test(cd) && await this.isHlsText(res, ctrl.signal)) this.kind = 'hls';
      else if (ct.startsWith('text/html') && !/^attachment\b/i.test(cd)) {
        // Try the built-in player resolver before requiring an external tool.
        this.kind = 'ytdlp'; this.filename = ''; this.size = -1;
      }
    } finally {
      ctrl.abort();
      this.controllers.delete(ctrl);
    }
  }

  async isHlsText(res, signal) {
    try {
      const reader = res.body?.getReader();
      let head = '';
      if (reader) {
        const { value } = await reader.read();
        await reader.cancel().catch(() => {});
        head = value ? Buffer.from(value).toString('utf8', 0, 16) : '';
      }
      if (head.trimStart().startsWith('#EXTM3U')) return true;
      if (res.status !== 206 || !head.trimStart().startsWith('#')) return false;
      const r = await fetch(this.finalUrl, { headers: this.headers({ Range: 'bytes=0-15' }), redirect: 'follow', signal });
      const text = await r.text();
      return text.trimStart().startsWith('#EXTM3U');
    } catch { return false; }
  }

  planSegments() {
    if (this.resumable && this.size > 0) {
      const n = Math.max(1, Math.min(this.connections, Math.ceil(this.size / MIN_SPLIT)));
      const part = Math.ceil(this.size / n);
      this.segments = [];
      for (let i = 0; i < n; i++) {
        const start = i * part;
        const end = Math.min(this.size - 1, start + part - 1);
        if (start <= end) this.segments.push({ start, end, downloaded: 0 });
      }
    } else {
      this.segments = [{ start: 0, end: this.size > 0 ? this.size - 1 : -1, downloaded: 0 }];
    }
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.status = 'downloading';
    this.error = '';
    this.m.changed(this);
    try {
      if (!this.kind && !this.segments.length && /\.m3u8$/i.test(new URL(this.url).pathname)) this.kind = 'hls';
      if (this.kind === 'hls') return await this.startHls();
      if (this.kind === 'ytdlp') return await this.startPage();
      if (!this.segments.length) {
        await this.probe();
        if (this.status !== 'downloading') return;
        if (this.kind === 'hls') return await this.startHls();
        if (this.kind === 'ytdlp') return await this.startPage();
        this.category = categoryOf(this.filename);
        await this.assignPath();
        this.planSegments();
        this.m.persist();
      }
      if (!this.resumable) for (const s of this.segments) s.downloaded = 0; // cannot resume: restart

      await fsp.mkdir(path.dirname(this.savePath), { recursive: true });
      const tmp = this.savePath + '.tdl';
      this.fh = await fsp.open(tmp, (await exists(tmp)) && this.resumable ? 'r+' : 'w');

      await this.runWorkers();
      if (this.status !== 'downloading') return; // paused / removed

      if (this.size < 0) this.size = this.downloaded;
      await this.fh.close(); this.fh = null;
      if (await exists(this.savePath)) this.savePath = await uniquePath(path.dirname(this.savePath), path.basename(this.savePath), new Set());
      await fsp.rename(tmp, this.savePath);
      this.filename = path.basename(this.savePath);
      this.status = 'completed';
      this.completedAt = Date.now();
    } catch (err) {
      if (this.status === 'downloading') {
        this.status = 'error';
        this.error = err && err.message ? err.message : String(err);
      }
    } finally {
      if (this.fh) { try { await this.fh.close(); } catch {} this.fh = null; }
      for (const c of this.controllers) c.abort();
      this.controllers.clear();
      this.running = false;
      this.speed = 0;
      this.m.changed(this);
      this.m.persist();
      this.m.schedule();
    }
  }

  async assignPath() {
    if (this.savePath) return;
    const dir = this.m.settings.categorize ? path.join(this.m.settings.downloadDir, this.category) : this.m.settings.downloadDir;
    await fsp.mkdir(dir, { recursive: true });
    this.savePath = await uniquePath(dir, this.filename, this.m.takenPaths(this));
    this.filename = path.basename(this.savePath);
  }

  // ---------- HLS (.m3u8) streams: download every segment in parallel, then join ----------
  // Retries dropped connections (some video hosts / networks reset about half of all requests).
  async getBody(url, extra) {
    for (let attempt = 0; ; attempt++) {
      try { return await this.getBodyOnce(url, extra); } catch (err) {
        if (this.status !== 'downloading' || /^HTTP 4\d\d/.test(err.message) || attempt >= 7) throw err;
        await sleep(Math.min(8000, 600 * 2 ** attempt));
      }
    }
  }

  async getBodyOnce(url, extra) {
    url = require('./stream-address').streamAddress(url, this.encodedDomainMarkers);
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    // No bytes (headers or body) for 20000 = dead connection: abort so the retry loop reconnects.
    let stalled = false, idle = null;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => { stalled = true; ctrl.abort(); }, 20000); };
    try {
      arm();
      const res = await fetch(url, { headers: this.headers(extra), redirect: 'follow', signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const chunks = []; let len = 0;
      const reader = res.body.getReader();
      for (;;) {
        arm();
        const { done, value } = await reader.read();
        clearTimeout(idle);
        if (done) break;
        if (this.status !== 'downloading') { ctrl.abort(); throw new Error('stopped'); }
        await this.m.throttle.take(value.length);
        chunks.push(value); len += value.length;
        this.m.addBytes(this, value.length);
      }
      return { buf: Buffer.concat(chunks, len), url: res.url || url };
    } catch (err) {
      if (stalled) throw new Error('ไม่มีข้อมูลไหลเข้านานเกินไป (เชื่อมต่อใหม่)');
      throw err;
    } finally { clearTimeout(idle); this.controllers.delete(ctrl); }
  }

  async startHls() {
    // Upgrade saved jobs created before address markers were persisted.
    if (this.pageUrl && !Array.isArray(this.encodedDomainMarkers)) {
      const fresh = await resolveEmbedded(this.pageUrl);
      if (this.status !== 'downloading') return;
      if (fresh) { this.encodedDomainMarkers = fresh.encodedDomainMarkers || []; this.m.persist(); }
    }
    if (!this.hls) {
      let { buf, url } = await this.getBody(this.url);
      let text = buf.toString('utf8');
      if (/#EXT-X-STREAM-INF/i.test(text)) {
        const variants = parseMaster(text, url);
        if (!variants.length) throw new Error('ไม่พบสตรีมในเพลย์ลิสต์');
        variants.sort((a, b) => b.bandwidth - a.bandwidth); // best quality
        ({ buf, url } = await this.getBody(variants[0].url));
        text = buf.toString('utf8');
      }
      const pl = parseMedia(text, url);
      if (!pl.segments.length) throw new Error('เพลย์ลิสต์ว่างเปล่า');
      if (pl.live) throw new Error('ยังไม่รองรับวิดีโอถ่ายทอดสด (live)');
      const ext = pl.map ? '.mp4' : '.ts';
      const base = (this.filename || guessName(this.url) || 'video').replace(/\.(m3u8|mp4|ts|m4v|txt)$/i, '');
      this.filename = sanitizeName(base + ext);
      this.category = 'วิดีโอ';
      this.resumable = true;
      this.hls = { segments: pl.segments, map: pl.map, done: [], bytes: 0 };
      await this.assignPath();
      this.m.persist();
    }
    const { segments, map } = this.hls;
    const parts = this.savePath + '.parts';
    await fsp.mkdir(parts, { recursive: true });
    const done = new Set(this.hls.done);
    const keys = new Map();
    const getKey = (uri) => { if (!keys.has(uri)) keys.set(uri, this.getBody(uri).then((r) => r.buf).catch(err => { keys.delete(uri); throw err; })); return keys.get(uri); };
    const partFile = (i) => path.join(parts, String(i).padStart(6, '0'));

    let next = 0;
    const work = async () => {
      while (this.status === 'downloading') {
        const i = next++;
        if (i >= segments.length) return;
        if (done.has(i)) continue;
        const seg = segments[i];
        for (let attempt = 0; ; attempt++) {
          try {
            let { buf } = await this.getBody(seg.url, seg.range ? { Range: seg.range } : undefined);
            if (seg.key) {
              const key = await getKey(seg.key.uri);
              const iv = seg.key.iv ? Buffer.from(seg.key.iv.replace(/^0x/i, '').padStart(32, '0'), 'hex') : seqIv(seg.seq);
              const dec = crypto.createDecipheriv('aes-128-cbc', key, iv);
              buf = Buffer.concat([dec.update(buf), dec.final()]);
            }
            await fsp.writeFile(partFile(i), buf);
            done.add(i); this.hls.done.push(i); this.hls.bytes += buf.length;
            break;
          } catch (err) {
            if (this.status !== 'downloading') return;
            if (attempt >= MAX_RETRIES) throw err;
            await sleep(Math.min(15000, 500 * 2 ** attempt));
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.connections, segments.length) }, work));
    if (this.status !== 'downloading') return;

    // join the pieces in order
    const tmp = this.savePath + '.tdl';
    const out = await fsp.open(tmp, 'w');
    try {
      if (map) { const { buf } = await this.getBody(map.url, map.range ? { Range: map.range } : undefined); await out.write(buf); }
      for (let i = 0; i < segments.length; i++) await out.write(await fsp.readFile(partFile(i)));
    } finally { await out.close(); }
    this.size = (await fsp.stat(tmp)).size;
    if (await exists(this.savePath)) this.savePath = await uniquePath(path.dirname(this.savePath), path.basename(this.savePath), new Set());
    await fsp.rename(tmp, this.savePath);
    await fsp.rm(parts, { recursive: true, force: true });
    // .ts plays in VLC/MPC; convert to .mp4 when ffmpeg is installed
    if (this.savePath.endsWith('.ts')) {
      const mp4 = await uniquePath(path.dirname(this.savePath), path.basename(this.savePath, '.ts') + '.mp4', new Set());
      if (await remux(this.savePath, mp4)) { await fsp.rm(this.savePath, { force: true }); this.savePath = mp4; this.size = (await fsp.stat(mp4)).size; }
    }
    this.filename = path.basename(this.savePath);
    this.status = 'completed';
    this.completedAt = Date.now();
  }

  // ---------- video pages (YouTube, Facebook, TikTok, ...) through yt-dlp ----------
  killProc() {
    if (!this.proc) return;
    // kill the whole tree: yt-dlp may have started ffmpeg
    platform.killTree(this.proc.pid);
    this.proc = null;
  }

  // A web page: sites yt-dlp knows go to yt-dlp; for others first look for the player's own
  // stream inside the page's frames (works for many sites yt-dlp calls "Unsupported URL").
  async startPage() {
    if (!isPageSite(this.url) && !this.pageUrl) {
      const r = await resolveEmbedded(this.url);
      if (this.status !== 'downloading') return;
      if (r) {
        this.encodedDomainMarkers = r.encodedDomainMarkers || [];
        this.pageUrl = this.url;
        this.url = r.url; this.referer = r.referer; this.finalUrl = ''; this.ytd = null;
        if (r.title && (!this.filename || this.ytdNamed)) { this.filename = sanitizeName(r.title.slice(0, 150)); this.ytdNamed = false; }
        this.category = 'วิดีโอ';
        this.m.persist();
        if (r.kind === 'hls' || /\.m3u8(\?|$)/i.test(r.url)) { this.kind = 'hls'; return await this.startHls(); }
        this.kind = ''; this.segments = []; this.running = false;
        if (this.filename && !/\.\w{2,4}$/.test(this.filename)) this.filename += '.mp4';
        return await this.start();
      }
    }
    return await this.startYtdlp();
  }

  async startYtdlp() {
    const bin = findTool('yt-dlp');
    if (!bin) throw new Error('ต้องติดตั้ง yt-dlp ก่อนจึงจะโหลดวิดีโอจากเว็บนี้ได้');
    const ff = findTool('ffmpeg');
    const audio = this.quality === 'audio';
    this.category = audio ? 'เพลง' : 'วิดีโอ';
    const dir = this.savePath ? path.dirname(this.savePath)
      : this.m.settings.categorize ? path.join(this.m.settings.downloadDir, this.category) : this.m.settings.downloadDir;
    await fsp.mkdir(dir, { recursive: true });
    const base = this.filename && !this.ytdNamed ? this.filename.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/%/g, '%%') : '%(title).150B';
    const h = parseInt(this.quality, 10);
    const args = [
      '--newline', '--no-playlist', '--no-warnings', '--no-mtime', '--windows-filenames', '--encoding', 'utf-8', '--no-simulate',
      '-f', formatFor(this.quality, !!ff),
      '-S', `${h ? 'res:' + h : 'res'},vcodec:h264,acodec:m4a`, // prefer H.264/AAC so the file plays everywhere
      '-N', String(Math.max(1, Math.min(this.connections, 16))),
      '--progress-template', 'download:TDLP %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
      '--print', 'before_dl:TDLN %(title)s',
      '--print', 'after_move:TDLF %(filepath)s',
      '-o', path.join(dir, base + '.%(ext)s'),
    ];
    if (ff) {
      args.push('--ffmpeg-location', path.dirname(ff));
      if (audio) args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
      else args.push('--merge-output-format', 'mp4');
    }
    if (this.referer && !isPageSite(this.url)) args.push('--referer', this.referer);
    args.push('--', this.url);

    const ytd = this.ytd = { bytes: this.ytd ? this.ytd.bytes : 0, total: this.ytd ? this.ytd.total : 0, base: 0, last: 0, lastTotal: 0 };
    ytd.base = 0; ytd.last = 0;
    let errText = '';
    let finalPath = '';
    const code = await new Promise((resolve) => {
      const p = this.proc = spawn(bin, args, { ...platform.treeSpawnOptions, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
      let buf = '';
      p.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (line.startsWith('TDLP ')) {
            const [, a, b, c] = line.split(' ');
            const done = Number(a) || 0;
            const total = Number(b) || Number(c) || 0;
            if (done < ytd.last) { ytd.base += ytd.lastTotal || ytd.last; } // next file (video, then audio)
            const before = ytd.bytes;
            ytd.bytes = ytd.base + done;
            ytd.total = Math.max(ytd.total, ytd.base + total);
            ytd.last = done; ytd.lastTotal = total;
            if (ytd.bytes > before) this.m.addBytes(this, ytd.bytes - before);
          } else if (line.startsWith('TDLN ')) {
            if (!this.filename || this.ytdNamed) { this.filename = line.slice(5); this.ytdNamed = true; this.m.changed(this); }
          } else if (line.startsWith('TDLF ')) {
            finalPath = line.slice(5);
          }
        }
      });
      p.stderr.on('data', (chunk) => { errText = (errText + chunk.toString('utf8')).slice(-4000); });
      p.on('error', (e) => { errText += '\nERROR: ' + e.message; resolve(-1); });
      p.on('close', (c) => resolve(c));
    });
    this.proc = null;
    if (this.status !== 'downloading') return; // paused or removed: .part files stay for resuming
    if (code !== 0 || !finalPath) throw new Error(cleanError(errText) || 'ดึงวิดีโอไม่สำเร็จ');
    this.savePath = finalPath;
    this.filename = path.basename(finalPath);
    try { this.size = (await fsp.stat(finalPath)).size; } catch { this.size = ytd.bytes; }
    ytd.bytes = ytd.total = this.size;
    this.status = 'completed';
    this.completedAt = Date.now();
  }

  segDone(s) { return s.end >= 0 && s.start + s.downloaded > s.end; }

  async runWorkers() {
    const active = new Set();
    const launch = (seg) => {
      const p = this.worker(seg).finally(() => active.delete(p));
      active.add(p);
    };
    for (const s of this.segments) if (!this.segDone(s) && active.size < this.connections) launch(s);
    // Segments left over (more segments than connections after a settings change)
    const pending = () => this.segments.filter((s) => !this.segDone(s) && !s._busy);

    let firstError = null;
    while (active.size) {
      try { await Promise.race(active); } catch (e) { firstError = firstError || e; }
      if (this.status !== 'downloading' || firstError) break;
      // Fill free connection slots: first unstarted segments, then split the biggest one.
      while (active.size < this.connections) {
        const next = pending()[0];
        if (next) { launch(next); continue; }
        const split = this.resumable && this.splitLargest();
        if (!split) break;
        launch(split);
      }
    }
    await Promise.allSettled([...active]);
    if (this.status !== 'downloading') return;
    const left = this.segments.filter((s) => !this.segDone(s) && s.end >= 0);
    if (left.length) throw firstError || new Error('ดาวน์โหลดไม่ครบ');
  }

  // IDM-style dynamic segmentation: when a connection is free, take half of
  // the biggest remaining range from a busy segment.
  splitLargest() {
    let best = null, bestLeft = 0;
    for (const s of this.segments) {
      if (!s._busy) continue;
      const left = s.end - (s.start + s.downloaded) + 1;
      if (left > bestLeft) { best = s; bestLeft = left; }
    }
    if (!best || bestLeft < MIN_SPLIT * 2) return null;
    const cur = best.start + best.downloaded;
    const mid = cur + Math.floor(bestLeft / 2);
    const seg = { start: mid, end: best.end, downloaded: 0 };
    best.end = mid - 1;
    const idx = this.segments.indexOf(best);
    this.segments.splice(idx + 1, 0, seg);
    return seg;
  }

  async worker(seg) {
    seg._busy = true;
    try {
      let attempt = 0;
      while (this.status === 'downloading' && !this.segDone(seg)) {
        try {
          await this.fetchRange(seg);
          if (seg.end < 0) { seg.end = seg.start + seg.downloaded - 1; } // unknown size: stream ended
          attempt = 0;
        } catch (err) {
          if (this.status !== 'downloading') return;
          if (!this.resumable) { if (++attempt > 2) throw err; seg.downloaded = 0; }
          else if (++attempt > MAX_RETRIES) throw err;
          await sleep(Math.min(15000, 500 * 2 ** attempt));
        }
      }
    } finally {
      seg._busy = false;
    }
  }

  async fetchRange(seg) {
    const ctrl = new AbortController();
    this.controllers.add(ctrl);
    try {
      const from = seg.start + seg.downloaded;
      const extra = {};
      if (this.resumable) extra.Range = `bytes=${from}-${seg.end >= 0 ? seg.end : ''}`;
      const res = await fetch(this.finalUrl || this.url, { headers: this.headers(extra), redirect: 'follow', signal: ctrl.signal });
      if (this.resumable && res.status !== 206) throw new Error(`ต่อดาวน์โหลดไม่ได้ (HTTP ${res.status})`);
      if (!this.resumable && !res.ok) throw new Error(`HTTP ${res.status}`);
      if (!res.body) throw new Error('ไม่มีข้อมูลตอบกลับ');
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (this.status !== 'downloading') { ctrl.abort(); return; }
        let chunk = value;
        const pos = seg.start + seg.downloaded;
        // segment may have been shortened by a split while we were reading
        if (seg.end >= 0 && pos + chunk.length - 1 > seg.end) chunk = chunk.subarray(0, Math.max(0, seg.end - pos + 1));
        if (chunk.length) {
          await this.m.throttle.take(chunk.length);
          await this.fh.write(chunk, 0, chunk.length, pos);
          seg.downloaded += chunk.length;
          this.m.addBytes(this, chunk.length);
        }
        if (this.segDone(seg)) { ctrl.abort(); return; }
      }
      if (seg.end >= 0 && !this.segDone(seg)) throw new Error('การเชื่อมต่อขาดก่อนครบ');
    } finally {
      this.controllers.delete(ctrl);
    }
  }

  pause() {
    if (this.status === 'downloading' || this.status === 'queued') {
      this.status = 'paused';
      for (const c of this.controllers) c.abort();
      this.killProc();
      this.m.changed(this);
      this.m.persist();
    }
  }
}

class Manager extends EventEmitter {
  constructor({ dataDir, settings }) {
    super();
    this.missing = new Set();
    this.dataDir = dataDir;
    this.stateFile = path.join(dataDir, 'state.json');
    this.settings = {
      downloadDir: path.join(require('os').homedir(), 'Downloads', 'SaiFahDL'),
      connections: 8,
      maxConcurrent: 3,
      autoConcurrent: true, // let the app find how many downloads at once are fastest
      speedLimitKB: 0,
      categorize: true,
      ...settings,
    };
    this.downloads = new Map();
    this.throttle = new Throttle();
    this.bytesWindow = new Map();
    this.auto = new (require('./autolimit').AutoLimit)();
    this.persistTimer = null;
    // pages and files downloaded before (kept after the list is cleared), so video sites can mark them "โหลดแล้ว"
    this.history = new Set();
  }

  static historyKey(url) {
    try {
      const u = new URL(url);
      u.hash = '';
      return (u.hostname.replace(/^www\./, '').toLowerCase() + u.pathname.replace(/\/+$/, '') + u.search);
    } catch { return ''; }
  }
  // clip names are compared without extension, quality tags, punctuation, spaces or case
  static nameKey(name) {
    const s = String(name || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\[[^\]]*\]|\((?:\d+|\d{3,4}p)\)/g, '')
      .toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '');
    return s.length >= 4 ? 'name:' + s.slice(0, 120) : '';
  }
  remember(...urls) { for (const x of urls) { const k = x && Manager.historyKey(x); if (k) this.history.add(k); } }
  rememberName(name) { const k = Manager.nameKey(name); if (k) this.history.add(k); }
  wasDownloaded(url, title) {
    if (this.history.has(Manager.historyKey(url))) return true;
    const k = title && Manager.nameKey(title);
    return !!k && this.history.has(k);
  }
  stateData() {
    return { settings: this.settings, history: [...this.history].slice(-5000), downloads: [...this.downloads.values()].map((d) => d.toJSON()) };
  }

  async load() {
    await fsp.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = JSON.parse(await fsp.readFile(this.stateFile, 'utf8'));
      Object.assign(this.settings, raw.settings || {});
      for (const d of raw.downloads || []) {
        if (d.status === 'downloading') d.status = 'queued';
        for (const s of d.segments || []) delete s._busy;
        this.downloads.set(d.id, new Download(this, d));
        if (d.status === 'completed') { this.remember(d.url, d.referer, d.pageUrl); this.rememberName(d.filename); }
      }
      for (const k of raw.history || []) if (String(k).startsWith('name:')) this.history.add(k); else this.remember('https://' + k);
    } catch {}
    this.throttle.limit = this.settings.speedLimitKB * 1024;
    setInterval(() => this.tick(), 1000).unref();
    this.checkFiles();
    setInterval(() => this.checkFiles(), 10000).unref();
    this.schedule();
  }

  // Finished files the user deleted or moved show as "ลบแล้ว" in the list.
  async checkFiles() {
    for (const d of this.downloads.values()) {
      if (d.status !== 'completed' || !d.savePath) { this.missing.delete(d.id); continue; }
      let gone;
      try { await fsp.access(d.savePath); gone = false; } catch { gone = true; }
      if (gone !== this.missing.has(d.id)) {
        if (gone) this.missing.add(d.id); else this.missing.delete(d.id);
        this.emit('update', d.view());
      }
    }
  }

  persist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(async () => {
      this.persistTimer = null;
      const data = this.stateData();
      const tmp = this.stateFile + '.tmp';
      try {
        await fsp.writeFile(tmp, JSON.stringify(data, (k, v) => (k === '_busy' ? undefined : v)));
        await fsp.rename(tmp, this.stateFile);
      } catch (e) { console.error('save state failed', e.message); }
    }, 500);
  }

  // Write state immediately (used before a restart).
  saveNow() {
    clearTimeout(this.persistTimer); this.persistTimer = null;
    const data = this.stateData();
    try { fs.writeFileSync(this.stateFile, JSON.stringify(data, (k, v) => (k === '_busy' ? undefined : v))); } catch (e) { console.error('save state failed', e.message); }
  }

  takenPaths(except) {
    const s = new Set();
    for (const d of this.downloads.values()) if (d !== except && d.savePath) s.add(d.savePath.toLowerCase());
    return s;
  }

  addBytes(d, n) { this.bytesWindow.set(d.id, (this.bytesWindow.get(d.id) || 0) + n); }

  tick() {
    let any = false, total = 0;
    for (const n of this.bytesWindow.values()) total += n;
    if (this.settings.autoConcurrent) {
      const all = [...this.downloads.values()];
      const before = this.auto.limit;
      this.auto.sample(total, all.filter((d) => d.status === 'downloading').length, all.filter((d) => d.status === 'queued').length);
      if (this.auto.limit > before) this.schedule(); // fewer: running ones finish, no new one starts
    }
    for (const d of this.downloads.values()) {
      if (d.status !== 'downloading') continue;
      const n = this.bytesWindow.get(d.id) || 0;
      d.speedSamples.push(n);
      if (d.speedSamples.length > 4) d.speedSamples.shift();
      d.speed = Math.round(d.speedSamples.reduce((a, b) => a + b, 0) / d.speedSamples.length);
      any = true;
    }
    this.bytesWindow.clear();
    if (any) { this.emit('progress', this.list()); this.persist(); }
  }

  changed(d) {
    if (d.status !== 'completed') this.missing.delete(d.id);
    if (d.status === 'completed') {
      const before = this.history.size;
      this.remember(d.url, d.referer, d.pageUrl); this.rememberName(d.filename);
      if (this.history.size !== before) this.saveNow(); // a finished clip is remembered right away
    }
    this.emit('update', d.view());
  }

  list() { return [...this.downloads.values()].sort((a, b) => b.createdAt - a.createdAt).map((d) => d.view()); }

  // how many downloads may run at once now (the automatic count, or the number set by the user)
  concurrency() { return this.settings.autoConcurrent ? this.auto.limit : this.settings.maxConcurrent; }

  schedule() {
    const running = [...this.downloads.values()].filter((d) => d.running).length;
    let slots = this.concurrency() - running;
    const queued = [...this.downloads.values()].filter((d) => d.status === 'queued' && !d.running).sort((a, b) => a.createdAt - b.createdAt);
    for (const d of queued) {
      if (slots-- <= 0) break;
      d.start();
    }
  }

  add({ url, filename, connections, referer, cookie, userAgent, startPaused, kind, quality }) {
    let u;
    try { u = new URL(String(url).trim()); } catch { throw new Error('ลิงก์ไม่ถูกต้อง'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('รองรับเฉพาะลิงก์ http/https');
    const d = new Download(this, {
      url: u.href,
      filename: filename ? sanitizeName(filename) : '',
      referer: referer ? String(referer) : '',
      cookie: cookie ? String(cookie).replace(/[\r\n]/g, '') : '',
      userAgent: userAgent ? String(userAgent).replace(/[\r\n]/g, '') : '',
      connections: Math.max(1, Math.min(32, Number(connections) || this.settings.connections)),
      status: startPaused ? 'paused' : 'queued',
      kind: kind === 'hls' || kind === 'ytdlp' ? kind : '',
      quality: quality ? String(quality).slice(0, 10) : '',
    });
    if (!d.kind && isPageSite(d.url)) d.kind = 'ytdlp';
    if (d.kind === 'ytdlp') d.category = d.quality === 'audio' ? 'เพลง' : 'วิดีโอ';
    else if (d.filename) d.category = categoryOf(d.filename);
    this.downloads.set(d.id, d);
    this.changed(d);
    this.persist();
    this.schedule();
    return d.view();
  }

  resume(id) {
    const d = this.downloads.get(id);
    // if it is still winding down after a pause, it is picked up again by schedule() when it stops
    if (!d || d.status === 'completed' || d.status === 'downloading') return;
    d.status = 'queued';
    d.error = '';
    this.changed(d);
    this.schedule();
  }

  pause(id) { const d = this.downloads.get(id); if (d) { d.pause(); this.schedule(); } }

  async remove(id, deleteFile) {
    const d = this.downloads.get(id);
    if (!d) return;
    d.status = 'removed';
    for (const c of d.controllers) c.abort();
    d.killProc();
    // wait for the running task to release the file handle
    for (let i = 0; i < 50 && d.running; i++) await sleep(100);
    this.downloads.delete(id);
    if (d.savePath) {
      await fsp.rm(d.savePath + '.tdl', { force: true }).catch(() => {});
      await fsp.rm(d.savePath + '.parts', { recursive: true, force: true }).catch(() => {});
      if (deleteFile) await fsp.rm(d.savePath, { force: true }).catch(() => {});
    }
    this.emit('removed', id);
    this.persist();
    this.schedule();
  }

  async redownload(id) {
    const d = this.downloads.get(id);
    if (!d) return;
    const { url, referer, cookie, userAgent, connections, kind, quality } = d;
    await this.remove(id, false);
    return this.add({ url, referer, cookie, userAgent, connections, kind, quality, filename: kind === 'hls' ? d.filename : '' });
  }

  updateSettings(s) {
    const n = (v, lo, hi, def) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : def; };
    if ('downloadDir' in s && String(s.downloadDir).trim()) this.settings.downloadDir = path.resolve(String(s.downloadDir).trim());
    if ('connections' in s) this.settings.connections = n(s.connections, 1, 32, 8);
    if ('maxConcurrent' in s) this.settings.maxConcurrent = n(s.maxConcurrent, 1, 10, 3);
    if ('autoConcurrent' in s) this.settings.autoConcurrent = !!s.autoConcurrent;
    if ('speedLimitKB' in s) this.settings.speedLimitKB = n(s.speedLimitKB, 0, 10_000_000, 0);
    if ('categorize' in s) this.settings.categorize = !!s.categorize;
    if ('savedSites' in s && Array.isArray(s.savedSites)) {
      // websites kept in "ดึงจากเว็บ" for one-click scanning (max 10)
      const seen = new Set();
      this.settings.savedSites = s.savedSites.map((x) => ({ name: String(x && x.name || '').trim().slice(0, 40), url: String(x && x.url || '').trim() }))
        .filter((x) => /^https?:\/\/\S+$/i.test(x.url) && !seen.has(x.url) && seen.add(x.url))
        .slice(0, 10)
        .map((x) => ({ name: x.name || new URL(x.url).hostname.replace(/^www\./, ''), url: x.url }));
    }
    this.throttle.limit = this.settings.speedLimitKB * 1024;
    this.saveNow(); // settings (saved sites, folder …) are written at once so they are never lost
    this.schedule();
    return this.settings;
  }
}

module.exports = { Manager, categoryOf, CATEGORIES };
