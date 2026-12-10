// src/net/pairGraph.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { St } from '../state.js';
import { Upgrade } from '../features/upgrade.js';
import { $, F, HALF } from '../core/config.js';
import { scene } from '../core/renderer.js';
import { clamp, player, wrap } from '../mowers/agents.js';
import { NET, NS, lastLobbyBytes, listen, netAcc, netRate, online, pubHz, realRemotes, remotes, secs, sectorsOK } from './transport.js';
import { CG, claims } from '../sim/coverage.js';
import { MAXM } from '../sim/cutMask.js';

export let PAIR_R, NEAR_R, AVOID_R, PAIR_MS, HG, cellHead, cellNext, occ, coarseOf, nearA, nearB, farA, farB, pairT, pairRoster, pst, DBG_SEG, dbgPos, dbgCol, dbgGeo, dbgLines, dbgOn, dbgN, kb;

export function rebuildPairs() {
  const n = Math.min(St.mowers.length, MAXM);
  cellHead.fill(-1); occ.fill(0);
  for (let i = 0; i < n; i++) {
    const m = St.mowers[i];
    const c = clamp(Math.floor((m.z + HALF) / PAIR_R), 0, HG - 1) * HG + clamp(Math.floor((m.x + HALF) / PAIR_R), 0, HG - 1);
    m.hc = c; cellNext[i] = cellHead[c]; cellHead[c] = i; occ[coarseOf(m.x, m.z)]++;
    if (!m.remote && !m.human) { m.av = 0; m.slow = 1; m.nb = 0; }
  }
  nearA.length = nearB.length = farA.length = farB.length = 0;
  let cand = 0;
  for (let i = 0; i < n; i++) {
    const a = St.mowers[i], cx = a.hc % HG, cz = (a.hc / HG) | 0;
    for (let oz = -1; oz <= 1; oz++) { const z = cz + oz; if (z < 0 || z >= HG) continue;
      for (let ox = -1; ox <= 1; ox++) { const x = cx + ox; if (x < 0 || x >= HG) continue;
        for (let j = cellHead[z * HG + x]; j >= 0; j = cellNext[j]) {
          if (j <= i) continue;
          const b = St.mowers[j];
          if (a.remote && b.remote) { pst.skipped++; continue; }
          cand++;
          const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
          if (d2 >= PAIR_R * PAIR_R) continue;
          if (d2 < NEAR_R * NEAR_R) { nearA.push(a); nearB.push(b); } else { farA.push(a); farB.push(b); }
          if (d2 < AVOID_R * AVOID_R) { const d = Math.sqrt(d2); avoid(a, b, dx, dz, d, false); avoid(b, a, -dx, -dz, d, true); }
        }
      }
    }
  }
  // crowd logic: a bot boxed in by four or more neighbours gives up its patch and picks a quieter one
  for (let i = 0; i < n; i++) {
    const b = St.mowers[i]; if (b.remote || b.human) continue;
    b.crT -= PAIR_MS / 1000;
    if (b.nb >= 4 && b.crT <= 0 && b.wander <= 0) { b.crT = 3; if (b.co >= 0) { claims[b.co]--; b.co = -1; } b.tgt = -1; }
  }
  return cand;
}

// steering for local bot x around neighbour y (dx,dz points from x to y)
export function avoid(x, y, dx, dz, d, later) {
  if (x.remote || x.human) return;
  x.nb++;
  const rel = wrap(Math.atan2(dx, dz) - x.h);
  if (Math.abs(rel) > 1.1) return; // behind or beside me: ignore
  x.av = clamp(x.av + (rel > 0 ? -1 : 1) * (1 - d / AVOID_R) * .9, -1.4, 1.4);
  // right of way: people and remote mowers always have it; between two local bots the later one yields
  if (d < 3 && Math.abs(rel) < .6 && (y.human || y.remote || later)) x.slow = Math.min(x.slow, .4 + .6 * d / 3);
}

export function pairTick(now) {
  let checks = 0;
  if (now - pairT >= PAIR_MS || St.mowers.length !== pairRoster) { pairT = now; pairRoster = St.mowers.length; checks += rebuildPairs(); }
  checks += nearA.length;
  const n = St.mowers.length;
  pst.checks += checks; pst.frames++; pst.naive = n * (n - 1) / 2; pst.near = nearA.length; pst.far = farA.length;
}

