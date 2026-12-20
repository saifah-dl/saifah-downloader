'use strict';
// End-to-end test: local file server (with and without Range support, throttled),
// SaiFah DL server on a test port, then download/pause/resume and verify SHA-256.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const SIZE = 24 * 1024 * 1024 + 12345;
const data = crypto.randomBytes(SIZE);
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const expected = hash(data);
const PER_CONN = 3 * 1024 * 1024; // bytes/sec per connection
let peakConns = 0, conns = 0;

function streamSlice(res, buf) {
  let off = 0;
  const tick = () => {
    if (off >= buf.length) return res.end();
    const n = Math.min(PER_CONN / 20, buf.length - off);
    const ok = res.write(buf.subarray(off, off + n)); off += n;
    setTimeout(tick, 50);
  };
  tick();
}

// HLS fixture: master -> 720p media playlist, 30 AES-128 encrypted segments
const HLS_KEY = crypto.randomBytes(16);
const hlsPlain = Array.from({ length: 30 }, () => crypto.randomBytes(150000 + Math.floor(Math.random() * 50000)));
const hlsEnc = hlsPlain.map((b, i) => { const iv = Buffer.alloc(16); iv.writeUInt32BE(i, 12); const c = crypto.createCipheriv('aes-128-cbc', HLS_KEY, iv); return Buffer.concat([c.update(b), c.final()]); });
const hlsExpected = hash(Buffer.concat(hlsPlain));
const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n360/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n720/index.m3u8\n';
const MEDIA = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-KEY:METHOD=AES-128,URI="/hls/key.bin"\n' + hlsEnc.map((_, i) => `#EXTINF:4.0,\nseg${i}.ts`).join('\n') + '\n#EXT-X-ENDLIST\n';
let hlsHits360 = 0;

let deniedHits = 0;
const PACKED_FIREPLAYER = "eval(function(p,a,c,k,e,d){e=function(c){return c.toString(36)};if(!''.replace(/^/,String)){while(c--){d[c.toString(36)]=k[c]||c.toString(36)}k=[function(e){return d[e]}];e=function(){return'\\\\w+'};c=1};while(c--){if(k[c]){p=p.replace(new RegExp('\\\\b'+e(c)+'\\\\b','g'),k[c])}}return p}('1(\"0\",{});',2,2,'abc123456789|FirePlayer'.split('|'),0,{}))";
const TXT_MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720\n/fp/sub/stream720\n';
const TXT_MEDIA = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.0,\n/fp/seg0.html\n#EXT-X-ENDLIST\n';
const files = http.createServer((req, res) => {
  if (req.url === '/fp-watch') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<title>Mock Clip - TestSite</title><iframe src="/fp-frame"></iframe>');
  }
  if (req.url === '/fp-frame' && req.headers.referer === 'http://127.0.0.1:9797/fp-watch') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<script>${PACKED_FIREPLAYER}</script>`);
  }
  if (req.url === '/player/index.php?data=abc123456789&do=getVideo' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const p = new URLSearchParams(body);
      if (p.get('hash') !== 'abc123456789' || p.get('r') !== 'http://127.0.0.1:9797/fp-watch' || req.headers['x-requested-with'] !== 'XMLHttpRequest') {
        res.writeHead(400); return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ hls: true, videoSource: 'http://127.0.0.1:9797/fp/master.txt' }));
    });
    return;
  }
  if (req.url === '/fp/master.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain;charset=UTF-8' });
    return res.end(TXT_MASTER);
  }
  if (req.url === '/fp/sub/stream720') {
    res.writeHead(200, { 'Content-Type': 'text/plain;charset=UTF-8' });
    return res.end(TXT_MEDIA);
  }
  if (req.url === '/fp/seg0.html') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('tsbytes');
  }
  if (req.url === '/direct/playlist.txt') {
    const body = Buffer.from(TXT_MEDIA);
    if (req.headers.range === 'bytes=0-0') {
      res.writeHead(206, { 'Content-Type': 'text/plain;charset=UTF-8', 'Content-Range': `bytes 0-0/${body.length}`, 'Content-Length': 1 });
      return res.end(body.subarray(0, 1));
    }
    if (req.headers.range === 'bytes=0-15') {
      res.writeHead(206, { 'Content-Type': 'text/plain;charset=UTF-8', 'Content-Range': `bytes 0-15/${body.length}`, 'Content-Length': 16 });
      return res.end(body.subarray(0, 16));
    }
    res.writeHead(200, { 'Content-Type': 'text/plain;charset=UTF-8', 'Content-Length': body.length });
    return res.end(body);
  }
  if (req.url === '/private/') {
    deniedHits++;
    res.writeHead(403); return res.end();
  }
  if (req.url === '/media/asset/?id=1&part=2') {
    if (req.headers.range) { res.writeHead(416); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'video/mp4; charset=binary', 'Content-Length': 5 });
    return res.end('whole');
  }
  if (req.url === '/watch' || req.url === '/embed/player') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(req.url === '/watch'
      ? '<iframe data-lazy-src="/embed/player" src="about:blank"></iframe>'
      : '<video><source src="/ads/ignore.mp4"><source src="../clip.mp4?a=1&amp;b=2"></video>');
  }
  if (req.url === '/clip.mp4?a=1&b=2' && req.headers.referer === 'http://127.0.0.1:9797/embed/player') {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': 5 });
    return res.end('media');
  }
  if (req.url.startsWith('/hls/')) {
    const p = req.url.split('?')[0];
    if (p === '/hls/master.m3u8') { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end(MASTER); }
    if (p === '/hls/key.bin') { res.writeHead(200); return res.end(HLS_KEY); }
    if (p.endsWith('index.m3u8')) { if (p.includes('360')) hlsHits360++; res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end(MEDIA); }
    const m = /seg(\d+)\.ts$/.exec(p);
    if (m) { res.writeHead(200, { 'Content-Type': 'video/mp2t' }); return setTimeout(() => res.end(hlsEnc[+m[1]]), 30); }
  }
  conns++; peakConns = Math.max(peakConns, conns);
  res.on('close', () => conns--);
  if (req.url.startsWith('/redirect')) { res.writeHead(302, { Location: '/range/movie.mp4' }); return res.end(); }
  if (req.url.startsWith('/cd')) { res.writeHead(200, { 'Content-Length': 5, 'Content-Disposition': "attachment; filename*=UTF-8''%E0%B9%84%E0%B8%9F%E0%B8%A5%E0%B9%8C.txt" }); return res.end('hello'); }
  if (req.url.startsWith('/norange')) { res.writeHead(200, { 'Content-Length': SIZE, 'Content-Type': 'application/zip' }); return streamSlice(res, data); }
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  if (!m) { res.writeHead(200, { 'Content-Length': SIZE, 'Accept-Ranges': 'bytes' }); return streamSlice(res, data); }
  const start = +m[1], end = m[2] ? Math.min(+m[2], SIZE - 1) : SIZE - 1;
  res.writeHead(206, { 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${SIZE}`, 'Accept-Ranges': 'bytes' });
  streamSlice(res, data.subarray(start, end + 1));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TDL = 'http://127.0.0.1:9796';
