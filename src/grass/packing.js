// src/grass/packing.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { St } from '../state.js';
import { World } from '../world/lawnWorld.js';
import { PACK_CTR, PACK_JIT, isTouch } from '../core/config.js';
import { raw, renderer } from '../core/renderer.js';
import { bladeGeo, grassVS } from './grass.js';
import { MS } from '../sim/multiscale.js';

export let HEX, bladeWidth, MEAS, MPATCH, meas, packCache;

export function hexGrid(g, s) { return [Math.max(4, Math.round(g * Math.sqrt(s * HEX))), Math.max(2, 2 * Math.round(g * Math.sqrt(s / HEX) / 2))]; }

export function measInit() {
  const flat = new THREE.DataTexture(new Uint8Array([0, 128, 128, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType); flat.needsUpdate = true;
  const mat = raw({ uniforms: { ...MS.uniforms, uMsMode: { value: 0 }, uMsLod: { value: 0 }, uLevel: { value: World.flatTex } /* [WORLD] measure at normal height */, uMask: { value: flat }, // [MERGE] multiscale uniforms present but sim off
    uTime: { value: 0 }, uCam: { value: new THREE.Vector3(St.CH / 2, 5, St.CH / 2) }, uFogR: { value: new THREE.Vector2(1e5, 2e5) }, uCH: { value: St.CH },
    uG: { value: new THREE.Vector2(100, 100) }, uWidth: { value: .04 }, uPack: { value: 0 }, uJit: { value: PACK_JIT }, uCtr: { value: PACK_CTR } },
    vertexShader: grassVS, fragmentShader: `in vec3 vCol; in float vFogF; out vec4 o; void main(){ o = vec4(1.0, vCol.g*0.0, vFogF*0.0, 1.0); }`, side: THREE.DoubleSide });
  const geo = bladeGeo([0, .4, .72]);
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false;
  const sc = new THREE.Scene(); sc.add(mesh);
  const cam = new THREE.OrthographicCamera(-MPATCH / 2, MPATCH / 2, MPATCH / 2, -MPATCH / 2, 0.1, 20);
  cam.up.set(0, 0, -1);
  const rt = new THREE.WebGLRenderTarget(MEAS, MEAS, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  meas = { mat, geo, mesh, sc, cam, rt, buf: new Uint8Array(MEAS * MEAS * 4) };
}

export function coverage(gx, gz, pack, width, jit, ctr) {
  if (!meas) measInit();
  // [MERGE] chunk size can change under auto-tune, so the patch is re-centred on the current chunk every call
  meas.mesh.position.set(St.CH / 2, 0, St.CH / 2); meas.mesh.updateMatrixWorld();
  meas.cam.position.set(St.CH / 2, 5, St.CH / 2); meas.cam.lookAt(St.CH / 2, 0, St.CH / 2);
  const u = meas.mat.uniforms; u.uCH.value = St.CH; u.uCam.value.set(St.CH / 2, 5, St.CH / 2);
  u.uG.value.set(gx, gz); u.uPack.value = pack; u.uWidth.value = width;
  u.uJit.value = jit === undefined ? PACK_JIT : jit; u.uCtr.value = ctr === undefined ? PACK_CTR : ctr;
  meas.geo.instanceCount = gx * gz;
  const oc = new THREE.Color(); renderer.getClearColor(oc); const oa = renderer.getClearAlpha();
  renderer.setRenderTarget(meas.rt); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(meas.sc, meas.cam);
  renderer.readRenderTargetPixels(meas.rt, 0, 0, MEAS, MEAS, meas.buf);
  renderer.setRenderTarget(null); renderer.setClearColor(oc, oa);
  let n = 0; const b = meas.buf; for (let i = 0; i < b.length; i += 4) if (b[i] > 127) n++;
  return n / (MEAS * MEAS);
}

export function packScale(gF) {
  const key = gF + ':' + St.CH;
  if (packCache[key]) return packCache[key];
  const r = { s: 1, c0: 0, c1: 0, ok: false };
  try {
    const w = bladeWidth(gF); r.c0 = coverage(gF, gF, 0, w);
    const f = s => { const [gx, gz] = hexGrid(gF, s); return coverage(gx, gz, 1, w); };
    r.c1 = f(1);
    if (r.c0 > 0.01 && r.c0 < 0.995 && r.c1 >= r.c0) { let lo = 0.5, hi = 1; for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; if (f(m) >= r.c0) hi = m; else lo = m; } r.s = hi; }
    r.ok = r.c0 > 0.01;
  } catch (e) { r.ok = false; }
  return packCache[key] = r;
}

// top-level setup
export function init() {
// ---------- PACKING v2 begin: hex-lattice layout and the equal-coverage measurement ----------
// hexGrid: columns and rows per chunk for a hex lattice holding s times the blades of a g x g square grid.
// Rows are kept even so the half-step shift of odd rows lines up across chunk borders.
HEX = Math.sqrt(3) / 2;
bladeWidth = g => 0.042 * Math.pow((St.CH / g) / 0.05, 0.8);
// Coverage is measured, not assumed: one chunk of uncut grass is drawn straight down into an offscreen
// target with the real blade shader, and the pixels a blade touches are counted.
MEAS = isTouch ? 1024 : 2048; MPATCH = MEAS / 256; // [MERGE] renamed from MS (clashed with multiscale) // 4 m or 8 m square patch, about 4 mm per pixel
meas = null;
// packScale: smallest share of the classic blade count at which the hex layout covers as much ground,
// found by bisection at full detail with the blade width held at the classic value.
// [MERGE] cached per (blades per chunk side, chunk size), since auto-tune makes both continuous.
packCache = {};
St.packInfo = null; St.classicTotal = 0;
window.__pack = { coverage, hexGrid, packScale, bladeWidth, info: () => St.packInfo };
}
