// src/fx/particles.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { scene } from '../core/renderer.js';

export let PN, pPos, pVel, pLife, pGeo, pts, pHead;

export function spawnClip(m) {
  const f = [Math.sin(m.h), Math.cos(m.h)], r = [f[1], -f[0]];
  for (let k = 0; k < 2; k++) {
    const i = pHead; pHead = (pHead + 1) % PN; const s = Math.random();
    pPos[i * 3] = m.x + r[0] * .7 + f[0] * (.2 + s * .3); pPos[i * 3 + 1] = .25; pPos[i * 3 + 2] = m.z + r[1] * .7 + f[1] * (.2 + s * .3);
    pVel[i * 3] = r[0] * (2 + Math.random() * 2) + (Math.random() - .5); pVel[i * 3 + 1] = 1 + Math.random() * 1.6; pVel[i * 3 + 2] = r[1] * (2 + Math.random() * 2) + (Math.random() - .5);
    pLife[i] = 1 + Math.random() * .6;
  }
}

export function updateParticles(dt) {
  for (let i = 0; i < PN; i++) {
    if (pLife[i] <= 0) continue;
    pLife[i] -= dt; if (pLife[i] <= 0) { pPos[i * 3 + 1] = -50; continue; }
    pVel[i * 3 + 1] -= 6 * dt; pVel[i * 3] *= .97; pVel[i * 3 + 2] *= .97;
    pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] = Math.max(.02, pPos[i * 3 + 1] + pVel[i * 3 + 1] * dt); pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
}

// top-level setup
export function init() {
// [NETCODE v2] END transport ------------------------------------------------------------------

// ---------- particles (clippings) ----------
PN = 2500; pPos = new Float32Array(PN * 3).fill(-50); pVel = new Float32Array(PN * 3); pLife = new Float32Array(PN);
pGeo = new THREE.BufferGeometry();
 pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0x86bd4c, size: .06, sizeAttenuation: true }));
pts.frustumCulled = false;
 scene.add(pts);
pHead = 0;
}
