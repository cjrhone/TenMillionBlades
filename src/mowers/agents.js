// src/mowers/agents.js (generated split of the merged build; edit freely)
import { St } from '../state.js';
import { World } from '../world/lawnWorld.js';
import { Upgrade } from '../features/upgrade.js';
import { HALF } from '../core/config.js';
import { toggleView } from '../game/camera.js';
import { time } from '../game/loop.js';
import { makeTag } from './models.js';
import { Fences } from '../features/fences.js';
import { coarseOf, occ, toggleDbg } from '../net/pairGraph.js';
import { CELL, CG, CPC, G, claims, coarseUncut, cut } from '../sim/coverage.js';

export let COLORS, NAMES, myColor, myName, player, bots, wrap, clamp, keys;

export function addBot() {
  const s = Math.random() * 4, u = (Math.random() * 2 - 1) * (HALF - 2), e = HALF - 1.5;
  const [x, z] = s < 1 ? [u, -e] : s < 2 ? [u, e] : s < 3 ? [-e, u] : [e, u];
  bots.push({ x, z, h: Math.atan2(-x, -z), v: 0, tgt: -1, co: -1, tT: 0, wander: 0, human: false, col: myColor, av: 0, slow: 1, nb: 0, crT: 0, name: 'Bot ' + (bots.length + 1), mowed: 0 }); // [NETCODE v2] av/slow/nb/crT; [SCORE] name, mowed
}

export function removeBot() { const b = bots.pop(); if (b && b.co >= 0) claims[b.co]--; }

export function nearestUncutIn(c, x, z) {
  const ci = c % CG, cj = (c / CG) | 0; let best = -1, bd = 1e9;
  for (let j = cj * CPC; j < cj * CPC + CPC; j++) for (let i = ci * CPC; i < ci * CPC + CPC; i++) {
    const k = j * G + i; if (cut[k]) continue;
    const dx = -HALF + (i + .5) * CELL - x, dz = -HALF + (j + .5) * CELL - z, d = dx * dx + dz * dz;
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}

export function pickTarget(b) {
  b.tT = 0;
  if (b.co >= 0 && coarseUncut[b.co] > 0) { const t = nearestUncutIn(b.co, b.x, b.z); if (t >= 0) { b.tgt = t; return; } }
  if (b.co >= 0) claims[b.co]--;
  let best = -1, bs = -1e9;
  const own = coarseOf(b.x, b.z); // [NETCODE v2] crowd logic: avoid cells other mowers (remote ones too) already occupy
  for (let c = 0; c < CG * CG; c++) {
    const u = coarseUncut[c]; if (u <= 0) continue;
    const cx = -HALF + (c % CG + .5) * 4, cz = -HALF + (((c / CG) | 0) + .5) * 4;
    const s = -Math.hypot(cx - b.x, cz - b.z) - claims[c] * 28 + u * .06 + Math.random() * 3 - (occ[c] - (c === own ? 1 : 0)) * 9
      - Math.max(0, World.coarseLevel(c) - (b.lv || 0)) * 20; // [WORLD] small bots prefer grass they can cut at speed
    if (s > bs) { bs = s; best = c; }
  }
  b.co = best;
  if (best >= 0) { claims[best]++; b.tgt = nearestUncutIn(best, b.x, b.z); } else b.tgt = -1;
}

export function updateBot(b, dt) {
  let tx, tz;
  if (b.wander > 0) { b.wander -= dt; tx = b.x + Math.sin(b.h) * 5; tz = b.z + Math.cos(b.h) * 5; }
  else {
    if (b.tgt < 0 || cut[b.tgt]) pickTarget(b);
    b.tT += dt; if (b.tT > 7) { b.wander = 1.3; b.tT = 0; }
    if (b.tgt >= 0) { tx = -HALF + (b.tgt % G + .5) * CELL; tz = -HALF + (((b.tgt / G) | 0) + .5) * CELL; }
    else { tx = Math.sin(time * .2 + b.x) * 60; tz = Math.cos(time * .17 + b.z) * 60; }
  }
  const da = wrap(Math.atan2(tx - b.x, tz - b.z) - b.h), mt = 2.4 * dt;
  b.h = wrap(b.h + clamp(da + b.av + World.avoid(b), -mt, mt)); // [NETCODE v2] b.av steers around neighbours from the pair graph; [WORLD] and trunks
  b.v += (3.8 * Upgrade.speedOf(b) * Math.max(.22, Math.cos(da)) * b.slow * World.drag(b) - b.v) * Math.min(1, dt * 3); // [NETCODE v2] b.slow yields; [WORLD] tall grass drags small mowers
  b.x += Math.sin(b.h) * b.v * dt; b.z += Math.cos(b.h) * b.v * dt;
}

export function updatePlayer(dt) {
  let th = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - St.joyY;
  let st = (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0) - St.joyX;
  th = clamp(th, -1, 1); st = clamp(st, -1, 1);
  if (player.deadUntil) { player.v = 0; St.jumpReq = false; return; } // [FENCES] blown up: wait for the respawn
  if (keys.Space || St.jumpReq) Fences.jump(player); St.jumpReq = false; // [FENCES] Space or the touch Jump button
  const max = (keys.ShiftLeft || keys.ShiftRight ? 9.5 : 6.5) * Upgrade.speedOf(player); // [UPGRADE] gems
  const tv = (th > 0 ? th * max : th * 2.8) * World.drag(player); // [WORLD] tall grass is a crawl until coins grow the mower
  player.v += (tv - player.v) * Math.min(1, dt * (th ? 2.2 : 3));
  player.h = wrap(player.h + st * dt * 2.2 * clamp(player.v / 2.5, -1, 1));
  player.x += Math.sin(player.h) * player.v * dt; player.z += Math.cos(player.h) * player.v * dt;
}

// top-level setup
export function init() {
// ---------- player & bots ----------
COLORS = ['#e63946', '#f4a261', '#ffd23f', '#2a9d8f', '#4cc9f0', '#9b5de5', '#f15bb5', '#ff7f11', '#06d6a0', '#118ab2'];
NAMES = ['Swift', 'Lucky', 'Mossy', 'Turbo', 'Dewy', 'Clover', 'Sunny', 'Zippy', 'Breezy', 'Fern'];
myColor = COLORS[(Math.random() * COLORS.length) | 0];
myName = NAMES[(Math.random() * NAMES.length) | 0] + ' ' + (10 + ((Math.random() * 90) | 0));
player = { x: 0, z: -72, h: 0, v: 0, human: true, col: myColor, tag: null, name: myName, mowed: 0, me: true }; // [SCORE] name, mowed
player.tag = makeTag('You', myColor);
bots = [];
wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
clamp = (v, a, b) => v < a ? a : v > b ? b : v;
keys = {};
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' && e.target.type === 'range') return;
  keys[e.code] = true; if (St.title) return; /* [TITLE] */ if (e.code === 'KeyV') toggleView(); if (e.code === 'KeyG') toggleDbg(); // [NETCODE v2]
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => keys[e.code] = false);
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
St.joyX = 0; St.joyY = 0;
}
