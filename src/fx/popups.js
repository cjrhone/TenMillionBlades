// Floating text and arrow effects over the player's mower (HTML, projected from the 3D position each frame).
//  - pop(text, kind): rising text, e.g. "+1 SPEED", "+1 coin · 7 to upgrade", "UPGRADE!"
//  - upgradeBurst(): ring of up arrows rising from the mower
//  - a small bobbing down arrow and an "Upgrade your mower" hint while tall grass is slowing the player
import * as THREE from 'three';
import { camera } from '../core/renderer.js';
import { player } from '../mowers/agents.js';
import { World } from '../world/lawnWorld.js';

const items = []; let layer = null, slowEl = null, slowT = 0, hintT = 0;
const v = new THREE.Vector3();
function ensure() {
  if (layer) return;
  layer = document.createElement('div'); layer.id = 'pops'; layer.setAttribute('aria-hidden', 'true'); document.body.appendChild(layer);
  slowEl = document.createElement('i'); slowEl.className = 'arw down slow'; layer.appendChild(slowEl);
}
function add(el, o) { ensure(); layer.appendChild(el); items.push(Object.assign({ el, t: 0, life: 1.5, rise: 70, dx: 0, y0: 0, m: player }, o)); }

export function pop(text, kind = '', o = {}) {
  const el = document.createElement('b'); el.className = 'pt ' + kind; el.textContent = text;
  // stack: a new pop starts a little higher if another is still young
  const young = items.filter(it => it.el.classList.contains('pt') && it.t < .5).length;
  add(el, Object.assign({ y0: -18 * young }, o));
}
export function upgradeBurst(m = player) {
  for (let k = 0; k < 7; k++) {
    const el = document.createElement('i'); el.className = 'arw up';
    add(el, { m, dx: (k - 3) * 22, y0: 20 + Math.abs(k - 3) * 6, life: 1.1 + .08 * k, rise: 120 + 18 * (3 - Math.abs(k - 3)), delay: .05 * Math.abs(k - 3) });
  }
  pop('UPGRADE!', 'big', { m, life: 1.8, rise: 90 });
}

function screen(m, y) { v.set(m.x, y, m.z).project(camera); return [(v.x * .5 + .5) * innerWidth, (-v.y * .5 + .5) * innerHeight, v.z < 1]; }

export function update(dt, moving) {
  ensure();
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]; it.t += dt; const t = it.t - (it.delay || 0);
    if (it.t > it.life + (it.delay || 0)) { it.el.remove(); items.splice(i, 1); continue; }
    const [x, y, vis] = screen(it.m, 1.4 * (it.m.sz || 1) + .8);
    const k = Math.max(0, t) / it.life, a = t < 0 ? 0 : k < .15 ? k / .15 : 1 - Math.max(0, (k - .6) / .4);
    it.el.style.opacity = vis ? a.toFixed(2) : 0;
    it.el.style.transform = `translate(${(x + it.dx).toFixed(1)}px,${(y - it.y0 - it.rise * Math.sqrt(Math.max(0, k))).toFixed(1)}px) translate(-50%,-50%) scale(${(it.el.classList.contains('big') ? .8 + .4 * Math.min(1, k * 4) : 1).toFixed(2)})`;
  }
  // slowdown warning: the grass ahead is taller than the mower's level
  const slowed = moving && World.drag(player) < .6;
  slowT = slowed ? Math.min(1, slowT + dt * 4) : Math.max(0, slowT - dt * 3);
  hintT -= dt;
  if (slowed && hintT <= 0) { hintT = 4; pop('Too tall! Upgrade your mower', 'warn', { life: 2 }); }
  const [x, y, vis] = screen(player, 1.4 * (player.sz || 1) + .4);
  slowEl.style.opacity = vis ? slowT.toFixed(2) : 0;
  slowEl.style.transform = `translate(${x.toFixed(1)}px,${(y + 6 * Math.sin(performance.now() / 160)).toFixed(1)}px) translate(-50%,-50%)`;
}
export const Popups = { pop, upgradeBurst, update };
