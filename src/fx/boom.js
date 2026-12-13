// Crash explosion: a fireball that swells and cools from white-hot to red, a shockwave ring racing over the grass,
// bright sparks, heavy debris and slow rising smoke. Everything is a handful of meshes and two point clouds
// reused from pools, so an explosion costs no new GPU resources.
import * as THREE from 'three';
import { scene } from '../core/renderer.js';

const BALLS = 4, SN = 1600;
let balls = [], rings = [], sp, sGeo, sPos, sVel, sLife, sMax, sCol, sSize, sKind, head = 0, T = 0;

function ballMat() {
  return new THREE.ShaderMaterial({
    uniforms: { uK: { value: 1 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uK; varying vec3 vN; varying vec3 vV;
      void main(){ float f = pow(max(dot(vN, vV), 0.0), 1.5);           // bright core, soft rim
        vec3 hot = mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.95, 0.7), f);
        vec3 col = mix(vec3(0.5, 0.08, 0.02), hot, uK);                  // cools as it grows
        float a = f * uK; gl_FragColor = vec4(col * a * 1.6, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
}

export function explode(x, z, big = true) {
  const b = balls.find(b => b.t >= 1) || balls[0];
  b.t = 0; b.dur = big ? .9 : .6; b.max = big ? 3.6 : 2.2; b.m.position.set(x, .6, z); b.m.visible = true;
  const r = rings.find(r => r.t >= 1) || rings[0];
  r.t = 0; r.dur = .7; r.max = big ? 9 : 5; r.m.position.set(x, .08, z); r.m.visible = true;
  const n = big ? 1 : .5;
  for (let i = 0; i < 260 * n; i++) emit(x, z, 0); // sparks
  for (let i = 0; i < 90 * n; i++) emit(x, z, 1);  // debris
  for (let i = 0; i < 70 * n; i++) emit(x, z, 2);  // smoke
  sGeo.attributes.aCol.needsUpdate = true; sGeo.attributes.aSize.needsUpdate = true;
}
const SP = [[1, .95, .6], [1, .7, .2], [1, .45, .1]], DB = [[.12, .12, .12], [.25, .22, .2], [.6, .15, .1]];
function emit(x, z, kind) {
  const i = head, a = Math.random() * 6.283; head = (head + 1) % SN;
  const s = kind === 0 ? 6 + Math.random() * 12 : kind === 1 ? 2 + Math.random() * 6 : .4 + Math.random() * 1.2;
  sPos[i * 3] = x + Math.cos(a) * .3; sPos[i * 3 + 1] = .5 + Math.random() * .4; sPos[i * 3 + 2] = z + Math.sin(a) * .3;
  sVel[i * 3] = Math.cos(a) * s; sVel[i * 3 + 2] = Math.sin(a) * s;
  sVel[i * 3 + 1] = kind === 0 ? 2 + Math.random() * 9 : kind === 1 ? 4 + Math.random() * 8 : 1 + Math.random() * 1.5;
  sMax[i] = sLife[i] = kind === 0 ? .35 + Math.random() * .5 : kind === 1 ? 1 + Math.random() * .8 : 1.8 + Math.random() * 1.6;
  const c = kind === 0 ? SP[(Math.random() * 3) | 0] : kind === 1 ? DB[(Math.random() * 3) | 0] : [.32, .3, .28];
  sCol[i * 3] = c[0]; sCol[i * 3 + 1] = c[1]; sCol[i * 3 + 2] = c[2];
  sSize[i] = kind === 0 ? .12 : kind === 1 ? .2 : .9 + Math.random() * .8; sKind[i] = kind;
}

export function update(dt) {
  T += dt;
  for (const b of balls) {
    if (b.t >= 1) continue; b.t = Math.min(1, b.t + dt / b.dur);
    const e = 1 - Math.pow(1 - b.t, 3); b.m.scale.setScalar(.3 + e * b.max); b.m.position.y = .6 + b.t * 1.2;
    b.m.material.uniforms.uK.value = 1 - b.t; if (b.t >= 1) b.m.visible = false;
  }
  for (const r of rings) {
    if (r.t >= 1) continue; r.t = Math.min(1, r.t + dt / r.dur);
    r.m.scale.setScalar(.5 + (1 - Math.pow(1 - r.t, 2)) * r.max); r.m.material.opacity = .7 * (1 - r.t); if (r.t >= 1) r.m.visible = false;
  }
  let any = false;
  for (let i = 0; i < SN; i++) {
    if (sLife[i] <= 0) continue; any = true; sLife[i] -= dt; if (sLife[i] <= 0) { sPos[i * 3 + 1] = -50; continue; }
    const k = sKind[i];
    if (k === 2) { sVel[i * 3] *= .96; sVel[i * 3 + 2] *= .96; sVel[i * 3 + 1] *= .99; sSize[i] += dt * 1.2; }
    else { sVel[i * 3 + 1] -= (k === 0 ? 9 : 16) * dt; sVel[i * 3] *= .985; sVel[i * 3 + 2] *= .985; }
    sPos[i * 3] += sVel[i * 3] * dt; sPos[i * 3 + 1] = Math.max(.05, sPos[i * 3 + 1] + sVel[i * 3 + 1] * dt); sPos[i * 3 + 2] += sVel[i * 3 + 2] * dt;
  }
  if (any) { sGeo.attributes.position.needsUpdate = true; sGeo.attributes.aLife.needsUpdate = true; sGeo.attributes.aSize.needsUpdate = true; }
}

export function init() {
  const sg = new THREE.SphereGeometry(1, 20, 14);
  for (let i = 0; i < BALLS; i++) { const m = new THREE.Mesh(sg, ballMat()); m.visible = false; m.renderOrder = 6; scene.add(m); balls.push({ m, t: 1 }); }
  const rg = new THREE.RingGeometry(.85, 1, 48).rotateX(-Math.PI / 2);
  for (let i = 0; i < BALLS; i++) {
    const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    m.visible = false; scene.add(m); rings.push({ m, t: 1 });
  }
  sPos = new Float32Array(SN * 3).fill(-50); sVel = new Float32Array(SN * 3); sLife = new Float32Array(SN); sMax = new Float32Array(SN).fill(1);
  sCol = new Float32Array(SN * 3); sSize = new Float32Array(SN); sKind = new Float32Array(SN);
  sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute('aLife', new THREE.BufferAttribute(sLife, 1).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute('aMax', new THREE.BufferAttribute(sMax, 1).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute('aCol', new THREE.BufferAttribute(sCol, 3).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute('aKind', new THREE.BufferAttribute(sKind, 1).setUsage(THREE.DynamicDrawUsage));
  sp = new THREE.Points(sGeo, new THREE.ShaderMaterial({
    vertexShader: `attribute float aLife, aMax, aSize, aKind; attribute vec3 aCol; varying vec3 vC; varying float vA; varying float vK;
      void main(){ float k = clamp(aLife / aMax, 0.0, 1.0); vK = aKind; vC = aCol;
        vA = aKind > 1.5 ? 0.55 * k * smoothstep(1.0, 0.85, k) : (aKind > 0.5 ? 1.0 : k);
        vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * 300.0 / max(1.0, -mv.z); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 vC; varying float vA; varying float vK;
      void main(){ vec2 c = gl_PointCoord - 0.5; float r = length(c); if (r > 0.5) discard;
        if (vK < 0.5) { float a = smoothstep(0.5, 0.0, r) * vA; gl_FragColor = vec4(vC * a * 2.0, a); }     // spark
        else if (vK < 1.5) gl_FragColor = vec4(vC, 1.0);                                                    // debris chunk
        else { float a = smoothstep(0.5, 0.1, r) * vA; gl_FragColor = vec4(vC, a); } }`,                     // smoke puff
    transparent: true, depthWrite: false
  }));
  sp.frustumCulled = false; sp.renderOrder = 5; scene.add(sp);
}

export const Boom = { init, update, explode, smoke: (x, y, z) => { emit(x, z, 2); const j = (head + SN - 1) % SN; sPos[j * 3 + 1] = y; sVel[j * 3] *= .3; sVel[j * 3 + 2] *= .3; sVel[j * 3 + 1] = 1 + Math.random(); sSize[j] = .35; sMax[j] = sLife[j] = 1.2; sCol[j * 3] = sCol[j * 3 + 1] = sCol[j * 3 + 2] = .45; sGeo.attributes.aCol.needsUpdate = true; }, dust: (x, z) => { for (let i = 0; i < 14; i++) { emit(x, z, 2); const j = (head + SN - 1) % SN; sVel[j * 3] *= 1.6; sVel[j * 3 + 2] *= 1.6; sVel[j * 3 + 1] = .3; sSize[j] = .35; sMax[j] = sLife[j] = .6; sCol[j * 3] = .55; sCol[j * 3 + 1] = .5; sCol[j * 3 + 2] = .4; } sGeo.attributes.aCol.needsUpdate = true; } };
