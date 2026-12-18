'use strict';
async function pageVideo(page, html, request = fetch) {
  const u = new URL(page);
  if (!/^\/jav\/[^/]+\/?$/.test(u.pathname) || !html.includes('__NUXT_DATA__')) return null;
  const m = /\bapiBase\s*:\s*["'](https:\/\/[^"']+)["']/.exec(html);
  if (!m) return null;
  let base; try { base = new URL(m[1]); } catch { return null; }
  if (base.username || base.password || base.port || base.pathname !== '/api' || base.search || base.hash || (base.hostname !== u.hostname && base.hostname !== 'api.' + u.hostname)) return null;
  const slug = u.pathname.split('/')[2];
  const r = await request(`${base.href}/javs/${slug}/video`, { headers: { Accept: 'application/json', Referer: u.href }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`ขอลิงก์วิดีโอไม่ได้ (HTTP ${r.status})`);
  const data = await r.json();
  const safe = value => { try { const v = new URL(value); return /^https?:$/.test(v.protocol) && !v.username && !v.password ? v.href : ''; } catch { return ''; } };
  const stream = safe(data.stream_url), frame = safe(data.embed_url);
  if (stream && /\.(mp4|m3u8)(?:\?|$)/i.test(stream)) return { url: stream, referer: frame || u.href, encodedDomainMarkers: Array.isArray(data.encoded_domain_markers) ? data.encoded_domain_markers.filter(v => typeof v === 'string' && v).slice(0, 64) : [] };
  throw new Error('เว็บยังไม่ส่งลิงก์วิดีโอที่รองรับ อาจต้องเข้าสู่ระบบหรือวิดีโอยังไม่พร้อม');
}
module.exports = { pageVideo };
