'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(require('node:path').join(__dirname, '../public/app.js'), 'utf8');
const calls = [], messages = [];
let handler;
const context = vm.createContext({ URL, site: { page: 'https://example.test/browse', items: [{ url: 'https://example.test/video', title: 'Test', thumb: 'https://images.example.test/cover.webp', downloaded: true }] },
  dlFor: () => null, esc: s => s, api: async (...args) => calls.push(args), toast: s => messages.push(s),
  $: () => ({ addEventListener: (_, fn) => { handler = fn; } }) });
vm.runInContext(source.slice(source.indexOf('function cardHtml('), source.indexOf('function renderCards(')), context);
vm.runInContext(source.slice(source.indexOf("$('#siteCards').addEventListener('click'"), source.indexOf('// keep badges')), context);
(async () => {
  const card = vm.runInContext('cardHtml(site.items[0], 0)', context);
  assert(card.indexOf('data-dl=') < card.indexOf('data-cover='));
  assert(card.indexOf('data-cover=') < card.indexOf('data-open='));
  const button = { dataset: { cover: '0' }, disabled: false };
  const event = { target: { closest: selector => selector === '[data-cover]' ? button : null } };
  await handler(event);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].body.url, 'https://images.example.test/cover.webp');
  assert.equal(calls[0][1].body.referer, 'https://example.test/browse');
  assert.equal(button.disabled, false);
  context.api = async () => { throw Error('test failure'); };
  await handler(event);
  assert.equal(button.disabled, false);
  assert.equal(messages.at(-1), 'test failure');
  context.site.items[0].thumb = 'javascript:alert(1)';
  await handler(event);
  assert.equal(calls.length, 1);
  context.site.items[0].thumb = '';
  assert(!vm.runInContext('cardHtml(site.items[0], 0)', context).includes('data-cover='));
  console.log('PASS cover placement, image-only request, referer, error recovery, missing/unsafe images');
})().catch(e => { console.error(e); process.exitCode = 1; });
