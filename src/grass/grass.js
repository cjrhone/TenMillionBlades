// src/grass/grass.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { St } from '../state.js';
import { World } from '../world/lawnWorld.js';
import { $, F, HALF, PACK_CTR, PACK_JIT, TIERS } from '../core/config.js';
import { SKYH, raw, renderer, scene } from '../core/renderer.js';
import { bladeWidth, hexGrid, packScale } from './packing.js';
import { maskRT } from '../sim/cutMask.js';
import { MS } from '../sim/multiscale.js';

export let common, grassVS, grassFS, SEGS, geoCache, geoFor, geos, grassUniforms, mkMats, matsFull, matsLite, mats, RDEF, bladeTotal, chunks;

export function bladeGeo(ts) {
  const pos = []; for (const t of ts) pos.push(-1, t, 0, 1, t, 0); pos.push(0, 1, 0);
  const idx = [], n = ts.length;
  for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  const a = (n - 1) * 2; idx.push(a, a + 1, n * 2);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.2, 0), St.CH * 0.75);
  return g;
}

export function buildChunks() {
  for (const c of chunks) scene.remove(c.m);
  chunks.length = 0;
  for (let j = 0; j < St.NC; j++) for (let i = 0; i < St.NC; i++) {
    const m = new THREE.Mesh(geos[0], mats[0]);
    const cx = -HALF + St.CH * (i + .5), cz = -HALF + St.CH * (j + .5);
    m.position.set(cx, 0, cz); m.frustumCulled = false; m.matrixAutoUpdate = false; m.updateMatrix();
    scene.add(m);
    chunks.push({ m, box: new THREE.Box3(new THREE.Vector3(cx - St.CH / 2 - .5, 0, cz - St.CH / 2 - .5), new THREE.Vector3(cx + St.CH / 2 + .5, 6, cz + St.CH / 2 + .5)) }); // [WORLD] top-tier grass reaches ~5 m
  }
}

export function applyTier() {
  if (!St.evoOn) St.R = Object.assign({ blades: TIERS[St.tier], pack: St.packed ? 1 : 0 }, RDEF);
  St.packed = !!St.R.pack; // [MERGE] an evolved profile carries its own layout choice
  if (St.R.chunk !== St.CH || !chunks.length) { St.CH = St.R.chunk; St.NC = Math.round(F / St.CH); common.uCH.value = St.CH; buildChunks(); }
  // R.blades is the classic-grid density the player sees; the packed layout reaches the same coverage with fewer instances
  const gF = Math.ceil(Math.sqrt(St.R.blades / (St.NC * St.NC)));
  const gs = [gF, Math.max(8, Math.round(gF * St.R.midR)), Math.max(6, Math.round(gF * St.R.farR))];
  const sg = [St.R.seg, Math.max(1, St.R.seg - 1), 1];
  St.packInfo = packScale(gF);
  const dims = gs.map(g => St.packed ? hexGrid(g, St.packInfo.s) : [g, g]);
  for (let k = 0; k < 3; k++) {
    geos[k] = geoFor(k, sg[k]); geos[k].instanceCount = dims[k][0] * dims[k][1];
    mats[k] = (St.R.shader === 2 || (St.R.shader === 1 && k > 0)) ? matsLite[k] : matsFull[k];
    for (const m of [matsFull[k], matsLite[k]]) { const u = m.uniforms; u.uG.value.set(dims[k][0], dims[k][1]); u.uPack.value = St.packed ? 1 : 0; u.uWidth.value = bladeWidth(gs[k]); }
  }
  const wantPr = St.evoOn && St.R.pr ? St.R.pr : St.pr;
  if (Math.abs(renderer.getPixelRatio() - wantPr) > 1e-3) renderer.setPixelRatio(wantPr);
  bladeTotal = St.NC * St.NC * dims[0][0] * dims[0][1]; St.classicTotal = St.NC * St.NC * gF * gF;
  $('sBl').textContent = bladeTotal.toLocaleString();
  $('q').value = St.evoOn ? 'evo' : St.autoQ ? 'auto' : String(St.tier);
  const hexT = St.NC * St.NC * hexGrid(gF, St.packInfo.s).reduce((a, b) => a * b), fm = n => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : Math.round(n / 1e3) + 'K';
  const save = Math.round((1 - hexT / St.classicTotal) * 100);
  $('sLay').textContent = St.packed ? 'Hex packed' : 'Classic grid';
  $('sEq').textContent = St.packInfo.ok ? `${fm(hexT)} hex = ${fm(St.classicTotal)} grid (${save > 0 ? '−' + save + '%' : 'no saving'})` : 'not measured';
  $('pack').checked = St.packed;
}

