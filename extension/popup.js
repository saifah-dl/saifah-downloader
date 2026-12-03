const APP = 'http://127.0.0.1:9615';
const $ = (s) => document.querySelector(s);

chrome.storage.local.get({ intercept: true, minSizeKB: 0, videoPanel: true }).then((s) => {
  $('#intercept').checked = s.intercept;
  $('#videoPanel').checked = s.videoPanel;
  $('#minSize').value = s.minSizeKB;
});
$('#intercept').onchange = (e) => chrome.storage.local.set({ intercept: e.target.checked });
$('#videoPanel').onchange = (e) => chrome.storage.local.set({ videoPanel: e.target.checked });
$('#minSize').onchange = (e) => chrome.storage.local.set({ minSizeKB: Math.max(0, Number(e.target.value) || 0) });
$('#open').onclick = () => chrome.tabs.create({ url: APP });

fetch(`${APP}/api/ping`).then((r) => r.ok).catch(() => false).then((ok) => {
  $('#st').className = 'st ' + (ok ? 'on' : 'off');
  $('#st').textContent = ok ? '● โปรแกรมทำงานอยู่' : '● โปรแกรมยังไม่เปิด';
});

// videos found on the current tab
chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (!tab) return;
  chrome.runtime.sendMessage({ type: 'tdl-get', tabId: tab.id }, (res) => {
    const items = (res && res.items) || [];
    if (!items.length) return;
    const box = $('#media');
    box.innerHTML = '<div style="font-weight:600;margin:10px 0 4px">วิดีโอในหน้านี้</div>';
    items.forEach((it) => {
      const b = document.createElement('button');
      b.style.cssText = 'background:#f1f5f9;color:#1c2430;font-weight:400;text-align:left;margin-top:4px';
      b.textContent = `⬇ ${it.format}${it.quality ? ' · ' + it.quality : ''}`;
      b.onclick = () => chrome.runtime.sendMessage({ type: 'tdl-download', tabId: tab.id, items: [it] }, (r) => { b.textContent = r && r.ok ? '✓ ส่งแล้ว' : '✗ เปิดโปรแกรมก่อน'; });
      box.appendChild(b);
    });
  });
});
