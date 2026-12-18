'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Manager } = require('../src/engine');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-engine-'));
  const m = new Manager({ dataDir: dir, settings: { downloadDir: dir } });
  const info = m.add({ url: 'https://example.test/jav/demo', startPaused: true });
  const d = m.downloads.get(info.id);
  const original = global.fetch, calls = [];
  global.fetch = async url => {
    calls.push(url);
    if (url === 'https://example.test/jav/demo') return { ok: true, url, text: async () => '__NUXT_DATA__ apiBase:"https://api.example.test/api"' };
    if (url === 'https://api.example.test/api/javs/demo/video') return { ok: true, json: async () => ({ stream_url: 'https://cdn.test/m.m3u8', encoded_domain_markers: ['efp2'] }) };
    if (url === 'https://cdn.test/m.m3u8') return new Response('#EXTM3U\n#EXTINF:1,\nhttps://efp2.gzcornG.test/a.ts?token=ABC\n#EXT-X-ENDLIST\n');
    if (url === 'https://cdn0.example.test/a.ts?token=ABC') return new Response('synthetic segment');
    throw new Error('Unexpected synthetic request');
  };
  try {
    d.status = 'downloading';
    await d.startPage();
    assert.deepEqual(d.toJSON().encodedDomainMarkers, ['efp2']);
    assert.equal(fs.readFileSync(d.savePath, 'utf8'), 'synthetic segment');
    assert(calls.includes('https://cdn0.example.test/a.ts?token=ABC'));
    // A previously saved job still has encoded segments, but no markers.
    delete d.encodedDomainMarkers;
    d.hls.done = []; d.hls.bytes = 0;
    d.status = 'downloading';
    await d.startHls();
    assert.deepEqual(d.toJSON().encodedDomainMarkers, ['efp2']);
    assert.equal(calls.filter(u => u === 'https://api.example.test/api/javs/demo/video').length, 2);
    console.log('PASS page-to-HLS address decoding, bytes, persistence, old-job metadata refresh');
  } finally {
    global.fetch = original;
    clearTimeout(m.persistTimer);
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
