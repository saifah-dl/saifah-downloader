'use strict';
const $ = (s) => document.querySelector(s);
const state = { items: new Map(), filter: 'all', selected: new Set(), query: '', settings: null, lastClicked: null };

const STATUS = { downloading: 'กำลังดาวน์โหลด', queued: 'รอคิว', paused: 'หยุดชั่วคราว', completed: 'เสร็จแล้ว', error: 'ผิดพลาด' };
const EXT_COLORS = { 'วิดีโอ': '#7c3aed', 'เพลง': '#db2777', 'เอกสาร': '#2563eb', 'ไฟล์บีบอัด': '#d97706', 'โปรแกรม': '#059669', 'รูปภาพ': '#0891b2', 'อื่นๆ': '#64748b' };
const CAT_ICON = { 'วิดีโอ': '🎬', 'เพลง': '🎵', 'เอกสาร': '📄', 'ไฟล์บีบอัด': '🗜️', 'โปรแกรม': '⚙️', 'รูปภาพ': '🖼️', 'อื่นๆ': '📦' };

function fmtBytes(n) {
  if (n == null || n < 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0) : n) + ' ' + u[i];
}
function fmtTime(s) {
  if (s == null || s < 0) return '';
  if (s < 60) return s + ' วิ';
  if (s < 3600) return Math.floor(s / 60) + ' นาที ' + (s % 60) + ' วิ';
  return Math.floor(s / 3600) + ' ชม. ' + Math.floor((s % 3600) / 60) + ' นาที';
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800); }