export function separate() {
  for (let k = 0; k < nearA.length; k++) {
    const a = nearA[k], b = nearB[k], dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
    const rr = .775 * ((a.sz || 1) + (b.sz || 1)); // [UPGRADE] contact radius grows with mower size
    if (d2 > rr * rr || d2 < 1e-6) continue;
    if (Upgrade.crush(a, b)) continue; // [UPGRADE] a higher-level mower flattens a smaller one on contact
    const d = Math.sqrt(d2), push = (rr - d) * .5, nx = dx / d, nz = dz / d;
    if (!a.remote) { a.x -= nx * push; a.z -= nz * push; }
    if (!b.remote) { b.x += nx * push; b.z += nz * push; }
  }
  for (const m of St.mowers) if (!m.remote) { m.x = clamp(m.x, -HALF + .9, HALF - .9); m.z = clamp(m.z, -HALF + .9, HALF - .9); }
}

export function toggleDbg() {
  dbgOn = !dbgOn; dbgLines.visible = dbgOn; $('dbg').classList.toggle('on', dbgOn);
  $('dbgBtn').textContent = dbgOn ? 'Hide net graph' : 'Net graph';
}

export function seg(x1, z1, x2, z2, y, r, g, b) {
  if (dbgN >= DBG_SEG) return; const o = dbgN++ * 6;
  dbgPos[o] = x1; dbgPos[o + 1] = y; dbgPos[o + 2] = z1; dbgPos[o + 3] = x2; dbgPos[o + 4] = y; dbgPos[o + 5] = z2;
  dbgCol[o] = dbgCol[o + 3] = r; dbgCol[o + 1] = dbgCol[o + 4] = g; dbgCol[o + 2] = dbgCol[o + 5] = b;
}

export function box(s, inset, y, r, g, b) {
  const x0 = -HALF + (s & 3) * NET.SS + inset, z0 = -HALF + (s >> 2) * NET.SS + inset, w = NET.SS - 2 * inset;
  seg(x0, z0, x0 + w, z0, y, r, g, b); seg(x0 + w, z0, x0 + w, z0 + w, y, r, g, b); seg(x0 + w, z0 + w, x0, z0 + w, y, r, g, b); seg(x0, z0 + w, x0, z0, y, r, g, b);
}

// 0 = far (lobby rate), 1 = warm, 2 = hot, from how recently and how often sector updates arrive
export function tierOf(e, now) { return now - (e.hiT || -1e9) > NET.HOLD ? 0 : e.iv < .15 ? 2 : 1; }

export function drawDbg(now) {
  if (!dbgOn) return;
  dbgN = 0;
  for (let i = 1; i < 4; i++) { const p = -HALF + i * NET.SS; seg(p, -HALF, p, HALF, .3, .45, .5, .45); seg(-HALF, p, HALF, p, .3, .45, .5, .45); }
  for (let s = 0; s < NS; s++) {
    if (listen[s]) box(s, .5, .35, .3, .6, 1);
    if (pubHz[s] > 0) { const k = pubHz[s] >= 8 ? 1 : .6; box(s, 1.3, .4, 1 * k, .85 * k, .2 * k); }
  }
  if (remotes.size) for (let i = 0; i < 40; i++) { // my listening radius
    const a0 = i / 40 * 6.2832, a1 = (i + 1) / 40 * 6.2832;
    seg(player.x + Math.sin(a0) * NET.LISTEN_R, player.z + Math.cos(a0) * NET.LISTEN_R, player.x + Math.sin(a1) * NET.LISTEN_R, player.z + Math.cos(a1) * NET.LISTEN_R, .3, .3, .6, 1);
  }
  for (let k = 0; k < farA.length; k++) seg(farA[k].x, farA[k].z, farB[k].x, farB[k].z, 1.05, .2, .9, .8);
  for (let k = 0; k < nearA.length; k++) seg(nearA[k].x, nearA[k].z, nearB[k].x, nearB[k].z, 1.15, 1, .55, .1);
  for (const r of remotes.values()) {
    const t = tierOf(r.me, now);
    if (t === 0) seg(player.x, player.z, r.me.x, r.me.z, 1.5, .5, .5, .55);
    for (let i = -1; i < r.bots.length; i++) {
      const e = i < 0 ? r.me : r.bots[i], te = i < 0 ? t : tierOf(e, now);
      if (te === 2) seg(player.x, player.z, e.x, e.z, 1.5, 1, .3, .9); else if (te === 1) seg(player.x, player.z, e.x, e.z, 1.5, .6, .5, 1);
    }
  }
  dbgGeo.setDrawRange(0, dbgN * 2);
  dbgGeo.attributes.position.needsUpdate = true; dbgGeo.attributes.color.needsUpdate = true;
}

