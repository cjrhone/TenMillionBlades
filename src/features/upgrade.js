// Mower progression for the run.
//  - Coins: every 10 coins is an instant level-up (max level 4). Each level makes the mower 35% bigger,
//    so it cuts a wider strip, and lets it drive through one more grass level at full speed.
//  - Gems: each blue gem is a small permanent speed boost (+4%) for the rest of the run.
//  - Crushing: a mower of a higher level that drives into a smaller one flattens it. The flattened
//    mower restarts at the lawn edge as a beginner (level 0, no speed boosts). Its mowed score stays.
import { $, HALF } from '../core/config.js';
import { player, bots } from '../mowers/agents.js';
import { actx } from '../fx/audio.js';
import { St } from '../state.js';
import { Popups } from '../fx/popups.js';

export const PER_LEVEL = 10, MAXLV = 7, GEM = .04, MAXGEM = 25; // 7 levels to match the 7 tall-grass tiers
export const TIER_NAMES = ['Starter', 'Sprinter', 'Turbo', 'Racer', 'Blaze', 'Storm', 'Golden', 'Legend']; // [TIERS] see models.js P_TIER for the parts
export const levelOf = c => Math.min(MAXLV, Math.floor((c || 0) / PER_LEVEL));
export const sizeOfLevel = lv => 1 + .25 * lv; // level 7 is 2.75x
export const sizeOf = c => sizeOfLevel(levelOf(c));      // used for remote mowers from their coin count
export const speedOf = m => 1 + GEM * Math.min(MAXGEM, m.gems || 0);

function tone(f0, f1, len = .25, type = 'triangle') {
  if (!actx || !St.soundOn) return;
  try { const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime; o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len * .6);
    g.gain.setValueAtTime(.09, t); g.gain.exponentialRampToValueAtTime(.0001, t + len); o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + len + .02); } catch (e) { }
}
let flashT = 0;
function flash(text) { const el = $('flash'); if (!el) return; el.textContent = text; el.classList.add('on'); clearTimeout(flashT); flashT = setTimeout(() => el.classList.remove('on'), 2200); }

function apply(m) { m.lv = levelOf(m.coins); m.sz = sizeOfLevel(m.lv); }
function coin(m) {
  const before = levelOf(m.coins);
  m.coins = (m.coins || 0) + 1; apply(m);
  if (m === player) {
    if (m.lv > before) { tone(440, 1760, .5, 'square'); Popups.upgradeBurst(m); Popups.pop(`${TIER_NAMES[m.lv]} tier!`, 'coin', { life: 2.2, y0: -40 }); }
    else if (m.lv < MAXLV) { const left = PER_LEVEL - (m.coins % PER_LEVEL); Popups.pop(`+1 coin · ${left} to upgrade`, 'coin'); }
    else Popups.pop('+1 coin', 'coin');
    paint();
  }
}
function gem(m) {
  const had = m.gems || 0; m.gems = Math.min(MAXGEM, had + 1);
  if (m === player) { Popups.pop(m.gems > had ? '+1 SPEED' : 'Top speed', 'spd'); paint(); }
}
function beginner(m) { m.coins = 0; m.gems = 0; apply(m); }
function reset() { for (const m of [player, ...bots]) beginner(m); paint(); }

// big crushes small: called for every contact pair. Only our own (local) mowers can be flattened here;
// other players flatten theirs on their own screens.
let explodeHook = null; const setExplode = fn => { explodeHook = fn; };
function crush(a, b) {
  const la = a.lv || 0, lb = b.lv || 0; if (la === lb) return false;
  const [big, small] = la > lb ? [a, b] : [b, a];
  if (small.remote || small.deadUntil || big.deadUntil) return false;
  if (explodeHook) explodeHook(small, 'crushed', big); else respawn(small); // [HAZARDS] the smaller mower blows up
  if (big === player) { tone(660, 330, .3); flash(`You mowed down ${small.name || 'a mower'}!`); }
  big.crushes = (big.crushes || 0) + 1;
  return true;
}
function respawn(m) {
  beginner(m);
  const s = Math.random() * 4, u = (Math.random() * 2 - 1) * (HALF - 4), e = HALF - 1.5;
  const [x, z] = s < 1 ? [u, -e] : s < 2 ? [u, e] : s < 3 ? [-e, u] : [e, u];
  m.x = x; m.z = z; m.h = Math.atan2(-x, -z); m.v = 0;
  if (!m.human) { m.tgt = -1; m.wander = .5; }
  if (m === player) paint();
}

function paint() {
  const el = $('upSz'); if (!el) return;
  const c = player.coins || 0, lv = levelOf(c);
  el.textContent = `Lv ${lv} ${TIER_NAMES[lv]}`;
  const f = $('upFill'); if (f) { const k = lv >= MAXLV ? 1 : (c % PER_LEVEL) / PER_LEVEL; f.style.width = (k * 100).toFixed(0) + '%'; f.parentNode.setAttribute('aria-valuenow', String(lv >= MAXLV ? PER_LEVEL : c % PER_LEVEL)); f.parentNode.classList.toggle('max', lv >= MAXLV); }
  $('upCoin').textContent = lv >= MAXLV ? 'max' : `${c % PER_LEVEL}/${PER_LEVEL}`;
  $('upSpd').textContent = `+${Math.round((speedOf(player) - 1) * 100)}%`;
  const t = $('upTip'); if (t) t.textContent = lv >= MAXLV ? 'Clears every grass tier at full speed' : `Clears grass tier ${lv} at full speed. Tiers go to ${MAXLV}`;
}
// [SHAPES] a finished shape pays out n coins at once
function bonus(m, n) {
  const before = levelOf(m.coins); m.coins = (m.coins || 0) + n; apply(m);
  if (m === player) {
    if (m.lv > before) { tone(440, 1760, .5, 'square'); Popups.upgradeBurst(m); Popups.pop(`${TIER_NAMES[m.lv]} tier!`, 'coin', { life: 2.2, y0: -40 }); }
    Popups.pop(`+${n} bonus coins`, 'coin', { life: 2.2 }); paint();
  }
}
export const Upgrade = { coin, gem, reset, paint, crush, respawn, bonus, flash, tone, setExplode, levelOf, sizeOf, speedOf };
window.__up = Upgrade; // debug handle
