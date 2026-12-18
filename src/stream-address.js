'use strict';
// Match the player's declared address encoding; never guess a replacement host.
function streamAddress(address, markers) {
  if (!Array.isArray(markers)) return address;
  const u = new URL(address);
  if (!/^https?:$/.test(u.protocol) || !markers.some(m => typeof m === 'string' && m && u.hostname.toLowerCase().includes(m.toLowerCase()))) return address;
  const end = u.hostname.lastIndexOf('.');
  const head = end > 0 ? u.hostname.slice(0, end) : u.hostname;
  u.hostname = head.replace(/[a-z0-9]/gi, c => {
    const n = c.charCodeAt(0), base = n >= 97 ? 97 : n >= 65 ? 65 : 48, size = base === 48 ? 10 : 26;
    return String.fromCharCode(base + (n - base - 2 + size) % size);
  }) + (end > 0 ? u.hostname.slice(end) : '');
  return u.href;
}
module.exports = { streamAddress };
