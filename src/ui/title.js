// [TITLE] Title screen: once the game has loaded, the player's mower drives itself around the lawn
// while the camera cuts between cinematic shots. A tap or click opens a small menu with
// Tutorial (not built yet) and Play game. Play hands the mower to the player on a fresh lawn.
import * as THREE from 'three';
import { St } from '../state.js';
import { $, HALF, isTouch } from '../core/config.js';
import { camera, canvas } from '../core/renderer.js';
import { player, wrap, clamp } from '../mowers/agents.js';
import { World } from '../world/lawnWorld.js';
import { sky } from '../world/scenery.js';
import { actx, startAudio } from '../fx/audio.js';
import { resyncLawn } from '../net/transport.js';
import { Online } from '../net/online.js';

const v3 = new THREE.Vector3(), look = new THREE.Vector3(), anchor = new THREE.Vector3();
let t = 0, shotT = 0, shotI = -1, shot = null, lastIdx = -1, roll = 0, orbit = 0, menuOpen = false, tutT = 0;
let order = [], lift = 0, D = 1; // D pushes the camera back on tall, narrow screens
// rough blade height in metres for a grass level (matches the 1 + 1.7L + 0.18L² growth in the grass shader)
const bladeH = L => .25 * (1 + 1.7 * L + .18 * L * L);

// ---------- autopilot: wander freely, keep off the edges, around trees and out of tall grass ----------
function levelAhead(a, d) { return World.levelAt(player.x + Math.sin(a) * d, player.z + Math.cos(a) * d); }
export function drive(dt) {
  t += dt;
  const m = player, edge = HALF - 14;
  // free turning: two slow sine waves give long straight runs, lazy curves and the odd tight loop
  let steer = Math.sin(t * .31) * .75 + Math.sin(t * .113 + 1.7) * .55 + Math.sin(t * .057 + 4) * .35;
  if (Math.abs(steer) < .18) steer = 0; // straight stretches leave clean stripes
  // head back toward the middle when close to the edge
  if (Math.abs(m.x) > edge || Math.abs(m.z) > edge) {
    const home = wrap(Math.atan2(-m.x, -m.z) - m.h); steer += clamp(home * 2, -1.6, 1.6);
  }
  // tall grass: veer toward whichever side is shorter
  const c = Math.max(levelAhead(m.h, 4), levelAhead(m.h, 9));
  if (c > 0) { const l = levelAhead(m.h + .7, 6) + levelAhead(m.h + .7, 10), r = levelAhead(m.h - .7, 6) + levelAhead(m.h - .7, 10); steer += (l <= r ? 1 : -1) * (1 + c * .4); }
  steer += World.avoid(m) * 1.5; // trunks
  m.h = wrap(m.h + clamp(steer, -1.5, 1.5) * dt);
  m.v += (5.2 - m.v) * Math.min(1, dt * 2);
  m.x += Math.sin(m.h) * m.v * dt; m.z += Math.cos(m.h) * m.v * dt;
}

// ---------- shots ----------
// Each shot has a length in seconds, an optional start() that fixes anchors, and a frame(k) that sets the
// camera from the mower's pose (k runs 0 to 1 over the shot). Cuts between them are hard cuts.
const fwd = () => v3.set(Math.sin(player.h), 0, Math.cos(player.h));
function place(ax, ay, az, fwdK, sideK, up) { // position relative to the mower: forward, side and height
  const fx = Math.sin(player.h), fz = Math.cos(player.h);
  fwdK *= D; sideK *= D;
  return [player.x + fx * fwdK + fz * sideK + ax, up + ay, player.z + fz * fwdK - fx * sideK + az];
}
const SHOTS = [
  { name: 'chase', len: 4.5, fov: 52, frame(k) { // low, close behind, a slight sway
    const [x, y, z] = place(0, 0, 0, -4.6, Math.sin(t * .9) * .8, 1.15); camera.position.set(x, y, z);
    const f = fwd(); look.set(player.x + f.x * 4, .75, player.z + f.z * 4); } },
  { name: 'front', len: 4, fov: 38, frame(k) { // telephoto from ahead, the mower drives at us
    const [x, y, z] = place(0, 0, 0, 9 - k * 3, 1.6, 1.35); camera.position.set(x, y, z); look.set(player.x, .95, player.z); } },
  { name: 'side', len: 4.5, fov: 44, frame(k) { // dolly alongside
    const [x, y, z] = place(0, 0, 0, 1.5 - k * 2.5, 6, 1.7); camera.position.set(x, y, z); look.set(player.x, .7, player.z); } },
  { name: 'hero', len: 3.5, fov: 60, frame(k) { // low and close off the front corner, swinging round as it passes
    const [x, y, z] = place(0, 0, 0, 2.6 - k * 3.2, 2.4, 1); camera.position.set(x, y, z); look.set(player.x, .85, player.z); } },
  { name: 'lockoff', len: 4.5, fov: 34, start() { // fixed camera just above the grass ahead, panning as the mower goes past
    const [x, , z] = place(0, 0, 0, 15, 3.5, 0); anchor.set(x, 1.25, z); },
    frame() { camera.position.copy(anchor); look.set(player.x, .8, player.z); } },
  { name: 'crane', len: 5, fov: 50, start() { orbit = player.h + Math.PI * .75; }, frame(k) { // rise and orbit to show the stripes
    orbit += .006; const r = (9 + k * 8) * D, h = 2.2 + k * 11 * D;
    camera.position.set(player.x + Math.sin(orbit) * r, h, player.z + Math.cos(orbit) * r); look.set(player.x, .6, player.z); } },
  { name: 'drone', len: 4.5, fov: 50, start() { roll = Math.random() * 6.28; }, frame(k) { // straight down, slowly turning
    roll += .004; camera.position.set(player.x + .01, (24 - k * 6) * D, player.z); look.set(player.x, 0, player.z); } }
];

