// [SHAPES] Closed-shape auto-mow.
// Mow a closed loop, mow at least 75% of what's inside it, and the rest of the inside glows, sparkles,
// cuts itself and bursts into confetti. The credit goes to the mower that drew the loop.
//
// The math is the discrete Jordan curve theorem: on the 0.5 m coverage grid, flood in from the edge of
// the mower's trail box through every cell that this mower did NOT cut (4-connected). Whatever the flood
// can't reach is sealed inside this mower's trail. Each sealed piece is a candidate shape. It completes when
//   - it holds some uncut grass ("holes"),
//   - no cell inside it was cut by any other mower (an intrusion blocks it for good),
//   - at least 75% of its inside is this mower's own mowing. "Inside" leaves out the loop's own wall and any
//     trail tails, by ignoring own cells within one swath-width of the outside.
// A crossing by another mower leaves a gap of their cells in the wall, the flood leaks in and there is no
// shape. This mower's own finished shapes count as its own mowing, so circling one of them is allowed.
import * as THREE from 'three';
import { St } from '../state.js';
import { HALF } from '../core/config.js';
import { scene, raw } from '../core/renderer.js';
import { G, CELL, cut, own, setCut } from '../sim/coverage.js';
import { World } from '../world/lawnWorld.js';
import { fsScene, fsVS, rtPass } from '../sim/cutMask.js';
import { player, bots } from '../mowers/agents.js';
import { actx } from '../fx/audio.js';
import { pop } from '../fx/popups.js';
import { Progress } from './shapeProgress.js';
import { Fences } from './fences.js';
import { Upgrade } from './upgrade.js';

const FILL_AT = .75, MIN_INSIDE = 40, CHECK_EVERY = .35, GLOW_LEAD = .8, LIFE = 2.2;
let claimS, cd, N = 0, frameN = 0, vis, lab, nearS, dist, stack, comp, fillData, fillTex, fillMat, rr = 0, clock = 0, outSeq = 0;
const fx = [], outbox = [], dbg = {};

export const oidOf = m => m.oid || (m.oid = (St.oidN = ((St.oidN || 0) % 65000) + 1));

function touch(m, x, z, r) { // grow this mower's trail box (in cells)
  const i0 = Math.max(0, Math.floor((x - r + HALF) / CELL)), i1 = Math.min(G - 1, Math.floor((x + r + HALF) / CELL));
  const j0 = Math.max(0, Math.floor((z - r + HALF) / CELL)), j1 = Math.min(G - 1, Math.floor((z + r + HALF) / CELL));
  const b = m.bb; if (!b) m.bb = [i0, j0, i1, j1]; else { if (i0 < b[0]) b[0] = i0; if (j0 < b[1]) b[1] = j0; if (i1 > b[2]) b[2] = i1; if (j1 > b[3]) b[3] = j1; }
  m.dirty = true;
}

