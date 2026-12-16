'use strict';
// Memory of the "เว็บวิดีโอ" pages, kept in the app's data folder (sites.json) so it survives
// restarts, browser data clean-ups and opening the app in a different browser:
//  - seen: every clip address already shown for a site (to tell which clips are new)
//  - snap: the last clip list of the site's first page (shown at once when the tab is opened)
//  - last: the site that was open last time
const fs = require('fs');
const path = require('path');

const MAX_SEEN = 5000;
const MAX_SITES = 40;

class SiteMemory {
  constructor(dir) {
    this.file = path.join(dir, 'sites.json');
    this.data = { last: '', sites: {} };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch {}
    if (!this.data.sites || typeof this.data.sites !== 'object') this.data.sites = {};
  }

  site(url) { return this.data.sites[url] || null; }

  // Mark a freshly read page. Page 1 tells what is new since last time; later pages are only remembered.
  // seenLocal: the list an older version kept in the browser, used once if this site has no memory yet.
  record(site, items, { firstPage, page, title, pager, seenLocal }) {
    let e = this.data.sites[site];
    if (!e && Array.isArray(seenLocal) && seenLocal.length) e = { seen: seenLocal.filter((u) => typeof u === 'string').slice(0, MAX_SEEN) };
    const firstVisit = !e;
    e = e || { seen: [] };
    const seen = new Set(e.seen);
    for (const it of items) it.isNew = firstPage && !firstVisit && !seen.has(it.url);
    e.seen = [...new Set([...items.map((it) => it.url), ...e.seen])].slice(0, MAX_SEEN);
    if (firstPage) e.snap = { page, title, pager: pager || null, items, firstVisit, at: Date.now() };
    e.used = Date.now();
    this.data.sites[site] = e;
    this.data.last = site;
    this.trim();
    this.save();
    return firstVisit;
  }

  setLast(site) { if (this.data.last !== site) { this.data.last = site; this.save(); } }

  trim() {
    const keys = Object.keys(this.data.sites);
    if (keys.length <= MAX_SITES) return;
    keys.sort((a, b) => (this.data.sites[b].used || 0) - (this.data.sites[a].used || 0));
    for (const k of keys.slice(MAX_SITES)) delete this.data.sites[k];
  }

  // written at once (small file), so nothing is lost if the app is closed right after
  save() {
    const tmp = this.file + '.tmp';
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(this.data)); fs.renameSync(tmp, this.file); } catch (e) { console.error('save sites failed', e.message); }
  }
}

module.exports = { SiteMemory };
