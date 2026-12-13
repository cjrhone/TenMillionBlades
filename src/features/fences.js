// [FENCES] A low picket fence rises around every finished shape. If the same mower finishes another shape that
// touches or overlaps its fenced lawn, the two lawns merge: the old fence dissolves and a new one rises around
// the whole bigger lawn. Fences are knee-high: jump over them (Space, or Jump on touch screens). Drive into one
// without jumping and your mower explodes and restarts at the lawn edge as a beginner. Fences stay. Bots jump by themselves.
//
// GPU: every post and rail of every fence is one instance of a single InstancedMesh (one draw call). Each instance
// carries its birth and death time, and the shader grows it out of the ground and dissolves it with a noise
// threshold, so rising and dissolving cost no CPU work per frame.
import * as THREE from 'three';
import { St } from '../state.js';
import { HALF } from '../core/config.js';
import { scene, camera } from '../core/renderer.js';
import { G, CELL } from '../sim/coverage.js';
import { player } from '../mowers/agents.js';
import { Upgrade } from './upgrade.js';
import { actx } from '../fx/audio.js';
import { pop } from '../fx/popups.js';
import { hop, thud, bigBoom, smallBoom } from '../fx/sfx.js';
import { World } from '../world/lawnWorld.js';
import { Boom } from '../fx/boom.js';

const HEAT_MAX = 10; // seconds of tall grass before an engine blows
let heatShown = -1, warned = false;
function heatHud(k) {
  if (Math.abs(k - heatShown) < .01) return; heatShown = k;
  const el = document.getElementById('heat'), f = document.getElementById('heatFill'); if (!el) return;
  el.classList.toggle('on', k > .01); el.classList.toggle('hot', k > .7); f.style.width = (k * 100).toFixed(1) + '%';
  if (k > .7 && !warned) { warned = true; pop('Engine overheating! Get out of the tall grass', 'warn', { life: 2.2 }); } else if (k < .4) warned = false;
}
const CAP = 20000, SPACING = 1.5, POST_H = .5, RISE = .5, FADE = .9, JUMP = .75, PEAK = 1.2;
let im, aLife, life, terr, tid = 0, now = 0, top = 0;
const terrs = new Map(), free = [], pendingFree = [];
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), col = new THREE.Color(), white = new THREE.Color('#f6f1e4');

const alloc = () => free.length ? free.pop() : (top < CAP ? top++ : -1);

function put(slot, x, y, z, yaw, sx, sy, sz, born) {
  q.setFromAxisAngle(Y, yaw); m4.compose(p.set(x, y, z), q, s.set(sx, sy, sz)); im.setMatrixAt(slot, m4);
  im.setColorAt(slot, col); life[slot * 2] = born; life[slot * 2 + 1] = -1;
}

// ---------- border tracing: directed cell edges with the lawn on the left, linked into closed loops ----------
function loops(cells) {
  let a = G, b = G, c = 0, d = 0;
  for (const k of cells) { const i = k % G, j = (k / G) | 0; if (i < a) a = i; if (i > c) c = i; if (j < b) b = j; if (j > d) d = j; }
  const w = c - a + 3, h = d - b + 3, inS = new Uint8Array(w * h); // 1-cell margin all round
  for (const k of cells) inS[((k / G | 0) - b + 1) * w + (k % G - a + 1)] = 1;
  const W = w + 1, next = new Map(); // corner key -> list of corner keys
  const edge = (x0, y0, x1, y1) => { const k0 = y0 * W + x0; let l = next.get(k0); if (!l) next.set(k0, l = []); l.push(y1 * W + x1); };
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (!inS[y * w + x]) continue;
    if (!inS[(y - 1) * w + x]) edge(x, y, x + 1, y);
    if (!inS[y * w + x + 1]) edge(x + 1, y, x + 1, y + 1);
    if (!inS[(y + 1) * w + x]) edge(x + 1, y + 1, x, y + 1);
    if (!inS[y * w + x - 1]) edge(x, y + 1, x, y);
  }
  const out = [];
  for (const [k0] of next) {
    while (next.get(k0) && next.get(k0).length) {
      const pts = []; let k = k0, guard = 0;
      do {
        const l = next.get(k); if (!l || !l.length) break;
        const n = l.pop(); if (!l.length) next.delete(k);
        pts.push(-HALF + ((k % W) + a - 1) * CELL, -HALF + (((k / W) | 0) + b - 1) * CELL);
        k = n;
      } while (k !== k0 && ++guard < 100000);
      if (pts.length >= 8) out.push(pts);
    }
  }
  return out;
}

