// src/fx/audio.js (generated split of the merged build; edit freely)
import { St } from '../state.js';
import { player } from '../mowers/agents.js';
import { updateMow } from './sfx.js';
import { updateMusic } from './music.js';

export let actx, eng;

export function startAudio() {
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    const o1 = actx.createOscillator(), o2 = actx.createOscillator(), f = actx.createBiquadFilter(), g = actx.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; o2.detune.value = 14; f.type = 'lowpass'; f.frequency.value = 420; g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(actx.destination); o1.start(); o2.start();
    eng = { o1, o2, g };
  } catch (e) { eng = null; }
}

export function updateAudio() {
  updateMow(); // [AUDIO] mowing layer
  updateMusic(); // [MUSIC]
  if (!eng) return; const s = Math.abs(player.v), t = actx.currentTime;
  eng.o1.frequency.setTargetAtTime(42 + s * 9, t, .1); eng.o2.frequency.setTargetAtTime(21 + s * 4.5, t, .1);
  eng.g.gain.setTargetAtTime(St.soundOn ? .035 + s * .005 : 0, t, .15);
}

// top-level setup
export function init() {
// ---------- audio ----------
actx = null; eng = null; St.soundOn = false;
}
