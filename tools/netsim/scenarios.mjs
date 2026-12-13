// The circumstances. Each scenario builds a situation, breaks something, and lets the checks in
// sim.mjs watch every second. `t.expect` adds checks only that scenario cares about.
export function helpers(sim) {
  const t = {
    // n players, `gap` seconds apart
    async crowd(n, gap = .3, opts = {}) { const ps = []; for (let i = 0; i < n; i++) { ps.push(sim.join(typeof opts === 'function' ? opts(i) : opts)); if (gap) await sim.run(gap); } return ps; },
    async until(pred, secs) { let ok = false; await sim.run(secs, () => (ok = !!pred())); return ok; },
    expect(ok, name, detail) { if (!ok) sim.bug(name, null, typeof detail === 'function' ? detail() : detail || ''); return ok; },
    note(s) { (sim.notes || (sim.notes = [])).push(s); },
    matches: () => sim.cf.matches(),
    sizes: () => sim.cf.matches().map(m => m.conns.size).sort((a, b) => b - a),
    pick(list) { return list[(sim.rand() * list.length) | 0]; },
    allOnline: ps => ps.every(p => !p.alive || p.client.S.status === 'online'),
    driver(M) { let best = null, n = -1; for (const me of M.conns.values()) { const c = [...M.mowers.values()].filter(b => b.k === 0 && b.o === me.i).length; if (c > n) { n = c; best = me; } } return sim.players.find(p => p.alive && p.client.S.you === best.i && p.client.S.match === M.id); }
  };
  return t;
}
const BAD_3G = { latency: 280, jitter: 200, loss: .06, rto: 600 }, OK_4G = { latency: 70, jitter: 40, loss: .01 }, AWFUL = { latency: 800, jitter: 500, loss: .15, rto: 900 };