// walk a closed loop and drop posts every ~1.5 m; rails join neighbouring posts
function build(t) {
  const born = now + .25; col.copy(white).lerp(new THREE.Color(t.col || '#ffffff'), .3);
  for (const pts of loops(t.cells)) {
    const n = pts.length / 2; let per = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; per += Math.hypot(pts[j * 2] - pts[i * 2], pts[j * 2 + 1] - pts[i * 2 + 1]); }
    if (per < 4) continue; // a sliver around a tree trunk, say
    const cnt = Math.max(3, Math.round(per / SPACING)), stepL = per / cnt, posts = [];
    let i = 0, acc = 0, segL = 0, want = 0;
    for (let c = 0; c < cnt; c++, want += stepL) { // find the point at arc length `want`
      for (;;) {
        const j = (i + 1) % n; segL = Math.hypot(pts[j * 2] - pts[i * 2], pts[j * 2 + 1] - pts[i * 2 + 1]);
        if (acc + segL >= want || segL === 0 && i >= n - 1) break; acc += segL; i = (i + 1) % n;
      }
      const j = (i + 1) % n, f = segL > 0 ? (want - acc) / segL : 0;
      posts.push([pts[i * 2] + (pts[j * 2] - pts[i * 2]) * f, pts[i * 2 + 1] + (pts[j * 2 + 1] - pts[i * 2 + 1]) * f]);
    }
    posts.forEach(([x, z], c) => {
      const sl = alloc(); if (sl < 0) return; t.slots.push(sl);
      put(sl, x, 0, z, 0, .09, POST_H, .09, born + c * .012); // posts rise in a quick ripple round the lawn
      const [x2, z2] = posts[(c + 1) % posts.length], dx = x2 - x, dz = z2 - z, L = Math.hypot(dx, dz), yaw = Math.atan2(dx, dz);
      for (const y of [.17, .36]) { const r = alloc(); if (r < 0) return; t.slots.push(r); put(r, x + dx / 2, y, z + dz / 2, yaw, .04, .05, L, born + c * .012 + .1); }
    });
  }
  im.count = top; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; aLife.needsUpdate = true;
}

function dissolve(t) {
  for (const sl of t.slots) life[sl * 2 + 1] = now;
  pendingFree.push({ slots: t.slots, at: now + FADE + .1 }); aLife.needsUpdate = true;
}

// a mower finished a shape: claim its cells, merge with that mower's touching lawns, re-fence
function claim(m, cells) {
  const o = m.oid; if (!o || !cells.length) return;
  const touch = new Set();
  for (const k of cells) {
    const i = k % G, j = (k / G) | 0;
    for (const n of [k, i > 0 ? k - 1 : -1, i < G - 1 ? k + 1 : -1, j > 0 ? k - G : -1, j < G - 1 ? k + G : -1]) {
      if (n < 0) continue; const id = terr[n]; if (id && terrs.get(id) && terrs.get(id).owner === o) touch.add(id);
    }
  }
  const id = ++tid, t = { id, owner: o, col: m.col, slots: [], cells: [] };
  for (const old of touch) { const ot = terrs.get(old); for (const k of ot.cells) if (terr[k] === old) { terr[k] = id; t.cells.push(k); } dissolve(ot); terrs.delete(old); }
  for (const k of cells) { const e = terr[k]; if (e === id) continue; if (e && terrs.get(e) && terrs.get(e).owner !== o) continue; terr[k] = id; t.cells.push(k); }
  terrs.set(id, t); build(t);
  for (const mm of St.mowers) mm.fz = keyAt(mm.x, mm.z); // the lawn changed under them: that's not a crossing
}

