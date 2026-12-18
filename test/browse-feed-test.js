'use strict';
const assert = require('node:assert/strict');
const { readBrowse } = require('../src/browse-feed');
(async () => {
  const u = new URL('https://example.test/browse?tab=jav&jav_category=example&page=2');
  const html = `__NUXT_DATA__ apiBase:"https://api.example.test/api"`;
  const result = await readBrowse(u, html, async address => {
    const api = new URL(address);
    assert.equal(api.searchParams.get('category'), 'example');
    assert.equal(api.searchParams.get('page'), '2');
    return { ok: true, json: async () => ({ last_page: 3, data: [{ slug: 'demo', title: 'Test', cover_image_url: 'https://example.test/a.jpg' }, { slug: 'unsafe', thumbnail_url: 'javascript:alert(1)' }] }) };
  });
  assert.equal(result.items[0].url, 'https://example.test/jav/demo');
  assert.equal(result.items[1].thumb, '');
  const titleCases = [
    [{ name_th: ' ชื่อเรื่องตัวอย่าง ', title: ' DEMO-001 ' }, 'ชื่อเรื่องตัวอย่าง DEMO-001'],
    [{ name_th: 'ชื่อเดียวกัน', title: 'ชื่อเดียวกัน' }, 'ชื่อเดียวกัน'],
    [{ name_th: 'ชื่อไทย', title: '' }, 'ชื่อไทย'],
    [{ name_th: ' ', title: 'DEMO-002' }, 'DEMO-002'],
    [{ name_th: null, title: null }, 'fallback'],
    [{ name_th: {}, title: 123 }, 'fallback'],
  ];
  const titles = await readBrowse(u, html, async () => ({ ok: true, json: async () => ({ data: titleCases.map(([fields]) => ({ slug: 'fallback', ...fields })) }) }));
  assert.deepEqual(titles.items.map(item => item.title), titleCases.map(([, expected]) => expected));
  assert.equal(new URL(result.pager.next).searchParams.get('jav_category'), 'example');
  assert.equal(new URL(result.pager.prev).searchParams.get('page'), '1');
  assert.equal(await readBrowse(new URL('https://other.test/browse?tab=jav'), html, () => { throw Error('unexpected request'); }), null);
  await assert.rejects(readBrowse(u, html, async () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(readBrowse(u, html, async () => ({ ok: true, json: async () => ({}) })), /รูปแบบ/);
  console.log('PASS listing, filters, pagination, host isolation, unsafe image, HTTP and schema errors');
})().catch(e => { console.error(e); process.exitCode = 1; });
