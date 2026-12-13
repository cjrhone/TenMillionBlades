// The real game in real (headless) browser tabs against `npx wrangler dev`: build first (`npm run build`).
//   node tools/netsim/browser.mjs [--tabs 3] [--secs 40] [--url http://127.0.0.1:8787] [--shots dir]
// Headless Chrome draws the 3D on the CPU at a few frames a second, so this checks that the wiring is
// right (who drives which bot, same lawn, same clock), not how the game feels.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // the pre-installed browser
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const url = opt('url', 'http://127.0.0.1:8787'), N = +opt('tabs', 3), secs = +opt('secs', 40), shots = opt('shots', null);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-proxy-server'] });
const pages = [], errors = [];
for (let i = 0; i < N; i++) {
  const ctx = await browser.newContext({ viewport: { width: 520, height: 340 }, hasTouch: true, isMobile: true }); // phone settings: far fewer blades for the CPU renderer // own storage = own player id
  await ctx.addInitScript(() => { try { localStorage.setItem('tmb.autotune.v1', JSON.stringify({ v: 1, g: {}, fps: 30, fit: 1, target: 60 })); } catch (e) { } });
  const p = await ctx.newPage(); pages.push(p);
  p.on('pageerror', e => errors.push(`tab ${i}: ${e.message}`)); p.on('console', m => { if (m.type() === 'error') errors.push(`tab ${i} console: ${m.text().slice(0, 200)}`); });
  await p.goto(url + '/', { waitUntil: 'commit' }); await p.waitForFunction(() => window.__mowOk && window.__online, null, { timeout: 180000 });
  await p.click('#start'); await p.click('#go');
  await p.waitForTimeout(1500);
}
const read = p => p.evaluate(() => {
  const o = window.__online, S = o.client && o.client.S, m = window.__mow, sc = window.__score.ranked();
  return { status: o.status, you: o.you, match: S && S.match, ep: S && S.ep, phase: S && S.phase, left: Math.round(o.client.timeLeft() / 1000), timer: document.getElementById('timer').textContent,
    bots: m.bots.map(b => b.id).sort((a, b) => a - b), mowers: sc.length, remotes: [...o.byId.values()].filter(x => x.remote).length, cut: m.cutCount, net: document.getElementById('net').textContent,
    me: [Math.round(m.player.x), Math.round(m.player.z)], top: sc.slice(0, 3).map(x => `${x.name || 'You'}:${Math.round(x.mowed || 0)}`), sliderHidden: getComputedStyle(document.querySelector('.bots')).display === 'none' };
});
// drive: hold W and wiggle
for (const p of pages) await p.keyboard.down('KeyW');
for (let t = 0; t < secs; t += 5) { await pages[0].waitForTimeout(5000); for (const [i, p] of pages.entries()) await p.keyboard[(t / 5 + i) % 2 ? 'down' : 'up']('KeyA'); }
const st = []; for (const p of pages) st.push(await read(p));
let bad = 0; const say = (ok, s) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + s); };
say(st.every(s => s.status === 'online'), `all ${N} tabs online: ${st.map(s => s.status).join(', ')}`);
say(new Set(st.map(s => s.match)).size === 1, `same match: ${[...new Set(st.map(s => s.match))].join(', ')}`);
const all = st.flatMap(s => s.bots), want = Math.max(10, Math.min(25, 30 - N));
say(all.length === want && new Set(all).size === want && !all.includes(0), `bots: ${st.map(s => s.bots.length).join(' + ')} = ${all.length} (want ${want}), none driven twice`);
say(st.every(s => s.mowers === N + want), `every tab shows ${N + want} mowers: ${st.map(s => s.mowers).join(', ')}`);
const cuts = st.map(s => s.cut); say(Math.min(...cuts) > 300 && Math.max(...cuts) - Math.min(...cuts) < Math.max(400, Math.max(...cuts) * .05), `lawns agree: ${cuts.join(', ')} cells cut`);
say(Math.max(...st.map(s => s.left)) - Math.min(...st.map(s => s.left)) <= 1, `same clock: ${st.map(s => s.timer).join(', ')}`);
say(st.every(s => s.sliderHidden), 'bot slider hidden');
say(!errors.length, `${errors.length} page errors${errors.length ? ': ' + errors.slice(0, 4).join(' | ') : ''}`);
console.log('     ' + JSON.stringify(st[0]));
if (shots) for (const [i, p] of pages.entries()) await p.screenshot({ path: `${shots}/tab${i}.png` });
if (args.includes('--rounds')) { // needs short rounds: npx wrangler dev --var 'TMB_CFG:{"ROUND_MS":25000,"INTERMISSION_MS":6000}'
  const ep0 = st[0].ep; let sawPodium = 0;
  for (let t = 0; t < 70; t += 2) { await pages[0].waitForTimeout(2000); if (await pages[0].evaluate(() => document.getElementById('toast').style.display === 'block' && /wins|win!/.test(document.getElementById('toastT').textContent))) sawPodium++; }
  const s2 = []; for (const p of pages) s2.push(await read(p));
  say(s2.every(s => s.ep >= ep0 + 2) && new Set(s2.map(s => s.ep)).size === 1, `rounds rolled over together: round ${ep0} -> ${s2.map(s => s.ep).join(', ')}`);
  say(sawPodium > 0, `podium shown between rounds (${sawPodium} sightings)`);
  const c2 = s2.map(s => s.cut); say(Math.max(...c2) - Math.min(...c2) < Math.max(400, Math.max(...c2) * .05), `lawns agree after the rollovers: ${c2.join(', ')}`);
  const b2 = s2.flatMap(s => s.bots); say(b2.length === want && new Set(b2).size === want, `bots still ${b2.length}, none driven twice`);
  say(!errors.length, `${errors.length} page errors${errors.length ? ': ' + errors.slice(0, 4).join(' | ') : ''}`);
}
// one tab leaves: its bots must move to the others
const gone = st[N - 1].bots; await pages[N - 1].close(); await pages[0].waitForTimeout(4000);
if (N > 1) { const after = []; for (const p of pages.slice(0, -1)) after.push(await read(p)); const a2 = after.flatMap(s => s.bots), w2 = Math.max(10, Math.min(25, 30 - (N - 1)));
  say(a2.length === w2 && new Set(a2).size === w2, `after a tab closed: its ${gone.length} bots were handed on (${after.map(s => s.bots.length).join(' + ')} = ${a2.length}, want ${w2})`); }
await browser.close(); console.log(bad ? `${bad} problem(s)` : 'all good'); process.exit(bad ? 1 : 0);