// ---------- jumping ----------
function jump(m) { if (!(m.jumpT > 0) && !m.deadUntil) { m.jumpT = JUMP; if (m === player) hop(); } }
const phase = m => m.jumpT > 0 ? 1 - m.jumpT / JUMP : 0;
function hopY(m) { return m.jumpT > 0 ? Math.sin((1 - m.jumpT / JUMP) * Math.PI) * PEAK * Math.sqrt(m.sz || 1) : 0; }
const air = m => hopY(m) > .12; // airborne mowers don't cut
const keyAt = (x, z) => {
  const i = Math.max(0, Math.min(G - 1, Math.floor((x + HALF) / CELL))), j = Math.max(0, Math.min(G - 1, Math.floor((z + HALF) / CELL)));
  const id = terr[j * G + i], t = id ? terrs.get(id) : null; return t ? t.owner : 0; // merges keep the owner, so a merge is not a crossing
};

// ---------- crash ----------
// [HAZARDS] every way a mower can blow up: fence, tree, overheating, or a bigger mower mowing it down
const WHY = {
  fence: () => 'You hit a fence! Jump with Space',
  tree: () => 'You crashed into a tree!',
  heat: () => 'Your engine overheated in the tall grass!',
  crushed: by => `Mowed down by ${by && by !== player ? by.name || 'a bigger mower' : 'a bigger mower'}!`
};
function shake(amp, ms) { const t = performance.now(), left = St.shakeAt ? (1 - (t - St.shakeAt) / (St.shakeMs || 900)) * (St.shakeAmp || 0) : 0; if (amp >= left) { St.shakeAt = t; St.shakeAmp = amp; St.shakeMs = ms; } }
function explode(m, why = 'fence', by = null) {
  if (m.deadUntil) return;
  const me = m === player;
  Boom.explode(m.x, m.z, me);
  m.jumpT = 0; m.v = 0; m.fz = undefined; m.heat = 0;
  if (me) {
    bigBoom(); pop('BOOM!', 'big', { life: 1.6, rise: 80 });
    Upgrade.flash(WHY[why](by) + ' Starting over as a beginner mower');
    const t = performance.now(); St.slowAt = t; shake(.45, 900); // slow-motion beat and a big shake (see loop.js)
    m.deadUntil = t + 1700;                                       // the wreck holds the camera before the respawn
  } else {
    const d = Math.hypot(m.x - camera.position.x, m.z - camera.position.z);
    if (d < 70) { shake(.05 + .2 * (1 - d / 70), 380); if (d < 40) smallBoom(1 - d / 40); } // every blast gives a small random shake, stronger when close
    Upgrade.respawn(m);
  }
}

