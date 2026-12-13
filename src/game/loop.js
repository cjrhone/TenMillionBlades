// src/game/loop.js (generated split of the merged build; edit freely)
import { St } from '../state.js';
import { Popups } from '../fx/popups.js';
import { World } from '../world/lawnWorld.js';
import { Score } from '../features/score.js';
import { $, TIERS } from '../core/config.js';
import { camera, renderer, scene } from '../core/renderer.js';
import { AT } from '../features/autotune.js';
import { FairSpawn } from '../features/fairSpawn.js';
import { updateAudio } from '../fx/audio.js';
import { updateParticles } from '../fx/particles.js';
import { overview, updateCamera } from './camera.js';
import { applyTier, common } from '../grass/grass.js';
import { ab, abTick, fpsBy, showAB } from '../grass/packingUi.js';
import { bots, player, updateBot, updatePlayer } from '../mowers/agents.js';
import { cutAndStamp, drawMowers, drawn, updateChunks } from '../mowers/mowing.js';
import { dbgReadout, drawDbg, pairTick, separate } from '../net/pairGraph.js';
import { netTick, remotes, simTick, stepRemote } from '../net/transport.js';
import { G, resetLawn, roundStart } from '../sim/coverage.js';
import { MS } from '../sim/multiscale.js';
import { Shapes } from '../features/shapes.js';
import { Round } from '../features/round.js';
import { Boom } from '../fx/boom.js';
import { drive as titleDrive, cameraTick as titleCamera } from '../ui/title.js';

export let last, time, fpsN, fpsT, fps, qT, qN, qF;

