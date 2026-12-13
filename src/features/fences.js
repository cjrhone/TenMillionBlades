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
import { scene } from '../core/renderer.js';
import { G, CELL } from '../sim/coverage.js';
import { player } from '../mowers/agents.js';
import { Upgrade } from './upgrade.js';
import { actx } from '../fx/audio.js';
import { pop } from '../fx/popups.js';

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
function jump(m) { if (!(m.jumpT > 0)) m.jumpT = JUMP; }
function hopY(m) { return m.jumpT > 0 ? Math.sin((1 - m.jumpT / JUMP) * Math.PI) * PEAK * Math.sqrt(m.sz || 1) : 0; }
const air = m => hopY(m) > .12; // airborne mowers don't cut
const keyAt = (x, z) => {
  const i = Math.max(0, Math.min(G - 1, Math.floor((x + HALF) / CELL))), j = Math.max(0, Math.min(G - 1, Math.floor((z + HALF) / CELL)));
  const id = terr[j * G + i], t = id ? terrs.get(id) : null; return t ? t.owner : 0; // merges keep the owner, so a merge is not a crossing
};

// ---------- explosion ----------
const XN = 900; let xPos, xVel, xLife, xCol, xGeo, xHead = 0;
const XPAL = [[1, .55, .1], [1, .25, .05], [1, .85, .3], [.15, .15, .15], [.3, .3, .3]];
function explode(m) {
  for (let c = 0; c < 160; c++) {
    const i = xHead, a = Math.random() * 6.283, sp = 2 + Math.random() * 6; xHead = (xHead + 1) % XN;
    xPos[i * 3] = m.x; xPos[i * 3 + 1] = .5; xPos[i * 3 + 2] = m.z;
    xVel[i * 3] = Math.cos(a) * sp; xVel[i * 3 + 1] = 2 + Math.random() * 7; xVel[i * 3 + 2] = Math.sin(a) * sp; xLife[i] = .7 + Math.random() * .9;
    const p = XPAL[(Math.random() * XPAL.length) | 0]; xCol[i * 3] = p[0]; xCol[i * 3 + 1] = p[1]; xCol[i * 3 + 2] = p[2];
  }
  xGeo.attributes.color.needsUpdate = true;
  if (m === player) {
    boom(); pop('BOOM!', 'big', { life: 1.4, rise: 80 });
    Upgrade.flash('You hit a fence! Starting over as a beginner mower. Jump with Space');
  }
  Upgrade.respawn(m); m.fz = undefined; m.jumpT = 0;
}
function boom() {
  if (!actx || !St.soundOn) return;
  try {
    const t0 = actx.currentTime, len = .7, buf = actx.createBuffer(1, actx.sampleRate * len | 0, actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.5);
    const src = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
    src.buffer = buf; f.type = 'lowpass'; f.frequency.setValueAtTime(1800, t0); f.frequency.exponentialRampToValueAtTime(120, t0 + len);
    g.gain.value = .35; src.connect(f); f.connect(g); g.connect(actx.destination); src.start(t0);
  } catch (e) { }
}
function stepX(dt) {
  for (let i = 0; i < XN; i++) {
    if (xLife[i] <= 0) continue; xLife[i] -= dt; if (xLife[i] <= 0) { xPos[i * 3 + 1] = -50; continue; }
    xVel[i * 3 + 1] -= 14 * dt; xPos[i * 3] += xVel[i * 3] * dt; xPos[i * 3 + 1] = Math.max(.05, xPos[i * 3 + 1] + xVel[i * 3 + 1] * dt); xPos[i * 3 + 2] += xVel[i * 3 + 2] * dt;
  }
  xGeo.attributes.position.needsUpdate = true;
}

function tick(dt) {
  now += dt; im.material.userData.uNow.value = now;
  while (pendingFree.length && pendingFree[0].at <= now) {
    const f = pendingFree.shift();
    for (const sl of f.slots) { m4.makeScale(0, 0, 0); im.setMatrixAt(sl, m4); life[sl * 2 + 1] = -1; free.push(sl); }
    im.instanceMatrix.needsUpdate = true;
  }
  stepX(dt);
  for (const m of St.mowers) {
    if (m.jumpT > 0) m.jumpT -= dt;
    const key = keyAt(m.x, m.z);
    const tele = m.lx !== undefined && (m.x - m.lx) ** 2 + (m.z - m.lz) ** 2 > 9; m.lx = m.x; m.lz = m.z; // respawns and net corrections aren't crossings
    const auto = !m.remote && (m !== player || St.title); // bots (and the title-screen demo) jump on their own
    if (auto && !(m.jumpT > 0)) { const la = Math.max(.9, Math.abs(m.v || 0) * .32) * Math.sqrt(m.sz || 1); if (keyAt(m.x + Math.sin(m.h) * la, m.z + Math.cos(m.h) * la) !== key) jump(m); }
    if (m.fz !== undefined && key !== m.fz && !tele && !m.remote && hopY(m) < POST_H * .9) { explode(m); continue; } // other players explode on their own screens
    m.fz = key;
  }
}

function reset() {
  terr.fill(0); terrs.clear(); free.length = 0; pendingFree.length = 0; top = 0; im.count = 0;
  for (const m of St.mowers || []) { m.fz = undefined; m.jumpT = 0; }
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
  xPos = new Float32Array(XN * 3).fill(-50); xVel = new Float32Array(XN * 3); xLife = new Float32Array(XN); xCol = new Float32Array(XN * 3);
  xGeo = new THREE.BufferGeometry();
  xGeo.setAttribute('position', new THREE.BufferAttribute(xPos, 3).setUsage(THREE.DynamicDrawUsage));
  xGeo.setAttribute('color', new THREE.BufferAttribute(xCol, 3).setUsage(THREE.DynamicDrawUsage));
  const xp = new THREE.Points(xGeo, new THREE.PointsMaterial({ size: .22, vertexColors: true })); xp.frustumCulled = false; scene.add(xp);
  window.__fences = { terrs, get top() { return top; }, get free() { return free.length; } }; // test handle
}

export const Fences = { init, claim, tick, reset, hopY, jump, air };
