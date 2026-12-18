'use strict';
// Synthetic local HLS server only (127.0.0.1). Covers: dropped playlist connections,
// dropped key connections (must not poison later segments), and a silent stalled segment.
const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Manager } = require('../src/engine');

const SEGS = 12;
const KEY = crypto.randomBytes(16);
const plain = Array.from({ length: SEGS }, () => crypto.randomBytes(60000));
const enc = plain.map((b, i) => { const iv = Buffer.alloc(16); iv.writeUInt32BE(i, 12); const c = crypto.createCipheriv('aes-128-cbc', KEY, iv); return Buffer.concat([c.update(b), c.final()]); });
const MEDIA = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-KEY:METHOD=AES-128,URI="/k.bin"\n' + enc.map((_, i) => `#EXTINF:4.0,\nseg${i}.ts`).join('\n') + '\n#EXT-X-ENDLIST\n';

async function run(scenario) {
  const hits = { playlist: 0, key: 0, seg: {} };
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    if (p === '/m.m3u8') { hits.playlist++; if (scenario === 'reset-playlist' && hits.playlist <= 6) return req.socket.destroy(); res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end(MEDIA); }
    if (p === '/k.bin') { hits.key++; if (scenario === 'reset-key' && hits.key <= 6) return req.socket.destroy(); res.writeHead(200); return res.end(KEY); }
    const m = /seg(\d+)\.ts$/.exec(p);
    if (m) {
      const i = +m[1]; hits.seg[i] = (hits.seg[i] || 0) + 1;
      if (scenario === 'stall-seg' && i === 3 && hits.seg[i] === 1) return; // accepts, never answers
      return setTimeout(() => res.end(enc[i]), 20);
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hls-reg-'));
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const m = new Manager({ dataDir: path.join(dir, 'data'), settings: { downloadDir: path.join(dir, 'dl'), connections: 4, categorize: false } });
  m.throttle.limit = 0;
  const d = m.add({ url: base + '/m.m3u8', filename: 'clip', connections: 4 });
  const t0 = Date.now();
  let cur = d;
  while (Date.now() - t0 < 90000) {
    cur = m.downloads.get(d.id);
    if (cur.status === 'completed' || cur.status === 'error') break;
    await new Promise((r) => setTimeout(r, 200));
  }
  server.close(); m.persist && m.persist();
  return { status: cur.status, error: cur.error, parts: cur.hls ? cur.hls.done.length : 0, savePath: cur.savePath };
}

(async () => {
  const cases = ['clean', 'reset-playlist', 'reset-key', 'stall-seg'];
  for (const c of cases) {
    const r = await run(c);
    assert.equal(r.status, 'completed', `hls ${c}: ${r.status} ${r.error} parts=${r.parts}`);
    assert.equal(r.parts, SEGS, `hls ${c}: parts ${r.parts}`);
    if (r.savePath.endsWith('.ts')) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(r.savePath)).digest('hex'), crypto.createHash('sha256').update(Buffer.concat(plain)).digest('hex'), `hls ${c}: bytes differ`);
    console.log('PASS hls ' + c);
  }
  console.log('\nall hls regression tests passed');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
