// Procedural lawn: trees and tall-grass patches, placed with the same discrepancy-balanced stream as the
// pickups (src/math/discrepancy.js) and seeded from the shared lawn epoch, so every player gets the same world.
//
// Grass levels: 0 = normal, 1 = tall, 2 = very tall. The level field is a 64x64 texture the blade shader
// reads to stretch blades. On the CPU it gives each 0.5 m cell a weight (1 + level) for the most-grass
// score, and it slows mowers that are too small for it (World.drag).
import * as THREE from 'three';
import { St } from '../state.js';
import { F, HALF } from '../core/config.js';
import { scene } from '../core/renderer.js';
import { G, CELL, CG, CPC, cut, coarseUncut } from '../sim/coverage.js';
import { fairStream, rng } from '../math/discrepancy.js';

export const MAXL = 7; // grass levels 0 (normal) to 7 (as tall as the trees)
const LG = 64, MAXT = 48, NTREE = 34, NPATCH = 26;
const START = { x: 0, z: -72 };                       // the player's spawn stays clear
const lev = new Float32Array(LG * LG);
const texData = new Uint8Array(LG * LG * 4);
const tex = new THREE.DataTexture(texData, LG, LG, THREE.RGBAFormat, THREE.UnsignedByteType);
tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
const flatTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType); flatTex.needsUpdate = true;

let seed = -1, trees = [], patches = [], blocked = [], cellW = null, coarseL = null, totalW = 1, meshes = null;

const levelAt = (x, z) => {                           // bilinear, matches the shader's linear filtering
  const fx = (x + HALF) / F * LG - .5, fz = (z + HALF) / F * LG - .5;
  const i = Math.max(0, Math.min(LG - 2, Math.floor(fx))), j = Math.max(0, Math.min(LG - 2, Math.floor(fz)));
  const u = Math.max(0, Math.min(1, fx - i)), v = Math.max(0, Math.min(1, fz - j));
  const a = lev[j * LG + i], b = lev[j * LG + i + 1], c = lev[(j + 1) * LG + i], d = lev[(j + 1) * LG + i + 1];
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
};

function gen(s) {
  // trees: well spread, never on the spawn, kept off the hedge rim
  trees = fairStream(rng(s ^ 0x7ee5eed), NTREE, { S0: -HALF + 8, SPAN: F - 16, minD: 11,
    avoid: (x, z) => Math.hypot(x - START.x, z - START.z) < 16 ? 1e4 : 0 }).map((p, i) => {
    const sc = .8 + ((i * 0.6180339) % 1) * .6; return { x: p.x, z: p.z, s: sc, r: 1.1 * sc };
  });
  // tall-grass patches: centres spread fairly, and the balancing walk splits them evenly between tall (+1)
  // and very tall (-1) everywhere on the lawn, so no region is all hard grass
  const pr = rng(s ^ 0x9a7c4e5);
  patches = fairStream(pr, NPATCH, { S0: -HALF + 4, SPAN: F - 8, minD: 14,
    avoid: (x, z) => Math.hypot(x - START.x, z - START.z) < 18 ? 1e4 : 0 }).map((p, i) => {
      // the balancing walk splits patches evenly into low tiers (+1: levels 1-3) and high tiers (-1: levels 4-7)
      const L = p.kind > 0 ? 1 + (i % 3) : 4 + (i % 4);
      return { x: p.x, z: p.z, L, r: L >= 4 ? 4 + pr() * 4 : 6 + pr() * 6, ph: pr() * 6.283 };
    });
  for (let j = 0; j < LG; j++) for (let i = 0; i < LG; i++) {
    const x = -HALF + (i + .5) * F / LG, z = -HALF + (j + .5) * F / LG; let L = 0;
    for (const p of patches) {
      const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz), w = p.r * (1 + .18 * Math.sin(Math.atan2(dz, dx) * 3 + p.ph));
      // each patch is a stepped mound: its own level inside, then one level lower every quarter radius outwards
      const k = d < w ? 0 : Math.ceil((d - w) / (.28 * w)); if (k < p.L) L = Math.max(L, p.L - k);
    }
    lev[j * LG + i] = L; const o = (j * LG + i) * 4; texData[o] = texData[o + 1] = texData[o + 2] = Math.round(L / MAXL * 255); texData[o + 3] = 255;
  }
  tex.needsUpdate = true;
  // per-cell score weight, coarse level for bot planning, and the cells under trunks (never mowable)
  cellW = new Uint8Array(G * G); coarseL = new Float32Array(CG * CG); blocked = [];
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const x = -HALF + (i + .5) * CELL, z = -HALF + (j + .5) * CELL, L = Math.round(levelAt(x, z));
    cellW[j * G + i] = 1 + L; coarseL[((j / CPC) | 0) * CG + ((i / CPC) | 0)] += L / (CPC * CPC);
    for (const t of trees) { const dx = x - t.x, dz = z - t.z; if (dx * dx + dz * dz < t.r * t.r) { blocked.push(j * G + i); break; } }
  }
  totalW = 0; const bset = new Set(blocked);
  for (let k = 0; k < G * G; k++) if (!bset.has(k)) totalW += cellW[k];
  drawTrees();
}

