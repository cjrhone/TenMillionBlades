// src/mowers/models.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { scene } from '../core/renderer.js';
import { MAXM } from '../sim/cutMask.js';

export let M4, P_ALL, P_HUM, P_BOT, P_TIER, shadow;

// ---------- mower models (instanced parts) ----------
export function part(geo, color, inst, local, basic) {
  const mat = basic ? new THREE.MeshBasicMaterial({ color }) : new THREE.MeshStandardMaterial({ color, roughness: .55, metalness: .1 });
  const im = new THREE.InstancedMesh(geo, mat, MAXM * local.length);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.count = 0;
  if (inst) { const w = new THREE.Color(1, 1, 1); for (let i = 0; i < im.count + MAXM * local.length; i++) im.setColorAt(i, w); }
  scene.add(im);
  return { im, local, inst };
}

export function makeTag(text, color) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64; const g = cv.getContext('2d');
  g.fillStyle = 'rgba(16,34,14,.8)'; g.beginPath(); g.roundRect(4, 8, 248, 48, 24); g.fill();
  g.fillStyle = color; g.beginPath(); g.arc(30, 32, 10, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.font = '600 26px Rubik, sans-serif'; g.textBaseline = 'middle'; g.fillText(text.slice(0, 14), 50, 33);
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthWrite: false })); s.scale.set(2.4, .6, 1); s.renderOrder = 5; scene.add(s); return s;
}

// top-level setup
export function init() {
M4 = (x, y, z, rx = 0, rz = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)).setPosition(x, y, z);
P_ALL = [
  part(new THREE.BoxGeometry(.95, .32, 1.45), 0xffffff, 'body', [M4(0, .48, -.05)]),
  part(new THREE.BoxGeometry(.8, .28, .62), 0xffffff, 'hood', [M4(0, .68, .45)]),
  part(new THREE.BoxGeometry(1.34, .12, .86), 0x2b3034, null, [M4(0, .2, .35)]),
  part(new THREE.BoxGeometry(.52, .12, .46), 0x1b1b1b, null, [M4(0, .72, -.36)]),
  part(new THREE.BoxGeometry(.52, .42, .1), 0x1b1b1b, null, [M4(0, .93, -.6)]),
  part(new THREE.CylinderGeometry(.33, .33, .24, 14), 0x161616, null, [M4(.56, .33, -.45, 0, Math.PI / 2), M4(-.56, .33, -.45, 0, Math.PI / 2)]),
  part(new THREE.CylinderGeometry(.21, .21, .16, 12), 0x161616, null, [M4(.46, .21, .58, 0, Math.PI / 2), M4(-.46, .21, .58, 0, Math.PI / 2)])
];
P_HUM = [
  part(new THREE.CapsuleGeometry(.2, .36, 4, 8), 0xffffff, 'shirt', [M4(0, 1.15, -.34)]),
  part(new THREE.SphereGeometry(.15, 12, 10), 0xe2b48c, null, [M4(0, 1.63, -.3)]),
  part(new THREE.CylinderGeometry(.17, .17, .07, 12), 0xffffff, 'hood', [M4(0, 1.75, -.28)])
];
P_BOT = [
  part(new THREE.CylinderGeometry(.02, .02, .4, 6), 0x222222, null, [M4(0, .95, -.4)]),
  part(new THREE.SphereGeometry(.09, 10, 8), 0xffffff, 'beacon', [M4(0, 1.18, -.4)], true)
];
// [TIERS] each mower level bolts something new on; part.lv is the level it appears at
const tier = (lv, geo, color, local, basic, inst) => Object.assign(part(geo, color, inst || null, local, basic), { lv });
const chrome = 0xd8dde3, gold = 0xffc83a;
P_TIER = [
  tier(1, new THREE.BoxGeometry(.16, .1, .05), 0xfff4c8, [M4(.26, .7, .77), M4(-.26, .7, .77)], true),                    // Sprinter: headlights
  tier(2, new THREE.CylinderGeometry(.06, .07, .5, 10), chrome, [M4(.3, .85, -.7), M4(-.3, .85, -.7)]),                     // Turbo: exhaust stacks
  tier(3, new THREE.BoxGeometry(1.15, .05, .28), 0x1b1b1b, [M4(0, 1.08, -.86)]),                                            // Racer: rear wing
  tier(3, new THREE.BoxGeometry(.05, .34, .05), 0x1b1b1b, [M4(.4, .9, -.82), M4(-.4, .9, -.82)]),                           //        and its struts
  tier(4, new THREE.BoxGeometry(.03, .06, 1.3), 0xff7a1a, [M4(.49, .42, -.05), M4(-.49, .42, -.05)], true),                // Blaze: glowing side strips
  tier(5, new THREE.BoxGeometry(.06, .7, .06), chrome, [M4(.34, 1.05, -.62), M4(-.34, 1.05, -.62)]),                        // Storm: roll bar posts
  tier(5, new THREE.BoxGeometry(.74, .06, .06), chrome, [M4(0, 1.4, -.62)]),                                                //        and crossbar
  tier(6, new THREE.CylinderGeometry(.2, .2, .27, 14), gold, [M4(.56, .33, -.45, 0, Math.PI / 2), M4(-.56, .33, -.45, 0, Math.PI / 2), M4(.46, .21, .58, 0, Math.PI / 2), M4(-.46, .21, .58, 0, Math.PI / 2)]), // Golden: gold hubs
  tier(7, new THREE.TorusGeometry(.95, .05, 6, 40).rotateX(Math.PI / 2), 0xffffff, [M4(0, .08, 0)], true, 'beacon')          // Legend: a glowing ring in your colour
];
shadow = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: .32, depthWrite: false }), MAXM);
shadow.frustumCulled = false;
 shadow.count = 0;
 scene.add(shadow);
}
