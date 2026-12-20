const assert = require('node:assert/strict');
const { readPager } = require('../src/feed');
for (const current of [1, 305, 306]) {
 const html = `<span class="pages">Page ${current} of 306</span>` + [10,20,30,302,303,304,305,306].map(n => `<a href="/page/${n}/">${n}</a>`).join('') + (current < 306 ? `<a rel="next" href="/page/${current+1}/">Next</a>` : '');
 const p = readPager(html, `https://example.test/page/${current}/`);
 assert.equal(p.last,306); assert.equal(p.page,current);
 assert.equal(p.next,current<306 ? `https://example.test/page/${current+1}/` : '');
}
const jump = '<a href="/page/30/">30</a>';
assert.equal(readPager('<span class="pages">Page 1 of 306</span>'+jump,'https://example.test/').last,306);
assert.equal(readPager(jump+'<a class="last" href="/page/306/">Last</a>','https://example.test/').last,306);
assert.equal(readPager(jump,'https://example.test/').last,0);
assert.equal(readPager('<span class="pages">Page 1 of 1,306</span>','https://example.test/').last,1306);
console.log('pagination regression tests passed');

for (const total of [1000, 10000, 1000000]) {
 const p = readPager(`<span class="pages">Page 999 of ${total}</span><a href="/page/1000/">1000</a>`, 'https://example.test/page/999/');
 assert.equal(p.last,total); assert.equal(p.next,'https://example.test/page/1000/');
}
assert.equal(readPager('<link rel="last" href="?page=5000">','https://example.test/').last,5000);
console.log('large and unknown totals passed');