export function dbgReadout(now) {
  const el = (now - netAcc.t) / 1000;
  if (el >= 1) {
    netRate.outN = netAcc.outN / el; netRate.outB = netAcc.outB / el; netRate.inN = netAcc.inN / el; netRate.inB = netAcc.inB / el;
    netAcc.outN = netAcc.outB = netAcc.inN = netAcc.inB = 0; netAcc.t = now;
  }
  const per = pst.frames ? pst.checks / pst.frames : 0; pst.checks = 0; pst.frames = 0;
  if (!dbgOn) return;
  const save = pst.naive > 0 ? Math.round((1 - per / pst.naive) * 100) : 0;
  $('dPair').textContent = Math.round(per).toLocaleString() + (pst.naive > 0 ? ` (${save >= 0 ? '−' + save : '+' + -save}%)` : '');
  $('dNaive').textContent = pst.naive.toLocaleString();
  $('dEdge').textContent = `${pst.near} contact · ${pst.near + pst.far} in range`;
  const peers = remotes.size;
  if (!peers) { $('dOut').textContent = $('dIn').textContent = $('dV1').textContent = 'nobody to sync with'; $('dTier').textContent = '–'; }
  else {
    $('dOut').textContent = `${netRate.outN.toFixed(1)} msg/s · ${kb(netRate.outB)}`;
    $('dIn').textContent = `${netRate.inN.toFixed(1)} msg/s · ${kb(netRate.inB)}`;
    // the v1 scheme: everybody broadcasts everything to everybody at one rate
    const hz1 = online > 30 || peers > 29 ? 4 : online > 8 || peers > 7 ? 6 : 10;
    let inB = 0; for (const r of remotes.values()) inB += 190 + r.bots.length * 8;
    $('dV1').textContent = `out ${hz1}/s · ${kb(hz1 * lastLobbyBytes)}, in ${hz1 * peers}/s · ${kb(hz1 * inB)}`;
    let t0 = 0, t1 = 0, t2 = 0;
    for (const r of remotes.values()) for (let i = -1; i < r.bots.length; i++) { const t = tierOf(i < 0 ? r.me : r.bots[i], now); if (t === 2) t2++; else if (t === 1) t1++; else t0++; }
    $('dTier').textContent = `${t2} at 10 Hz · ${t1} at 5 · ${t0} at 1.5`;
  }
  let ls = 0, ps = 0, jn = 0; for (let s = 0; s < NS; s++) { ls += listen[s]; if (pubHz[s] > 0) ps++; if (secs[s].st === 2) jn++; }
  const mode = !peers ? 'idle' : !realRemotes ? 'loopback test' : !sectorsOK ? 'lobby only (fallback)' : `${jn} rooms joined`;
  $('dSec').textContent = `${ls} listening · ${ps} publishing · ${mode}`;
}

// top-level setup
export function init() {
// [NETCODE v2] BEGIN distance graph: spatial hash, pair lists, avoidance, crowd logic, debug overlay ----
// Every PAIR_MS the mowers are dropped into a uniform grid (cell = PAIR_R) and only mowers in the
// same or touching cells are compared. Pairs closer than PAIR_R go into the pair graph. Pairs
// closer than NEAR_R form the "contact" list that collision walks every frame (a Verlet list:
// NEAR_R leaves room for two mowers closing at full speed between rebuilds). Pairs of two remote
// mowers are skipped, because their owners simulate them.
PAIR_R = 8; NEAR_R = 4.5; // [UPGRADE] room for level-7 mowers (contact radius up to 4.3 m)
 AVOID_R = 6; PAIR_MS = 100; HG = Math.ceil(F / PAIR_R);
cellHead = new Int16Array(HG * HG); cellNext = new Int16Array(MAXM + 8);
occ = new Int16Array(CG * CG); // mowers per 4 m coarse cell, remote ones included
coarseOf = (x, z) => clamp(Math.floor((z + HALF) / 4), 0, CG - 1) * CG + clamp(Math.floor((x + HALF) / 4), 0, CG - 1);
nearA = []; nearB = []; farA = []; farB = []; pairT = 0; pairRoster = 0;
pst = { checks: 0, frames: 0, naive: 0, near: 0, far: 0, skipped: 0 };
// ---- debug overlay: the pair graph, sync links and sectors as 3D lines ----
DBG_SEG = 5000; dbgPos = new Float32Array(DBG_SEG * 6); dbgCol = new Float32Array(DBG_SEG * 6);
dbgGeo = new THREE.BufferGeometry();
dbgGeo.setAttribute('position', new THREE.BufferAttribute(dbgPos, 3).setUsage(THREE.DynamicDrawUsage));
dbgGeo.setAttribute('color', new THREE.BufferAttribute(dbgCol, 3).setUsage(THREE.DynamicDrawUsage));
dbgLines = new THREE.LineSegments(dbgGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .9, depthTest: false, depthWrite: false, fog: false }));
dbgLines.frustumCulled = false;
 dbgLines.renderOrder = 4;
 dbgLines.visible = false;
 scene.add(dbgLines);
dbgOn = false; dbgN = 0;
kb = b => b >= 1000 ? (b / 1000).toFixed(1) + ' kB/s' : Math.round(b) + ' B/s';
}
