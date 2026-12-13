// [ROUND] Two-minute rounds: when the clock runs out, everyone stops and whoever mowed the most grass wins.
// The clock starts when you press Play game and restarts with every new lawn (Regrow lawn). Each player's clock
// is their own, so online rounds can end a moment apart.
import { St } from '../state.js';
import { $ } from '../core/config.js';
import { Score } from './score.js';

export const ROUND_SECS = 300;
let t0 = performance.now(), lastS = -1;

function reset() { t0 = performance.now(); St.roundOver = false; lastS = -1; }
function left() { const n = St.online && St.netLeft ? St.netLeft() : null; return n !== null ? n : Math.max(0, ROUND_SECS - (performance.now() - t0) / 1000); } // [ONLINE] the match keeps the clock
function update() {
  const el = $('timer'); if (!el) return;
  if (St.title) { t0 = performance.now(); return; } // the clock waits on the title screen
  const l = left(), s = Math.ceil(l);
  if (s !== lastS) { lastS = s; el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; el.classList.toggle('low', s <= 10); }
  if (l <= 0 && !St.roundOver && !St.online) { // [ONLINE] online, the match says when the round is over
    St.roundOver = true;
    if (!St.finished) { St.finished = true; const res = Score.finish(ROUND_SECS); $('toastT').textContent = "Time's up! " + res.title; $('toastS').innerHTML = res.body; $('toast').style.display = 'block'; }
  }
}
export const Round = { reset, update, left };
window.__round = { end: () => { t0 -= ROUND_SECS * 1000; } }; // test handle
