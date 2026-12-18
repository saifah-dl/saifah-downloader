'use strict';

function displayTitle(item) {
  const text = value => typeof value === 'string' ? value.trim() : '';
  const name = text(item.name_th), title = text(item.title);
  return name && title && name !== title ? `${name} ${title}` : name || title || text(item.slug);
}

// The browse page renders its cards client-side. Use its public listing API.
async function readBrowse(u, html, request = fetch) {
  if (u.pathname !== '/browse' || u.searchParams.get('tab') !== 'jav') return null;
  // Only use an API declared by this site's Nuxt configuration.
  if (!html.includes('__NUXT_DATA__')) return null;
  const match = /\bapiBase\s*:\s*["'](https:\/\/[^"']+)["']/.exec(html);
  if (!match) return null;
  let base; try { base = new URL(match[1]); } catch { return null; }
  if (base.username || base.password || base.port || base.pathname !== '/api' || base.search || base.hash) return null;
  if (base.hostname !== u.hostname && base.hostname !== 'api.' + u.hostname) return null;
  const api = new URL(base.href + '/javs');
  const page = Math.max(1, Number.parseInt(u.searchParams.get('page'), 10) || 1);
  api.searchParams.set('page', String(page));
  api.searchParams.set('per_page', '24');
  const fields = { jav_category: 'category', jav_actress: 'actress', jav_studio: 'studio', jav_series: 'series', jav_content: 'content', jav_period: 'period', search: 'search', genre_include: 'genre_include', theme_include: 'tag_include', rating_min: 'rating_min', year_from: 'year_from', year_to: 'year_to' };
  for (const [from, to] of Object.entries(fields)) if (u.searchParams.get(from)) api.searchParams.set(to, u.searchParams.get(from));
  const res = await request(api.href, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`โหลดรายการไม่ได้ (HTTP ${res.status})`);
  const data = await res.json();
  if (!Array.isArray(data.data)) throw new Error('รูปแบบข้อมูลรายการเปลี่ยนไป กรุณาอัปเดตแอป');
  const last = Math.max(page, Number(data.last_page) || page);
  const link = n => { const v = new URL(u); v.searchParams.set('page', String(n)); return v.href; };
  const safeImage = v => { try { const x = new URL(v); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
  return { page: u.href, title: 'รายการวิดีโอ', via: 'public-api', items: data.data.filter(v => v && typeof v.slug === 'string' && v.slug).slice(0, 120).map(v => ({ url: `${u.origin}/jav/${encodeURIComponent(v.slug)}`, title: displayTitle(v), thumb: safeImage(v.cover_image_url || v.thumbnail_url), duration: '' })), pager: { page, last, next: page < last ? link(page + 1) : '', prev: page > 1 ? link(page - 1) : '' } };
}
module.exports = { readBrowse };
