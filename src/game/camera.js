// src/game/camera.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { $ } from '../core/config.js';
import { camera, canvas } from '../core/renderer.js';
import { clamp, player } from '../mowers/agents.js';
import { sky } from '../world/scenery.js';

export let overview, camYaw, camDist, ovA, drag, camT;

export function toggleView() { overview = !overview; $('view').textContent = overview ? 'Chase cam' : 'Overview'; }

export function updateCamera(dt) {
  if (overview) {
    camT.set(Math.sin(ovA) * 95, 140, Math.cos(ovA) * 95); // [OVERVIEW] still camera (drag to turn it): a moving one re-culled and re-lit the whole lawn every frame
    camera.position.lerp(camT, 1 - Math.exp(-dt * 2)); camera.lookAt(0, 0, 0);
  } else {
    if (!drag) camYaw *= Math.exp(-dt * .6);
    const a = player.h + camYaw, k = .55 + .45 * (player.sz || 1), cd = camDist * k, h = (2.2 + camDist * .3) * k; // [UPGRADE] camera backs off as the mower grows
    camT.set(player.x - Math.sin(a) * cd, h, player.z - Math.cos(a) * cd);
    camera.position.lerp(camT, 1 - Math.exp(-dt * 5)); camera.position.y = Math.max(1, camera.position.y);
    camera.lookAt(player.x + Math.sin(player.h) * 2, .9, player.z + Math.cos(player.h) * 2);
  }
  camera.updateMatrixWorld(); sky.position.copy(camera.position);
}

// top-level setup
export function init() {
// ---------- camera ----------
overview = false; camYaw = 0; camDist = 8; ovA = Math.PI; drag = null;
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => { if (!drag || drag.id !== e.pointerId) return; camYaw -= (e.clientX - drag.x) * .006; if (overview) ovA -= (e.clientX - drag.x) * .004; drag.x = e.clientX; drag.y = e.clientY; });
canvas.addEventListener('pointerup', () => drag = null);
 canvas.addEventListener('pointercancel', () => drag = null);
canvas.addEventListener('wheel', e => { camDist = clamp(camDist * (1 + Math.sign(e.deltaY) * .1), 4, 40); e.preventDefault(); }, { passive: false });
camT = new THREE.Vector3();
}
