// src/grass/packingUi.js (generated split of the merged build; edit freely)
import { St } from '../state.js';
import { $ } from '../core/config.js';
import { AT } from '../features/autotune.js';
import { applyTier } from './grass.js';

export let fpsBy, ab;

export function setPacked(v) { St.packed = v; if (St.evoOn) St.R.pack = v ? 1 : 0; St.fpsHold = 1; applyTier(); } // [MERGE] toggling while a profile is active overrides its layout gene

export function showAB() { $('sAB').textContent = `${fpsBy[0] ? Math.round(fpsBy[0]) : '–'} / ${fpsBy[1] ? Math.round(fpsBy[1]) : '–'}`; }

export function abTick(rdt) {
  if (!ab) return;
  ab.t += rdt;
  if (ab.t > 0.8) { ab.n++; ab.f += rdt; }
  if (ab.t < 3.8) return;
  fpsBy[ab.phase] = ab.n / ab.f;
  if (ab.phase === 0) { ab.phase = 1; ab.t = ab.n = ab.f = 0; setPacked(true); }
  else { const was = ab.was; ab = null; $('ab').textContent = 'A/B test'; $('pack').disabled = false; setPacked(was); }
  showAB();
}

// top-level setup
export function init() {
// PACKING v2 begin: layout toggle and A/B frame-rate test
fpsBy = [0, 0];
 St.fpsHold = 0; ab = null;
$('pack').addEventListener('change', e => { if (ab) { e.target.checked = St.packed; return; } setPacked(e.target.checked); });
$('ab').addEventListener('click', () => { if (ab || AT.busy) return; ab = { was: St.packed, phase: 0, t: 0, n: 0, f: 0 }; $('ab').textContent = 'Testing…'; $('pack').disabled = true; setPacked(false); });
}
