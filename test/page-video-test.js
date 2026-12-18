'use strict';
const assert = require('node:assert/strict');
const { pageVideo } = require('../src/page-video');
(async () => {
  const page = 'https://example.test/jav/demo';
  const html = '__NUXT_DATA__ apiBase:"https://api.example.test/api"';
  const found = await pageVideo(page, html, async (url, options) => {
    assert.equal(url, 'https://api.example.test/api/javs/demo/video');
    assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => ({ stream_url: 'https://media.example.test/demo.m3u8?token=test', embed_url: 'https://player.example.test/demo' }) };
  });
  assert.equal(found.url, 'https://media.example.test/demo.m3u8?token=test');
  assert.equal(found.referer, 'https://player.example.test/demo');
  assert.deepEqual(found.encodedDomainMarkers, []);
  const marked = await pageVideo(page, html, async () => ({ ok: true, json: async () => ({ stream_url: 'https://media.example.test/demo.m3u8', encoded_domain_markers: ['efp2', '', null, 3] }) }));
  assert.deepEqual(marked.encodedDomainMarkers, ['efp2']);
  await assert.rejects(pageVideo(page, html, async () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(pageVideo(page, html, async () => ({ ok: true, json: async () => ({ stream_url: 'javascript:alert(1)' }) })), /ไม่ส่งลิงก์/);
  assert.equal(await pageVideo(page, html.replace('api.example.test', 'unrelated.test'), () => { throw Error('must not fetch'); }), null);
  // Exercise the actual embedded-page entry point without downloading any media.
  const original = global.fetch;
  const calls = [];
  try {
    global.fetch = async url => {
      calls.push(url);
      if (url === page) return { ok: true, url: page, text: async () => `<title>Test title</title>${html}` };
      if (url === 'https://api.example.test/api/javs/demo/video') return { ok: true, json: async () => ({ stream_url: 'https://media.example.test/demo.mp4' }) };
      throw Error('unexpected fetch');
    };
    const result = await require('../src/embed').resolveEmbedded(page);
    assert.equal(result.url, 'https://media.example.test/demo.mp4');
    assert.equal(result.title, 'Test title');
    assert.equal(calls.length, 2);
  } finally { global.fetch = original; }
  console.log('PASS video API, referer, HTTP errors, invalid media, host isolation, resolver integration');
})().catch(e => { console.error(e); process.exitCode = 1; });