function drawTrees() {
  if (!meshes) {
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(.28, .42, 2.6, 8), new THREE.MeshStandardMaterial({ color: 0x5b4030, roughness: 1 }), MAXT);
    const leaf = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.4, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .9, flatShading: true }), MAXT);
    for (const m of [trunk, leaf]) { m.frustumCulled = false; scene.add(m); }
    meshes = { trunk, leaf };
  }
  const mt = new THREE.Matrix4(), c = new THREE.Color();
  trees.forEach((t, i) => {
    mt.makeScale(t.s, t.s, t.s).setPosition(t.x, 1.3 * t.s, t.z); meshes.trunk.setMatrixAt(i, mt);
    mt.makeScale(t.s * 1.1, t.s * 1.25, t.s * 1.1).setPosition(t.x, 4.3 * t.s, t.z); meshes.leaf.setMatrixAt(i, mt);
    meshes.leaf.setColorAt(i, c.setHSL(.24 + ((i * .37) % 1) * .08, .5, .3 + ((i * .53) % 1) * .1));
  });
  for (const m of [meshes.trunk, meshes.leaf]) { m.count = trees.length; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
}

// called from resetLawn() right after the coverage grid is cleared
function reset() {
  const s = (St.epoch % 4294967296) >>> 0;
  if (s !== seed || !cellW) { seed = s; gen(s); }
  for (const k of blocked) { if (cut[k]) continue; cut[k] = 1; coarseUncut[(((k / G) | 0) / CPC | 0) * CG + (((k % G) / CPC) | 0)]--; }
  St.blocked = blocked.length;
}

// speed multiplier for a mower in uncut grass that is too tall for its size
function drag(m) {
  const ah = 1.25 * (m.sz || 1); // look just past the cut disc (which reaches ~0.97 x size ahead), or the mower would always see cut grass
  const fx = m.x + Math.sin(m.h) * ah, fz = m.z + Math.cos(m.h) * ah;
  const i = Math.max(0, Math.min(G - 1, Math.floor((fx + HALF) / CELL))), j = Math.max(0, Math.min(G - 1, Math.floor((fz + HALF) / CELL)));
  if (cut[j * G + i]) return 1;
  const d = Math.max(0, levelAt(fx, fz) - (m.lv || 0)); // grass levels above the mower's level
  return Math.max(.08, 1 / (1 + 2.5 * d + .5 * d * d)); // one level too tall: 0.25x, two: 0.125x, floor 0.08x
}

// trunks are solid: push local mowers out
function collide(mowers) {
  for (const m of mowers) {
    if (m.remote) continue; const mr = .7 * (m.sz || 1);
    for (const t of trees) {
      const dx = m.x - t.x, dz = m.z - t.z, rr = .45 * t.s + mr, d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2), k = (rr - d) / d; if (Math.abs(m.v || 0) > 1.2 && !(m.jumpT > 0)) m.treeHit = true; /* [HAZARDS] hitting a trunk at speed blows the mower up */ m.x += dx * k; m.z += dz * k; m.v *= .9; } // scrub speed on contact
    }
  }
}

// heading nudge for bots: steer around a trunk ahead
function avoid(b) {
  const fx = Math.sin(b.h), fz = Math.cos(b.h); let a = 0;
  for (const t of trees) {
    const rx = t.x - b.x, rz = t.z - b.z, along = rx * fx + rz * fz; if (along <= 0 || along > 6) continue;
    const lat = rx * fz - rz * fx, clear = .45 * t.s + .9 * (b.sz || 1) + .4;
    if (Math.abs(lat) < clear) a += (lat >= 0 ? -1 : 1) * (clear - Math.abs(lat)) / clear * (1 - along / 6) * 1.6;
  }
  return a;
}

const inTree = (x, z) => trees.some(t => (x - t.x) ** 2 + (z - t.z) ** 2 < (t.r + .6) ** 2);

export const World = {
  tex, flatTex, reset, drag, collide, avoid, levelAt, inTree,
  get trees() { return trees; }, get patches() { return patches; },
  cellWeight: k => cellW ? cellW[k] : 1, coarseLevel: c => coarseL ? coarseL[c] : 0,
  get totalW() { return totalW; }, get blocked() { return blocked.length; }
};
window.__world = World;
