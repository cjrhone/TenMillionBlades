// Discrepancy-balanced point streams: the "fair" math behind pickups, trees and tall-grass patches.
//
// Each new point takes the best of K random candidates, scored by how crowded every nested region that
// contains it already is (2x2, 4x4, 8x8 and 16x16 boxes, plus row and column strips), with a penalty
// for landing within minD of an earlier point and an optional caller penalty (avoid). Its kind (+1 / -1)
// comes from a self-balancing random walk, in the style of Alweiss, Liu and Sawhney: the coin flip is
// biased against whichever kind is ahead in the regions that contain the point. Every prefix of the
// stream is balanced, so the first ten trees are as evenly spread as all forty.

export function rng(s) { s >>>= 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const LEVELS = [2, 4, 8, 16], MG = 16;

// opts: { S0, SPAN, K = 14, minD = 4, avoid(x, z) -> extra cost, prior: [{x, z}] points already placed to stay clear of }
export function fairStream(r, n, opts) {
  const { S0, SPAN, K = 14, minD = 4, avoid = null, prior = [] } = opts;
  const cellOf = (v, g) => Math.min(g - 1, Math.max(0, Math.floor((v - S0) / SPAN * g)));
  const cnt = LEVELS.map(g => new Float32Array(g * g)), row = new Float32Array(MG), col = new Float32Array(MG);
  const sg = LEVELS.map(g => new Float32Array(g * g)), srow = new Float32Array(MG), scol = new Float32Array(MG);
  const out = [], md2 = minD * minD; let sAll = 0;
  for (let i = 0; i < n; i++) {
    let bx = 0, bz = 0, bs = Infinity;
    for (let k = 0; k < K; k++) {
      const x = S0 + r() * SPAN, z = S0 + r() * SPAN;
      let s = r() * .5;
      for (let l = 0; l < LEVELS.length; l++) { const g = LEVELS[l]; s += cnt[l][cellOf(z, g) * g + cellOf(x, g)] * g * g; }
      s += (row[cellOf(z, MG)] + col[cellOf(x, MG)]) * MG;
      for (const p of out) { const dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz < md2) { s += 400; break; } }
      for (const p of prior) { const dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz < (p.r || 2) * (p.r || 2)) { s += 1000; break; } }
      if (avoid) s += avoid(x, z);
      if (s < bs) { bs = s; bx = x; bz = z; }
    }
    for (let l = 0; l < LEVELS.length; l++) { const g = LEVELS[l]; cnt[l][cellOf(bz, g) * g + cellOf(bx, g)]++; }
    row[cellOf(bz, MG)]++; col[cellOf(bx, MG)]++;
    let dot = sAll * .5 + srow[cellOf(bz, MG)] + scol[cellOf(bx, MG)];
    for (let l = 0; l < LEVELS.length; l++) { const g = LEVELS[l]; dot += sg[l][cellOf(bz, g) * g + cellOf(bx, g)]; }
    const kind = r() < Math.min(1, Math.max(0, .5 - dot / 1.2)) ? 1 : -1;
    for (let l = 0; l < LEVELS.length; l++) { const g = LEVELS[l]; sg[l][cellOf(bz, g) * g + cellOf(bx, g)] += kind; }
    srow[cellOf(bz, MG)] += kind; scol[cellOf(bx, MG)] += kind; sAll += kind;
    out.push({ x: bx, z: bz, kind });
  }
  return out;
}