export function frame(now) {
  requestAnimationFrame(frame);
  // [FENCES] crash beat: near-freeze for a quarter second, then ease back to full speed over ~0.9 s
  const se = St.slowAt ? (now - St.slowAt) / 1000 : 9, ts = se < .25 ? .04 : se < 1.15 ? .04 + .96 * ((se - .25) / .9) ** 2 : 1;
  const rdt = Math.max(0, (now - last) / 1000), dt = Math.min(.05, rdt) * ts; last = now; time += dt;
  MS.frameBegin(); /* MS-HOOK 8 */
  if (St.title) titleDrive(dt); else if (!St.roundOver) updatePlayer(dt); else player.v = 0; // [ROUND] everyone stops when time is up // [TITLE] the mower drives itself behind the title screen
  if (St.roundOver) { for (const b of bots) b.v = 0; } else if (!MS.bots(dt)) /* MS-HOOK 9 */ for (const b of bots) updateBot(b, dt);
  // [NETCODE v2] test players, then remote mowers glide to their latest target at the speed their update rate implies
  simTick(dt, now);
  for (const r of remotes.values()) { stepRemote(r.me, dt); for (const b of r.bots) stepRemote(b, dt); }
  St.mowers = [player, ...bots];
  for (const r of remotes.values()) { St.mowers.push(r.me); for (const b of r.bots) St.mowers.push(b); }
  FairSpawn.update(dt); // FAIR-SPAWN hook 2/2: turbo, pickup collection, readout
  pairTick(now); // [NETCODE v2] spatial hash pair graph (10 Hz) feeding avoidance and crowd logic
  separate();    // [NETCODE v2] collision only walks the near-pair list
  World.collide(St.mowers); // [WORLD] trunks are solid
  cutAndStamp();
  Shapes.tick(dt); // [SHAPES] sealed-shape detection, glow, auto-cut and confetti
  MS.step(dt); /* MS-HOOK 10 */
  drawMowers();
  updateParticles(dt);
  if (AT.busy) AT.camera(); else if (St.title) titleCamera(dt); /* [TITLE] cinematic shots */ else updateCamera(Math.min(.05, rdt));
  if (St.shakeAt && !AT.busy) { const k = 1 - (now - St.shakeAt) / (St.shakeMs || 900); if (k > 0) { const a = (St.shakeAmp || .45) * k * k; camera.position.x += (Math.random() - .5) * a; camera.position.y += (Math.random() - .5) * a; camera.position.z += (Math.random() - .5) * a; camera.updateMatrixWorld(); } } // [FENCES] crash shake
  Boom.update(dt); // [FENCES] fireball, shockwave, sparks, smoke // [AUTOTUNE] fixed benchmark shots while tuning
  Popups.update(dt, !AT.busy && Math.abs(player.v) > .3); // [UPGRADE] floating text, arrows and the slowdown warning
  drawDbg(now); // [NETCODE v2]
  common.uTime.value = time; common.uCam.value.copy(camera.position);
  { const fr = common.uFogR.value, tn = overview ? 200 : 70, tf = overview ? 600 : 320, kk = 1 - Math.exp(-dt * 2); fr.x += (tn - fr.x) * kk; fr.y += (tf - fr.y) * kk; scene.fog.near = fr.x; scene.fog.far = fr.y; }
  updateChunks();
  const atT0 = AT.busy ? performance.now() : 0; // [AUTOTUNE]
  renderer.render(scene, camera);
  if (AT.busy) AT.afterRender(atT0); else AT.watch(rdt); // [AUTOTUNE] time the frame, advance the evolution
  MS.frameEnd(); /* MS-HOOK 11 */
  updateAudio();
  if (!St.title) netTick(now); // [TITLE] the demo mower stays offline, so it never cuts anyone else's lawn
  // stats + auto quality
  fpsN++; fpsT += rdt;
  if (fpsT > .5) {
    fps = fpsN / fpsT; fpsN = 0; fpsT = 0;
    const pct = St.cutCount / (G * G - (St.blocked || 0)) * 100; // [WORLD] trunk cells can't be mowed
    $('sFps').textContent = Math.round(fps); $('sDr').textContent = drawn.toLocaleString();
    if (!ab) { if (St.fpsHold > 0) St.fpsHold--; else { fpsBy[St.packed ? 1 : 0] = fps; showAB(); } } // PACKING v2
    dbgReadout(now); // [NETCODE v2]
    $('sMw').textContent = St.mowers.length; $('sPc').textContent = pct.toFixed(1) + '%'; $('bar').style.width = pct + '%'; MS.stats(); /* MS-HOOK 12 */
    Score.update(); // [SCORE] live leaderboard
    Round.update(); // [ROUND] 2-minute clock
    if (pct >= 99.5 && !St.finished && !St.title && !St.online) { // [ONLINE] online, the match ends the round
      St.finished = true; const s = Math.round((performance.now() - roundStart) / 1000);
      const res = Score.finish(s); $('toastT').textContent = res.title; $('toastS').innerHTML = res.body; // [SCORE] most grass mowed wins
      $('toast').style.display = 'block';
    }
  }
  abTick(rdt); // PACKING v2
  if (St.autoQ && !St.evoOn && !AT.busy && !ab && !overview /* [OVERVIEW] don't drop quality because of the overview */ && MS.mode !== 2 /* MS-HOOK 13 */ && time > 2.5) { // [AUTOTUNE] auto step-down pauses while a profile is active; [PACKING] and during A/B
    qT += rdt; qN++;
    if (qT > 2.5) { qF = qN / qT; qT = 0; qN = 0;
      if (qF < 34 && St.tier < TIERS.length - 1) { St.tier++; applyTier(); if (St.tier >= 2 && St.pr > 1) { St.pr = 1; renderer.setPixelRatio(1); } } }
  }
}

// top-level setup
export function init() {
// ====================== [AUTOTUNE] evolutionary GPU auto-tuner: end ======================

// ---------- main loop ----------
MS.init(); /* MS-HOOK 7 */
resetLawn();
last = performance.now(); time = 0; fpsN = 0; fpsT = 0; fps = 60; qT = 0; qN = 0; qF = 0;
requestAnimationFrame(frame);
window.__mow = { MS, player, bots, get cutCount() { return St.cutCount; } }; /* test handle */
}