const api = async (p, opts = {}) => { const r = await fetch(TDL + '/api/' + p, { method: opts.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: opts.body && JSON.stringify(opts.body) }); return r.json(); };
const get = async (id) => (await api('downloads')).find((d) => d.id === id);
async function waitFor(id, pred, ms = 60000) { const t = Date.now(); for (;;) { const d = await get(id); if (pred(d)) return d; if (Date.now() - t > ms) throw new Error('timeout: ' + JSON.stringify(d && { status: d.status, err: d.error, dl: d.downloaded })); await sleep(200); } }

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tdl-'));
  await new Promise((r) => files.listen(9797, '127.0.0.1', r));
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, SAIFAH_PORT: '9796', SAIFAH_DATA: path.join(tmp, 'data') }, stdio: 'inherit' });
  await sleep(800);
  await api('settings', { method: 'POST', body: { downloadDir: path.join(tmp, 'dl'), connections: 8 } });
  let fail = 0;
  const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) fail++; };

  // 1. segmented download through a redirect, with pause/resume midway
  const [a] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/redirect' } });
  let d = await waitFor(a.id, (x) => x.downloaded > SIZE * 0.3);
  check('multi-connection', d.resumable && d.segments.length >= 8 && peakConns >= 6, `segments=${d.segments.length} peakConns=${peakConns}`);
  await api(`downloads/${a.id}/pause`, { method: 'POST' });
  d = await waitFor(a.id, (x) => x.status === 'paused');
  const atPause = d.downloaded;
  await sleep(700);
  await api(`downloads/${a.id}/resume`, { method: 'POST' });
  const t0 = Date.now();
  d = await waitFor(a.id, (x) => x.status === 'completed' || x.status === 'error');
  check('pause/resume completes', d.status === 'completed', `${d.error || ''} paused at ${(atPause / SIZE * 100).toFixed(0)}%`);
  check('file name from final URL', d.filename === 'movie.mp4' && d.category === 'วิดีโอ', d.savePath);
  check('sha256 matches (segmented)', hash(fs.readFileSync(d.savePath)) === expected);
  console.log(`      rest downloaded in ${((Date.now() - t0) / 1000).toFixed(1)}s (one connection alone would need ~${((SIZE - atPause) / PER_CONN).toFixed(1)}s)`);

  // 2. server without range support -> single stream
  const [b] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/norange/archive.zip' } });
  d = await waitFor(b.id, (x) => x.status === 'completed' || x.status === 'error', 30000);
  check('no-range download', d.status === 'completed' && !d.resumable && hash(fs.readFileSync(d.savePath)) === expected, d.error);

  // 3. Content-Disposition with UTF-8 filename
  const [c] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/cd/x' } });
  d = await waitFor(c.id, (x) => x.status === 'completed' || x.status === 'error');
  check('content-disposition utf-8 name', d.filename === 'ไฟล์.txt', d.filename);

  // 4. same URL again -> unique name
  const [e] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/cd/x' } });
  d = await waitFor(e.id, (x) => x.status === 'completed' || x.status === 'error');
  check('duplicate gets (1) suffix', d.filename === 'ไฟล์ (1).txt', d.filename);

  // 5. foreign web origin is rejected
  const r = await fetch(TDL + '/api/downloads', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{"url":"http://x/y"}' });
  check('foreign origin blocked', r.status === 403);

  // 6. HLS stream (master playlist, AES-128) with pause/resume
  const [h] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/hls/master.m3u8', filename: 'คลิปทดสอบ [720p]', connections: 4 } });
  d = await waitFor(h.id, (x) => x.parts && x.parts[0] >= 8);
  await api(`downloads/${h.id}/pause`, { method: 'POST' });
  await waitFor(h.id, (x) => x.status === 'paused');
  await api(`downloads/${h.id}/resume`, { method: 'POST' });
  d = await waitFor(h.id, (x) => x.status === 'completed' || x.status === 'error');
  check('hls download completes', d.status === 'completed', d.error);
  check('hls picked best quality', hlsHits360 === 0);
  check('hls name + category', /^คลิปทดสอบ \[720p\]\.(ts|mp4)$/.test(d.filename) && d.category === 'วิดีโอ', d.filename);
  check('hls decrypted bytes match', d.savePath.endsWith('.ts') ? hash(fs.readFileSync(d.savePath)) === hlsExpected : true);
  check('hls temp parts removed', !fs.existsSync(d.savePath + '.parts'));

  // 7. Embedded player with a relative source and a lazy frame.
  const [page] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/watch' } });
  d = await waitFor(page.id, x => x.status === 'completed' || x.status === 'error');
  check('lazy frame and relative media with query and referer', d.status === 'completed' && fs.readFileSync(d.savePath, 'utf8') === 'media', d.error);

  // 8. An extensionless media endpoint only supports full requests.
  const [whole] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/media/asset/?id=1&part=2' } });
  d = await waitFor(whole.id, x => x.status === 'completed' || x.status === 'error');
  check('416 full download preserves query and bytes', d.status === 'completed' && !d.resumable && fs.readFileSync(d.savePath, 'utf8') === 'whole', d.error);
  check('extension from media type', d.filename === 'asset.mp4', d.filename);
  const [denied] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/private/' } });
  d = await waitFor(denied.id, x => x.status === 'completed' || x.status === 'error');
  check('403 stops without fallback', d.status === 'error' && /403/.test(d.error) && deniedHits === 1);

  // 9. Packed FirePlayer iframe API + .txt (text/plain) HLS playlist + .html segments
  const [fp] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/fp-watch' } });
  d = await waitFor(fp.id, x => x.status === 'completed' || x.status === 'error');
  check('packed FirePlayer + text/plain HLS', d.status === 'completed' && /^Mock Clip\.(ts|mp4)$/.test(d.filename), d.error || d.filename);
  if (d.savePath.endsWith('.ts')) check('FirePlayer HLS bytes match', fs.readFileSync(d.savePath, 'utf8') === 'tsbytes');

  // 10. Direct .txt HLS playlist detected via probe() without breaking normal .txt files
  const [txtHls] = await api('downloads', { method: 'POST', body: { url: 'http://127.0.0.1:9797/direct/playlist.txt' } });
  d = await waitFor(txtHls.id, x => x.status === 'completed' || x.status === 'error');
  check('direct .txt HLS detected by probe', d.status === 'completed' && /^playlist\.(ts|mp4)$/.test(d.filename) && !d.filename.includes('.txt.'), d.error || d.filename);

  // 11. state persisted to disk
  await sleep(1200); // state is written 0.5 s after the last change
  const st = JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'state.json'), 'utf8'));
  check('state.json saved', st.downloads.length === 10, `count=${st.downloads.length}`);

  srv.kill(); files.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fail ? `\n${fail} test(s) failed` : '\nall tests passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
