// Coins grow mowers. Each coin adds 12.5% to a mower's size, up to 2.5x at 12 coins. A bigger mower
// cuts a wider swath (the cut disc and the GPU stamp both scale), and it can drive through taller
// grass at full speed: grass level 1 needs 4 coins, level 2 needs 8 (see World.drag).
import { $ } from '../core/config.js';
import { player, bots } from '../mowers/agents.js';

export const MAXC = 12;
export const sizeOf = c => 1 + .125 * Math.min(MAXC, c || 0);

function coin(m) {
  m.coins = (m.coins || 0) + 1; m.sz = sizeOf(m.coins);
  if (m === player) paint();
}
function reset() { for (const m of [player, ...bots]) { m.coins = 0; m.sz = 1; } paint(); }
function paint() {
  const el = $('upSz'); if (!el) return;
  const c = Math.min(MAXC, player.coins || 0);
  el.textContent = sizeOf(c).toFixed(2).replace(/0$/, '') + '×';
  const tip = c >= 8 ? 'clears all grass at full speed' : c >= 4 ? `${8 - c} more coin${8 - c > 1 ? 's' : ''} for the tallest grass` : `${4 - c} more coin${4 - c > 1 ? 's' : ''} for tall grass`;
  el.title = tip; const t = $('upTip'); if (t) t.textContent = tip;
}
export const Upgrade = { coin, reset, paint, sizeOf };
