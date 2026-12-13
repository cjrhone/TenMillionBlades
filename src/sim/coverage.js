// src/sim/coverage.js (generated split of the merged build; edit freely)
import { St } from '../state.js';
import { $, F, HALF } from '../core/config.js';
import { FairSpawn } from '../features/fairSpawn.js';
import { bots } from '../mowers/agents.js';
import { fsScene, resetMat, rtPass } from './cutMask.js';
import { MS } from './multiscale.js';
import { World } from '../world/lawnWorld.js';
import { Score } from '../features/score.js';
import { Shapes } from '../features/shapes.js';
import { Round } from '../features/round.js';

export let G, CELL, CG, CPC, cut, coarseUncut, claims, roundStart, own; // [SHAPES] own: id of the mower that cut each cell first (0 = unknown, e.g. trunks or a net snapshot)

export function clearGrid() { cut.fill(0); own.fill(0); coarseUncut.fill(CPC * CPC); St.cutCount = 0; }

export function setCut(i, j, o = 0) { const k = j * G + i; if (MS.cutT) MS.cutT[k] = MS.clock; /* MS-HOOK 1 */ if (cut[k]) return 0; cut[k] = 1; own[k] = o; St.cutCount++; if (St.onCut) St.onCut(k, o); /* [ONLINE] our own cuts are claimed with the match */ coarseUncut[((j / CPC) | 0) * CG + ((i / CPC) | 0)]--; return 1; }

export let discW = 0; // [SCORE] grass-weighted total of the cells the last markDisc() call cut
export function markDisc(cx, cz, r, o = 0) {
  let n = 0; discW = 0;
  const i0 = Math.max(0, Math.floor((cx - r + HALF) / CELL)), i1 = Math.min(G - 1, Math.floor((cx + r + HALF) / CELL));
  const j0 = Math.max(0, Math.floor((cz - r + HALF) / CELL)), j1 = Math.min(G - 1, Math.floor((cz + r + HALF) / CELL));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = -HALF + (i + .5) * CELL - cx, z = -HALF + (j + .5) * CELL - cz;
    if (x * x + z * z <= r * r && setCut(i, j, o)) { n++; discW += World.cellWeight(j * G + i); }
  }
  return n;
}

export function resetLawn() {
  clearGrid(); World.reset(); /* [WORLD] trees, grass levels, unmowable trunk cells */ rtPass(fsScene, resetMat); St.finished = false; roundStart = performance.now(); $('toast').style.display = 'none'; MS.reset(); /* MS-HOOK 2 */
  for (const b of bots) { b.tgt = -1; if (b.co >= 0) claims[b.co]--; b.co = -1; }
  FairSpawn.reset(); // FAIR-SPAWN hook 1/2: new pickup layout for the new lawn
  Score.reset(); // [SCORE] new lawn, new contest
  Round.reset(); // [ROUND] a new lawn starts a new 2-minute round
  Shapes.reset(); // [SHAPES] drop pending shape effects and trail bounds
}

// top-level setup
export function init() {
// MULTISCALE MODULE : END
// ================================================================================================

// ---------- CPU coverage grid (for % mowed and bot AI) ----------
G = 320; CELL = F / G; CG = 40; CPC = G / CG; // 0.5 m cells, 4 m coarse cells
cut = new Uint8Array(G * G); own = new Uint16Array(G * G);
coarseUncut = new Int16Array(CG * CG);
claims = new Int16Array(CG * CG);
St.cutCount = 0;
St.epoch = 0; roundStart = performance.now(); St.finished = false;
}