function tick(dt) {
  now += dt; im.material.userData.uNow.value = now;
  while (pendingFree.length && pendingFree[0].at <= now) {
    const f = pendingFree.shift();
    for (const sl of f.slots) { m4.makeScale(0, 0, 0); im.setMatrixAt(sl, m4); life[sl * 2 + 1] = -1; free.push(sl); }
    im.instanceMatrix.needsUpdate = true;
  }
  for (const m of St.mowers) {
    if (m.deadUntil) { if (performance.now() >= m.deadUntil) { m.deadUntil = 0; Upgrade.respawn(m); m.fz = undefined; m.lx = undefined; } continue; }
    const demo = St.title && m === player; // the title-screen demo never blows up
    if (!m.remote && !demo) { // [HAZARDS] trees and engine heat
      if (m.treeHit) { m.treeHit = false; explode(m, 'tree'); continue; }
      const tall = !(m.jumpT > 0) && Math.abs(m.v || 0) > .3 && World.drag(m) < .95; // pushing into grass taller than the mower can take
      m.heat = Math.max(0, (m.heat || 0) + (tall ? dt : -dt * .6));
      if (m.heat >= HEAT_MAX) { explode(m, 'heat'); continue; }
      if (m.heat > HEAT_MAX * .5 && Math.random() < dt * (4 + 14 * m.heat / HEAT_MAX)) Boom.smoke(m.x, .9 * (m.sz || 1) + hopY(m), m.z); // smoke when hot
      if (m === player) heatHud(m.heat / HEAT_MAX);
    }
    if (m.jumpT > 0) { m.jumpT -= dt; if (m.jumpT <= 0 && !m.remote) { if (m === player) thud(Math.sqrt(m.sz || 1)); Boom.dust(m.x, m.z); } } // landing
    const key = keyAt(m.x, m.z);
    const tele = m.lx !== undefined && (m.x - m.lx) ** 2 + (m.z - m.lz) ** 2 > 9; m.lx = m.x; m.lz = m.z; // respawns and net corrections aren't crossings
    const auto = !m.remote && (m !== player || St.title); // bots (and the title-screen demo) jump on their own
    if (auto && !(m.jumpT > 0)) { const la = Math.max(.9, Math.abs(m.v || 0) * .32) * Math.sqrt(m.sz || 1); if (keyAt(m.x + Math.sin(m.h) * la, m.z + Math.cos(m.h) * la) !== key) jump(m); }
    if (m.fz !== undefined && key !== m.fz && !tele && !m.remote && !demo && hopY(m) < POST_H * .9) { explode(m); continue; } // other players explode on their own screens
    m.fz = key;
  }
}

function reset() {
  terr.fill(0); terrs.clear(); free.length = 0; pendingFree.length = 0; top = 0; im.count = 0;
  for (const m of St.mowers || []) { m.fz = undefined; m.jumpT = 0; m.heat = 0; if (m.deadUntil) { m.deadUntil = 0; Upgrade.respawn(m); } }
}

function init() {
  terr = new Int32Array(G * G);
  const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0); // base at y = 0 so posts grow out of the ground
  life = new Float32Array(CAP * 2).fill(-1);
  aLife = new THREE.InstancedBufferAttribute(life, 2); aLife.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aLife', aLife);
  const mat = new THREE.MeshStandardMaterial({ roughness: .8, metalness: 0 });
  mat.userData.uNow = { value: 0 };
  mat.onBeforeCompile = sh => {
    sh.uniforms.uNow = mat.userData.uNow;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aLife; uniform float uNow; varying float vDie; varying vec3 vWP;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float grow = smoothstep(aLife.x, aLife.x + ${RISE.toFixed(2)}, uNow);
        transformed.y *= grow;
        vDie = aLife.y >= 0.0 ? clamp((uNow - aLife.y) / ${FADE.toFixed(2)}, 0.0, 1.0) : 0.0;`)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vDie; varying vec3 vWP;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float dn = fract(sin(dot(floor(vWP * 16.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        if (dn < vDie) discard;`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if (vDie > 0.0 && dn < vDie + 0.15) gl_FragColor.rgb += vec3(1.0, 0.85, 0.4) * 1.5; // glowing edge as it dissolves`);
  };
  im = new THREE.InstancedMesh(geo, mat, CAP);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.count = 0; im.frustumCulled = false;
  im.setColorAt(0, white); im.instanceColor.setUsage(THREE.DynamicDrawUsage);
  scene.add(im);
  Upgrade.setExplode(explode); // [HAZARDS] crushes go through the same explosion
  window.__fences = { claim, terrs, get top() { return top; }, get free() { return free.length; } }; // test handle
}

export const Fences = { init, claim, tick, reset, hopY, jump, air, phase, explode };