// ---------- detection ----------
function check(m) {
  const id = m.oid, b = m.bb; if (!id || !b) return;
  const i0 = Math.max(0, b[0] - 1), j0 = Math.max(0, b[1] - 1), i1 = Math.min(G - 1, b[2] + 1), j1 = Math.min(G - 1, b[3] + 1);
  if (i1 - i0 < 6 || j1 - j0 < 6) return;
  dbg.n = 0; dbg.box = [i0, j0, i1, j1];
  const g = ++N, mine = k => cut[k] === 1 && own[k] === id;
  // 1) outside: flood from the box border through every cell this mower didn't cut
  let sp = 0;
  const push = k => { if (vis[k] !== g && !mine(k)) { vis[k] = g; stack[sp++] = k; } };
  for (let i = i0; i <= i1; i++) { push(j0 * G + i); push(j1 * G + i); }
  for (let j = j0; j <= j1; j++) { push(j * G + i0); push(j * G + i1); }
  while (sp) {
    const k = stack[--sp], i = k % G, j = (k / G) | 0;
    if (i > i0) push(k - 1); if (i < i1) push(k + 1); if (j > j0) push(k - G); if (j < j1) push(k + G);
  }
  // 2) distance from the outside, a few layers deep, so the loop's wall and trail tails don't count as "inside"
  const D = Math.ceil(1.3 * (m.sz || 1)); // about half a swath
  let qh = 0, qt = 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const k = j * G + i; if (vis[k] === g) continue;
    const edge = i === 0 || j === 0 || i === G - 1 || j === G - 1 || vis[k - 1] === g || vis[k + 1] === g || vis[k - G] === g || vis[k + G] === g;
    if (edge) { dist[k] = 1; nearS[k] = g; stack[qt++] = k; }
  }
  while (qh < qt) {
    const k = stack[qh++], d = dist[k]; if (d >= D) continue;
    const i = k % G, j = (k / G) | 0;
    const add = n => { if (vis[n] !== g && nearS[n] !== g) { nearS[n] = g; dist[n] = d + 1; stack[qt++] = n; } };
    if (i > i0) add(k - 1); if (i < i1) add(k + 1); if (j > j0) add(k - G); if (j < j1) add(k + G);
  }
  const near = k => nearS[k] === g; // within D of the outside
  const isP = m === player, mineShapes = isP ? [] : null;
  // 3) each sealed piece: count inside cells
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const s = j * G + i; if (vis[s] === g || lab[s] === g) continue;
    let n = 0, h = 0, inner = 0, intr = 0, tot = 0; sp = 0; lab[s] = g; stack[sp++] = s;
    while (sp) {
      const k = stack[--sp]; comp[n++] = k;
      if (!cut[k]) { h++; tot++; }
      else if (own[k] === id) { if (!near(k)) { inner++; tot++; } }
      else if (own[k] !== 0) intr++;
      const ci = k % G, cj = (k / G) | 0;
      if (ci > i0) { const q = k - 1; if (vis[q] !== g && lab[q] !== g) { lab[q] = g; stack[sp++] = q; } }
      if (ci < i1) { const q = k + 1; if (vis[q] !== g && lab[q] !== g) { lab[q] = g; stack[sp++] = q; } }
      if (cj > j0) { const q = k - G; if (vis[q] !== g && lab[q] !== g) { lab[q] = g; stack[sp++] = q; } }
      if (cj < j1) { const q = k + G; if (vis[q] !== g && lab[q] !== g) { lab[q] = g; stack[sp++] = q; } }
    }
    if (n > (dbg.n || 0)) Object.assign(dbg, { n, h, inner, intr, tot, D });
    if (h > 0 && tot >= MIN_INSIDE && isP && !(intr === 0 && inner >= FILL_AT * tot)) {
      // [SHAPES] your shape in progress: centre, % mowed and an outline for the fairy sparkles
      let sx = 0, sz = 0, c = 0; const ol = [];
      for (let x = 0; x < n; x++) {
        const k = comp[x], ci = k % G, cj = (k / G) | 0;
        if (!cut[k] || (own[k] === id && !near(k))) { sx += ci; sz += cj; c++; }
        else if (own[k] === id && dist[k] === 1) ol.push(k);
      }
      const step = Math.max(1, ol.length / 160), out = new Float32Array(Math.ceil(ol.length / step) * 2); let o = 0;
      for (let x = 0; x < ol.length && o < out.length; x += step) { const k = ol[x | 0]; out[o++] = -HALF + (k % G + .5) * CELL; out[o++] = -HALF + (((k / G) | 0) + .5) * CELL; }
      mineShapes.push({ x: -HALF + (sx / c + .5) * CELL, z: -HALF + (sz / c + .5) * CELL, pct: inner / tot, blocked: intr > 0, ol: out.subarray(0, o), r: Math.sqrt(tot) * CELL * .5 });
    }
    if (h > 0 && intr === 0 && tot >= MIN_INSIDE && inner >= FILL_AT * tot) {
      const holes = [], glow = [];
      for (let x = 0; x < n; x++) { const k = comp[x]; if (!cut[k]) { holes.push(k); glow.push(k); } else if (own[k] === id && !near(k)) glow.push(k); }
      // area: the inside grown back out by D cells, so it takes in the loop's wall but not trail tails hanging off it
      const gs = ++N, area = glow.slice(); for (const k of area) { claimS[k] = gs; cd[k] = 0; }
      for (let x = 0; x < area.length; x++) {
        const k = area[x]; if (cd[k] >= D) continue; const ci = k % G, cj = (k / G) | 0;
        const add = q => { if (claimS[q] !== gs && lab[q] === g && cut[q] && (own[q] === id || own[q] === 0)) { claimS[q] = gs; cd[q] = cd[k] + 1; area.push(q); } };
        if (ci > i0) add(k - 1); if (ci < i1) add(k + 1); if (cj > j0) add(k - G); if (cj < j1) add(k + G);
      }
      start(m, holes, glow, true, area);
    }
  }
  if (isP) Progress.set(mineShapes);
}
// ---------- effect: glow, then cut, confetti ----------
function glowMesh(cells) {
  let a = G, b = G, c = 0, d = 0;
  for (const k of cells) { const i = k % G, j = (k / G) | 0; if (i < a) a = i; if (i > c) c = i; if (j < b) b = j; if (j > d) d = j; }
  const w = c - a + 1, h = d - b + 1, data = new Uint8Array(w * h);
  for (const k of cells) data[((k / G | 0) - b) * w + (k % G - a)] = 255;
  const tex = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const mat = raw({
    uniforms: { uM: { value: tex }, uT: { value: 0 }, uS: { value: new THREE.Vector2(w, h) }, uTime: { value: 0 } },
    vertexShader: `in vec3 position; in vec2 uv; uniform mat4 modelViewMatrix, projectionMatrix; out vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D uM; uniform float uT, uTime; uniform vec2 uS; in vec2 vUv; out vec4 o;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        float m = texture(uM, vUv).r; if (m < 0.01) discard;
        float env = smoothstep(0.0, 0.3, uT) * (1.0 - smoothstep(${(GLOW_LEAD + .4).toFixed(2)}, ${LIFE.toFixed(2)}, uT));
        vec2 c = floor(vUv * uS * 2.0);
        float sp = step(0.9, hash(c + floor(uTime * 12.0)));
        float sweep = exp(-pow((vUv.x + vUv.y) * 0.5 - (uT * 1.4 - 0.2), 2.0) * 40.0);
        vec3 col = mix(vec3(1.0, 0.82, 0.25), vec3(1.0), sp + sweep * 0.6);
        float a = m * env * (0.35 + 0.65 * sp + 0.8 * sweep);
        o = vec4(col * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w * CELL, h * CELL).rotateX(-Math.PI / 2), mat);
  // PlaneGeometry uv.v runs +y before the rotation, which becomes -z: flip so v follows +z like the grid
  const uv = mesh.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  mesh.position.set(-HALF + (a + w / 2) * CELL, .55, -HALF + (b + h / 2) * CELL); mesh.renderOrder = 4; mesh.frustumCulled = false;
  scene.add(mesh); return mesh;
}

function start(m, holes, glow, local, area) {
  const e = { m, holes, glow, area: area || glow, t: 0, done: false, mesh: glowMesh(glow) };
  fx.push(e); m.shaping = true;
  if (local && !m.remote) { // tell online players: hole cells as row runs
    const d = encode(e.area); if (d.length < 1800) { outbox.push({ q: ++outSeq, i: m === player ? 0 : bots.indexOf(m) + 1, d, t: clock }); }
  }
}

function land(e) {
  const m = e.m, o = oidOf(m); let w = 0, n = 0;
  for (const k of e.holes) {
    const i = k % G, j = (k / G) | 0;
    if (setCut(i, j, o)) { n++; w += World.cellWeight(k); }
  }
  // the GPU mask gets the whole shape, so slivers the mower's soft-edged stamp left between stripes go too
  for (const k of e.area) fillData[k] = 255;
  m.mowed = (m.mowed || 0) + w;
  fillTex.needsUpdate = true; rtPass(fsScene, fillMat); for (const k of e.area) fillData[k] = 0;
  confetti(e.glow);
  if (!m.remote) Upgrade.bonus(m, Math.min(12, 3 + Math.floor(e.area.length / 120))); // [SHAPES] bonus coins, more for bigger shapes
  Fences.claim(m, e.area); // [FENCES] fence the new lawn, merging with this mower's touching lawns
  if (m === player) {
    pop('SHAPE COMPLETE!', 'big', { life: 2, rise: 100 });
    if (w) pop(`+${(w / World.totalW * 100).toFixed(2)}% of the lawn`, 'coin', { life: 2 });
    chime();
  }
  m.shaping = false; m.dirty = true;
}

function chime() {
  if (!actx || !St.soundOn) return;
  try {
    const t0 = actx.currentTime;
    [523, 659, 784, 1047, 1319].forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = t0 + i * .07;
      o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.08, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .5);
      o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + .55);
    });
  } catch (err) { }
}

// ---------- confetti ----------
const CN = 4000; let cPos, cVel, cLife, cGeo, cCol, cHead = 0, cPts;
const PAL = [[1, .82, .25], [1, .36, .45], [.3, .8, 1], [.55, 1, .45], [.8, .5, 1], [1, 1, 1]];
function confetti(cells) {
  const n = Math.min(900, 80 + cells.length * 1.5 | 0);
  for (let c = 0; c < n; c++) {
    const k = cells[(Math.random() * cells.length) | 0], i = cHead; cHead = (cHead + 1) % CN;
    cPos[i * 3] = -HALF + (k % G + Math.random()) * CELL; cPos[i * 3 + 1] = .4 + Math.random() * .4; cPos[i * 3 + 2] = -HALF + (((k / G) | 0) + Math.random()) * CELL;
    cVel[i * 3] = (Math.random() - .5) * 2.5; cVel[i * 3 + 1] = 3 + Math.random() * 4; cVel[i * 3 + 2] = (Math.random() - .5) * 2.5;
    cLife[i] = 1.4 + Math.random() * 1.2;
    const p = PAL[(Math.random() * PAL.length) | 0]; cCol[i * 3] = p[0]; cCol[i * 3 + 1] = p[1]; cCol[i * 3 + 2] = p[2];
  }
  cGeo.attributes.color.needsUpdate = true;
}
function stepConfetti(dt) {
  let any = false;
  for (let i = 0; i < CN; i++) {
    if (cLife[i] <= 0) continue; any = true;
    cLife[i] -= dt; if (cLife[i] <= 0) { cPos[i * 3 + 1] = -50; continue; }
    const vy = cVel[i * 3 + 1] - 7 * dt; cVel[i * 3 + 1] = Math.max(-1.6, vy); // light paper: slow terminal fall
    const fl = Math.sin(clock * 9 + i) * .9;
    cPos[i * 3] += (cVel[i * 3] + fl) * dt; cPos[i * 3 + 1] = Math.max(.03, cPos[i * 3 + 1] + cVel[i * 3 + 1] * dt); cPos[i * 3 + 2] += (cVel[i * 3 + 2] + fl * .6) * dt;
    cVel[i * 3] *= .985; cVel[i * 3 + 2] *= .985;
  }
  if (any) cGeo.attributes.position.needsUpdate = true;
}

// ---------- net: hole cells as row runs, "i0.j0.w|row|row" with "start+len" runs in base 36 ----------
function encode(cells) {
  let a = G, b = G, c = 0, d = 0;
  for (const k of cells) { const i = k % G, j = (k / G) | 0; if (i < a) a = i; if (i > c) c = i; if (j < b) b = j; if (j > d) d = j; }
  const w = c - a + 1, h = d - b + 1, bits = new Uint8Array(w * h);
  for (const k of cells) bits[((k / G | 0) - b) * w + (k % G - a)] = 1;
  const rows = [];
  for (let y = 0; y < h; y++) {
    const runs = []; let x = 0;
    while (x < w) { if (!bits[y * w + x]) { x++; continue; } const s = x; while (x < w && bits[y * w + x]) x++; runs.push(s.toString(36) + '+' + (x - s).toString(36)); }
    rows.push(runs.join(' '));
  }
  return [a, b, w].map(v => v.toString(36)).join('.') + '|' + rows.join('|');
}
function decode(s) {
  if (typeof s !== 'string' || s.length > 2000) return null;
  const parts = s.split('|'), hd = parts[0].split('.').map(v => parseInt(v, 36));
  if (hd.length !== 3 || hd.some(v => !(v >= 0 && v <= G))) return null;
  const [a, b, w] = hd, cells = [];
  for (let y = 1; y < parts.length; y++) {
    const j = b + y - 1; if (j >= G) break; if (!parts[y]) continue;
    for (const r of parts[y].split(' ')) {
      const [s0, l0] = r.split('+'), x = parseInt(s0, 36), l = parseInt(l0, 36);
      if (!(x >= 0 && l > 0 && x + l <= w && a + x + l <= G)) continue;
      for (let i = a + x; i < a + x + l; i++) cells.push(j * G + i);
    }
  }
  return cells.length ? cells : null;
}
// called from the lobby presence handler with another player's recent fills
function remote(r, list) {
  if (!Array.isArray(list)) return;
  r.flq = r.flq || 0;
  for (const f of list.slice(0, 6)) {
    if (!Array.isArray(f) || typeof f[0] !== 'number' || f[0] <= r.flq) continue;
    r.flq = f[0];
    const m = f[1] === 0 ? r.me : r.bots[f[1] - 1]; if (!m) continue;
    const cells = decode(f[2]); if (!cells) continue;
    start(m, cells.filter(k => !cut[k]), cells, false, cells);
  }
}
const outgoing = () => outbox.length ? outbox.map(f => [f.q, f.i, f.d]) : null;

// ---------- frame ----------
function tick(dt) {
  clock += dt;
  for (let i = fx.length - 1; i >= 0; i--) {
    const e = fx[i]; e.t += dt; e.mesh.material.uniforms.uT.value = e.t; e.mesh.material.uniforms.uTime.value = clock;
    if (!e.done && e.t >= GLOW_LEAD) { e.done = true; land(e); }
    if (e.t >= LIFE) { scene.remove(e.mesh); e.mesh.geometry.dispose(); e.mesh.material.uniforms.uM.value.dispose(); e.mesh.material.dispose(); fx.splice(i, 1); }
  }
  while (outbox.length && clock - outbox[0].t > 6) outbox.shift();
  stepConfetti(dt);
  Progress.step(dt);
  Fences.tick(dt);
  // one local mower per frame, round robin, only if it has cut something since its last check
  if (++frameN % 3) return; // at most one check every third frame
  const list = [player, ...bots];
  for (let tries = 0; tries < list.length; tries++) {
    rr = (rr + 1) % list.length; const m = list[rr];
    const since = clock - (m.shT || 0);
    if (m.shaping || since < (m === player ? CHECK_EVERY : 1.2) || !(m.dirty || (m === player && since > 1))) continue; // you are re-checked every second anyway, so the counter notices intrusions // bots are checked less often
    m.dirty = false; m.shT = clock; check(m); break;
  }
}

function reset() {
  for (const e of fx) { scene.remove(e.mesh); e.mesh.geometry.dispose(); e.mesh.material.dispose(); e.m.shaping = false; }
  fx.length = 0; outbox.length = 0; Progress.set([]);
  Fences.reset();
  for (const m of [player, ...bots]) { m.bb = null; m.dirty = false; m.shaping = false; }
}

export function init() {
  vis = new Int32Array(G * G); lab = new Int32Array(G * G); nearS = new Int32Array(G * G); claimS = new Int32Array(G * G); cd = new Uint8Array(G * G); dist = new Uint8Array(G * G); stack = new Int32Array(G * G); comp = new Int32Array(G * G);
  fillData = new Uint8Array(G * G);
  fillTex = new THREE.DataTexture(fillData, G, G, THREE.RedFormat, THREE.UnsignedByteType);
  fillTex.magFilter = fillTex.minFilter = THREE.NearestFilter;
  fillMat = raw({ uniforms: { uF: { value: fillTex } }, vertexShader: fsVS,
    fragmentShader: `uniform sampler2D uF; in vec2 vUv; out vec4 o; void main(){ if (texture(uF, vUv).r < 0.5) discard; o = vec4(1.0, 0.5, 1.0, 1.0); }`,
    depthTest: false, depthWrite: false });
  cPos = new Float32Array(CN * 3).fill(-50); cVel = new Float32Array(CN * 3); cLife = new Float32Array(CN); cCol = new Float32Array(CN * 3);
  cGeo = new THREE.BufferGeometry();
  cGeo.setAttribute('position', new THREE.BufferAttribute(cPos, 3).setUsage(THREE.DynamicDrawUsage));
  cGeo.setAttribute('color', new THREE.BufferAttribute(cCol, 3).setUsage(THREE.DynamicDrawUsage));
  cPts = new THREE.Points(cGeo, new THREE.PointsMaterial({ size: .13, vertexColors: true, sizeAttenuation: true }));
  cPts.frustumCulled = false; scene.add(cPts);
  Progress.init();
  Fences.init();
  window.__shapes = { remote, dbg, fx, check, own: () => own, cut: () => cut, get outbox() { return outbox; }, encode, decode }; // test handle
}

export const Shapes = { touch, tick, reset, remote, outgoing, decode, pending: () => outbox }; // [ONLINE] decode/pending feed src/net/online.js
