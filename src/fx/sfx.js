// Small synthesized sound effects (Web Audio, no files): jump take-off, landing thud, the big crash boom, and a
// mowing layer that changes with what's under the deck: a bright "shhh" on fresh grass, a soft hush on mowed
// grass, and a deep, straining chew in grass that's too tall for the mower.
import { St } from '../state.js';
import { actx } from './audio.js';
import { player } from '../mowers/agents.js';
import { World } from '../world/lawnWorld.js';

let noiseBuf = null, mow = null, cutE = 0, tallE = 0;
const ok = () => actx && St.soundOn;
function noise() {
  if (noiseBuf) return noiseBuf;
  const n = actx.sampleRate * 2 | 0; noiseBuf = actx.createBuffer(1, n, actx.sampleRate); const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}
function env(g, t, a, peak, rel) { g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + rel); }

export function hop() {
  if (!ok()) return;
  try {
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(240, t); o.frequency.exponentialRampToValueAtTime(560, t + .12);
    env(g, t, .01, .07, .14); o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + .2);
  } catch (e) { }
}

export function thud(k = 1) {
  if (!ok()) return;
  try {
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(42, t + .14);
    env(g, t, .005, .16 * k, .18); o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + .25);
    const s = actx.createBufferSource(), f = actx.createBiquadFilter(), g2 = actx.createGain();
    s.buffer = noise(); f.type = 'lowpass'; f.frequency.value = 500; env(g2, t, .003, .08 * k, .1);
    s.connect(f); f.connect(g2); g2.connect(actx.destination); s.start(t, Math.random()); s.stop(t + .15);
  } catch (e) { }
}

export function bigBoom() {
  if (!ok()) return;
  try {
    const t = actx.currentTime, out = actx.createGain(); out.gain.value = .55; out.connect(actx.destination);
    // body: falling sub thump
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(28, t + .9);
    env(g, t, .005, .9, 1.1); o.connect(g); g.connect(out); o.start(t); o.stop(t + 1.2);
    // blast: noise through a closing low-pass
    const s = actx.createBufferSource(), f = actx.createBiquadFilter(), g2 = actx.createGain();
    s.buffer = noise(); f.type = 'lowpass'; f.frequency.setValueAtTime(4000, t); f.frequency.exponentialRampToValueAtTime(90, t + 1.6);
    env(g2, t, .004, .8, 1.7); s.connect(f); f.connect(g2); g2.connect(out); s.start(t); s.stop(t + 1.9);
    // crackle: a few late pops
    for (let i = 0; i < 7; i++) {
      const tt = t + .15 + Math.random() * .9, c = actx.createBufferSource(), cf = actx.createBiquadFilter(), cg = actx.createGain();
      c.buffer = noise(); cf.type = 'bandpass'; cf.frequency.value = 1200 + Math.random() * 2500; cf.Q.value = 3;
      env(cg, tt, .002, .25, .05); c.connect(cf); cf.connect(cg); cg.connect(out); c.start(tt, Math.random()); c.stop(tt + .08);
    }
  } catch (e) { }
}

// a farther, smaller explosion (other mowers)
export function smallBoom(k = 1) {
  if (!ok()) return;
  try {
    const t = actx.currentTime, s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
    s.buffer = noise(); f.type = 'lowpass'; f.frequency.setValueAtTime(1400, t); f.frequency.exponentialRampToValueAtTime(100, t + .6);
    env(g, t, .004, .22 * k, .6); s.connect(f); f.connect(g); g.connect(actx.destination); s.start(t, Math.random()); s.stop(t + .7);
  } catch (e) { }
}

// continuous mowing layer, called every frame from updateAudio()
export function updateMow() {
  if (!actx) return;
  if (!mow) {
    try {
      const s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
      s.buffer = noise(); s.loop = true; f.type = 'bandpass'; f.Q.value = .9; f.frequency.value = 1500; g.gain.value = 0;
      s.connect(f); f.connect(g); g.connect(actx.destination); s.start();
      mow = { f, g };
    } catch (e) { return; }
  }
  const t = actx.currentTime, sp = Math.min(1, Math.abs(player.v) / 6), air = player.jumpT > 0 || player.deadUntil;
  cutE += ((player.cutN > 0 ? 1 : 0) - cutE) * .15;              // smoothed: are we cutting fresh grass?
  const tall = player.cutN > 0 && World.drag(player) < .95 ? 1 : 0; tallE += (tall - tallE) * .1; // grass taller than the mower can take
  let gain = 0, freq = 900;
  if (!air && sp > .05) {
    gain = .006 + cutE * .03 + tallE * .03;                      // mowed grass is a soft hush, fresh grass is louder
    freq = 900 + cutE * 1100 - tallE * 1500;                     // fresh grass is bright, tall grass is a deep chew
    gain *= .35 + .65 * sp;
  }
  mow.g.gain.setTargetAtTime(St.soundOn ? gain : 0, t, .08);
  mow.f.frequency.setTargetAtTime(Math.max(260, freq), t, .1);
  mow.f.Q.setTargetAtTime(.9 + tallE * 2.5, t, .1);
}
