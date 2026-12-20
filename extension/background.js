// SaiFah DL browser extension: hands downloads and page videos over to the local SaiFah DL app.
const APP = 'http://127.0.0.1:9615';
const DEFAULTS = { intercept: true, minSizeKB: 0, skipExts: 'html htm json xml txt', videoPanel: true };

async function settings() { return { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) }; }

async function cookieHeader(url) {
  try { return (await chrome.cookies.getAll({ url })).map((c) => `${c.name}=${c.value}`).join('; '); } catch { return ''; }
}

async function sendToApp({ url, referer, filename, kind, quality }) {
  const body = { url, referer: referer || '', cookie: await cookieHeader(url), userAgent: navigator.userAgent, focus: true };
  if (filename) body.filename = filename;
  if (kind) body.kind = kind;
  if (quality) body.quality = quality;
  const res = await fetch(`${APP}/api/downloads`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
}

async function appRunning() {
  try { const r = await fetch(`${APP}/api/ping`, { signal: AbortSignal.timeout(800) }); return r.ok; } catch { return false; }
}

// ---------------- self-update ----------------
// The app updates the files in this folder; when the app reports a newer version than
// the one loaded, reload the extension so the new files take effect.
function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
let lastVersionCheck = 0;
async function checkAppVersion() {
  if (Date.now() - lastVersionCheck < 10 * 60000) return;
  lastVersionCheck = Date.now();
  try {
    const j = await (await fetch(`${APP}/api/ping`, { signal: AbortSignal.timeout(1500) })).json();
    if (j.version && newer(j.version, chrome.runtime.getManifest().version)) chrome.runtime.reload();
  } catch {}
}
chrome.runtime.onStartup.addListener(checkAppVersion);
checkAppVersion();

// ---------------- context menu ----------------
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'tdl-link', title: 'ดาวน์โหลดด้วย SaiFah DL', contexts: ['link'] });
    chrome.contextMenus.create({ id: 'tdl-media', title: 'ดาวน์โหลดไฟล์นี้ด้วย SaiFah DL', contexts: ['image', 'video', 'audio'] });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const url = info.menuItemId === 'tdl-link' ? info.linkUrl : info.srcUrl;
  if (!url || !/^https?:/i.test(url)) return;
  try { await sendToApp({ url, referer: info.pageUrl || tab?.url }); } catch { notifyOffline(); }
});

function notifyOffline() {
  chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
  chrome.action.setBadgeText({ text: 'off' });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000);
}

// ---------------- intercept normal browser downloads ----------------
chrome.downloads.onCreated.addListener(async (item) => {
  const s = await settings();
  if (!s.intercept) return;
  const url = item.finalUrl || item.url;
  if (!/^https?:/i.test(url)) return; // blob:, data: stay in the browser
  const ext = (item.filename || url.split('?')[0]).split('.').pop().toLowerCase();
  if (s.skipExts.split(/\s+/).includes(ext)) return;
  if (s.minSizeKB > 0 && item.totalBytes > 0 && item.totalBytes < s.minSizeKB * 1024) return;
  if (!(await appRunning())) return;
  try {
    await sendToApp({ url, referer: item.referrer });
    await chrome.downloads.cancel(item.id);
    await chrome.downloads.erase({ id: item.id });
  } catch { /* keep the browser download */ }
});

// ---------------- video sniffer ----------------
// Watches network responses per tab and keeps a list of video/audio files and HLS streams.
// Kept in session storage so the list survives the service worker going to sleep.
const MEDIA_EXT = /\.(mp4|m4v|webm|mkv|mov|flv|avi|wmv|3gp|mp3|m4a|ogg|opus|wav|flac)$/i;
const FRAGMENT = /\.(ts|m4s|aac|vtt|webvtt|key)$/i;
const UNSUPPORTED_HOSTS = /(^|\.)(googlevideo\.com|youtube\.com|nflxvideo\.net|netflix\.com)$/i;

