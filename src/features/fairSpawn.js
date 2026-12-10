// src/features/fairSpawn.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { St } from '../state.js';
import { $, F, HALF, isTouch } from '../core/config.js';
import { scene } from '../core/renderer.js';
import { actx } from '../fx/audio.js';
import { overview } from '../game/camera.js';
import { time } from '../game/loop.js';
import { bots, clamp, player } from '../mowers/agents.js';
import { CELL, G, cut } from '../sim/coverage.js';

export let FairSpawn;



// top-level setup
export function init() {
// =====================================================================================
// ===== FAIR-SPAWN MODULE (v2 idea #1): discrepancy-balanced pickups — BEGIN ==========
// Self-contained. Reads from the host game: F, HALF, G, CELL, cut[], epoch, player, bots,
// mowers, overview, scene, time, actx, soundOn, isTouch, $, clamp. Writes only: x/z of
// local mowers while boosted, and its own fields b.fsBoost on bots.
// Host hooks (3): FairSpawn.reset() in resetLawn(), FairSpawn.update(dt) in frame(),
// and the #fs panel + styles. Pickup state needs no netcode: a pickup is taken when the
// grass under it gets cut, and the cut lawn is already synced between players.
FairSpawn = (() => {
  // ---- pure math core (no rendering): seeded layouts + discrepancy metric ----
  const N = 256, K = 14, MG = 16, SPAN = F - 4, S0 = -SPAN / 2;   // spawn area is the lawn minus a 2 m rim
  const LEVELS = [2, 4, 8, 16];
  function rng(s) { s >>>= 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const cellOf = (v, g) => Math.min(g - 1, Math.max(0, Math.floor((v - S0) / SPAN * g)));
  // Naive: every pickup is an independent uniform point with a coin-flip kind.
  function genNaive(seed) {
    const r = rng(seed ^ 0x9e3779b9), out = [];
    for (let n = 0; n < N; n++) out.push({ x: S0 + r() * SPAN, z: S0 + r() * SPAN, kind: r() < .5 ? 1 : -1 });
    return out;
  }
  // Fair: an online discrepancy-balanced stream. Each new pickup
  //  (1) takes the best of K random candidates, scored by how crowded every nested region containing it
  //      already is (2x2, 4x4, 8x8, 16x16 boxes plus row and column strips), and
  //  (2) gets its kind (+1 coin / -1 turbo) from a self-balancing random walk: the coin flip is biased
  //      against whichever kind is currently ahead in the regions that contain the point.
  // Every prefix of the stream is balanced, so it also works for trickle or wave spawning.
  function genFair(seed) {
    const r = rng(seed ^ 0x51ed270b), out = [];
    const cnt = LEVELS.map(g => new Float32Array(g * g)), row = new Float32Array(MG), col = new Float32Array(MG);
    const SL = [2, 4, 8, 16], sg = SL.map(g => new Float32Array(g * g)), srow = new Float32Array(MG), scol = new Float32Array(MG);
    let sAll = 0;
    for (let n = 0; n < N; n++) {
      let bx = 0, bz = 0, bs = Infinity;
      for (let k = 0; k < K; k++) {
        const x = S0 + r() * SPAN, z = S0 + r() * SPAN;
        let s = r() * .5;
        for (let l = 0; l < LEVELS.length; l++) { const g = LEVELS[l]; s += cnt[l][cellOf(z, g) * g + cellOf(x, g)] * g * g; }
        s += (row[cellOf(z, MG)] + col[cellOf(x, MG)]) * MG;
        for (let m = 0; m < n; m++) { const dx = out[m].x - x, dz = out[m].z - z; if (dx * dx + dz * dz < 16) { s += 400; break; } }
        if (s < bs) { bs = s; bx = x; bz = z; }
      }
      for (let l = 0; l < LEVELS.length; l++) { const g = LEVELS[l]; cnt[l][cellOf(bz, g) * g + cellOf(bx, g)]++; }
      row[cellOf(bz, MG)]++; col[cellOf(bx, MG)]++;
      let dot = sAll * .5 + srow[cellOf(bz, MG)] + scol[cellOf(bx, MG)];
      for (let l = 0; l < SL.length; l++) { const g = SL[l]; dot += sg[l][cellOf(bz, g) * g + cellOf(bx, g)]; }
      const kind = r() < Math.min(1, Math.max(0, .5 - dot / 1.2)) ? 1 : -1;
      for (let l = 0; l < SL.length; l++) { const g = SL[l]; sg[l][cellOf(bz, g) * g + cellOf(bx, g)] += kind; }
      srow[cellOf(bz, MG)] += kind; scol[cellOf(bx, MG)] += kind; sAll += kind;
      out.push({ x: bx, z: bz, kind });
    }
    return out;
  }
  // Balance metric: the worst error over EVERY grid-aligned rectangle of a 16x16 grid (18,496 regions).
  // gap = |pickups inside - fair share for that area|, mix = |coins - turbos| inside.
  function measure(pts) {
    const W = MG + 1, pc = new Float32Array(W * W), ps = new Float32Array(W * W), c8 = new Uint8Array(64);
    const c = new Float32Array(MG * MG), sg = new Float32Array(MG * MG);
    for (const p of pts) { const k = cellOf(p.z, MG) * MG + cellOf(p.x, MG); c[k]++; sg[k] += p.kind; c8[cellOf(p.z, 8) * 8 + cellOf(p.x, 8)]++; }
    for (let j = 0; j < MG; j++) for (let i = 0; i < MG; i++) {
      pc[(j + 1) * W + i + 1] = c[j * MG + i] + pc[j * W + i + 1] + pc[(j + 1) * W + i] - pc[j * W + i];
      ps[(j + 1) * W + i + 1] = sg[j * MG + i] + ps[j * W + i + 1] + ps[(j + 1) * W + i] - ps[j * W + i];
    }
    let gap = 0, mix = 0; const per = pts.length / (MG * MG);
    for (let j0 = 0; j0 < MG; j0++) for (let j1 = j0 + 1; j1 <= MG; j1++) for (let i0 = 0; i0 < MG; i0++) for (let i1 = i0 + 1; i1 <= MG; i1++) {
      const a = pc[j1 * W + i1] - pc[j0 * W + i1] - pc[j1 * W + i0] + pc[j0 * W + i0];
      const b = ps[j1 * W + i1] - ps[j0 * W + i1] - ps[j1 * W + i0] + ps[j0 * W + i0];
      gap = Math.max(gap, Math.abs(a - per * (j1 - j0) * (i1 - i0))); mix = Math.max(mix, Math.abs(b));
    }
    let lo = 99, hi = 0; for (const v of c8) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return { gap, mix, lo, hi, c8 };
  }
  // ---- game layer ----
  let mode = 'fair', seed = -1, lay = { fair: [], naive: [] }, st = { fair: null, naive: null }, items = [];
  let coins = 0, botCoins = 0, boost = 0, mapT = 0, left = 0;
  const coinIM = new THREE.InstancedMesh(new THREE.CylinderGeometry(.34, .34, .08, 18).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xa87c00, roughness: .35, metalness: .6 }), N);
  const boltIM = new THREE.InstancedMesh(new THREE.OctahedronGeometry(.34, 0), new THREE.MeshStandardMaterial({ color: 0x4cc9f0, emissive: 0x135a78, roughness: .3, flatShading: true }), N);
  for (const im of [coinIM, boltIM]) { im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.count = 0; scene.add(im); }
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), pp = new THREE.Vector3(), ss = new THREE.Vector3(), yAx = new THREE.Vector3(0, 1, 0);
  function isCut(x, z) {
    const i = clamp(Math.floor((x + HALF) / CELL), 1, G - 2), j = clamp(Math.floor((z + HALF) / CELL), 1, G - 2), k = j * G + i;
    return cut[k] || cut[k - 1] || cut[k + 1] || cut[k - G] || cut[k + G];
  }
  function place() { items = lay[mode].map(p => ({ x: p.x, z: p.z, kind: p.kind, on: !isCut(p.x, p.z) })); left = items.reduce((n, p) => n + p.on, 0); paintUI(); mapT = 0; }
  function reset() {
    const s = (St.epoch % 4294967296) >>> 0;
    if (s !== seed) { seed = s; lay.fair = genFair(s); lay.naive = genNaive(s); st.fair = measure(lay.fair); st.naive = measure(lay.naive); }
    coins = botCoins = 0; boost = 0; for (const b of bots) b.fsBoost = 0;
    place();
  }
  function setMode(m) { if (m === mode) return; mode = m; place(); }
  function blip(f0, f1) {
    if (!actx || !St.soundOn) return;
    try { const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime; o.type = 'triangle'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + .12);
      g.gain.setValueAtTime(.07, t); g.gain.exponentialRampToValueAtTime(.0001, t + .22); o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + .24); } catch (e) { }
  }
  function credit(it) {
    let who = null, bd = 6;
    for (const m of St.mowers) { const dx = m.x - it.x, dz = m.z - it.z, d = dx * dx + dz * dz; if (d < bd) { bd = d; who = m; } }
    if (!who || who.remote) return;                       // remote mowers score on their own screen
    if (who === player) { if (it.kind > 0) { coins++; blip(880, 1320); } else { boost = 6; blip(300, 900); } }
    else if (it.kind > 0) botCoins++; else who.fsBoost = 6;
  }
  function update(dt) {
    // turbo: extra forward motion for boosted local mowers (host speed code is untouched)
    if (boost > 0) { boost -= dt; if (player.v > 0) { player.x += Math.sin(player.h) * player.v * .6 * dt; player.z += Math.cos(player.h) * player.v * .6 * dt; } }
    for (const b of bots) if (b.fsBoost > 0) { b.fsBoost -= dt; b.x += Math.sin(b.h) * b.v * .6 * dt; b.z += Math.cos(b.h) * b.v * .6 * dt; }
    // collect + draw
    let nc = 0, nb = 0; const big = overview ? 4.2 : 1, y0 = overview ? 2.4 : .78;
    for (let i = 0; i < items.length; i++) {
      const it = items[i]; if (!it.on) continue;
      if (isCut(it.x, it.z)) { it.on = false; left--; credit(it); continue; }
      const bob = Math.sin(time * 2.2 + i) * .08, s = big * (1 + .06 * Math.sin(time * 5 + i));
      qq.setFromAxisAngle(yAx, time * 2 + i); pp.set(it.x, y0 + bob, it.z); ss.set(s, s, s); m4.compose(pp, qq, ss);
      if (it.kind > 0) coinIM.setMatrixAt(nc++, m4); else boltIM.setMatrixAt(nb++, m4);
    }
    coinIM.count = nc; boltIM.count = nb; coinIM.instanceMatrix.needsUpdate = true; boltIM.instanceMatrix.needsUpdate = true;
    mapT -= dt; if (mapT <= 0) { mapT = .25; drawMap(); }
  }
  // ---- readout ----
  const el = { panel: $('fs'), map: $('fsMap'), fair: $('fsFair'), naive: $('fsNaive'), min: $('fsMin') };
  const g2 = el.map.getContext('2d');
  function paintUI() {
    el.fair.setAttribute('aria-pressed', mode === 'fair'); el.naive.setAttribute('aria-pressed', mode === 'naive');
    if (!st.fair) return;
    const f = st.fair, n = st.naive, set = (id, v, on) => { const e = $(id); e.textContent = v; e.className = on ? 'on' : ''; };
    set('fsGF', '±' + f.gap.toFixed(1), mode === 'fair'); set('fsGN', '±' + n.gap.toFixed(1), mode === 'naive');
    set('fsMF', '±' + f.mix, mode === 'fair'); set('fsMN', '±' + n.mix, mode === 'naive');
    set('fsRF', f.lo + '–' + f.hi, mode === 'fair'); set('fsRN', n.lo + '–' + n.hi, mode === 'naive');
  }
  function drawMap() {
    $('fsCoin').textContent = coins; $('fsBot').textContent = botCoins;
    const bo = $('fsBoost'); bo.textContent = boost > 0 ? 'Turbo ' + boost.toFixed(0) + 's' : left + ' left'; bo.className = boost > 0 ? 'on' : '';
    if (el.panel.classList.contains('min') || !st[mode]) return;
    const W = el.map.width, c8 = st[mode].c8, cs = W / 8, per = N / 64;
    g2.fillStyle = '#17301a'; g2.fillRect(0, 0, W, W);
    const px = x => (x - S0) / SPAN * W, pz = z => (1 - (z - S0) / SPAN) * W;   // +z (forward at start) is up
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
      const d = c8[j * 8 + i] - per; if (!d) continue;
      g2.fillStyle = d < 0 ? `rgba(240,70,85,${Math.min(.85, -d * .2)})` : `rgba(160,110,245,${Math.min(.85, d * .17)})`;
      g2.fillRect(i * cs, (7 - j) * cs, cs, cs);
    }
    g2.strokeStyle = 'rgba(255,255,255,.13)'; g2.lineWidth = 1; g2.beginPath();
    for (let i = 1; i < 8; i++) { g2.moveTo(i * cs, 0); g2.lineTo(i * cs, W); g2.moveTo(0, i * cs); g2.lineTo(W, i * cs); } g2.stroke();
    for (const it of items) {
      g2.globalAlpha = it.on ? 1 : .22; g2.fillStyle = it.kind > 0 ? '#ffd23f' : '#4cc9f0';
      g2.beginPath(); g2.arc(px(it.x), pz(it.z), it.on ? 3.4 : 2.2, 0, 7); g2.fill();
    }
    g2.globalAlpha = .75; g2.fillStyle = '#dfe6dc';
    for (let i = 1; i < St.mowers.length; i++) g2.fillRect(px(St.mowers[i].x) - 2, pz(St.mowers[i].z) - 2, 4, 4);
    g2.globalAlpha = 1; g2.fillStyle = '#fff'; g2.strokeStyle = '#10220e'; g2.lineWidth = 3;
    g2.save(); g2.translate(px(player.x), pz(player.z)); g2.rotate(player.h);
    g2.beginPath(); g2.moveTo(0, -11); g2.lineTo(7.5, 8); g2.lineTo(-7.5, 8); g2.closePath(); g2.stroke(); g2.fill(); g2.restore();
  }
  el.fair.addEventListener('click', () => setMode('fair'));
  el.naive.addEventListener('click', () => setMode('naive'));
  const setMin = v => { el.panel.classList.toggle('min', v); el.min.textContent = v ? '+' : '–'; el.min.setAttribute('aria-expanded', !v); mapT = 0; };
  el.min.addEventListener('click', () => setMin(!el.panel.classList.contains('min')));
  if (isTouch || innerWidth < 700) setMin(true);
  addEventListener('keydown', e => { if (e.code === 'KeyF' && !e.repeat && !e.ctrlKey && !e.metaKey) setMode(mode === 'fair' ? 'naive' : 'fair'); });
  return { reset, update, setMode, get mode() { return mode; }, get stats() { return st; }, get items() { return items; }, genFair, genNaive, measure };
})();
window.__fairSpawn = FairSpawn; // debug handle
}