async function api(path, opts = {}) {
  const res = await fetch('/api/' + path, { method: opts.method || 'GET', headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
  return data;
}

// ---------- live updates ----------
function connect() {
  const es = new EventSource('/api/events');
  es.addEventListener('list', (e) => { const list = JSON.parse(e.data); const ids = new Set(); for (const d of list) { state.items.set(d.id, d); ids.add(d.id); } for (const id of state.items.keys()) if (!ids.has(id)) state.items.delete(id); render(); });
  es.addEventListener('update', (e) => { const d = JSON.parse(e.data); const prev = state.items.get(d.id); state.items.set(d.id, d); if (prev && prev.status !== 'completed' && d.status === 'completed') toast('ดาวน์โหลดเสร็จ: ' + d.filename); if (prev && prev.status !== 'error' && d.status === 'error') toast('ผิดพลาด: ' + d.filename); render(); });
  es.addEventListener('removed', (e) => { const { id } = JSON.parse(e.data); state.items.delete(id); state.selected.delete(id); render(); });
  es.addEventListener('update-available', (e) => showUpdateBadge(JSON.parse(e.data)));
  es.onerror = () => { $('#totalSpeed').textContent = 'ขาดการเชื่อมต่อกับโปรแกรม…'; };
  // after the app restarts (e.g. updated by another window or at login), reload this page if the version changed
  es.onopen = () => { $('#totalSpeed').textContent = ''; checkPageVersion(); };
}
let pageVersion = null;
async function checkPageVersion() {
  try {
    const { version } = await api('ping');
    if (pageVersion === null) pageVersion = version;
    else if (version !== pageVersion) location.reload();
  } catch {}
}
// the window may also have been open since before an update: compare once in a while
setInterval(checkPageVersion, 60000);

// ---------- rendering ----------
function filtered() {
  const q = state.query.toLowerCase();
  return [...state.items.values()].sort((a, b) => b.createdAt - a.createdAt).filter((d) => {
    if (q && !(d.filename || '').toLowerCase().includes(q) && !d.url.toLowerCase().includes(q)) return false;
    const f = state.filter;
    if (f === 'all') return true;
    if (f === 'active') return d.status === 'downloading' || d.status === 'queued';
    if (f === 'unfinished') return d.status !== 'completed';
    if (f === 'completed') return d.status === 'completed';
    return d.category === f;
  });
}

function renderSidebar() {
  const all = [...state.items.values()];
  const count = (fn) => all.filter(fn).length;
  const groups = [
    ['all', '🗂️', 'ทั้งหมด', all.length],
    ['active', '⬇️', 'กำลังโหลด', count((d) => d.status === 'downloading' || d.status === 'queued')],
    ['unfinished', '⏸️', 'ยังไม่เสร็จ', count((d) => d.status !== 'completed')],
    ['completed', '✅', 'เสร็จแล้ว', count((d) => d.status === 'completed')],
  ];
  const cats = Object.keys(CAT_ICON).map((c) => [c, CAT_ICON[c], c, count((d) => d.category === c)]);
  const btn = ([key, icon, label, n]) => `<button class="nav ${state.filter === key ? 'active' : ''}" data-filter="${esc(key)}"><span>${icon}</span><span>${esc(label)}</span><span class="n">${n || ''}</span></button>`;
  $('#sidebar').innerHTML = `<h3>สถานะ</h3>${groups.map(btn).join('')}<h3>ประเภท</h3>${cats.map(btn).join('')}`;
}

function rowHtml(d) {
  const known = d.percent >= 0;
  const pct = known ? Math.min(100, d.percent) : 0;
  const ext = ((d.filename || '').match(/\.([a-z0-9]{1,5})$/i) || [, '?'])[1];
  const indet = d.status === 'downloading' && !known;
  const status = d.status === 'downloading' && d.activeConnections ? `${STATUS.downloading} (${d.activeConnections})` : STATUS[d.status] || d.status;
  return `<tr data-id="${d.id}" class="${state.selected.has(d.id) ? 'sel' : ''}" title="${esc(d.url)}">
    <td><div class="fname"><span class="ext" style="background:${EXT_COLORS[d.category] || '#64748b'}">${esc(ext)}</span><span>${esc(d.filename || d.url)}</span></div></td>
    <td>${d.size > 0 ? fmtBytes(d.size) : d.downloaded ? fmtBytes(d.downloaded) : '—'}</td>
    <td><div class="prog"><div class="bar ${indet ? 'indet' : ''}"><i style="width:${pct}%"></i></div><b>${known ? pct.toFixed(pct < 10 && pct > 0 ? 1 : 0) + '%' : ''}</b></div></td>
    <td>${d.status === 'downloading' ? fmtBytes(d.speed) + '/s' : ''}</td>
    <td>${fmtTime(d.eta)}</td>
    <td class="st st-${d.status}">${esc(status)}</td>
  </tr>`;
}

function renderDetail() {
  const el = $('#detail');
  const d = state.selected.size === 1 ? state.items.get([...state.selected][0]) : null;
  if (!d) { el.hidden = true; return; }
  el.hidden = false;
  const total = d.size > 0 ? d.size : 0;
  const segs = total ? d.segments.map((s) => {
    const left = (s.start / total) * 100, w = (s.downloaded / total) * 100;
    return `<i class="${d.status === 'downloading' && s.start + s.downloaded <= s.end ? 'busy' : ''}" style="left:${left}%;width:${w}%"></i>`;
  }).join('') : '';
  el.innerHTML = `<div class="grid">
      <span class="k">ลิงก์</span><span class="v" title="${esc(d.url)}">${esc(d.url)}</span>
      <span class="k">บันทึกที่</span><span class="v" title="${esc(d.savePath)}">${esc(d.savePath || '—')}</span>
      <span class="k">ดาวน์โหลดแล้ว</span><span class="v">${fmtBytes(d.downloaded)} / ${fmtBytes(d.size)}</span>
      <span class="k">ต่อดาวน์โหลดได้</span><span class="v">${d.parts ? 'ได้ (สตรีมวิดีโอ ' + d.parts[0] + '/' + d.parts[1] + ' ชิ้น)' : d.size < 0 && !d.downloaded && d.status !== 'completed' ? '—' : d.resumable ? 'ได้ (แบ่ง ' + d.segments.length + ' ส่วน)' : 'ไม่ได้ (เซิร์ฟเวอร์ไม่รองรับ)'}</span>
    </div>
    ${total && !d.parts ? `<div class="segs">${segs}</div><div class="seglabel">แต่ละแถบคือส่วนที่โหลดพร้อมกัน · ใช้ ${d.activeConnections}/${d.connections} การเชื่อมต่อ</div>` : ''}
    ${d.error ? `<div class="err">${esc(d.error)}</div>` : ''}`;
}

let raf = 0;
function render() { if (!raf) raf = requestAnimationFrame(doRender); }
function doRender() {
  raf = 0;
  const list = filtered();
  $('#rows').innerHTML = list.map(rowHtml).join('');
  $('#empty').style.display = state.items.size ? 'none' : '';
  renderSidebar();
  renderDetail();
  const active = [...state.items.values()].filter((d) => d.status === 'downloading');
  const speed = active.reduce((a, d) => a + d.speed, 0);
  $('#totalSpeed').innerHTML = active.length ? `กำลังโหลด ${active.length} ไฟล์<br><b>${fmtBytes(speed)}/s</b>` : '';
  updateButtons();
}

function selectedItems() { return [...state.selected].map((id) => state.items.get(id)).filter(Boolean); }
function updateButtons() {
  const sel = selectedItems();
  $('#btnResume').disabled = !sel.some((d) => d.status === 'paused' || d.status === 'error');
  $('#btnPause').disabled = !sel.some((d) => d.status === 'downloading' || d.status === 'queued');
  $('#btnDelete').disabled = !sel.length;
}

// ---------- interactions ----------
$('#sidebar').addEventListener('click', (e) => { const b = e.target.closest('[data-filter]'); if (b) { state.filter = b.dataset.filter; render(); } });
$('#search').addEventListener('input', (e) => { state.query = e.target.value; render(); });

$('#rows').addEventListener('click', (e) => {
  const tr = e.target.closest('tr'); if (!tr) return;
  const id = tr.dataset.id;
  if (e.ctrlKey) state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
  else if (e.shiftKey && state.lastClicked) {
    const ids = filtered().map((d) => d.id); const a = ids.indexOf(state.lastClicked), b = ids.indexOf(id);
    state.selected = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
  } else state.selected = new Set([id]);
  state.lastClicked = id;
  render();
});
$('#rows').addEventListener('dblclick', (e) => {
  const tr = e.target.closest('tr'); if (!tr) return;
  const d = state.items.get(tr.dataset.id);
  if (d.status === 'completed') api(`downloads/${d.id}/open`, { method: 'POST' });
  else if (d.status === 'paused' || d.status === 'error') api(`downloads/${d.id}/resume`, { method: 'POST' });
  else api(`downloads/${d.id}/folder`, { method: 'POST' });
});
$('.table-wrap').addEventListener('click', (e) => { if (!e.target.closest('tr') && e.target.closest('.table-wrap')) { state.selected.clear(); render(); } });

const each = (action, pred) => Promise.all(selectedItems().filter(pred).map((d) => api(`downloads/${d.id}/${action}`, { method: 'POST' }))).catch((e) => toast(e.message));
$('#btnResume').onclick = () => each('resume', (d) => d.status === 'paused' || d.status === 'error');
$('#btnPause').onclick = () => each('pause', (d) => d.status === 'downloading' || d.status === 'queued');
$('#btnPauseAll').onclick = () => api('downloads/all/pause', { method: 'POST' });
$('#btnResumeAll').onclick = () => api('downloads/all/resume', { method: 'POST' });
$('#btnClear').onclick = () => api('downloads/all/clear-completed', { method: 'POST' });
$('#btnFolder').onclick = () => {
  const d = selectedItems()[0];
  if (d) api(`downloads/${d.id}/folder`, { method: 'POST' }); else api('open-dir', { method: 'POST' });
};

// delete
$('#btnDelete').onclick = () => {
  const sel = selectedItems(); if (!sel.length) return;
  $('#delText').textContent = sel.length === 1 ? `ลบ “${sel[0].filename || sel[0].url}” ออกจากรายการ?` : `ลบ ${sel.length} รายการออกจากรายการ?`;
  $('#delFile').checked = false;
  $('#dlgDelete').showModal();
};
$('#delOk').onclick = async (e) => {
  e.preventDefault();
  const file = $('#delFile').checked ? '1' : '0';
  const ids = [...state.selected];
  $('#dlgDelete').close();
  await Promise.all(ids.map((id) => api(`downloads/${id}?file=${file}`, { method: 'DELETE' }).catch(() => {})));
  state.selected.clear(); render();
};

// add dialog
for (let i = 1; i <= 32; i *= 2) $('#addConn').insertAdjacentHTML('beforeend', `<option value="${i}">${i}</option>`);
function extractUrls(text) { return [...new Set((String(text).match(/https?:\/\/[^\s"'<>]+/g) || []))]; }
function openAdd(prefill) {
  $('#addUrls').value = prefill || '';
  $('#addName').value = '';
  $('#addErr').textContent = '';
  $('#addLater').checked = false;
  $('#addQuality').value = '';
  $('#addConn').value = String(state.settings?.connections || 8);
  if (![...$('#addConn').options].some((o) => o.value === $('#addConn').value)) $('#addConn').insertAdjacentHTML('beforeend', `<option>${state.settings.connections}</option>`), $('#addConn').value = String(state.settings.connections);
  $('#dlgAdd').showModal();
  $('#addUrls').focus();
}
$('#btnAdd').onclick = () => openAdd();
$('#addPaste').onclick = async () => { try { const t = await navigator.clipboard.readText(); const u = extractUrls(t); $('#addUrls').value = (u.length ? u.join('\n') : t); } catch { toast('อ่านคลิปบอร์ดไม่ได้ ลองกด Ctrl+V ในช่องแทน'); } };
$('#formAdd').addEventListener('submit', async (e) => {
  e.preventDefault();
  const urls = extractUrls($('#addUrls').value);
  if (!urls.length) { $('#addErr').textContent = 'ไม่พบลิงก์ที่ขึ้นต้นด้วย http:// หรือ https://'; return; }
  try {
    await api('downloads', { method: 'POST', body: { urls, filename: urls.length === 1 ? $('#addName').value.trim() : '', connections: Number($('#addConn').value), quality: $('#addQuality').value, startPaused: $('#addLater').checked } });
    $('#dlgAdd').close();
    state.filter = 'all';
  } catch (err) { $('#addErr').textContent = err.message; }
});
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

// settings
$('#btnSettings').onclick = async () => {
  state.settings = await api('settings');
  const s = state.settings;
  $('#setDir').value = s.downloadDir; $('#setCat').checked = s.categorize; $('#setConn').value = s.connections; $('#setMax').value = s.maxConcurrent; $('#setLimit').value = s.speedLimitKB;
  $('#dlgSettings').showModal();
  refreshTools();
  refreshVersion(false);
};
async function refreshTools() {
  const el = $('#toolStatus');
  el.textContent = 'กำลังตรวจสอบ…';
  try {
    const t = await api('tools');
    el.innerHTML = (t.ytdlp ? `<span class="ok">✓ yt-dlp ${t.ytdlpVersion}</span>` : '<span class="bad">✗ ยังไม่มี yt-dlp</span>') + ' · '
      + (t.ffmpeg ? '<span class="ok">✓ ffmpeg</span>' : '<span class="bad">✗ ยังไม่มี ffmpeg (ได้แค่ 360p)</span>');
  } catch (e) { el.textContent = e.message; }
}
$('#toolUpdate').onclick = async () => {
  $('#toolUpdate').disabled = true; $('#toolStatus').textContent = 'กำลังอัปเดต…';
  try { toast((await api('tools/update', { method: 'POST' })).message); } catch (e) { toast(e.message); }
  $('#toolUpdate').disabled = false; refreshTools();
};
document.querySelectorAll('[data-ext]').forEach((b) => b.onclick = () => api('open-extension', { method: 'POST', body: { browser: b.dataset.ext === 'chrome' ? 'chrome' : 'edge' } }));
$('#setBrowse').onclick = async () => { const { path } = await api('pick-folder', { method: 'POST' }); if (path) $('#setDir').value = path; };
$('#formSettings').addEventListener('submit', async (e) => {
  e.preventDefault();
  state.settings = await api('settings', { method: 'POST', body: { downloadDir: $('#setDir').value, categorize: $('#setCat').checked, connections: $('#setConn').value, maxConcurrent: $('#setMax').value, speedLimitKB: $('#setLimit').value } });
  $('#dlgSettings').close(); toast('บันทึกการตั้งค่าแล้ว');
});

// keyboard, paste & drag-drop
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.target.matches('input, textarea')) return;
  if (e.key === 'Delete') $('#btnDelete').click();
  else if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); openAdd(); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'a') { e.preventDefault(); state.selected = new Set(filtered().map((d) => d.id)); render(); }
  else if (e.key === 'Enter' && state.selected.size === 1) $('#rows tr.sel')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
});
document.addEventListener('paste', (e) => {
  if (document.querySelector('dialog[open]') || e.target.matches('input, textarea')) return;
  const urls = extractUrls(e.clipboardData.getData('text'));
  if (urls.length) openAdd(urls.join('\n'));
});
const drop = $('#drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('dragover'); });
drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
drop.addEventListener('drop', (e) => {
  e.preventDefault(); drop.classList.remove('dragover');
  const urls = extractUrls(e.dataTransfer.getData('text/uri-list') + '\n' + e.dataTransfer.getData('text'));
  if (urls.length) openAdd(urls.join('\n'));
});

// ---------- updates ----------
let updateInfo = null;
function showUpdateBadge(info) {
  updateInfo = info;
  $('#btnUpdate').hidden = !(info && info.available);
  if (info && info.available) $('#btnUpdate').title = `มีเวอร์ชันใหม่ ${info.latest}`;
}
async function refreshVersion(force) {
  const el = $('#verStatus');
  el.textContent = force ? 'กำลังตรวจสอบ…' : '';
  try {
    const u = await api('update' + (force ? '?force=1' : ''));
    showUpdateBadge(u);
    if (!u.configured) el.textContent = `เวอร์ชัน ${u.current} (ยังไม่ได้ตั้งแหล่งอัปเดต)`;
    else if (u.available) el.innerHTML = `เวอร์ชัน ${u.current} · <span class="ok">มีเวอร์ชันใหม่ ${u.latest}</span>`;
    else el.textContent = `เวอร์ชัน ${u.current} · เป็นเวอร์ชันล่าสุดแล้ว`;
    return u;
  } catch (e) { el.textContent = e.message; }
}
function openUpdate(u) {
  $('#updTitle').textContent = `มีเวอร์ชันใหม่ ${u.latest}`;
  $('#updSub').textContent = `ตอนนี้ใช้เวอร์ชัน ${u.current} · โปรแกรมจะรีสตาร์ตเองหลังอัปเดต รายการที่กำลังโหลดจะโหลดต่อให้`;
  $('#updNotes').textContent = u.notes || '';
  $('#updLink').href = u.url || '#';
  $('#updErr').textContent = '';
  $('#updGo').disabled = false; $('#updGo').textContent = 'อัปเดตตอนนี้';
  $('#dlgUpdate').showModal();
}
$('#btnUpdate').onclick = () => updateInfo && openUpdate(updateInfo);
$('#verCheck').onclick = async () => {
  const u = await refreshVersion(true);
  if (u && u.available) { $('#dlgSettings').close(); openUpdate(u); } else if (u && u.configured) toast('ใช้เวอร์ชันล่าสุดอยู่แล้ว');
};
$('#formUpdate').addEventListener('submit', async (e) => {
  e.preventDefault();
  const go = $('#updGo');
  go.disabled = true; go.textContent = 'กำลังดาวน์โหลด…';
  try {
    const r = await api('update/install', { method: 'POST' });
    go.textContent = 'กำลังรีสตาร์ต…';
    // wait for the new version to answer, then reload the page
    for (let i = 0; i < 60; i++) {
      await new Promise((ok) => setTimeout(ok, 1000));
      try { const p = await api('ping'); if (p.version === r.version) { location.reload(); return; } } catch {}
    }
    $('#updErr').textContent = 'โปรแกรมยังไม่กลับมา ลองปิดแล้วเปิดใหม่';
  } catch (err) { $('#updErr').textContent = err.message; go.disabled = false; go.textContent = 'ลองอีกครั้ง'; }
});

api('settings').then((s) => { state.settings = s; });
api('update').then(showUpdateBadge).catch(() => {});
connect();

// ---------- grab files from a web page ----------
const grab = { items: [], cat: 'all', checked: new Set(), page: '' };
const SMALL = 50 * 1024;
function grabVisible() {
  const q = $('#grabFilter').value.trim().toLowerCase();
  const hideSmall = $('#grabHideSmall').checked;
  return grab.items.filter((it) => (grab.cat === 'all' || it.category === grab.cat)
    && (!q || it.name.toLowerCase().includes(q) || it.url.toLowerCase().includes(q))
    && !(hideSmall && it.size > 0 && it.size < SMALL));
}
function renderGrab() {
  const hideSmall = $('#grabHideSmall').checked;
  const base = grab.items.filter((it) => !(hideSmall && it.size > 0 && it.size < SMALL));
  const counts = {};
  for (const it of base) counts[it.category] = (counts[it.category] || 0) + 1;
  const chip = (key, label, n) => `<button type="button" class="chip${grab.cat === key ? ' on' : ''}" data-cat="${esc(key)}">${label} <b>${n}</b></button>`;
  $('#grabCats').innerHTML = chip('all', 'ทั้งหมด', base.length)
    + Object.keys(EXT_COLORS).filter((c) => counts[c]).map((c) => chip(c, `${CAT_ICON[c]} ${c}`, counts[c])).join('');
  const vis = grabVisible();
  $('#grabList').innerHTML = vis.length ? vis.map((it) => {
    const i = grab.items.indexOf(it);
    return `<label class="grab-item" title="${esc(it.url)}"><input type="checkbox" data-i="${i}"${grab.checked.has(i) ? ' checked' : ''}>
      <span class="ext" style="background:${EXT_COLORS[it.category] || '#64748b'}">${esc(it.ext || '?')}</span>
      <span class="gname">${esc(it.name)}</span><span class="gsize">${it.size > 0 ? fmtBytes(it.size) : ''}</span></label>`;
  }).join('') : '<p class="hint" style="padding:14px">ไม่มีไฟล์ในหมวดนี้</p>';
  $('#grabAll').checked = vis.length > 0 && vis.every((it) => grab.checked.has(grab.items.indexOf(it)));
  const n = grab.checked.size;
  $('#grabDownload').disabled = !n;
  $('#grabDownload').textContent = n ? `ดาวน์โหลดที่เลือก (${n})` : 'ดาวน์โหลดที่เลือก';
}
function openGrab(prefill) {
  $('#grabErr').textContent = '';
  if (prefill) $('#grabUrl').value = prefill;
  api('settings').then((s) => { state.settings = s; renderSites(); }).catch(() => {});
  renderSites();
  $('#dlgGrab').showModal();
  $('#grabUrl').focus(); $('#grabUrl').select();
}
$('#btnGrab').onclick = async () => {
  let pre = '';
  try { pre = extractUrls(await navigator.clipboard.readText())[0] || ''; } catch {}
  openGrab(pre && !$('#grabUrl').value ? pre : '');
};
$('#formGrab').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = extractUrls($('#grabUrl').value)[0];
  if (!url) { $('#grabErr').textContent = 'ใส่ลิงก์ที่ขึ้นต้นด้วย http:// หรือ https://'; return; }
  const go = $('#grabGo');
  go.disabled = true; go.textContent = 'กำลังค้นหา…'; $('#grabErr').textContent = '';
  try {
    const r = await api('grab', { method: 'POST', body: { url } });
    grab.items = r.items; grab.page = r.page; grab.title = r.title; grab.cat = 'all'; grab.checked = new Set();
    $('#grabFilter').value = '';
    $('#grabVideo').hidden = !r.pageSite;
    $('#grabResult').hidden = false;
    if (!r.items.length && !r.pageSite) $('#grabErr').textContent = 'ไม่พบไฟล์ให้ดาวน์โหลดในหน้านี้ (บางเว็บสร้างลิงก์ด้วยสคริปต์ ลองใช้ปุ่มของส่วนขยายในเบราว์เซอร์แทน)';
    renderGrab(); renderSites();
  } catch (err) { $('#grabErr').textContent = err.message; }
  finally { go.disabled = false; go.textContent = 'ค้นหาไฟล์'; }
});
$('#grabCats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (b) { grab.cat = b.dataset.cat; renderGrab(); } });
$('#grabFilter').addEventListener('input', renderGrab);
$('#grabHideSmall').addEventListener('change', renderGrab);
$('#grabList').addEventListener('change', (e) => {
  const i = Number(e.target.dataset.i); if (Number.isNaN(i)) return;
  e.target.checked ? grab.checked.add(i) : grab.checked.delete(i);
  renderGrab();
});
$('#grabAll').addEventListener('change', (e) => {
  for (const it of grabVisible()) { const i = grab.items.indexOf(it); e.target.checked ? grab.checked.add(i) : grab.checked.delete(i); }
  renderGrab();
});
$('#grabAsVideo').onclick = async () => {
  try { await api('downloads', { method: 'POST', body: { url: grab.page, kind: 'ytdlp', startPaused: $('#grabLater').checked } }); toast('เพิ่มวิดีโอของหน้านี้แล้ว'); }
  catch (err) { $('#grabErr').textContent = err.message; }
};
$('#grabDownload').onclick = async () => {
  const urls = [...grab.checked].sort((a, b) => a - b).map((i) => grab.items[i].url);
  if (!urls.length) return;
  try {
    await api('downloads', { method: 'POST', body: { urls, referer: grab.page, startPaused: $('#grabLater').checked } });
    $('#dlgGrab').close();
    state.filter = 'all';
    toast(`เพิ่ม ${urls.length} ไฟล์แล้ว`);
  } catch (err) { $('#grabErr').textContent = err.message; }
};
document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key.toLowerCase() === 'g' && !document.querySelector('dialog[open]')) { e.preventDefault(); $('#btnGrab').click(); } });
// saved websites in "ดึงจากเว็บ" (max 10)
const MAX_SITES = 10;
function sites() { return (state.settings && state.settings.savedSites) || []; }
function renderSites() {
  const list = sites();
  const cur = $('#grabUrl').value.trim();
  $('#grabSites').innerHTML = list.length
    ? `<span class="hint">เว็บที่บันทึกไว้ (${list.length}/${MAX_SITES})</span>` + list.map((s, i) =>
      `<span class="site${s.url === cur ? ' on' : ''}" title="${esc(s.url)}"><button type="button" data-site="${i}">${esc(s.name)}</button><button type="button" class="x" data-del="${i}" title="ลบออกจากรายการ">×</button></span>`).join('')
    : '<span class="hint">กด ☆ บันทึก เพื่อเก็บเว็บที่เข้าบ่อยไว้ตรงนี้ (สูงสุด 10 เว็บ)</span>';
  const saved = list.some((s) => s.url === cur);
  $('#grabSave').textContent = saved ? '★ บันทึกแล้ว' : '☆ บันทึก';
}
async function saveSites(list) {
  state.settings = await api('settings', { method: 'POST', body: { savedSites: list } });
  renderSites();
}
$('#grabUrl').addEventListener('input', renderSites);
$('#grabSites').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { const list = sites().slice(); list.splice(Number(del.dataset.del), 1); await saveSites(list); return; }
  const b = e.target.closest('[data-site]');
  if (b) {
    const url = sites()[Number(b.dataset.site)].url;
    $('#grabUrl').value = url; renderSites();
    api('open-url', { method: 'POST', body: { url } }).catch(() => {}); // open it as a Chrome tab
    $('#formGrab').requestSubmit(); // and list its files here
  }
});
$('#grabSave').onclick = async () => {
  const url = extractUrls($('#grabUrl').value)[0];
  if (!url) { $('#grabErr').textContent = 'ใส่ลิงก์เว็บก่อนกดบันทึก'; return; }
  const list = sites().slice();
  const i = list.findIndex((s) => s.url === url);
  if (i >= 0) { list.splice(i, 1); await saveSites(list); toast('ลบเว็บนี้ออกจากรายการแล้ว'); return; }
  if (list.length >= MAX_SITES) { $('#grabErr').textContent = `บันทึกได้สูงสุด ${MAX_SITES} เว็บ ลบเว็บเก่าออกก่อน (กด × ที่ชื่อเว็บ)`; return; }
  let name = '';
  try { name = new URL(url).hostname.replace(/^www\./, ''); } catch {}
  if (grab.page === url && grab.title) name = grab.title.slice(0, 40);
  list.push({ name, url });
  await saveSites(list);
  toast('บันทึกเว็บแล้ว');
};
$('#grabOpen').onclick = async () => {
  const url = extractUrls($('#grabUrl').value)[0];
  if (!url) { $('#grabErr').textContent = 'ใส่ลิงก์เว็บก่อน'; return; }
  try { await api('open-url', { method: 'POST', body: { url } }); toast('เปิดเว็บเป็นแท็บใหม่ใน Chrome แล้ว'); } catch (err) { $('#grabErr').textContent = err.message; }
};