// src/ui/controls.js (generated split of the merged build; edit freely)
import { St } from '../state.js';
import { $, isTouch } from '../core/config.js';
import { canvas } from '../core/renderer.js';
import { AT } from '../features/autotune.js';
import { actx, startAudio } from '../fx/audio.js';
import { toggleView } from '../game/camera.js';
import { applyTier } from '../grass/grass.js';
import { addBot, bots, clamp, removeBot } from '../mowers/agents.js';
import { toggleDbg } from '../net/pairGraph.js';
import { addSim, clearSims, remoteMowerCount } from '../net/transport.js';
import { resetLawn } from '../sim/coverage.js';

export let go;

// ---------- UI ----------
export function setBots(n) {
  const allowed = clamp(99 - remoteMowerCount(), 0, 99); n = clamp(n | 0, 0, allowed);
  while (bots.length < n) addBot(); while (bots.length > n) removeBot();
  $('bots').value = String(n); $('bn').textContent = n;
}

// top-level setup, part 1 (main.js runs the parts in the original order)
export function init() {
$('bots').addEventListener('input', e => setBots(+e.target.value));
$('fill').addEventListener('click', () => setBots(99));
$('regrow').addEventListener('click', () => { St.epoch = Date.now(); resetLawn(); St.presT = 0; });
$('view').addEventListener('click', toggleView);
$('q').addEventListener('change', e => { const v = e.target.value; if (v === 'evo') { AT.useBest(); return; } St.evoOn = false; AT.refresh(); /* [AUTOTUNE] */ if (v === 'auto') { St.autoQ = true; } else { St.autoQ = false; St.tier = +v; } applyTier(); });
$('ultra').addEventListener('change', e => St.ultra = e.target.checked);
}


// top-level setup, part 2 (main.js runs the parts in the original order)
export function init2() {
// PACKING v2 end
// [NETCODE v2] debug overlay controls
$('dbgBtn').addEventListener('click', toggleDbg);
$('simAdd').addEventListener('click', addSim);
$('simClr').addEventListener('click', clearSims);
$('stats').addEventListener('click', () => $('stats').classList.toggle('open')); // [MERGE] phone: tap stats to show every row
// [MERGE] the net graph overlay starts hidden in the combined build; the Net graph button or G shows it
$('snd').addEventListener('click', () => { if (!actx) startAudio(); if (actx && actx.state === 'suspended') actx.resume(); St.soundOn = !St.soundOn; $('snd').textContent = St.soundOn ? 'Sound on' : 'Sound off'; });
go = $('go');
 go.disabled = false;
 go.textContent = 'Start mowing';
go.addEventListener('click', () => {
  $('start').style.display = 'none';
  if (!actx) startAudio(); if (actx) { actx.resume(); St.soundOn = true; $('snd').textContent = 'Sound on'; }
  canvas.focus();
});
if (isTouch) {
  const joy = $('joy'), knob = joy.firstElementChild; joy.style.display = 'block';
  let jid = null;
  const mv = e => { const r = joy.getBoundingClientRect(); let x = (e.clientX - r.left - r.width / 2) / (r.width / 2), y = (e.clientY - r.top - r.height / 2) / (r.height / 2); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } St.joyX = x; St.joyY = y; knob.style.transform = `translate(${x * 37}px,${y * 37}px)`; };
  joy.addEventListener('pointerdown', e => { jid = e.pointerId; joy.setPointerCapture(jid); mv(e); e.stopPropagation(); });
  joy.addEventListener('pointermove', e => { if (e.pointerId === jid) mv(e); });
  const end = () => { jid = null; St.joyX = St.joyY = 0; knob.style.transform = ''; };
  joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end);
}
// [MOBILE] phones fold the less-used controls behind "More"; the toast can be closed
$('moreBtn').addEventListener('click', () => { const o = $('rail').classList.toggle('open'); $('moreBtn').setAttribute('aria-expanded', String(o)); $('moreBtn').textContent = o ? 'Less' : 'More'; });
$('toastX').addEventListener('click', () => { $('toast').style.display = 'none'; });
if (isTouch) document.body.classList.add('touch');
}
