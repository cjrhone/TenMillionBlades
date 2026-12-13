// npm run test:net [-- name ... --seed N --seeds N --verbose --json file --list]
import { writeFileSync } from 'node:fs';
import { Sim } from './sim.mjs';
import { SCENARIOS, helpers } from './scenarios.mjs';

const args = process.argv.slice(2), opt = k => { const i = args.indexOf('--' + k); return i < 0 ? null : args[i + 1]; }, flag = k => args.includes('--' + k);
const names = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--seed', '--seeds', '--json'].includes(args[i - 1])));
if (flag('list')) { for (const [n, s] of Object.entries(SCENARIOS)) console.log(n.padEnd(26) + s.about); process.exit(0); }
const pick = names.length ? names : Object.keys(SCENARIOS).filter(n => !SCENARIOS[n].slow || flag('all'));
for (const n of pick) if (!SCENARIOS[n]) { console.error('no scenario called ' + n + ' (try --list)'); process.exit(2); }
const seed0 = +(opt('seed') || 1), seeds = +(opt('seeds') || 1), results = [];
let bad = 0;
for (const name of pick) for (let s = seed0; s < seed0 + seeds; s++) {
  const sc = SCENARIOS[name], t0 = performance.now();
  const sim = new Sim({ seed: s, verbose: flag('verbose'), ...(sc.opts || {}) });
  let crash = null;
  try { await sim.init(); await sc.run(sim, helpers(sim)); } catch (e) { crash = e; sim.report('BUG:scenario-crashed', null, e && e.stack || e); }
  sim.dispose();
  const bugs = sim.bugs(), kinds = [...new Set(bugs.map(b => b.kind.replace('BUG:', '')))], sum = sim.summary();
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(`${bugs.length ? 'FAIL' : 'ok  '} ${name.padEnd(26)} seed ${s}  ${String(sum.simSeconds).padStart(4)}s simulated in ${secs}s  players ${sum.players} (peak ${sum.peakOnline} online, ${sum.peakMatches} matches)  down ${sum.peakDownKBs} KB/s peak${bugs.length ? '\n     ' + kinds.join(', ') : ''}`);
  if (bugs.length) { bad++; for (const b of bugs.slice(0, flag('verbose') ? 0 : 6)) console.log(`     [${b.t}s] ${b.kind} ${b.who} ${b.detail}`); }
  results.push({ name, seed: s, ok: !bugs.length, about: sc.about, ...sum, bugs: bugs.slice(0, 50), notes: sim.notes || [] });
}
if (opt('json')) writeFileSync(opt('json'), JSON.stringify(results, null, 1));
console.log(`\n${results.length - bad} of ${results.length} runs clean`);
process.exit(bad ? 1 : 0);