export const SCENARIOS = {
  'solo-start': {
    about: 'One person opens the page: a match starts at once, with 25 bots',
    async run(sim, t) {
      const [p] = await t.crowd(1);
      t.expect(await t.until(() => p.client.S.status === 'online', 5), 'slow-entry', 'not in a match within 5 s');
      await sim.run(40);
      const M = sim.matchOf(p); t.expect(M && M.phase === 'play' && p.game.bots.size === 25, 'solo-bots', () => `phase ${M && M.phase}, driving ${p.game.bots.size} bots`);
      t.expect(M && M.cutCount > 2000, 'nothing-mowed', () => `only ${M && M.cutCount} cells cut after 40 s`);
    }
  },
  'trickle-in': {
    about: 'Twelve people arrive one by one, mid-round; each drops into the same running match',
    async run(sim, t) {
      const ps = await t.crowd(12, 4); await sim.run(30);
      t.expect(t.matches().length === 1, 'split-up', () => `players ended up in ${t.matches().length} matches: ${t.sizes()}`);
      t.expect(ps.every(p => p.game.rounds === 0 && p.game.welcomes === 1), 'reset-on-join', 'someone saw a round restart or a re-join');
    }
  },
  'late-joiner': {
    about: 'Someone joins four minutes into a five-minute round and gets the lawn, fences and scores as they are',
    async run(sim, t) {
      await t.crowd(5, .5); await sim.run(235);
      const [late] = await t.crowd(1); await sim.run(4);
      const M = sim.matchOf(late); let have = 0; for (const b of late.game.grid) for (let v = b; v; v >>= 1) have += v & 1;
      t.expect(M && have > M.cutCount * .98, 'late-lawn', () => `late joiner has ${have} cut cells, match has ${M && M.cutCount}`);
      t.expect(M && late.game.shapes.size === M.shapes.length && M.shapes.length > 5, 'late-fences', () => `late joiner has ${late.game.shapes.size} shapes of ${M && M.shapes.length}`);
      await sim.run(80);
      t.expect(late.game.ends === 1 && late.game.rounds === 1, 'late-round', () => `late joiner saw ${late.game.ends} round ends and ${late.game.rounds} new rounds`);
    }
  },
  'stampede-100': {
    about: 'A hundred people arrive within five seconds (a link went viral)',
    async run(sim, t) {
      const ps = await t.crowd(100, .05); await sim.run(30);
      t.expect(t.allOnline(ps), 'left-outside', () => `${ps.filter(p => p.client.S.status !== 'online').length} players are not in a match`);
      t.expect(t.matches().length <= 6, 'too-many-matches', () => `100 players were spread over ${t.matches().length} matches: ${t.sizes()}`);
      t.note(`100 players in ${t.matches().length} matches: ${t.sizes().join(', ')}`);
      await sim.run(60);
    }
  },
  'driver-closes-tab': {
    about: 'The player driving the most bots closes the tab: the bots carry on under someone else',
    async run(sim, t) {
      await t.crowd(4, .5); await sim.run(15);
      const M = t.matches()[0], d = t.driver(M), before = new Map([...M.mowers.values()].filter(m => m.k === 0).map(m => [m.i, m.sc]));
      sim.kill(d); await sim.run(3);
      const orphans = [...M.mowers.values()].filter(m => m.k === 0 && (!m.o || m.o === d.client.S.you)).length;
      t.expect(orphans === 0, 'bots-not-handed-on', () => `${orphans} bots still without a driver 3 s after the tab closed`);
      await sim.run(2);
      const lost = [...M.mowers.values()].filter(m => m.k === 0 && m.sc < (before.get(m.i) || 0)).length;
      t.expect(lost === 0, 'bot-score-lost', () => `${lost} bots lost their score in the handover`);
      await sim.run(25);
    }
  },
  'driver-background-tab': {
    about: 'A player switches apps for 20 s (page frozen, connection open), then comes back',
    async run(sim, t) {
      const ps = await t.crowd(3, .5); await sim.run(15);
      sim.freeze(ps[0]); await sim.run(20);
      sim.thaw(ps[0]); await sim.run(30);
      t.expect(ps[0].client.S.status === 'online' && ps[0].game.bots.size > 0, 'not-back', () => `status ${ps[0].client.S.status}, driving ${ps[0].game.bots.size} bots`);
    }
  },
  'signal-lost': {
    about: 'A player goes through a tunnel: 8 s of nothing, then signal again, then a 30 s blackout',
    async run(sim, t) {
      const ps = await t.crowd(4, .5); await sim.run(15);
      const you = ps[1].client.S.you;
      sim.blackout(ps[1], true); await sim.run(8); sim.blackout(ps[1], false); await sim.run(20);
      t.expect(ps[1].client.S.you === you, 'lost-seat', 'came back as a different mower after 8 s');
      sim.blackout(ps[1], true); await sim.run(30); sim.blackout(ps[1], false); await sim.run(25);
      t.expect(ps[1].client.S.status === 'online', 'never-back', () => `status ${ps[1].client.S.status} 25 s after signal returned`);
    }
  },
  'phone-dies': {
    about: 'A phone dies without a word: the match notices by itself and frees the seat',
    async run(sim, t) {
      const ps = await t.crowd(3, .5); await sim.run(10);
      sim.vanish(ps[2]); await sim.run(45);
      const M = t.matches()[0];
      t.expect(M.humans().length === 2, 'ghost-player', () => `match still lists ${M.humans().length} players 45 s after one vanished`);
    }
  },
  'last-one-leaves': {
    about: 'Everyone leaves; the match ends. The next visitor gets a brand new match, not the old lawn',
    async run(sim, t) {
      const ps = await t.crowd(3, .5); await sim.run(20);
      sim.leave(ps[0]); sim.kill(ps[1]); await sim.run(5); sim.leave(ps[2]); await sim.run(40);
      t.expect(t.matches().length === 0, 'match-kept-running', () => `${t.matches().length} match(es) still running with nobody in them`);
      t.expect(Object.keys(sim.cf.mm().matches).length === 0, 'matchmaker-kept-match', 'the matchmaker still lists the empty match');
      const [n] = await t.crowd(1); await sim.run(10);
      const M = sim.matchOf(n); t.expect(M && M.endsAt - Date.now() > sim.cf.CFG.ROUND_MS - 15000 && n.game.rounds === 0, 'old-lawn', () => `new visitor landed in a round with ${M && ((M.endsAt - Date.now()) / 1000).toFixed(0)}s left`);
    }
  },
  'rounds-roll-over': {
    about: 'Six players stay for four short rounds: same podium for everyone, clean restart each time',
    opts: { cfg: { ROUND_MS: 40000, INTERMISSION_MS: 8000 } },
    async run(sim, t) {
      const ps = await t.crowd(6, .5); await sim.run(200);
      t.expect(ps.every(p => p.game.ends >= 4 && p.game.rounds >= 4), 'missed-round', () => ps.map(p => `${p.game.ends}/${p.game.rounds}`).join(' '));
      t.expect(t.matches().length === 1, 'split-up', () => `${t.matches().length} matches`);
    }
  },
  'round-ends-lawn-done': {
    about: 'The lawn is fully mowed before the clock runs out: the round ends for everyone at that moment',
    async run(sim, t) {
      const ps = await t.crowd(3, .5); await sim.run(10);
      const M = t.matches()[0]; M.tot = M.cutCount + 3000; // pretend the lawn is small
      await sim.run(25);
      t.expect(ps.every(p => p.game.ends === 1), 'no-early-end', () => `round ends seen: ${ps.map(p => p.game.ends)}`);
    }
  },
  'small-matches-merge': {
    about: 'Two thin matches (5 and 3 people left) fold into one at the end of the round',
    opts: { cfg: { ROUND_MS: 60000 } },
    async run(sim, t) {
      const ps = await t.crowd(23, .2); await sim.run(10);
      t.expect(t.matches().length === 2, 'setup', () => `expected 2 matches, got ${t.sizes()}`);
      const big = t.matches().find(m => m.conns.size === 20);
      for (const p of ps.filter(p => p.client.S.match === big.id).slice(0, 15)) sim.leave(p);
      await sim.run(85);
      t.expect(t.matches().length === 1 && t.sizes()[0] === 8, 'not-merged', () => `after the round: matches ${t.sizes()}`);
      t.note(`after merge: ${t.sizes().join(', ')}`);
      await sim.run(40);
    }
  },
  'lag-and-loss': {
    about: 'Ten players on poor mobile connections (280 ms, heavy jitter, 6% loss)',
    opts: { net: BAD_3G, cfg: { ROUND_MS: 90000 } },
    async run(sim, t) { await t.crowd(10, 1); await sim.run(200); }
  },
  'one-awful-connection': {
    about: 'One player on an awful line (0.8 s lag, 15% loss) among five on good ones',
    async run(sim, t) {
      const ps = await t.crowd(5, .5); const bad = sim.join({ net: AWFUL, tag: 'awful' }); await sim.run(120);
      t.expect(bad.client.S.status === 'online', 'awful-kicked', () => `status ${bad.client.S.status}`);
      t.note(`awful line re-joined ${bad.game.welcomes - 1} times in 2 minutes`);
      t.expect(ps.every(p => p.game.welcomes === 1), 'others-disturbed', 'a player on a good line had to re-join');
    }
  },
  'reconnect-storm': {
    about: 'All twenty connections in a full match reset at the same instant (a network blip)',
    async run(sim, t) {
      const ps = await t.crowd(20, .2); await sim.run(20);
      const seats = ps.map(p => p.client.S.you), scores = ps.map(p => p.game.me.sc);
      for (const p of ps) sim.cut(p);
      await sim.run(25);
      t.expect(t.allOnline(ps), 'not-back', () => `${ps.filter(p => p.client.S.status !== 'online').length} players did not get back`);
      t.expect(ps.every((p, i) => p.client.S.you === seats[i]), 'seat-changed', 'someone came back as a different mower');
      t.expect(ps.every((p, i) => p.game.me.sc >= scores[i]), 'score-lost', 'someone lost score in the reconnect');
      t.expect(t.matches().length === 1, 'split-up', () => `matches ${t.sizes()}`);
    }
  },
  'flapping-connection': {
    about: 'A connection that resets every few seconds for a minute',
    async run(sim, t) {
      const ps = await t.crowd(4, .5); await sim.run(10); const you = ps[0].client.S.you;
      for (let i = 0; i < 14; i++) { sim.cut(ps[0]); await sim.run(2 + sim.rand() * 4); }
      await sim.run(25);
      t.expect(ps[0].client.S.status === 'online' && ps[0].client.S.you === you, 'flapper-lost', () => `status ${ps[0].client.S.status}, mower ${ps[0].client.S.you} (was ${you})`);
    }
  },
  'same-player-two-tabs': {
    about: 'The same player opens the game in a second tab: the new tab takes over the seat',
    async run(sim, t) {
      const ps = await t.crowd(3, .5); await sim.run(10);
      const twin = sim.join({ device: ps[0].device, tag: 'tab2' }); ps[0].expectOut = true; await sim.run(3);
      const M = sim.matchOf(twin); t.expect(M && M.humans().length === 3, 'ghost-tab', () => `match lists ${M && M.humans().length} players for 3 people`);
      sim.kill(ps[0]); await sim.run(30);
      t.expect(twin.client.S.status === 'online', 'tab2-out', () => twin.client.S.status);
    }
  },
  'match-restarts': {
    about: 'Cloudflare restarts a match mid-round, first losing its memory, then dropping every connection',
    async run(sim, t) {
      const ps = await t.crowd(8, .3); await sim.run(40);
      const M = t.matches()[0], ep = M.ep, cut = M.cutCount, ends = M.endsAt;
      sim.evictMatch(M); await sim.run(20);
      let N = t.matches()[0];
      t.expect(N && N !== M && N.ep === ep && N.endsAt === ends, 'round-lost', () => `after memory loss: round ${N && N.ep} (was ${ep})`);
      t.expect(N && N.cutCount > cut * .9, 'lawn-lost', () => `lawn went from ${cut} to ${N && N.cutCount} cells`);
      const cut2 = N.cutCount; sim.crashMatch(N); await sim.run(25);
      N = t.matches()[0];
      t.expect(N && N.ep === ep && N.cutCount > cut2 * .9, 'round-lost-crash', () => `after crash: round ${N && N.ep}, ${N && N.cutCount} cells (was ${cut2})`);
      t.expect(t.allOnline(ps) && t.matches().length === 1, 'not-back', () => `${ps.filter(p => p.client.S.status !== 'online').length} offline, matches ${t.sizes()}`);
      await sim.run(20);
    }
  },
  'matchmaker-forgets': {
    about: 'The matchmaker restarts and loses its table while people keep arriving',
    async run(sim, t) {
      await t.crowd(6, .3); await sim.run(10);
      sim.cf.wipe('MM:mm'); await sim.run(1);
      await t.crowd(3, 1); await sim.run(8); await t.crowd(3, 1); await sim.run(30);
      t.note(`after the wipe: matches ${t.sizes().join(', ')}`);
      t.expect(t.matches().length <= 2, 'scattered', () => `matches ${t.sizes()}`);
    }
  },
  'full-house': {
    about: 'The site is at its match limit: extra visitors are told "busy" and get in once seats free up',
    opts: { cfg: { MAX_MATCHES: 2 } },
    async run(sim, t) {
      const ps = await t.crowd(50, .1); await sim.run(15);
      const busy = ps.filter(p => p.client.S.status === 'busy');
      t.expect(busy.length === 10 && t.sizes().join() === '20,20', 'cap-wrong', () => `${busy.length} busy, matches ${t.sizes()}`);
      for (const p of ps.filter(p => p.client.S.status === 'online').slice(0, 12)) sim.leave(p);
      await sim.run(60);
      t.expect(ps.filter(p => p.alive && p.client.S.status === 'busy').length === 0, 'still-outside', () => `${ps.filter(p => p.alive && p.client.S.status === 'busy').length} still waiting after seats freed up`);
    }
  },
  'old-page': {
    about: 'A browser with an old copy of the game connects after an update',
    async run(sim, t) {
      await t.crowd(2, .5); const old = sim.join({ v: 0, tag: 'old' }); old.expectOut = true; await sim.run(15);
      t.expect(old.client.S.status === 'old', 'old-not-told', () => `status ${old.client.S.status}`);
      t.expect(t.matches()[0].humans().length === 2, 'old-got-in', 'the old page was seated');
    }
  },
  'bad-actor': {
    about: 'A client sends rubbish, claims the whole lawn, moves bots it does not drive and floods the match',
    async run(sim, t) {
      const ps = await t.crowd(4, .5); await sim.run(10);
      const M = t.matches()[0], evil = ps[3]; evil.expectOut = true; evil.tag = 'evil';
      const L = [...evil.links][0], send = s => sim.cf.message(L, s), ep = M.ep, others = [...M.mowers.values()].filter(m => m.k === 0 && m.o !== evil.client.S.you).map(m => m.i);
      const before = M.cutCount, pos = others.map(i => [M.mowers.get(i).x, M.mowers.get(i).z]);
      send('not json'); send('{"t":"s"}'); send(JSON.stringify({ t: 's', e: ep, p: ['a', null, 1e99], b: 'x', k: 7, sc: {}, f: [{}], tot: -5 }));
      send(JSON.stringify({ t: 's', e: ep, p: [0, 0, 0], k: [[evil.client.S.you, ...Array.from({ length: 5000 }, (_, i) => i * 20)], [others[0], 1, 2, 3], [999, -4, 1e9, 2.5, 'x']] }));
      send(JSON.stringify({ t: 's', e: ep, p: [0, 0, 0], b: others.flatMap(i => [i, 0, 0, 0]), sc: others.flatMap(i => [i, 999999, 999]) }));
      send('x'.repeat(20000));
      t.expect(M.cutCount - before <= sim.cf.CFG.MAX_CLAIMS, 'claim-cap', () => `one message cut ${M.cutCount - before} cells`);
      t.expect(others.every((i, n) => M.mowers.get(i).x === pos[n][0] && M.mowers.get(i).sc < 999999), 'moved-others-bots', 'a player moved or re-scored bots it does not drive');
      for (let i = 0; i < 400; i++) send(JSON.stringify({ t: 's', e: ep, p: [0, 0, 0] }));
      await sim.run(2);
      t.expect(!M.mowers.has(evil.client.S.you) || !M.mowers.get(evil.client.S.you).ws || evil.game.welcomes > 1, 'flood-ignored', 'a client sending 400 messages at once was not disconnected');
      sim.kill(evil); await sim.run(30);
    }
  },
  'churn': {
    about: 'Forty people coming and going for three minutes: joins, leaves, closed tabs, short rounds',
    opts: { cfg: { ROUND_MS: 60000 }, net: OK_4G },
    async run(sim, t) {
      await t.crowd(25, .2);
      for (let s = 0; s < 180; s++) {
        const live = sim.alive(), r = sim.rand();
        if (r < .3 && live.length < 45) sim.join(); else if (r < .45 && live.length > 15) sim.leave(t.pick(live)); else if (r < .6 && live.length > 15) sim.kill(t.pick(live));
        await sim.run(1);
      }
      await sim.run(30); t.note(`ended with ${sim.alive().length} players in matches ${t.sizes().join(', ')}`);
    }
  },
  'chaos-100': {
    about: 'A hundred players for six minutes with everything going wrong at random',
    slow: true, opts: { cfg: { ROUND_MS: 90000 }, net: OK_4G },
    async run(sim, t) {
      const nets = [{}, {}, OK_4G, OK_4G, BAD_3G]; await t.crowd(100, .15, () => ({ net: t.pick(nets) }));
      const frozen = new Set(), dark = new Set();
      for (let s = 0; s < 360; s++) {
        const live = sim.alive().filter(p => !p.left), r = sim.rand(), p = t.pick(live);
        if (r < .12 && live.length < 110) sim.join({ net: t.pick(nets) });
        else if (r < .18 && live.length > 70) sim.leave(p);
        else if (r < .26 && live.length > 70) sim.kill(p);
        else if (r < .34) sim.cut(p);
        else if (r < .40 && !frozen.has(p) && !dark.has(p)) { frozen.add(p); sim.freeze(p); sim.clock.after(3000 + sim.rand() * 25000, () => { frozen.delete(p); if (p.alive) sim.thaw(p); }); }
        else if (r < .46 && !frozen.has(p) && !dark.has(p)) { dark.add(p); sim.blackout(p, true); sim.clock.after(2000 + sim.rand() * 25000, () => { dark.delete(p); sim.blackout(p, false); }); }
        else if (r < .47 && t.matches().length) sim.crashMatch(t.pick(t.matches()));
        else if (r < .475) sim.cf.evict('MM:mm');
        await sim.run(1);
      }
      await sim.run(45); t.note(`ended with ${sim.alive().length} players in matches ${t.sizes().join(', ')}`);
    }
  },
  'many-matches-300': {
    about: 'Three hundred players across fifteen or more matches at once, with people coming and going',
    slow: true, opts: { cfg: { ROUND_MS: 90000 }, net: OK_4G },
    async run(sim, t) {
      await t.crowd(300, .05); await sim.run(20);
      t.expect(t.matches().length <= 17, 'too-many-matches', () => `300 players in ${t.matches().length} matches`);
      t.note(`300 players: ${t.matches().length} matches ${t.sizes().join(', ')}`);
      for (let s = 0; s < 150; s++) { const live = sim.alive().filter(p => !p.left), r = sim.rand(); if (r < .5) sim.join(); if (r > .4 && live.length > 250) sim.leave(t.pick(live)); if (r > .9) sim.kill(t.pick(live)); await sim.run(1); }
      await sim.run(40); t.note(`ended with ${sim.alive().length} players in ${t.matches().length} matches ${t.sizes().join(', ')}`);
    }
  }
};
