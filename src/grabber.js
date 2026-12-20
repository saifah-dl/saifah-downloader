'use strict';
// "ดึงไฟล์จากเว็บ": open one web page and list every downloadable file it links to
// (videos, music, pictures, documents, archives, programs), so the user can tick
// the ones they want instead of adding links one by one.

const path = require('path');
const { CATEGORIES, categoryOf } = require('./engine');
const { isPageSite } = require('./tools');
const { isAd } = require('./adblock');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const SKIP_EXT = new Set(['ts', 'txt', 'csv']); // HLS fragments and stray text files clutter the list
const EXTRA = { m3u8: 'วิดีโอ' };
const KNOWN = new Set([...Object.values(CATEGORIES).flat(), ...Object.keys(EXTRA)].filter((e) => !SKIP_EXT.has(e)));

function extOf(u) {
  try { return path.posix.extname(decodeURIComponent(new URL(u).pathname)).slice(1).toLowerCase(); } catch { return ''; }
}

function nameOf(u) {
  try {
    const p = decodeURIComponent(new URL(u).pathname);
    return p.split('/').filter(Boolean).pop() || new URL(u).hostname;
  } catch { return u; }
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#0*38;/g, '&').replace(/&quot;/g, '"').replace(/&#x2F;/gi, '/').replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/');

// Every URL-looking value in the HTML: attributes (href, src, data-*, srcset, content) and
// absolute links written inside scripts (player settings etc.).
function collectUrls(html, base) {
  const raw = new Set();
  const text = decode(html);
  for (const m of text.matchAll(/\b(?:href|src|data-[\w-]+|content|poster|file|url)\s*=\s*(["'])(.*?)\1/gi)) raw.add(m[2]);
  for (const m of text.matchAll(/\bsrcset\s*=\s*(["'])(.*?)\1/gi)) for (const part of m[2].split(',')) raw.add(part.trim().split(/\s+/)[0]);
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>()\\]+/gi)) raw.add(m[0]);
  const out = new Set();
  for (let r of raw) {
    r = r.trim();
    if (!r || /^(javascript|mailto|tel|data|blob|#)/i.test(r)) continue;
    try { const u = new URL(r, base); if (/^https?:$/.test(u.protocol)) { u.hash = ''; out.add(u.href); } } catch {}
  }
  return out;
}

async function headInfo(url, referer) {
  try {
    const r = await fetch(url, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': UA, Referer: referer }, signal: AbortSignal.timeout(6000) });
    if (r.status === 404 || r.status === 410) return { dead: true };
    if (!r.ok) return null;
    return { size: Number(r.headers.get('content-length')) || 0, type: (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() };
  } catch { return null; }
}

// Run fn over items with at most `n` at a time.
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } }));
}

async function grab(pageUrl, { cookie } = {}) {
  let page;
  try { page = new URL(pageUrl); } catch { throw new Error('ลิงก์ไม่ถูกต้อง'); }
  if (!/^https?:$/.test(page.protocol)) throw new Error('ใส่ลิงก์ที่ขึ้นต้นด้วย http:// หรือ https://');

  const headers = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'th,en;q=0.8' };
  if (cookie) headers.Cookie = cookie;
  let res;
  try { res = await fetch(page.href, { headers, redirect: 'follow', signal: AbortSignal.timeout(20000) }); }
  catch { throw new Error('เปิดหน้าเว็บนี้ไม่ได้ ตรวจลิงก์หรืออินเทอร์เน็ต'); }
  if (require('./botwall').isBotWall(res)) throw new Error(require('./botwall').BOT_WALL_MSG);
  if (!res.ok) throw new Error(`เปิดหน้าเว็บไม่ได้ (HTTP ${res.status})`);
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const finalUrl = res.url || page.href;

  // The link itself is a file, not a page.
  if (!/html|xml|text\/plain/.test(ct)) {
    res.body?.cancel().catch(() => {});
    return { page: finalUrl, title: nameOf(finalUrl), pageSite: false, items: [{ url: finalUrl, name: nameOf(finalUrl), ext: extOf(finalUrl), category: categoryOf(nameOf(finalUrl)), size: Number(res.headers.get('content-length')) || 0 }] };
  }

  const html = (await res.text()).slice(0, 8e6);
  const title = decode((/<title[^>]*>([^<]*)<\/title>/i.exec(html) || [, ''])[1]).replace(/\s+/g, ' ').trim();
  // pictures wrapped in a link to another website are banner ads
  const offsite = new Set();
  const pageHost = new URL(finalUrl).hostname.replace(/^www\./, '');
  for (const m of decode(html).matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,3000}?)<\/a>/gi)) {
    let h; try { h = new URL(m[1], finalUrl).hostname.replace(/^www\./, ''); } catch { continue; }
    if (!h || h.endsWith(pageHost) || pageHost.endsWith(h)) continue;
    for (const s of collectUrls(m[2], finalUrl)) offsite.add(s);
  }
  const items = [];
  const seen = new Set();
  for (const u of collectUrls(html, finalUrl)) {
    const ext = extOf(u);
    if (!KNOWN.has(ext) || isAd(u) || offsite.has(u)) continue; // ads and banners are never listed
    const key = u.replace(/[?#].*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ url: u, name: nameOf(u), ext, category: EXTRA[ext] || categoryOf('x.' + ext), size: 0 });
    if (items.length >= 3000) break;
  }

  // Sizes help to tell real files from icons and thumbnails; ask the server for up to 300 of them.
  await Promise.race([
    pool(items.slice(0, 300), 12, async (it) => { const h = await headInfo(it.url, finalUrl); if (h) { if (h.dead || /text\/html/.test(h.type)) it.drop = true; else it.size = h.size; } }),
    new Promise((r) => setTimeout(r, 15000)),
  ]);
  const files = items.filter((it) => !it.drop); // missing files and links that turn out to be pages

  return { page: finalUrl, title, pageSite: isPageSite(finalUrl), items: files };
}

module.exports = { grab, collectUrls };
