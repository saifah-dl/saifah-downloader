'use strict';
// Sites behind a "checking your browser" wall (e.g. Cloudflare's "Just a moment…") answer programs
// with 403/503 and a challenge page meant for a real browser. The app does not try to get past it;
// it says what happened and points to the browser, where the page opens normally.
const BOT_WALL_MSG = 'เว็บนี้เปิดระบบกันบอท (หน้า “Just a moment…” / ตรวจสอบเบราว์เซอร์) โปรแกรมจึงเปิดหน้าเว็บเองไม่ได้ · ให้กด 🌐 Chrome เปิดเว็บในเบราว์เซอร์ แล้วกดปุ่มเขียว “ดาวน์โหลดวิดีโอนี้” บนวิดีโอ';

function isBotWall(res) {
  if (!res || ![403, 429, 503].includes(res.status)) return false;
  return !!res.headers.get('cf-mitigated') || /cloudflare|ddos-guard|sucuri/i.test(res.headers.get('server') || '');
}

module.exports = { isBotWall, BOT_WALL_MSG };
