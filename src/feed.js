'use strict';
// "เว็บวิดีโอ": read a video website's listing page (home, newest, channel, category …)
// and return its clips as cards: link, title, thumbnail, duration — newest first as the site lists them.
// Uses yt-dlp for sites it knows (YouTube channels, playlists …) and an HTML reader for the rest.

const { findTool, run, isPageSite } = require('./tools');
const { isAd } = require('./adblock');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const MAX = 120;

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function unent(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return ENT[e.toLowerCase()] ?? m;
  });
}
const clean = (s) => unent(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? unent(m[2] ?? m[3] ?? m[4] ?? '') : ''; };

// "/video/12345/some-title" -> "/video/#/*": clips of one list share a shape
function shape(u) {
  const segs = u.pathname.split('/').filter(Boolean).map((s) => (/\d/.test(s) ? '#' : s));
  if (segs.length) segs[segs.length - 1] = segs[segs.length - 1] === '#' ? '#' : '*';
  return segs.join('/') + (u.search ? '?' : '');
}

function imgOf(html) {
  for (const m of html.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    const t = m[0];
    for (const a of ['data-src', 'data-original', 'data-lazy-src', 'data-thumb', 'data-poster', 'src', 'srcset', 'data-srcset']) {
      let v = attr(t, a);
      if (!v) continue;
      if (/srcset/.test(a)) v = v.split(',').pop().trim().split(/\s+/)[0];
      if (/^data:/.test(v) || /(blank|spacer|placeholder|loading)\.(gif|png|svg)/i.test(v)) continue;
      return { src: v, alt: attr(t, 'alt') || attr(t, 'title') };
    }
  }
  const bg = /background(?:-image)?\s*:\s*url\((['"]?)([^'")]+)\1\)/i.exec(html);
  return bg ? { src: unent(bg[2]), alt: '' } : null;
}

// Find the repeated "card" links of a listing page.
function readHtml(html, pageUrl) {
  const base = new URL(pageUrl);
  const host = base.hostname.replace(/^www\./, '');
  const byUrl = new Map();
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,5000}?)<\/a>/gi)) {
    const tag = '<a ' + m[1] + '>';
    const href = attr(tag, 'href');
    if (!href || /^(#|javascript:|mailto:)/i.test(href)) continue;
    let u; try { u = new URL(href, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.replace(/^www\./, '').endsWith(host) || isAd(u.href)) continue;
    u.hash = '';
    if (u.pathname === '/' || u.href === base.href) continue;
    const inner = m[2];
    const img = imgOf(inner);
    const text = clean(inner);
    const dur = (/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/.exec(text) || [])[1] || '';
    const title = [attr(tag, 'title'), attr(tag, 'aria-label'), img && img.alt, text.replace(dur, '').trim()]
      .map((s) => clean(s)).filter((s) => s && s.length >= 2).sort((a, b) => b.length - a.length)[0] || '';
    const it = byUrl.get(u.href) || { url: u.href, title: '', thumb: '', duration: '', order: byUrl.size, shape: shape(u) };
    if (title.length > it.title.length && title.length < 300) it.title = title;
    if (!it.thumb && img) { try { const th = new URL(img.src, base).href; if (!isAd(th)) it.thumb = th; } catch {} }
    if (!it.duration && dur) it.duration = dur;
    byUrl.set(u.href, it);
  }
  // the clip list is the largest group of same-shaped links that have pictures
  const groups = new Map();
  for (const it of byUrl.values()) if (it.thumb) (groups.get(it.shape) || groups.set(it.shape, []).get(it.shape)).push(it);
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0] || [];
  return best.sort((a, b) => a.order - b.order).slice(0, MAX)
    .map(({ url, title, thumb, duration }) => ({ url, title: title || decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || url), thumb, duration }));
}

function fmtDur(s) {
  s = Math.round(Number(s) || 0); if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
}

async function readWithYtdlp(url) {
  const bin = findTool('yt-dlp');
  if (!bin) return null;
  let j;
  try { j = JSON.parse(await run(bin, ['-J', '--flat-playlist', '--playlist-end', String(MAX), '--no-warnings', '--', url], 60000)); } catch { return null; }
  const entries = (j.entries || []).filter((e) => e && (e.url || e.webpage_url));
  if (!entries.length) return null;
  return {
    title: j.title || '',
    items: entries.map((e) => {
      let link = e.webpage_url || e.url;
      if (!/^https?:/i.test(link) && e.ie_key === 'Youtube') link = 'https://www.youtube.com/watch?v=' + e.id;
      const th = e.thumbnail || (Array.isArray(e.thumbnails) && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : '')
        || (e.ie_key === 'Youtube' && e.id ? `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg` : '');
      return { url: link, title: e.title || link, thumb: th, duration: fmtDur(e.duration) };
    }).filter((e) => /^https?:/i.test(e.url) && !isAd(e.url)),
  };
}

async function feed(pageUrl) {
  let u;
  try { u = new URL(pageUrl); } catch { throw new Error('ลิงก์ไม่ถูกต้อง'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('ใส่ลิงก์ที่ขึ้นต้นด้วย http:// หรือ https://');

  // YouTube: a channel address alone lists its newest uploads
  if (/(^|\.)youtube\.com$/i.test(u.hostname) && /^\/(@[^/]+|c\/[^/]+|channel\/[^/]+|user\/[^/]+)\/?$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/?$/, '/videos');

  if (isPageSite(u.href)) {
    const y = await readWithYtdlp(u.href);
    if (y) return { page: u.href, title: y.title, via: 'yt-dlp', items: y.items };
  }

  let res;
  try { res = await fetch(u.href, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*;q=0.8', 'Accept-Language': 'th,en;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(20000) }); }
  catch { throw new Error('เปิดเว็บนี้ไม่ได้ ตรวจลิงก์หรืออินเทอร์เน็ต'); }
  if (!res.ok) throw new Error(`เปิดเว็บไม่ได้ (HTTP ${res.status})`);
  const html = (await res.text()).slice(0, 8e6);
  const page = res.url || u.href;
  const title = clean((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1]);
  let items = readHtml(html, page);
  if (items.length < 3) {
    const y = await readWithYtdlp(page);
    if (y && y.items.length > items.length) return { page, title: y.title || title, via: 'yt-dlp', items: y.items };
  }
  return { page, title, via: 'html', items };
}

module.exports = { feed, readHtml };
