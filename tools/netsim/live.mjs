// Real sockets: N players (the real src/net/matchClient.js, with the stand-in game from sim.mjs)
// against a running server. By default that is `npx wrangler dev` on this machine.
//   node tools/netsim/live.mjs [--url ws://127.0.0.1:8787] [--players 30] [--secs 30]
// It refuses any address that is not this machine unless --public is given, so a load test
// against the public site never happens by accident.
import { createMatchClient } from '../../src/net/matchClient.js';
import { FakeGame } from './sim.mjs';
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const url = opt('url', 'ws://127.0.0.1:8787'), N = +opt('players', 30), secs = +opt('secs', 30);
if (!/^wss?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url) && !args.includes('--public')) { console.error('Not a local address. Add --public if you really mean to load-test ' + url); process.exit(2); }
const rnd = () => Math.random().toString(36).slice(2, 10), ps = [], t0 = performance.now();
for (let i = 0; i < N; i++) {
  const P = { id: i, rand: Math.random, sim: { clock: { get now() { return performance.now(); } } }, afk: false, shapes: true };
  P.game = new FakeGame(P); P.client = createMatchClient({ url, pid: 'live-' + rnd() + rnd(), name: 'Live' + i, color: '#4cc9f0', game: P.game });
  ps.push(P); P.client.start(); await new Promise(r => setTimeout(r, 100));
}
const iv = setInterval(() => { for (const P of ps) P.game.frame(.1); }, 100);
await new Promise(r => setTimeout(r, secs * 1000)); clearInterval(iv);
const status = await (await fetch(url.replace(/^ws/, 'http') + '/api/status')).json();
const by = {}; for (const P of ps) { const S = P.client.S; (by[S.match] || (by[S.match] = [])).push(P); }
let bad = 0; const say = (ok, s) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + s); };
say(ps.every(P => P.client.S.status === 'online'), `${ps.filter(P => P.client.S.status === 'online').length} of ${N} players online after ${secs}s`);
say(status.players === N, `matchmaker counts ${status.players} players in ${status.matches} matches: ${status.list.map(m => m.players).join(', ')}`);
for (const [m, list] of Object.entries(by)) {
  const bots = new Set(), dup = []; for (const P of list) for (const b of P.game.bots.keys()) { if (bots.has(b)) dup.push(b); bots.add(b); }
  const want = Math.max(10, Math.min(25, 30 - list.length)), pop = P => { let n = 0; for (const b of P.game.grid) for (let v = b; v; v >>= 1) n += v & 1; return n; }, cells = list.map(pop);
  say(bots.size === want && !dup.length, `${m}: ${list.length} players drive ${bots.size} bots between them (want ${want}), ${dup.length} driven twice`);
  say(Math.max(...cells) - Math.min(...cells) < 600 && Math.min(...cells) > 500, `${m}: lawns agree (${Math.min(...cells)} to ${Math.max(...cells)} cells cut)`);
  say(list.every(P => P.game.roster.length === list.length + want), `${m}: everyone sees ${list.length + want} mowers`);
  console.log(`     ping ${Math.round(list.reduce((s, P) => s + P.client.S.rtt, 0) / list.length)} ms, round ${list[0].client.S.ep}, ${Math.round(list[0].client.timeLeft() / 1000)}s left`);
}
for (const P of ps) P.client.leave();
await new Promise(r => setTimeout(r, 1500));
const after = await (await fetch(url.replace(/^ws/, 'http') + '/api/status')).json();
say(after.players === 0, `after everyone left: ${after.players} players, ${after.matches} matches listed`);
console.log(bad ? `${bad} problem(s)` : 'all good'); process.exit(bad ? 1 : 0);
