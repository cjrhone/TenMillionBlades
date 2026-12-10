// Most-grass contest: every mower (you, your bots, other players and their bots) is credited with the
// lawn cells it cuts first. When the whole lawn is mowed, the mower with the most cells wins.
import { St } from '../state.js';
import { $ } from '../core/config.js';
import { World } from '../world/lawnWorld.js';
import { player, bots } from '../mowers/agents.js';
import { remotes } from '../net/transport.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pctOf = n => (n / World.totalW * 100); // [WORLD] share of all the grass, tall grass weighted by its height level
const fmtPct = n => { const p = pctOf(n); return (p >= 10 ? p.toFixed(1) : p.toFixed(2)) + '%'; };
const label = m => m === player ? 'You' : m.name || (m.human ? 'Player' : 'Bot');

function everyone() {
  const list = [player, ...bots];
  for (const r of remotes.values()) { list.push(r.me); for (const b of r.bots) list.push(b); }
  return list;
}
function ranked() { return everyone().slice().sort((a, b) => (b.mowed || 0) - (a.mowed || 0)); }

function reset() { for (const m of everyone()) { m.mowed = 0; if (m.remote) { m.coins = 0; m.sz = 1; m.lv = 0; } } $('lbList').innerHTML = ''; $('lbMe').textContent = '–'; }

function update() {
  const r = ranked(), me = r.indexOf(player);
  const top = r.slice(0, 3).filter(m => m.mowed > 0);
  $('lbList').innerHTML = top.length
    ? top.map((m, i) => `<li${m === player ? ' class="me"' : ''}><i style="background:${esc(m.col || '#ccc')}"></i><span>${i + 1}. ${esc(label(m))}</span><b>${fmtPct(m.mowed)}</b></li>`).join('')
    : '<li class="empty">Nobody has mowed yet</li>';
  $('lbMe').textContent = `#${me + 1} of ${r.length} · ${fmtPct(player.mowed || 0)}`;
}

// Called once when the lawn is finished. Returns the toast title and body.
function finish(secs) {
  const r = ranked(), w = r[0], me = r.indexOf(player) + 1;
  const tie = r.length > 1 && r[1].mowed === w.mowed;
  const title = w === player ? 'You win!' : tie ? "It's a tie!" : `${label(w)} wins!`;
  const rows = r.slice(0, 5).map((m, i) => `<li${m === player ? ' class="me"' : ''}><span>${i + 1}. ${esc(label(m))}</span><b>${fmtPct(m.mowed || 0)}</b></li>`).join('');
  const you = me > 5 ? `<p>You came #${me} of ${r.length} with ${fmtPct(player.mowed || 0)}.</p>` : '';
  const body = `<p>${esc(label(w))} mowed ${fmtPct(w.mowed || 0)} of the lawn. ${r.length} mower${r.length > 1 ? 's' : ''}, ${Math.floor(secs / 60)}m ${secs % 60}s.</p><ol class="podium">${rows}</ol>${you}<p class="hint">Press Regrow lawn to play again.</p>`;
  return { title, body };
}

export const Score = { reset, update, finish, ranked };
window.__score = Score; // debug handle
