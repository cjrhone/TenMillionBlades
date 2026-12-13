// Background music: an original, easy-going 8-bar loop for a sunny lawn, synthesized live with Web Audio.
// Soft triangle bass, a warm two-voice pad, a plucky pentatonic lead and quiet shaker 8ths at 100 BPM.
// Notes are scheduled a little ahead from the frame loop, so there is no timer to drift and nothing to download.
import { St } from '../state.js';
import { actx } from './audio.js';

const BPM = 100, STEP = 60 / BPM / 2; // 8th notes
const mid = n => 440 * Math.pow(2, (n - 69) / 12);
// chords per bar (MIDI roots and triads): C, Am, F, G, C, Em, F, G
const BARS = [[48, [60, 64, 67]], [45, [57, 60, 64]], [41, [57, 60, 65]], [43, [59, 62, 67]], [48, [60, 64, 67]], [40, [59, 64, 67]], [41, [57, 60, 65]], [43, [59, 62, 67]]];
// lead: 8 steps per bar, MIDI notes from C major pentatonic, 0 = rest
const LEAD = [
  76, 0, 79, 76, 74, 0, 72, 0,   72, 0, 69, 72, 74, 0, 0, 0,
  77, 0, 76, 74, 72, 0, 74, 0,   74, 76, 74, 0, 71, 0, 67, 0,
  76, 0, 79, 81, 79, 0, 76, 0,   76, 0, 79, 76, 74, 0, 71, 0,
  72, 0, 74, 76, 77, 0, 76, 74,  74, 0, 72, 0, 71, 0, 0, 0
];

let out = null, next = 0, step = 0, noiseBuf = null;
function voice(type, f, t, len, gain, cut) {
  const o = actx.createOscillator(), g = actx.createGain(); o.type = type; o.frequency.value = f;
  let node = o;
  if (cut) { const fl = actx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = cut; o.connect(fl); node = fl; }
  g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(.03, len * .3)); g.gain.exponentialRampToValueAtTime(.0001, t + len);
  node.connect(g); g.connect(out); o.start(t); o.stop(t + len + .05);
}
function shaker(t, gain) {
  if (!noiseBuf) { noiseBuf = actx.createBuffer(1, actx.sampleRate * .1 | 0, actx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
  s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = 7000; g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(.0001, t + .05);
  s.connect(f); f.connect(g); g.connect(out); s.start(t); s.stop(t + .07);
}
function schedule(t) {
  const bar = ((step / 8) | 0) % BARS.length, s8 = step % 8, [root, chord] = BARS[bar];
  if (s8 === 0) for (const n of chord) voice('triangle', mid(n), t, STEP * 8 * .95, .035, 1400); // pad
  if (s8 === 0 || s8 === 4) voice('triangle', mid(root - 12 + 12), t, STEP * 1.8, .16, 600);    // bass on 1 and 3
  if (s8 === 3 || s8 === 7) voice('triangle', mid(root + 7), t, STEP * .9, .09, 600);              // bass pickup on the fifth
  const ln = LEAD[step % LEAD.length]; if (ln) voice('square', mid(ln), t, STEP * 1.6, .045, 2200); // lead
  shaker(t, s8 % 2 ? .025 : .04);
  step++;
}

export function updateMusic() {
  if (!actx) return;
  if (!out) { out = actx.createGain(); out.gain.value = 0; out.connect(actx.destination); next = actx.currentTime + .1; }
  const on = St.soundOn && St.musicOn !== false;
  out.gain.setTargetAtTime(on ? .32 : 0, actx.currentTime, .4);
  if (!on) { next = actx.currentTime + .1; return; } // don't pile up notes while muted
  while (next < actx.currentTime + .25) { schedule(next); next += STEP; }
}
