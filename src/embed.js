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

// POST {} to a player's API (some players hand out the stream host this way)
async function post(url, frameUrl) {
  let lastErr;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((ok) => setTimeout(ok, 800 * i));
    try {
      const o = new URL(frameUrl).origin;
      const r = await fetch(url, { method: 'POST', body: '{}', headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Referer: o + '/', Origin: o }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

// Players configured by a script that sets window.PLAYER_MASTER_URL (the stream) or, when that is
// empty, window.PLAYER_PROXY_SELECTION_URL (an API that answers a POST with { masterUrl }).
async function fromPlayerConfig(text, frameUrl) {
  const val = (k) => { const m = text.match(new RegExp('PLAYER_' + k + '\\s*=\\s*["\']([^"\']*)["\']')); return m ? unescape(m[1]) : ''; };
  const master = val('MASTER_URL');
  if (/^https?:\/\//i.test(master)) return master;
  const api = val('PROXY_SELECTION_URL');
  if (!/^https?:\/\//i.test(api)) return null;
  const j = await post(api, frameUrl);
  return j && typeof j.masterUrl === 'string' && /^https?:\/\//i.test(j.masterUrl) ? j.masterUrl : null;
}

const unescape = (s) => s.replace(/\\\//g, '/').replace(/&amp;/g, '&');

// Safely decode Dean Edwards packer blocks without eval/Function.
function* unpackPackers(html) {
  const re = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\((['"])((?:\\.|(?!\1)[^\\])*)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])((?:\\.|(?!\5)[^\\])*)\5\.split\(\s*['"]\|['"]\s*\)/g;
  for (const m of html.matchAll(re)) {
    const a = Number(m[3]);
    let c = Number(m[4]);
    if (a < 2 || a > 62 || c > 100000) continue;
    const words = m[6].replace(/\\([\\'"])/g, '$1').split('|');
    const enc = (n) => (n < a ? '' : enc(Math.floor(n / a))) + ((n %= a) > 35 ? String.fromCharCode(n + 29) : n.toString(36));
    const dict = new Map();
    while (c--) dict.set(enc(c), words[c] || enc(c));
    const payload = m[2].replace(/\\([\\'"])/g, '$1');
    yield payload.replace(/\b[0-9a-zA-Z]+\b/g, (w) => dict.get(w) ?? w);
  }
}

// Generic FirePlayer-style iframe: FirePlayer("<id>", ...) -> POST /player/index.php?data=<id>&do=getVideo
async function fromFirePlayer(html, frameUrl, referer) {
  let id = '';
  for (const text of [html, ...unpackPackers(html)]) {
    const m = text.match(/\bFirePlayer\s*\(\s*["']([A-Za-z0-9_-]{8,128})["']/);
    if (m) { id = m[1]; break; }
  }
  if (!id) return null;
  const u = new URL(frameUrl);
  const api = new URL(`/player/index.php?data=${encodeURIComponent(id)}&do=getVideo`, u.origin).href;
  const body = new URLSearchParams({ hash: id, r: referer || u.origin + '/' }).toString();
  let lastErr;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((ok) => setTimeout(ok, 800 * i));
    try {
      const r = await fetch(api, {
        method: 'POST',
        body,
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: frameUrl,
          Origin: u.origin,
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      for (const raw of [j?.videoSource, j?.securedLink]) {
        if (typeof raw !== 'string' || !raw) continue;
        let su;
        try { su = new URL(raw, frameUrl); } catch { continue; }
        if (!/^https?:$/.test(su.protocol) || su.username || su.password || isAd(su.href)) continue;
        return { url: su.href, referer: frameUrl, ...(j.hls ? { kind: 'hls' } : {}) };
      }
      return null;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
const titleOf = (html) => {
  const m = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) || html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return m ? m[1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim().split(/\s+[|–-]\s+/)[0].trim() : ''; // drop the "- Site name" tail
};

// Players that load the stream address from a JSON file instead of writing it in the page.
const PLAYERS = [
  { // player.<host>/view?s=ID → codeview.<host>/ID.json { r2_url }
    test: /^https:\/\/player\.([a-z0-9.-]+)\/view\?s=([A-Za-z0-9_-]+)/i,
    async resolve(m, frameUrl) {
      const { body } = await get(`https://codeview.${m[1]}/${m[2]}.json`, frameUrl, true);
      return body && body.r2_url;
    },
  },
];

function* playerSources(html, base, tags) {
  for (const [tag] of html.matchAll(tags)) {
    const attrs = new Map();
    for (const m of tag.matchAll(/\s+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]);
    }
    for (const key of ['data-src', 'data-lazy-src', 'src']) {
      const raw = attrs.get(key)?.trim();
      if (!raw || raw.startsWith('#')) continue;
      let u;
      try { u = new URL(unescape(raw), base); } catch { continue; }
      if (!/^https?:$/.test(u.protocol) || u.username || u.password || isAd(u.href) || /\/(ads?|preroll|vast)\//i.test(u.pathname)) continue;
      u.hash = '';
      yield u;
    }
  }
}

async function findStream(pageUrl, referer = '', depth = 0, seen = new Set(), cached) {
  if (depth > MAX_DEPTH || seen.has(pageUrl) || seen.size > 12) return null;
  seen.add(pageUrl);
  for (const p of PLAYERS) {
    const m = pageUrl.match(p.test);
    if (m) { const s = await p.resolve(m, pageUrl).catch(() => null); if (s) return { url: s, referer: pageUrl }; }
  }
  const { url, body: html } = cached || await get(pageUrl, referer);
  // Resolve relative media against the final document URL after redirects.
  for (const media of playerSources(html, url, /<(?:video|source)\b[^>]*>/gi)) {
    if (/\.(?:mp4|m3u8)$/i.test(media.pathname)) return { url: media.href, referer: url };
  }
  // 1) a stream written straight into the page
  for (const m of html.matchAll(/https?:\\?\/\\?\/[^"'\s<>()]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>()]*)?(?=["'\s<>()]|$)/gi)) {
    const s = unescape(m[0]);
    if (!isAd(s) && !/\/(ads?|preroll|vast)\//i.test(s)) return { url: s, referer: url };
  }
  // 1b) a player whose stream comes from its config (inline, or a config script of the frame)
  if (/PLAYER_(MASTER_URL|PROXY_SELECTION_URL)/.test(html)) {
    const s = await fromPlayerConfig(html, url).catch(() => null);
    if (s) return { url: s, referer: url };
  }
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']*config[^"']*)["']/gi)) {
    let src; try { src = new URL(unescape(m[1]), url).href; } catch { continue; }
    if (isAd(src)) continue;
    const cfg = await get(src, url).catch(() => null);
    if (!cfg || !/PLAYER_(MASTER_URL|PROXY_SELECTION_URL)/.test(cfg.body)) continue;
    const s = await fromPlayerConfig(cfg.body, url).catch(() => null);
    if (s) return { url: s, referer: url };
  }
  // 1c) FirePlayer-style packed/inline embed calling /player/index.php?data=...&do=getVideo
  const fp = await fromFirePlayer(html, url, referer).catch(() => null);
  if (fp) return fp;
  // 2) players inside frames
  for (const frame of playerSources(html, url, /<iframe\b[^>]*>/gi)) {
    const found = await findStream(frame.href, url, depth + 1, seen).catch(() => null);
    if (found) return found;
  }
  return null;
}

// → { url, referer, title } or null
async function resolveEmbedded(pageUrl) {
  const top = await get(pageUrl, '').catch(() => null);
  if (!top) return null;
  const apiVideo = await require('./page-video').pageVideo(top.url, top.body);
  if (apiVideo) return { ...apiVideo, title: titleOf(top.body) };
  const found = await findStream(pageUrl, '', 0, new Set(), top).catch(() => null);
  return found ? { ...found, title: titleOf(top.body) } : null;
}

module.exports = { resolveEmbedded };
