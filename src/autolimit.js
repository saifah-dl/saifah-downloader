'use strict';
// "ดาวน์โหลดพร้อมกัน: อัตโนมัติ" — finds how many downloads at once give the highest total speed.
// On a slow line, fewer downloads at once finish each file sooner; on a fast line, more use it fully.
// It measures the total speed for ~20 s at each count (only while there is a queue waiting),
// tries one more while that helps, keeps the smallest count that is about as fast as the best,
// and measures again every few minutes because the line's speed changes.
const WARMUP = 5;          // seconds ignored after a change (new downloads take a moment to start)
const MEASURE = 15;        // seconds averaged per count
const GAIN = 1.1;          // one more download must be ≥10 % faster to be kept
const FORGET_MS = 3 * 60 * 1000;

class AutoLimit {
  constructor({ min = 1, max = 6, start = 2 } = {}) {
    this.min = min; this.max = max;
    this.limit = start;
    this.table = new Map();   // count → average bytes/s
    this.samples = [];
    this.measuredAt = Date.now();
  }

  // Called once a second with the total bytes of that second, how many are running and how many wait.
  sample(bytes, running, queued, now = Date.now()) {
    if (now - this.measuredAt > FORGET_MS && this.table.size) { this.table.clear(); this.measuredAt = now; }
    // only a full set of downloads with more waiting tells what this count can do
    if (queued === 0 || running < this.limit) { this.samples = []; return this.limit; }
    this.samples.push(bytes);
    if (this.samples.length < WARMUP + MEASURE) return this.limit;
    const s = this.samples.slice(WARMUP);
    this.samples = [];
    this.table.set(this.limit, s.reduce((a, b) => a + b, 0) / s.length);
    this.measuredAt = now;
    return this.decide();
  }

  decide() {
    const L = this.limit, cur = this.table.get(L);
    const below = this.table.get(L - 1), above = this.table.get(L + 1);
    if (below !== undefined && cur < below * GAIN) { this.limit = L - 1; return this.limit; }        // the extra one did not help
    if (above === undefined && L < this.max && (below === undefined || cur >= below * GAIN)) { this.limit = L + 1; return this.limit; } // try one more
    if (below === undefined && L > this.min && above !== undefined && above < cur * GAIN) { this.limit = L - 1; return this.limit; } // maybe fewer is as fast
    // settle on the smallest count within reach of the best one
    let best = this.min, bestSpeed = -1;
    for (const [n, v] of [...this.table].sort((a, b) => a[0] - b[0])) if (v > bestSpeed * GAIN) { best = n; bestSpeed = v; }
    this.limit = best;
    return this.limit;
  }
}

module.exports = { AutoLimit };
