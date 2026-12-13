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
 go.textContent = 'Play game'; // [TITLE] title.js starts the game

if (isTouch) {
  // [MOBILE] floating joystick: the first finger down anywhere on the lawn becomes the stick's centre,
  // dragging steers, and lifting it sends the stick back to its resting spot. A second finger still turns the camera.
  const joy = $('joy'), knob = joy.firstElementChild; joy.style.display = 'block'; joy.classList.add('idle');
  let jid = null, cx = 0, cy = 0, R = 60;
  const place = (x, y) => { R = joy.offsetWidth / 2; joy.style.left = (x - R) + 'px'; joy.style.top = (y - R) + 'px'; joy.style.bottom = 'auto'; };
  const mv = e => { let x = (e.clientX - cx) / R, y = (e.clientY - cy) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } St.joyX = x; St.joyY = y; knob.style.transform = `translate(${x * R * .58}px,${y * R * .58}px)`; };
  const start = e => {
    if (jid !== null || e.pointerType === 'mouse') return;
    if (e.target !== canvas && e.target !== joy && e.target !== knob) return;
    jid = e.pointerId; cx = e.clientX; cy = e.clientY; place(cx, cy); joy.classList.replace('idle', 'live'); mv(e);
    e.stopPropagation(); e.preventDefault();
  };
  const end = e => { if (e.pointerId !== jid) return; jid = null; St.joyX = St.joyY = 0; knob.style.transform = ''; joy.style.left = joy.style.top = joy.style.bottom = ''; joy.classList.replace('live', 'idle'); };
  document.addEventListener('pointerdown', start, true); // capture phase: runs before the camera's drag handler
  document.addEventListener('pointermove', e => { if (e.pointerId === jid) { mv(e); e.stopPropagation(); } }, true);
  document.addEventListener('pointerup', end, true); document.addEventListener('pointercancel', end, true);
}
// [MOBILE] phones fold the less-used controls behind "More"; the toast can be closed
$('moreBtn').addEventListener('click', () => { const o = $('rail').classList.toggle('open'); $('moreBtn').setAttribute('aria-expanded', String(o)); $('moreBtn').textContent = o ? 'Less' : 'More'; });
// [DEBUG MODE] gameplay shows only the essentials; Debug (or the ` key) brings back stats, engine toggles and test panels
const setDebug = on => { document.body.classList.toggle('debug', on); $('dbgMode').setAttribute('aria-pressed', String(on)); $('dbgMode').textContent = on ? 'Debug on' : 'Debug'; try { localStorage.setItem('tmb.debug', on ? '1' : '0'); } catch (e) { } };
let dbgOn0 = false; try { dbgOn0 = localStorage.getItem('tmb.debug') === '1'; } catch (e) { }
setDebug(dbgOn0);
$('dbgMode').addEventListener('click', () => setDebug(!document.body.classList.contains('debug')));
addEventListener('keydown', e => { if (e.code === 'Backquote' && !St.title && !(e.target.tagName === 'INPUT' && e.target.type !== 'range')) setDebug(!document.body.classList.contains('debug')); });
// [MUSIC] its own switch (music also needs Sound on), remembered between visits
try { St.musicOn = localStorage.getItem('tmb.music') !== '0'; } catch (e) { St.musicOn = true; }
$('mus').textContent = St.musicOn ? 'Music on' : 'Music off';
$('mus').addEventListener('click', () => { St.musicOn = !St.musicOn; $('mus').textContent = St.musicOn ? 'Music on' : 'Music off'; try { localStorage.setItem('tmb.music', St.musicOn ? '1' : '0'); } catch (e) { } });
// [FENCES] buttons and selects give focus back after use, so Space jumps instead of pressing the last button clicked
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('button'); if (b && !b.closest('#start') && !b.closest('#evo')) b.blur(); });
document.addEventListener('change', e => { if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox') e.target.blur(); });
$('jumpBtn').addEventListener('pointerdown', e => { St.jumpReq = true; e.preventDefault(); e.stopPropagation(); }); // [FENCES]
$('toastX').addEventListener('click', () => { $('toast').style.display = 'none'; });
if (isTouch) document.body.classList.add('touch');
}