// top-level setup, part 1 (main.js runs the parts in the original order)
export function init() {
// ---------- grass ----------
common = { uLevel: { value: World.tex } /* [WORLD] */, uMask: { value: maskRT.texture }, uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uFog: { value: SKYH }, uFogR: { value: new THREE.Vector2(70, 320) }, uCH: { value: St.CH }, ...MS.uniforms /* MS-HOOK 3 */ }; // [AUTOTUNE] uCH: chunk size as a uniform
grassVS = `in vec3 position;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform sampler2D uMask, uLevel; uniform float uTime, uWidth, uCH; // [WORLD] uLevel = grass level field
 uniform vec3 uCam; uniform vec2 uFogR; // [AUTOTUNE] uCH = chunk size
uniform vec2 uG; uniform float uPack, uJit, uCtr; // PACKING v2: uG = blades per chunk along x and z
out vec3 vCol; out float vFogF;
${MS.glslDecl}/* MS-HOOK 4a */
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
void main(){
  int g = int(uG.x+0.5); int id = gl_InstanceID;
  float ix = float(id % g), iz = float(id / g);
  vec2 sp = uCH/uG; // [MERGE] packing's vec2 spacing over auto-tune's live chunk size
  vec3 o = modelMatrix[3].xyz;
  vec2 cell = floor((o.xz-uCH*0.5+${HALF.toFixed(1)})/sp+0.5) + vec2(ix, iz);
  float r1 = h21(cell), r2 = h21(cell+vec2(17.3,4.1));
#ifdef LITE
  float r3 = fract(r1*7.31+r2*3.17), r4 = fract(r2*5.17+r1*9.73); // [AUTOTUNE] lite variant: two hashes instead of four
#else
  float r3 = h21(cell+vec2(-9.7,31.9)), r4 = h21(cell+vec2(51.1,-23.3));
#endif
  // PACKING v2 begin: classic = jittered square grid; packed = hexagonal lattice (odd rows shifted half a
  // step, rows sqrt(3)/2 apart via uG) with a small jitter, and the leaning blade's footprint centred on its site.
  vec2 uvC = vec2(ix, iz) + 0.1 + 0.8*vec2(r1, r2);
  vec2 uvP = vec2(ix + 0.25 + 0.5*mod(iz, 2.0), iz + 0.5) + (vec2(r1, r2) - 0.5)*uJit;
  vec2 wp = o.xz - uCH*0.5 + mix(uvC, uvP, uPack)*sp;
  wp -= uPack*uCtr*vec2(r2-0.5, r3-0.5)*0.7*mix(0.17, 0.34, r3*r3);
  // PACKING v2 end
  vec4 m = textureLod(uMask, wp/${F.toFixed(1)}+0.5, 0.0);
  float cutA = smoothstep(0.15, 0.85, m.r);
${MS.glslBladeA}/* MS-HOOK 4b */
  vec2 md = m.gb*2.0-1.0; float ml = length(md); md = ml > 0.05 ? md/ml : vec2(0.0, 1.0);
  float tall = mix(0.17, 0.34, r3*r3);
  float lev = textureLod(uLevel, wp/${F.toFixed(1)}+0.5, 0.0).r*7.0; tall *= 1.0 + 1.7*lev + 0.18*lev*lev; // [WORLD] grass levels 0-7: ~0.25 m up to ~5 m, as tall as the trees
  float H = mix(tall, 0.045+0.03*r4, cutA);
  float yaw = r4*6.2832; vec2 sd = vec2(cos(yaw), sin(yaw));
  float t = position.y;
  float w = uWidth*(0.65+0.7*r1)*(1.0-0.88*t)*mix(1.0, 1.3, cutA); w *= 1.0 + 0.3*lev*(1.0-cutA); // [WORLD] tall blades are a bit broader
#ifdef LITE
  vec2 wind = vec2(0.0); // [AUTOTUNE] lite variant: no wind
#else
  vec2 wind = vec2(sin(uTime*1.7+wp.x*0.31+wp.y*0.17), sin(uTime*1.3+wp.y*0.27-wp.x*0.11))*(0.2+0.1*sin(uTime*0.4+wp.x*0.05))*(1.0-0.85*cutA);
#endif
  vec2 lean = mix(vec2(r2-0.5, r3-0.5)*0.7, md*0.95, cutA) + wind;
${MS.glslBladeB}/* MS-HOOK 4c */
  vec3 p; p.xz = wp + sd*position.x*w + lean*H*t*t; p.y = H*t*(1.0-0.2*dot(lean, lean));
  vec3 tipU = mix(vec3(0.33,0.55,0.14), vec3(0.50,0.69,0.21), r1);
  tipU = mix(tipU, vec3(0.10,0.27,0.06), min(1.0, lev*0.55)) * (1.0 - 0.045*lev); // [WORLD] tall grass is a deep, dark green, darker each level
  vec3 tipC = mix(vec3(0.52,0.74,0.27), vec3(0.64,0.82,0.34), r1);
  vec3 tip = mix(tipU, tipC, cutA);
  vec2 toV = normalize(wp - uCam.xz + 1e-4);
  tip *= 1.0 + 0.34*dot(md, toV)*cutA;
#ifndef LITE
  tip = mix(tip, vec3(0.66,0.64,0.32), step(0.975, r3)*0.6*(1.0-cutA));
#endif
${MS.glslBladeC}/* MS-HOOK 4d */
  vCol = mix(vec3(0.06,0.14,0.035)*(1.0-0.35*min(1.0, lev*(1.0-cutA))), tip, smoothstep(0.0, 1.0, t)*0.85 + 0.15*cutA);
  vFogF = smoothstep(uFogR.x, uFogR.y, distance(p, uCam));
  gl_Position = projectionMatrix*viewMatrix*vec4(p, 1.0);
}`;
grassFS = `in vec3 vCol; in float vFogF; uniform vec3 uFog; out vec4 o; void main(){ o = vec4(mix(vCol, uFog, vFogF), 1.0); }`;
// [MERGE] grass setup: auto-tune's render config R drives tier, LOD and chunk size; packing's hex layout
// decides how many instances each LOD actually draws for the density R asks for.
SEGS = { 1: [0], 2: [0, .55], 3: [0, .4, .72], 4: [0, .3, .55, .78] };
geoCache = [{}, {}, {}];
geoFor = (lod, seg) => geoCache[lod][seg] || (geoCache[lod][seg] = bladeGeo(SEGS[seg]));
geos = [geoFor(0, 3), geoFor(1, 2), geoFor(2, 1)];
grassUniforms = () => Object.assign({}, common, { uG: { value: new THREE.Vector2(100, 100) }, uWidth: { value: .04 }, uPack: { value: 0 }, uJit: { value: PACK_JIT }, uCtr: { value: PACK_CTR } });
mkMats = lite => [0, 1, 2].map(() => raw({ uniforms: grassUniforms(), vertexShader: (lite ? '#define LITE\n' : '') + grassVS, fragmentShader: grassFS, side: THREE.DoubleSide }));
matsFull = mkMats(false); matsLite = mkMats(true); mats = matsFull.slice();
// pack: 1 = hex-packed layout. It is a gene, so the tuner can pick either layout; with no profile active
// the Packed layout checkbox decides.
RDEF = { seg: 3, near: 24, far: 60, midR: .5, farR: .25, chunk: 16, shader: 0 };
St.packed = true;
St.R = Object.assign({ blades: TIERS[St.tier], pack: 1 }, RDEF); St.evoOn = false;
bladeTotal = 0;
}


// top-level setup, part 2 (main.js runs the parts in the original order)
export function init2() {
// ---------- PACKING v2 end ----------
chunks = [];
// [AUTOTUNE] grass setup: end
applyTier();
}