function nextShot() {
  if (!order.length) { // shuffle, never repeating the shot we just had
    order = SHOTS.map((_, i) => i).sort(() => Math.random() - .5);
    if (order[0] === lastIdx) order.push(order.shift());
  }
  lastIdx = order.shift(); shot = SHOTS[lastIdx]; shotT = 0;
  if (shot.start) shot.start();
}

export function cameraTick(dt) {
  if (!shot || shotT >= shot.len) nextShot();
  const asp = camera.aspect; D = asp < 1.25 ? Math.min(2.2, 1.25 / asp) : 1;
  const fov = Math.min(75, shot.fov * (asp < 1 ? 1.25 : 1)); if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  shotT += dt;
  shot.frame(Math.min(1, shotT / shot.len));
  // keep tall grass from swallowing the lens: rise above whatever grows at the camera and halfway to the mower
  const cx = camera.position.x, cz = camera.position.z;
  const L = Math.max(World.levelAt(cx, cz), World.levelAt((cx + player.x) / 2, (cz + player.z) / 2));
  const need = L > 0 ? bladeH(L) + .6 - camera.position.y : 0;
  lift = shotT < dt * 1.5 ? Math.max(0, need) : lift + (Math.max(0, need) - lift) * Math.min(1, dt * 3);
  camera.position.y = Math.max(.25, camera.position.y + lift);
  camera.up.set(0, 1, 0);
  if (shot.name === 'drone') { camera.up.set(Math.sin(roll), 0, Math.cos(roll)); }
  camera.lookAt(look);
  camera.updateMatrixWorld(); sky.position.copy(camera.position);
}

// ---------- screens ----------
function openMenu() {
  if (menuOpen || !St.ready) return; menuOpen = true;
  $('tTap').hidden = true; $('tMenu').hidden = false; $('start').classList.add('menu');
  if (!actx) startAudio(); if (actx) { actx.resume(); St.soundOn = true; $('snd').textContent = 'Sound on'; } // first tap is a user gesture
  setTimeout(() => $('go').focus(), 30);
}
function play() {
  St.title = false; document.body.classList.remove('title');
  $('start').style.display = 'none';
  camera.fov = 55; camera.up.set(0, 1, 0); camera.updateProjectionMatrix();
  player.x = 0; player.z = -72; player.h = 0; player.v = 0; if (player.tag) player.tag.visible = true;
  resyncLawn(); // the demo mowed our copy of the lawn: start clean and ask online peers for theirs
  Online.start(); // [ONLINE] public site: drop into a running match (or play solo with bots if there is no connection)
  canvas.focus();
}

export function init() {
  St.title = true; St.ready = false; document.body.classList.add('title');
  if (player.tag) player.tag.visible = false;
  player.x = (Math.random() * 2 - 1) * 30; player.z = (Math.random() * 2 - 1) * 30; player.h = Math.random() * 6.28;
  t = Math.random() * 100;
  $('tTap').textContent = isTouch ? 'Tap to start' : 'Click to start';
  St.ready = true;
  window.__title = { next: () => { shotT = 1e9; }, get shot() { return shot && shot.name; } }; // test handle
  const st = $('start');
  st.addEventListener('click', e => { if (!menuOpen && !e.target.closest('#tMenu')) openMenu(); });
  addEventListener('keydown', e => {
    if (!St.title) return;
    if (!menuOpen && (e.code === 'Enter' || e.code === 'Space')) { e.preventDefault(); openMenu(); }
  });
  $('go').addEventListener('click', play);
  $('tTut').addEventListener('click', () => { // not built yet: say so
    const n = $('tSoon'); n.hidden = false; $('tTut').classList.remove('nope'); void $('tTut').offsetWidth; $('tTut').classList.add('nope');
    clearTimeout(tutT); tutT = setTimeout(() => n.hidden = true, 2600);
  });
}
