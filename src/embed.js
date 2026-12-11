'use strict';
// Finds the real video stream on a page whose player sits inside one or more <iframe>s
// (common on sites yt-dlp doesn't know). Follows frames a few levels deep and returns
// the first .m3u8/.mp4 address, with the frame that plays it as the Referer.
const { isAd } = require('./adblock');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAX_DEPTH = 3;

async function get(url, referer, json) {
  let lastErr;
  for (let i = 0; i < 3; i++) { // some players reset the first TLS connection
    if (i) await new Promise((ok) => setTimeout(ok, 800 * i));
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, ...(referer ? { Referer: referer } : {}) }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return { url: r.url || url, body: json ? await r.json() : await r.text() };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

const unescape = (s) => s.replace(/\\\//g, '/').replace(/&amp;/g, '&');
const titleOf = (html) => {
  const m = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) || html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return m ? m[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim().split(/\s+[|–-]\s+/)[0].trim() : ''; // drop the "- Site name" tail
};

// Players that load the stream address from a JSON file instead of writing it in the page.
const PLAYERS = [
  { // player.hlsbroadcast.com/view?s=ID → codeview.hlsbroadcast.com/ID.json { r2_url }
    test: /hlsbroadcast\.com\/view\?s=([A-Za-z0-9_-]+)/i,
    async resolve(m, frameUrl) {
      const { body } = await get(`https://codeview.hlsbroadcast.com/${m[1]}.json`, frameUrl, true);
      return body && body.r2_url;
    },
  },
];

async function findStream(pageUrl, referer = '', depth = 0, seen = new Set()) {
  if (depth > MAX_DEPTH || seen.has(pageUrl) || seen.size > 12) return null;
  seen.add(pageUrl);
  for (const p of PLAYERS) {
    const m = pageUrl.match(p.test);
    if (m) { const s = await p.resolve(m, pageUrl).catch(() => null); if (s) return { url: s, referer: pageUrl }; }
  }
  const { url, body: html } = await get(pageUrl, referer);
  // 1) a stream written straight into the page
  for (const m of html.matchAll(/https?:\\?\/\\?\/[^"'\s<>()]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>()]*)?(?=["'\s<>()]|$)/gi)) {
    const s = unescape(m[0]);
    if (!isAd(s) && !/\/(ads?|preroll|vast)\//i.test(s)) return { url: s, referer: url };
  }
  // 2) players inside frames
  for (const m of html.matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    let src; try { src = new URL(unescape(m[1]), url).href; } catch { continue; }
    if (!/^https?:/i.test(src) || isAd(src)) continue;
    const found = await findStream(src, url, depth + 1, seen).catch(() => null);
    if (found) return found;
  }
  return null;
}

// → { url, referer, title } or null
async function resolveEmbedded(pageUrl) {
  const top = await get(pageUrl, '').catch(() => null);
  if (!top) return null;
  const found = await findStream(pageUrl).catch(() => null);
  return found ? { ...found, title: titleOf(top.body) } : null;
}

module.exports = { resolveEmbedded };