// Ads (pre-roll videos, banners) are never listed. Same lists as src/adblock.js in the app.
const AD_HOSTS = ["doubleclick.net","googlesyndication.com","googleadservices.com","adservice.google.com","google-analytics.com","googletagmanager.com","googletagservices.com","adnxs.com","adsrvr.org","amazon-adsystem.com","criteo.com","criteo.net","taboola.com","outbrain.com","pubmatic.com","rubiconproject.com","openx.net","casalemedia.com","smartadserver.com","adform.net","yieldmo.com","moatads.com","scorecardresearch.com","facebook.net","exoclick.com","exosrv.com","exdynsrv.com","trafficjunky.com","trafficjunky.net","trafficstars.com","tsyndicate.com","juicyads.com","popads.net","popcash.net","propellerads.com","adsterra.com","adsterratech.com","hilltopads.net","clickadu.com","adcash.com","ero-advertising.com","plugrush.com","trafficfactory.biz","realsrv.com","magsrv.com","adspyglass.com","a-ads.com","adskeeper.com","mgid.com","revcontent.com","bidvertiser.com","zeropark.com","onclickads.net","onclkds.com","admaven.com","ad-maven.com","richpush.co","pushground.com","twinred.com","tubecorporate.com","crakrevenue.com","awempire.com","livejasmin.com","stripchat.com","chaturbate.com","bongacams.com","stripcash.com","adtng.com","syndication.exosrv.com"];
const AD_PATH = new RegExp(String.raw`(^|[\/_.-])(ads?|adv|advert|adverts|advertis\w*|banners?|sponsor\w*|promo|promos|affiliates?|popunder|popup|interstitial|preroll|pre-roll|vast|vpaid|adserver|adframe|adimg|ad[-_]?banner|ad[-_]?slot|tracking|pixel|beacon|1x1|casino|bet\d*|gamble)([\/_.?=-]|$)`, 'i');
function isAd(u) {
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (AD_HOSTS.some((d) => host === d || host.endsWith('.' + d))) return true;
  let p = u.pathname; try { p = decodeURIComponent(p); } catch {}
  return AD_PATH.test(p);
}

const tabMedia = new Map(); // tabId -> { items: [], skip: Set(url) , blocked: bool }
let loaded = false;
async function ensureLoaded() {
  if (loaded) return; loaded = true;
  try {
    const { media } = await chrome.storage.session.get('media');
    for (const [id, v] of Object.entries(media || {})) tabMedia.set(Number(id), { items: v.items, skip: new Set(v.skip), blocked: v.blocked });
  } catch {}
}
let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const media = {};
    for (const [id, v] of tabMedia) media[id] = { items: v.items, skip: [...v.skip], blocked: v.blocked };
    chrome.storage.session.set({ media }).catch(() => {});
  }, 300);
}
function tabEntry(tabId) {
  if (!tabMedia.has(tabId)) tabMedia.set(tabId, { items: [], skip: new Set(), blocked: false });
  return tabMedia.get(tabId);
}

function publish(tabId) {
  const e = tabMedia.get(tabId);
  const n = e ? e.items.length : 0;
  chrome.action.setBadgeBackgroundColor({ color: '#0f9488', tabId }).catch(() => {});
  chrome.action.setBadgeText({ text: n ? String(n) : '', tabId }).catch(() => {});
  chrome.tabs.sendMessage(tabId, { type: 'tdl-media', items: e ? e.items : [], blocked: e ? e.blocked : false }).catch(() => {});
  save();
}

function addItem(tabId, item) {
  const e = tabEntry(tabId);
  if (e.skip.has(item.url) || e.items.some((x) => x.key === item.key)) return;
  e.items.push(item);
  if (e.items.length > 30) e.items.shift();
  publish(tabId);
}

