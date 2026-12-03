// SaiFah DL: floating "ดาวน์โหลดวิดีโอนี้" panel above every video on the page.
(() => {
  if (window.__tdlLoaded) return;
  window.__tdlLoaded = true;

  let media = [];
  let blocked = false;
  let enabled = true;
  const panels = new Map(); // video -> { host, root, dismissed }

  const CSS = `
    :host { all: initial; }
    .wrap { position: fixed; z-index: 2147483647; font: 13px "Segoe UI", "Leelawadee UI", Tahoma, sans-serif; color: #1c2430; }
    .bar { display: flex; align-items: stretch; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,.35); opacity: .93; transition: opacity .15s; }
    .bar:hover { opacity: 1; }
    .main { display: flex; align-items: center; gap: 6px; border: 0; margin: 0; padding: 6px 12px 6px 9px; background: linear-gradient(#17b3a4, #0e8c80); color: #fff; font: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; }
    .main:hover { background: linear-gradient(#1cc4b4, #0f9488); }
    .main svg { width: 16px; height: 16px; }
    .x { border: 0; margin: 0; width: 26px; background: #0b6f66; color: #d7f5f1; cursor: pointer; font: 15px/1 sans-serif; }
    .x:hover { background: #dc2626; color: #fff; }
    .menu { position: absolute; top: calc(100% + 4px); right: 0; min-width: 320px; max-width: min(560px, 90vw); max-height: 60vh; overflow: auto; background: #fff; border: 1px solid #d5dbe1; border-radius: 8px; box-shadow: 0 8px 28px rgba(0,0,0,.3); padding: 4px 0; }
    .menu[hidden] { display: none; }
    .item { display: block; width: 100%; text-align: left; border: 0; background: none; padding: 7px 14px; font: inherit; color: inherit; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .item:hover { background: #e6f4f1; }
    .item b { color: #0f9488; font-weight: 600; }
    .all { font-weight: 600; border-bottom: 1px solid #e3e7ec; margin-bottom: 2px; }
    .note { padding: 8px 14px; color: #6b7684; white-space: normal; }
    .msg { position: absolute; top: calc(100% + 4px); right: 0; background: #1c2430; color: #fff; padding: 6px 10px; border-radius: 6px; white-space: nowrap; }
    .msg.err { background: #dc2626; }
  `;
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-5-5l5 5 5-5"/><path d="M5 20h14" stroke="#fde68a"/></svg>';

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const title = () => (document.title || location.hostname).replace(/^\(\d+\)\s*/, '').slice(0, 70);

  function itemsFor(video) {
    const list = media.slice();
    const src = video.currentSrc || video.src;
    if (src && /^https?:/i.test(src) && !list.some((m) => m.url === src)) {
      const fmt = ((src.split('?')[0].match(/\.(\w{2,4})$/) || [, 'mp4'])[1]).toUpperCase();
      list.unshift({ key: src, url: src, kind: /\.m3u8/i.test(src) ? 'hls' : 'file', format: fmt, quality: video.videoHeight ? video.videoHeight + 'p' : '' });
    }
    // best quality first; audio-only last
    return list.sort((a, b) => (a.audio ? 1 : 0) - (b.audio ? 1 : 0) || (b.height || b.size || 0) - (a.height || a.size || 0));
  }

  function renderMenu(p) {
    const items = itemsFor(p.video);
    const t = esc(title());
    let html = '';
    if (!items.length && !blocked) scanPageForMedia();
    if (!items.length || blocked) {
      // No direct file (or a site like YouTube): ask the app (yt-dlp) for the qualities of this page.
      const info = pageInfo[location.href];
      if (!info) { loadInfo(p); html = '<div class="note">⏳ กำลังดึงรายการความละเอียด…</div>'; }
      else if (info.loading) html = '<div class="note">⏳ กำลังดึงรายการความละเอียด…</div>';
      else if (info.error === 'offline') html = '<div class="note">เปิดโปรแกรม SaiFah DL ก่อน แล้วกดปุ่มนี้อีกครั้ง</div>';
      else if (info.error || !info.items.length) html = blocked ? `<div class="note">${esc(info.error || 'ไม่พบวิดีโอในหน้านี้')}</div>` : hasPlayed(p.video) ? '<div class="note">🔒 เว็บนี้ป้องกันวิดีโอไว้ (เข้ารหัสหรือซ่อนไฟล์) SaiFah DL จึงดาวน์โหลดวิดีโอนี้ไม่ได้</div>' : '<div class="note">▶ กดเล่นวิดีโอก่อนสักครู่ รายการความละเอียดจะขึ้นที่นี่เอง</div>';
      else {
        const list = info.items;
        const name = esc((info.title || title()).slice(0, 70));
        list.forEach((m, i) => {
          html += `<button class="item" data-i="${i}">${i + 1}. ${name}, ${esc(m.audio ? 'ไฟล์เสียง ' + m.format : m.format + ' file')}, <b>${esc(m.quality)}</b>${m.size ? ' · ' + fmtSize(m.size) : ''}</button>`;
        });
        p.menu.innerHTML = html;
        p.menu._items = list;
        return;
      }
      if (!items.length) { p.menu.innerHTML = html; p.menu._items = []; return; }
      html = '';
    }
    {
      if (items.length > 1) html += '<button class="item all" data-i="all">ดาวน์โหลดทั้งหมด</button>';
      items.forEach((m, i) => {
        const kind = m.audio ? 'ไฟล์เสียง ' + m.format : m.format + ' file';
        html += `<button class="item" data-i="${i}" title="${esc(m.url)}">${i + 1}. ${t}, ${esc(kind)}${m.quality ? ', <b>' + esc(m.quality) + '</b>' : ''}</button>`;
      });
    }
    p.menu.innerHTML = html;
    p.menu._items = items;
  }

  // Look for video links written in the page itself (player settings, <source> tags), so
  // the menu can list a video before it has been played.
  const MEDIA_URL = /https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4|webm|m4v|mov)(?:\?[^\s"'<>\\]*)?(?=[\s"'<>\\]|$)/gi;
  let lastPageScan = 0;
  function scanPageForMedia() {
    if (Date.now() - lastPageScan < 3000) return;
    lastPageScan = Date.now();
    const found = new Set();
    const add = (u) => { try { const x = new URL(u, location.href); if (/^https?:$/.test(x.protocol)) found.add(x.href); } catch {} };
    for (const el of document.querySelectorAll('video[src], source[src], video source[src]')) add(el.getAttribute('src'));
    for (const v of document.querySelectorAll('video')) if (/^https?:/i.test(v.currentSrc || '')) add(v.currentSrc);
    let html = '';
    try { html = document.documentElement.innerHTML.slice(0, 3e6); } catch {}
    html = html.replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
    for (const m of html.matchAll(MEDIA_URL)) { add(m[0]); if (found.size > 40) break; }
    if (found.size) chrome.runtime.sendMessage({ type: 'tdl-candidates', urls: [...found] }, () => void chrome.runtime.lastError);
  }

  // The video has really been playing for a while (so its file should have been seen by now).
  const PLAYED_ENOUGH = 8; // seconds
  function hasPlayed(video) {
    let t = 0;
    try { for (let i = 0; i < video.played.length; i++) t += video.played.end(i) - video.played.start(i); } catch {}
    return t >= PLAYED_ENOUGH;
  }

  const pageInfo = {};
  function fmtSize(n) { return n >= 1 << 30 ? (n / (1 << 30)).toFixed(1) + ' GB' : (n / (1 << 20)).toFixed(1) + ' MB'; }
  function loadInfo(p) {
    const url = location.href;
    pageInfo[url] = { loading: true };
    chrome.runtime.sendMessage({ type: 'tdl-info', url }, (res) => {
      if (chrome.runtime.lastError || !res) pageInfo[url] = { error: 'ติดต่อส่วนขยายไม่ได้ ลองรีเฟรชหน้าเว็บ' };
      else if (!res.ok) { pageInfo[url] = { error: res.error }; if (res.error === 'offline') setTimeout(() => delete pageInfo[url], 100); }
      else pageInfo[url] = { items: res.items || [], title: res.title };
      if (!p.menu.hidden) renderMenu(p);
    });
  }

  function flash(p, text, isErr) {
    const old = p.root.querySelector('.msg'); if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'msg' + (isErr ? ' err' : '');
    el.textContent = text;
    p.wrap.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function download(p, items) {
    p.menu.hidden = true;
    chrome.runtime.sendMessage({ type: 'tdl-download', items }, (res) => {
      if (chrome.runtime.lastError || !res) return flash(p, 'ติดต่อส่วนขยายไม่ได้ ลองรีเฟรชหน้าเว็บ', true);
      if (res.ok) flash(p, `✓ ส่งไป SaiFah DL แล้ว (${items.length} ไฟล์)`);
      else flash(p, res.error === 'offline' ? 'เปิดโปรแกรม SaiFah DL ก่อน แล้วลองอีกครั้ง' : 'ผิดพลาด: ' + res.error, true);
    });
  }

  function createPanel(video) {
    const host = document.createElement('tdl-video-panel');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS}</style><div class="wrap"><div class="bar"><button class="main" title="ดาวน์โหลดด้วย SaiFah DL">${ICON}<span>ดาวน์โหลดวิดีโอนี้</span></button><button class="x" title="ซ่อน">×</button></div><div class="menu" hidden></div></div>`;
    const p = { video, host, root, wrap: root.querySelector('.wrap'), menu: root.querySelector('.menu'), dismissed: false };
    root.querySelector('.main').addEventListener('click', (e) => {
      e.stopPropagation(); e.preventDefault();
      if (p.menu.hidden) { renderMenu(p); p.menu.hidden = false; } else p.menu.hidden = true;
    });
    root.querySelector('.x').addEventListener('click', (e) => { e.stopPropagation(); p.dismissed = true; host.remove(); });
    p.menu.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = e.target.closest('[data-i]'); if (!b) return;
      const items = p.menu._items;
      download(p, b.dataset.i === 'all' ? items : [items[Number(b.dataset.i)]]);
    });
    document.addEventListener('click', (e) => { if (!e.composedPath().includes(host)) p.menu.hidden = true; }, true);
    // keep the page's own click/keyboard handlers from reacting to the panel
    for (const ev of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick']) host.addEventListener(ev, (e) => e.stopPropagation());
    // once the video has played long enough, refresh an open menu so it can say the site is protected
    const onTime = () => { if (hasPlayed(video)) { video.removeEventListener('timeupdate', onTime); if (!p.menu.hidden) renderMenu(p); } };
    video.addEventListener('timeupdate', onTime);
    panels.set(video, p);
    return p;
  }

  function place(p) {
    const r = p.video.getBoundingClientRect();
    const visible = enabled && !p.dismissed && r.width >= 240 && r.height >= 120 && r.bottom > 40 && r.top < innerHeight - 20 && r.right > 0 && r.left < innerWidth
      && getComputedStyle(p.video).visibility !== 'hidden' && !(document.fullscreenElement && !document.fullscreenElement.contains(p.video));
    if (!visible) { if (p.host.isConnected) p.host.remove(); return; }
    const parent = document.fullscreenElement || document.documentElement;
    if (p.host.parentNode !== parent) parent.appendChild(p.host);
    const w = p.wrap.offsetWidth || 190;
    const top = r.top >= 40 ? r.top - 34 : Math.max(4, r.top + 8);
    const left = Math.min(innerWidth - w - 8, Math.max(4, r.right - w - 8));
    p.wrap.style.top = top + 'px';
    p.wrap.style.left = left + 'px';
  }

  function scan() {
    for (const v of document.querySelectorAll('video')) if (!panels.has(v)) createPanel(v);
    for (const [v, p] of panels) {
      if (!v.isConnected) { p.host.remove(); panels.delete(v); continue; }
      place(p);
    }
  }

  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; for (const p of panels.values()) place(p); }); };
  addEventListener('scroll', schedule, true);
  addEventListener('resize', schedule);
  document.addEventListener('fullscreenchange', schedule);
  setInterval(scan, 700);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type !== 'tdl-media') return;
    media = msg.items || []; blocked = !!msg.blocked;
    for (const p of panels.values()) if (!p.menu.hidden) renderMenu(p);
  });
  chrome.runtime.sendMessage({ type: 'tdl-get' }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    media = res.items || []; blocked = !!res.blocked; enabled = res.enabled !== false;
  });
  chrome.storage.onChanged.addListener((c) => { if (c.videoPanel) { enabled = c.videoPanel.newValue !== false; scan(); } });
  scan();
  setTimeout(scanPageForMedia, 2000);
})();
