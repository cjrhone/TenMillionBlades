// src/mowers/mowing.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { St } from '../state.js';
import { camera } from '../core/renderer.js';
import { AT } from '../features/autotune.js';
import { spawnClip } from '../fx/particles.js';
import { time } from '../game/loop.js';
import { chunks, geos, mats } from '../grass/grass.js';
import { P_ALL, P_BOT, P_HUM, P_TIER, shadow } from './models.js';
import { markDisc, discW } from '../sim/coverage.js';
import { MAXM, rtPass, stampArr, stampAttr, stampGeo, stampScene } from '../sim/cutMask.js';
import { MS } from '../sim/multiscale.js';
import { overview } from '../game/camera.js';
import { Shapes, oidOf } from '../features/shapes.js';
import { Fences } from '../features/fences.js';

export let tm, bm, q, v3, one, up, colr, frustum, pm, drawn;

// [NETCODE v2] END distance graph -----------------------------------------------------------------

const szv = new THREE.Vector3(1, 1, 1), eul = new THREE.Euler();
export function drawMowers() {
  const counts = new Map(); let hi = 0, bi = 0;
  const allParts = [...P_ALL, ...P_HUM, ...P_BOT, ...P_TIER];
  for (const p of allParts) counts.set(p, 0);
  St.mowers.forEach((m, idx) => {
    const hy = Fences.hopY(m), ph = Fences.phase(m); // [FENCES] jump height and 0..1 progress through the jump
    eul.set(ph > 0 ? -.3 * Math.cos(ph * Math.PI) : 0, m.h, 0, 'YXZ'); q.setFromEuler(eul); // nose up on take-off, down for landing
    v3.set(m.x, Math.sin(time * 34 + idx) * .012 + hy, m.z);
    bm.compose(v3, q, szv.setScalar(m.deadUntil ? 1e-4 : (m.sz || 1))); // [UPGRADE] scaled model; [FENCES] hidden while blown up
    const groups = m.human ? [P_ALL, P_HUM, P_TIER] : [P_ALL, P_BOT, P_TIER];
    for (const grp of groups) for (const p of grp) {
      if (p.lv !== undefined && !((m.lv || 0) >= p.lv)) continue; // [TIERS] parts unlock with the mower's level
      let c = counts.get(p);
      for (const L of p.local) {
        tm.multiplyMatrices(bm, L); p.im.setMatrixAt(c, tm);
        if (p.inst) {
          if (p.inst === 'body') colr.set(m.human ? m.col : '#d9dde0');
          else if (p.inst === 'beacon') colr.set(m.col).multiplyScalar(.6 + .6 * (Math.sin(time * 6 + idx) > 0));
          else if (p.inst === 'shirt') colr.set(m.col).multiplyScalar(.75);
          else colr.set(m.col);
          p.im.setColorAt(c, colr);
        }
        c++;
      }
      counts.set(p, c);
    }
    tm.makeScale(1, 1, 1.3).setPosition(m.x + Math.sin(m.h) * .1, .03, m.z + Math.cos(m.h) * .1);
    q.setFromAxisAngle(up, m.h); const sh = m.deadUntil ? 1e-4 : (1 - .45 * Math.min(1, hy / 1.2)); // [FENCES] the shadow stays on the ground and shrinks as the mower rises
    bm.compose(v3.set(m.x, .03, m.z), q, v3.clone().set(.95 * (m.sz || 1) * sh, 1, 1.25 * (m.sz || 1) * sh)); shadow.setMatrixAt(idx, bm);
    if (m.tag) m.tag.position.set(m.x, 1.2 + 1.15 * (m.sz || 1) + hy, m.z);
  });
  for (const p of allParts) { p.im.count = counts.get(p); p.im.instanceMatrix.needsUpdate = true; if (p.im.instanceColor) p.im.instanceColor.needsUpdate = true; }
  shadow.count = St.mowers.length; shadow.instanceMatrix.needsUpdate = true;
}

export function cutAndStamp() {
  const n = Math.min(St.mowers.length, MAXM);
  for (let i = 0; i < n; i++) {
    const m = St.mowers[i];
    const sz = m.sz || 1; // [UPGRADE] bigger mowers cut a wider swath
    stampArr[i * 4] = m.x; stampArr[i * 4 + 1] = m.z; stampArr[i * 4 + 2] = m.h; stampArr[i * 4 + 3] = sz;
    if (Fences.air(m) || m.deadUntil) { stampArr[i * 4 + 3] = 0; m.cutN = 0; continue; } // [FENCES] no cutting in mid-air
    if (m.remote && St.online) { m.cutN = 0; continue; } // [ONLINE] other players' cuts come from the match, so every lawn is the same; the GPU stamp above still shows their stripe at once
    const cx = m.x + Math.sin(m.h) * .35 * sz, cz = m.z + Math.cos(m.h) * .35 * sz;
    const got = markDisc(cx, cz, .62 * sz, oidOf(m)); // [SHAPES] cells remember who cut them
    if (got) Shapes.touch(m, cx, cz, .62 * sz);
    m.cutN = got; // [AUDIO] fresh grass under the deck this frame
    if (got) m.mowed = (m.mowed || 0) + discW; // [SCORE] taller grass counts for more (weight 1 + level) // [SCORE] first mower to cut a cell gets the credit (in mower-list order within a frame)
    if (got && Math.random() < .8) { const dx = m.x - camera.position.x, dz = m.z - camera.position.z; if (dx * dx + dz * dz < 2500) spawnClip(m); }
  }
  stampGeo.instanceCount = n; stampAttr.needsUpdate = true;
  rtPass(stampScene);
}

export function updateChunks() {
  frustum.setFromProjectionMatrix(pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  drawn = 0;
  for (const c of chunks) {
    const vis = frustum.intersectsBox(c.box); c.m.visible = vis; if (!vis) continue;
    if (overview && MS.cull(1e9)) { c.m.visible = false; continue; } // [OVERVIEW] from up high the multiscale ground field draws the whole lawn: no blades at all
    const d = c.box.distanceToPoint(camera.position);
    if (MS.cull(d)) { c.m.visible = false; continue; } /* MS-HOOK 6 */
    const lod = (St.ultra && !AT.busy) ? 0 : d < St.R.near ? 0 : d < St.R.far ? 1 : 2; // [AUTOTUNE] LOD ranges come from R
    c.m.geometry = geos[lod]; c.m.material = mats[lod]; drawn += geos[lod].instanceCount;
  }
}

// top-level setup, part 1 (main.js runs the parts in the original order)
export function init() {
// ---------- per-frame mower list, cutting, drawing ----------
St.mowers = [];
tm = new THREE.Matrix4(); bm = new THREE.Matrix4(); q = new THREE.Quaternion(); v3 = new THREE.Vector3(); one = new THREE.Vector3(1, 1, 1); up = new THREE.Vector3(0, 1, 0); colr = new THREE.Color();
}


// top-level setup, part 2 (main.js runs the parts in the original order)
export function init2() {
frustum = new THREE.Frustum(); pm = new THREE.Matrix4();
drawn = 0;
}