function fmtSize(n) { return n >= 1 << 30 ? (n / (1 << 30)).toFixed(1) + ' GB' : n >= 1 << 20 ? (n / (1 << 20)).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB'; }

function attrs(s) { const o = {}; for (const m of s.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) o[m[1]] = m[2].replace(/^"|"$/g, ''); return o; }

async function inspectPlaylist(tabId, url, referer = '') {
  const e = tabEntry(tabId);
  if (e.skip.has(url)) return;
  e.skip.add(url); // never inspect the same playlist twice
  let text;
  try { text = await (await fetch(url, { credentials: 'include' })).text(); } catch { return; }
  if (!text.trimStart().startsWith('#EXTM3U')) return;
  if (/#EXT-X-STREAM-INF/.test(text)) {
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    const variants = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
      const a = attrs(lines[i].slice(18));
      let j = i + 1; while (j < lines.length && (!lines[j] || lines[j].startsWith('#'))) j++;
      if (j >= lines.length) continue;
      const vurl = new URL(lines[j], url).href;
      e.skip.add(vurl);
      const h = a.RESOLUTION ? Number(a.RESOLUTION.split('x')[1]) : 0;
      variants.push({ url: vurl, height: h, bw: Number(a.BANDWIDTH) || 0 });
    }
    // drop media playlists of this master that were already listed on their own
    e.items = e.items.filter((x) => !e.skip.has(x.url) || x.master);
    const seen = new Set();
    variants.sort((a, b) => b.height - a.height || b.bw - a.bw);
    for (const v of variants) {
      const label = v.height ? `${v.height}p${v.height >= 720 ? ' HD' : ''}` : `${Math.round(v.bw / 1000)} kbps`;
      if (seen.has(label)) continue; seen.add(label);
      e.items.push({ key: v.url, url: v.url, kind: 'hls', format: 'MP4', quality: label, height: v.height, master: true, ...(referer ? { referer } : {}) });
    }
    publish(tabId);
  } else {
    const live = !/#EXT-X-ENDLIST/.test(text) && !/#EXT-X-PLAYLIST-TYPE:VOD/.test(text);
    if (/METHOD=(SAMPLE-AES|ISO-23001)/.test(text)) return; // DRM-protected
    const dur = [...text.matchAll(/#EXTINF:([\d.]+)/g)].reduce((a, m) => a + Number(m[1]), 0);
    addItem(tabId, { key: url, url, kind: 'hls', format: 'MP4', quality: live ? 'ถ่ายทอดสด' : (dur ? `${Math.floor(dur / 60)}:${String(Math.round(dur % 60)).padStart(2, '0')} นาที` : 'สตรีม'), live, ...(referer ? { referer } : {}) });
  }
}

chrome.webRequest.onHeadersReceived.addListener((d) => {
  if (d.tabId < 0 || d.statusCode >= 400 || !/^https?:/.test(d.url)) return;
  const h = {};
  for (const x of d.responseHeaders || []) h[x.name.toLowerCase()] = x.value || '';
  const ct = h['content-type'].split(';')[0].trim().toLowerCase();
  let u; try { u = new URL(d.url); } catch { return; }
  const p = u.pathname.toLowerCase();
  if (FRAGMENT.test(p) || ct === 'video/mp2t' || ct === 'video/iso.segment') return;
  if (isAd(u)) return; // ad videos / banners

  if (UNSUPPORTED_HOSTS.test(u.hostname) && (ct.startsWith('video/') || ct.startsWith('audio/') || /videoplayback/.test(p))) {
    ensureLoaded().then(() => { const e = tabEntry(d.tabId); if (!e.blocked) { e.blocked = true; publish(d.tabId); } });
    return;
  }

  const isHls = /mpegurl/.test(ct) || p.endsWith('.m3u8');
  const maybeHls = !isHls && ct === 'text/plain' && d.type === 'xmlhttprequest' && (p.endsWith('.txt') || !/\.[a-z0-9]{1,6}$/i.test(p));
  const isFile = !isHls && !maybeHls && (ct.startsWith('video/') || ct.startsWith('audio/') || (MEDIA_EXT.test(p) && !ct.startsWith('text/')));
  if (!isHls && !maybeHls && !isFile) return;

  const ref = d.documentUrl || d.initiator || '';
  ensureLoaded().then(() => {
    if (isHls || maybeHls) return inspectPlaylist(d.tabId, d.url, ref);
    let size = Number(h['content-length']) || 0;
    const m = /\/(\d+)\s*$/.exec(h['content-range'] || '');
    if (m) size = Number(m[1]);
    if (size && size < 200 * 1024) return; // thumbnails, ad pings, sound effects
    const key = d.url.replace(/([?&])(range|bytes|rn|rbuf|start|end)=[^&]*/gi, '$1').replace(/[?&]+$/, '');
    const ext = (MEDIA_EXT.exec(p) || [, (ct.split('/')[1] || 'mp4').replace('x-', '')])[1].toUpperCase();
    addItem(d.tabId, { key, url: d.url, kind: 'file', format: ext, quality: size ? fmtSize(size) : '', size, audio: ct.startsWith('audio/'), ...(ref ? { referer: ref } : {}) });
  });
}, { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other', 'object', 'sub_frame'] }, ['responseHeaders']);

// new page in the tab -> forget its old videos
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' && info.url) { ensureLoaded().then(() => { tabMedia.delete(tabId); publish(tabId); }); }
});
chrome.tabs.onRemoved.addListener((tabId) => { tabMedia.delete(tabId); save(); });

function cleanTitle(t) { return (t || 'video').replace(/^\(\d+\)\s*/, '').replace(/\s*[-|–]\s*[^-|–]{1,30}$/, '').trim().slice(0, 120) || 'video'; }

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = msg.tabId ?? sender.tab?.id;
  if (msg.type === 'tdl-get') {
    checkAppVersion();
    ensureLoaded().then(async () => {
      const e = tabMedia.get(tabId);
      reply({ items: e ? e.items : [], blocked: e ? e.blocked : false, enabled: (await settings()).videoPanel });
    });
    return true;
  }
  if (msg.type === 'tdl-candidates') {
    // video links found in the page's HTML: check them like sniffed network responses
    ensureLoaded().then(async () => {
      const e = tabEntry(tabId);
      for (const url of (msg.urls || []).slice(0, 40)) {
        let u; try { u = new URL(url); } catch { continue; }
        if (UNSUPPORTED_HOSTS.test(u.hostname) || isAd(u) || e.skip.has(url)) continue;
        if (/\.m3u8$/i.test(u.pathname)) { await inspectPlaylist(tabId, url); continue; }
        e.skip.add(url);
        let size = 0, ct = '';
        try {
          const r = await fetch(url, { method: 'HEAD', credentials: 'include', signal: AbortSignal.timeout(5000) });
          if (!r.ok) continue;
          size = Number(r.headers.get('content-length')) || 0; ct = (r.headers.get('content-type') || '').toLowerCase();
        } catch { continue; }
        if (ct.startsWith('text/') || (size && size < 200 * 1024)) continue; // not a real video (thumbnail, ad, error page)
        const ext = (MEDIA_EXT.exec(u.pathname.toLowerCase()) || [, 'mp4'])[1].toUpperCase();
        addItem(tabId, { key: url, url, kind: 'file', format: ext, quality: size ? fmtSize(size) : '', size });
      }
      reply({ ok: true });
    });
    return true;
  }
  if (msg.type === 'tdl-info') {
    fetch(`${APP}/api/video-info?url=${encodeURIComponent(msg.url)}`)
      .then(async (r) => { const j = await r.json(); reply(r.ok ? { ok: true, ...j } : { ok: false, error: j.error }); })
      .catch(() => reply({ ok: false, error: 'offline' }));
    return true;
  }
  if (msg.type === 'tdl-download') {
    (async () => {
      const tab = sender.tab || (await chrome.tabs.get(tabId));
      const senderFrame = sender.tab && sender.url && /^https?:/i.test(sender.url) ? sender.url : '';
      const items = msg.items;
      try {
        for (const it of items) {
          const referer = senderFrame || it.referer || tab.url;
          if (it.kind === 'ytdlp') { await sendToApp({ url: it.url, referer, kind: 'ytdlp', quality: it.audio ? 'audio' : String(it.height || '') }); continue; }
          let name = cleanTitle(tab.title);
          if (it.kind === 'hls') { if (it.master) name += ` [${it.quality}]`; } // engine adds .mp4/.ts
          else { if (items.length > 1 && it.quality) name += ` [${it.quality}]`; name += '.' + it.format.toLowerCase(); }
          await sendToApp({ url: it.url, referer, filename: name.replace(/[\\/:*?"<>|]+/g, '_'), kind: it.kind });
        }
        reply({ ok: true });
      } catch (e) {
        reply({ ok: false, error: (await appRunning()) ? e.message : 'offline' });
      }
    })();
    return true;
  }
});
