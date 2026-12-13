// The simulation: players (the real src/net/matchClient.js driving a small stand-in for the game),
// fault injection, and the checks that compare every player with the match once a second and
// report anything a person would experience as a bug.
import { Clock, Cloudflare, NET_GOOD, makeWebSocket, virtualize, devirtualize, immediate, rng, hash } from './core.mjs';
import { createMatchClient } from '../../src/net/matchClient.js';

const G = 320, F = 160, HALF = 80, CELL = F / G, BYTES = G * G / 8;
const POP = new Uint8Array(256); for (let i = 1; i < 256; i++) POP[i] = POP[i >> 1] + (i & 1);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// ---------- a stand-in for the game: mowers that drive around and cut a real coverage grid ----------
export class FakeGame {
  constructor(P) {
    this.P = P; this.rand = P.rand; this.grid = new Uint8Array(BYTES); this.me = { x: 0, z: -72, h: 0, sc: 0, cz: 0, w: 0 };
    this.bots = new Map(); this.remotes = new Map(); this.roster = []; this.scores = new Map(); this.claims = new Map();
    this.shapes = new Set(); this.newShapes = []; this.top = null; this.ends = 0; this.rounds = 0; this.welcomes = 0; this.you = 0; this.shapeT = 0; this.statusLog = [];
  }
  has(c) { return this.grid[c >> 3] & (1 << (c & 7)); }
  set(c) { this.grid[c >> 3] |= 1 << (c & 7); }
  // --- callbacks from matchClient ---
  onStatus(s) { this.statusLog.push([this.P.sim.clock.now, s]); }
  onWelcome(w) {
    this.welcomes++; this.you = w.you; this.grid = Uint8Array.from(w.snap);
    for (const row of w.keep) for (let i = 1; i < row.length; i++) this.set(row[i]);
    if (!w.same) {
      this.bots.clear(); this.remotes.clear(); this.claims.clear(); this.scores.clear(); this.shapes = new Set(w.shapes); this.newShapes = [];
      this.me.x = w.me[0] / 100; this.me.z = w.me[1] / 100; this.me.h = w.me[2] / 1000; this.me.sc = w.me[3]; this.me.cz = w.me[4];
    } else for (const s of w.shapes) this.shapes.add(s);
    this.top = w.top;
  }
  onRoster(list, you) { this.roster = list; this.you = you; const ids = new Set(list.map(m => m.i)); for (const id of this.remotes.keys()) if (!ids.has(id)) this.remotes.delete(id); for (const id of this.scores.keys()) if (!ids.has(id)) this.scores.delete(id); }
  adoptBots(list) { for (const b of list) if (!this.bots.has(b.i)) { this.bots.set(b.i, { x: b.p[0] / 100, z: b.p[1] / 100, h: b.p[2] / 1000, sc: b.p[3], cz: b.p[4], tx: 0, tz: 0, tT: 0 }); this.remotes.delete(b.i); } }
  dropBots(ids) { for (const id of ids) { const b = this.bots.get(id); if (b) { this.remotes.set(id, { x: b.x, z: b.z, h: b.h, t: this.P.sim.clock.now }); this.bots.delete(id); } } } // (its last cuts are still claimed: the match accepts them for a few seconds)
  onMowers(m) { const t = this.P.sim.clock.now; for (let i = 0; i + 3 < m.length; i += 4) { if (m[i] === this.you || this.bots.has(m[i])) continue; this.remotes.set(m[i], { x: m[i + 1] / 100, z: m[i + 2] / 100, h: m[i + 3] / 1000, t }); } }
  onCuts(cells) { for (const c of cells) this.set(c); }
  onReject(j) { for (let i = 0; i + 1 < j.length; i += 2) { const m = j[i] === this.you ? this.me : this.bots.get(j[i]); if (m && m.sc > 0) m.sc--; } }
  onScores(s) { for (let i = 0; i + 2 < s.length; i += 3) this.scores.set(s[i], s[i + 1]); }
  onShapes(list) { for (const s of list) this.shapes.add(s); }
  onRound() { this.rounds++; this.grid.fill(0); this.claims.clear(); this.me.sc = 0; for (const b of this.bots.values()) b.sc = 0; this.scores.clear(); this.shapes.clear(); this.newShapes = []; this.top = null; }
  onEnd(e) { this.ends++; if (e.top) this.top = e.top; }
  collect() {
    const q = v => Math.round(v * 100), me = this.me, p = [q(me.x), q(me.z), Math.round(wrap(me.h) * 1000)], b = [], sc = [this.you, me.sc, me.cz], k = [];
    for (const [id, m] of this.bots) { b.push(id, q(m.x), q(m.z), Math.round(wrap(m.h) * 1000)); sc.push(id, m.sc, m.cz); }
    for (const [id, cells] of this.claims) if (cells.length) k.push([id === 0 ? this.you : id, ...cells]);
    this.claims.clear();
    const f = this.newShapes; this.newShapes = [];
    return { p, b, k, sc, tot: G * G, f };
  }
  // --- one step of "gameplay" ---
  stamp(id, m) {
    const r = .62; let n = 0, list = null;
    const i0 = Math.max(0, Math.floor((m.x - r + HALF) / CELL)), i1 = Math.min(G - 1, Math.floor((m.x + r + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((m.z - r + HALF) / CELL)), j1 = Math.min(G - 1, Math.floor((m.z + r + HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = -HALF + (i + .5) * CELL - m.x, z = -HALF + (j + .5) * CELL - m.z, c = j * G + i;
      if (x * x + z * z > r * r || this.has(c)) continue;
      this.set(c); n++; if (!list) { list = this.claims.get(id); if (!list) this.claims.set(id, list = []); } list.push(c);
    }
    m.sc += n;
  }
  frame(dt) {
    const S = this.P.client.S; if (!this.welcomes || S.phase !== 'play' || !this.you) return;
    const me = this.me, r = this.rand;
    if (!this.P.afk) {
      me.w = (me.w + (r() - .5) * dt * 6) * .97; let turn = me.w; const edge = HALF - 6;
      if (Math.abs(me.x) > edge || Math.abs(me.z) > edge) turn = clamp(wrap(Math.atan2(-me.x, -me.z) - me.h), -1, 1) * 2.5;
      me.h = wrap(me.h + turn * dt); me.x = clamp(me.x + Math.sin(me.h) * 6.5 * dt, -HALF + 1, HALF - 1); me.z = clamp(me.z + Math.cos(me.h) * 6.5 * dt, -HALF + 1, HALF - 1);
      this.stamp(0, me);
    }
    for (const [id, b] of this.bots) {
      b.tT -= dt; if (b.tT <= 0 || Math.hypot(b.tx - b.x, b.tz - b.z) < 1.5) { b.tx = (r() * 2 - 1) * (HALF - 3); b.tz = (r() * 2 - 1) * (HALF - 3); b.tT = 6 + r() * 6; }
      const da = wrap(Math.atan2(b.tx - b.x, b.tz - b.z) - b.h); b.h = wrap(b.h + clamp(da, -2.4 * dt, 2.4 * dt));
      const v = 3.8 * Math.max(.22, Math.cos(da)); b.x = clamp(b.x + Math.sin(b.h) * v * dt, -HALF + 1, HALF - 1); b.z = clamp(b.z + Math.cos(b.h) * v * dt, -HALF + 1, HALF - 1);
      this.stamp(id, b);
    }
    if (this.P.shapes && (this.shapeT -= dt) < 0) { this.shapeT = 10 + r() * 20; const s = `shape:${this.P.id}:${this.shapes.size}:${(r() * 1e9) | 0}`; this.shapes.add(s); this.newShapes.push(s); }
  }
}

let simSeq = 0;
export class Sim {
  constructor(opts = {}) {
    this.opts = opts; this.seed = String(opts.seed ?? 1); this.clock = new Clock(); this.players = []; this.findings = []; this.counts = new Map(); this.conds = new Map();
    this.stat = { connects: 0, up: 0, upB: 0, down: 0, downB: 0 }; this.rand = rng(hash(this.seed) * 7919 + 17); this.devices = 0; this.lastObs = 0; this.verbose = !!opts.verbose;
    this.cf = new Cloudflare(this); this.id = 'sim' + simSeq++; this.needYield = false; this.peak = { online: 0, matches: 0, downKB: 0 }; this.serverFaultAt = -1e9; this.botMoved = new Map(); this.podiums = 0;
  }
  async init() { virtualize(this); await this.cf.load(); return this; }
  dispose() { devirtualize(); }
  get t() { return this.clock.now / 1000; }
  device() { const r = this.rand; let s = ''; for (let i = 0; i < 12; i++) s += (r() * 36 | 0).toString(36); return { pid: 'dev-' + s }; }

  // ---------- players ----------
  // opts: name, device (reuse to come back as the same player), net {latency, jitter, loss}, afk, shapes (false = never finish shapes), v (protocol version)
  join(opts = {}) {
    const sim = this, device = opts.device || this.device(), id = this.players.length;
    const P = { id, sim, device, alive: true, frozen: false, deferred: [], links: new Set(), held: new Set(), net: { ...NET_GOOD, ...(this.opts.net || {}), ...(opts.net || {}) }, rand: rng(hash(this.seed + ':p' + id)), errors: [], afk: !!opts.afk, shapes: opts.shapes !== false, upB: 0, downB: 0, downN: 0, bw: [], joinedAt: this.clock.now, t0: this.rand() * 1e7, tag: opts.tag || '' };
    P.run = fn => { if (!P.alive) return; if (P.frozen) { P.deferred.push(fn); return; } try { fn(); } catch (err) { P.errors.push(err); sim.report('client-error', P, String(err && err.stack || err).split('\n').slice(0, 3).join(' < ')); } };
    P.timers = { setTimeout: (fn, ms) => { const h = { dead: false }; h.ev = sim.clock.after(ms, () => { if (!h.dead) P.run(fn); }); return h; }, clearTimeout: h => { if (h) { h.dead = true; sim.clock.cancel(h.ev); } } };
    P.game = new FakeGame(P);
    P.client = createMatchClient({ url: 'ws://sim', pid: device.pid, name: opts.name || 'P' + id, color: '#4cc9f0', WebSocket: makeWebSocket(P), now: () => sim.clock.now + P.t0, timers: P.timers, random: P.rand, game: P.game });
    if (opts.v !== undefined) { const WS = makeWebSocket(P); P.client = createMatchClient({ url: 'ws://sim', pid: device.pid, name: 'old', WebSocket: class extends WS { constructor(u) { super(u.replace(/v=\d+/, 'v=' + opts.v)); } }, now: () => sim.clock.now + P.t0, timers: P.timers, random: P.rand, game: P.game }); }
    P.label = () => `P${id}${P.tag ? '(' + P.tag + ')' : ''}`;
    this.players.push(P); P.run(() => P.client.start());
    return P;
  }
  alive() { return this.players.filter(p => p.alive); }
  online() { return this.players.filter(p => p.alive && p.client.S.status === 'online'); }
  matchOf(P) { return this.cf.matches().find(m => m.id === P.client.S.match) || null; }
  // ---------- faults ----------
  kill(P, detectMs = 60) { // tab closed: no goodbye, the server sees the socket close
    P.alive = false; P.goneAt = this.clock.now;
    for (const L of [...P.links]) { L.clientOpen = false; this.clock.after(detectMs, () => this.cf.closed(L, 1001, 'gone')); } P.links.clear();
  }
  vanish(P) { P.alive = false; P.goneAt = this.clock.now; P.links.clear(); }              // phone dies mid-game: the server is never told
  leave(P) { P.run(() => P.client.leave()); P.left = true; this.clock.after(200, () => { P.alive = false; P.goneAt = this.clock.now; }); } // the Leave button
  freeze(P) { P.frozen = true; P.frozenAt = this.clock.now; }                               // tab in the background: nothing runs, the socket stays open
  thaw(P) { P.frozen = false; P.recoverAt = this.clock.now; const d = P.deferred; P.deferred = []; for (const fn of d) P.run(fn); }
  blackout(P, on) { P.net.down = on; if (!on) { P.recoverAt = this.clock.now; const held = [...P.held]; P.held.clear(); for (const L of held) L.flush(); } } // signal lost: nothing gets through either way
  cut(P) { P.recoverAt = this.clock.now; for (const L of [...P.links]) { this.cf.closed(L, 1006, 'reset'); L.serverOpen = false; this.clock.after(20, () => P.run(() => L.ws._closed(1006, 'reset'))); } } // connection reset: the client reconnects
  evictMatch(m) { this.serverFaultAt = this.clock.now; this.cf.evict('MATCH:' + m.id); }
  crashMatch(m) { this.serverFaultAt = this.clock.now; this.cf.crash('MATCH:' + m.id); }
  healthy(P) { const n = this.clock.now; return P.alive && !P.frozen && !P.net.down && !P.left && n - (P.recoverAt || -1e9) > 9000 && n - this.serverFaultAt > 9000; }

  // ---------- main loop: 10 simulated frames a second ----------
  async run(secs, until) {
    const end = this.clock.now + secs * 1000, clock = this.clock;
    while (clock.now < end) {
      const t = Math.min(end, clock.now + 100);
      while (clock.next() <= t) { clock.runOne(); if (this.needYield) { this.needYield = false; await immediate(); } }
      clock.now = t;
      for (const P of this.players) if (P.alive && !P.frozen) P.run(() => P.game.frame(.1));
      if (clock.now - this.lastObs >= 1000) { this.lastObs = clock.now; this.observe(); if (until && until()) break; }
    }
    await immediate();
  }
  // ---------- findings ----------
  report(kind, P, detail) {
    this.counts.set(kind, (this.counts.get(kind) || 0) + 1);
    const f = { t: +this.t.toFixed(1), kind, who: P ? P.label() : '', detail: String(detail).slice(0, 500) };
    this.findings.push(f); if (this.verbose) console.log(`  [${f.t}s] ${kind} ${f.who} ${f.detail}`);
  }
  bug(name, P, detail) { this.report('BUG:' + name, P, detail); }
  // a condition must hold for `grace` seconds before it counts; reported once
  cond(key, bad, grace, name, P, detail) {
    const c = this.conds.get(key), now = this.clock.now;
    if (bad) { if (!c) this.conds.set(key, { since: now, hit: false, seen: now }); else { c.seen = now; if (!c.hit && now - c.since >= grace * 1000) { c.hit = true; this.report('BUG:' + name, P, detail() + ` (for ${grace}s+)`); } } }
    else if (c) { if (c.hit) this.report('cleared:' + name, P, `after ${((now - c.since) / 1000).toFixed(0)}s`); this.conds.delete(key); }
  }
  observe() {
    const now = this.clock.now, CFG = this.cf.CFG, seen = new Set(), C = (key, ...a) => { seen.add(key); this.cond(key, ...a); };
    const matches = this.cf.matches(), byId = new Map(matches.map(m => [m.id, m])), wall = Date.now();
    const full = Object.keys(this.cf.mm().matches).length >= CFG.MAX_MATCHES;
    let online = 0;
    for (const P of this.players) {
      if (!P.alive) continue;
      const S = P.client.S, g = P.game, id = P.id; if (S.status === 'online') online++;
      P.bw.push(P.downB); if (P.bw.length > 10) P.bw.shift();
      for (const v of [g.me.x, g.me.z, g.me.h, g.me.sc]) if (!Number.isFinite(v)) C('nan' + id, true, 0, 'not-a-number', P, () => 'my mower has a NaN position or score');
      if (!this.healthy(P) || P.expectOut) continue;
      if (P.bw.length === 10) { const kb = (P.bw[9] - P.bw[0]) / 9 / 1024; this.peak.downKB = Math.max(this.peak.downKB, kb); C('bw' + id, kb > 60, 5, 'download-too-heavy', P, () => `receiving ${kb.toFixed(0)} KB/s`); }
      const since = (now - P.joinedAt) / 1000, lag = (P.net.latency + P.net.jitter + (P.net.loss ? 2 * P.net.rto : 0)) / 1000; // how far behind this line can honestly be
      C('out' + id, since > 8 && S.status !== 'online' && !(full && S.status === 'busy'), 10, 'not-in-a-match', P, () => `opened the page ${since.toFixed(0)}s ago, status=${S.status} match=${S.match}`);
      if (S.status !== 'online') continue;
      const M = byId.get(S.match), me = M && M.mowers.get(S.you);
      C('ghost' + id, !M || !me || !me.ws, 5, 'player-thinks-online-but-match-disagrees', P, () => `client is "online" in ${S.match} as mower ${S.you}; the match ${!M ? 'does not exist' : 'has no connection for it'}`);
      if (!M || !me || !me.ws) continue;
      C('round' + id, S.ep !== M.ep || S.phase !== M.phase, 3, 'wrong-round', P, () => `client round ${S.ep}/${S.phase}, match round ${M.ep}/${M.phase}`);
      C('clock' + id, Math.abs(P.client.serverNow() - wall) > 300 + P.net.latency + P.net.jitter, 6, 'round-clock-off', P, () => `clock is ${(P.client.serverNow() - wall).toFixed(0)} ms from the match`);
      if (S.ep !== M.ep) continue;
      // who is here
      const want = [...M.mowers.keys()].sort((a, b) => a - b).join(','), got = g.roster.map(m => m.i).sort((a, b) => a - b).join(',');
      if (M.wantWas !== want) { M.wantWas = want; M.wantAt = now; }  // (a change needs time to travel: only a roster that has settled counts)
      C('roster' + id, want !== got && now - M.wantAt > (2 + lag) * 1000, 3, 'roster-differs', P, () => `client sees [${got}], match has [${want}]`);
      // the bots this player should be driving
      const mine = new Set([...M.mowers.values()].filter(m => m.k === 0 && m.o === S.you).map(m => m.i));
      if (!me.away) for (const b of new Set([...mine, ...g.bots.keys()])) C('drive' + id + ':' + b, mine.has(b) !== g.bots.has(b), 4 + lag, 'bot-driver-mismatch', P, () => mine.has(b) ? `the match seated bot ${b} with this player, who is not driving it` : `this player still drives bot ${b}, which the match gave to someone else`);
      if (M.phase === 'play') {
        // where everybody is
        let worst = 0, wid = 0, missing = 0;
        for (const m of M.mowers.values()) {
          if (m.i === S.you || m.o === S.you || (m.k === 1 && (!m.ws || m.away))) continue;
          const owner = m.k === 0 ? M.mowers.get(m.o) : m; if (!owner || !owner.ws || owner.away || now - (m.since || 0) < 3000) continue;
          const r = g.remotes.get(m.i); if (!r) { if (m.t > 0) missing++; continue; }
          const d = Math.hypot(r.x - m.x / 100, r.z - m.z / 100); if (d > worst) { worst = d; wid = m.i; }
        }
        C('pos' + id, worst > 14 + 7 * lag, 5, 'mower-out-of-place', P, () => `mower ${wid} is drawn ${worst.toFixed(0)} m from where the match has it`);
        C('miss' + id, missing > 0, 6, 'mower-not-drawn', P, () => `${missing} mower(s) in the match were never shown to this player`);
        // the lawn
        let diff = 0; for (let i = 0; i < BYTES; i++) diff += POP[g.grid[i] ^ M.cut[i]];
        // cells this player shows as cut that the match never heard about: a few are always in flight, none may stay that way
        if (Math.round(now / 1000) % 5 === 0) {
          const only = new Uint8Array(BYTES); let stuck = 0; for (let i = 0; i < BYTES; i++) { only[i] = g.grid[i] & ~M.cut[i]; if (P.onlyWas && P.onlyEp === M.ep) stuck += POP[only[i] & P.onlyWas[i]]; }
          P.onlyWas = only; P.onlyEp = M.ep; P.stuck = stuck;
        }
        { const stuck = P.stuck || 0;
          C('stuckcells' + id, stuck > 2 + 10 * lag, 0, 'cut-cells-never-reached-the-match', P, () => `${stuck} cells are cut on this player's lawn but, 5 s later, still not on the match's`);
        }
        C('lawn' + id, diff > 500 + 450 * lag, 5, 'lawn-differs', P, () => `${diff} lawn cells differ from the match (${(diff / G / G * 100).toFixed(2)}%)`);
        // scores of mowers this player does not drive
        let sd = 0, sid = 0; for (const m of M.mowers.values()) { if (m.i === S.you || m.o === S.you) continue; const d = Math.abs((g.scores.get(m.i) || 0) - m.sc); if (d > sd) { sd = d; sid = m.i; } }
        C('score' + id, sd > 150, 5, 'score-differs', P, () => `mower ${sid}: scoreboard is off by ${sd}`);
        // fences: every finished shape must reach everyone (each one is given time to travel)
        const old = now - (5 + 3 * lag) * 1000, age = P.shapeAge || (P.shapeAge = new Map()), has = new Set(M.shapes); let miss = 0, extra = 0;
        for (const f of M.shapes) { if (g.shapes.has(f)) continue; const k2 = M.ep + f; if (!age.has(k2)) age.set(k2, now); else if (age.get(k2) < old) miss++; }
        for (const f of g.shapes) { if (has.has(f)) continue; const k2 = M.ep + f; if (!age.has(k2)) age.set(k2, now); else if (age.get(k2) < old) extra++; }
        C('shapes' + id, (miss || extra) && M.shapes.length < CFG.MAX_SHAPES, 0, 'fences-differ', P, () => `${miss} finished shape(s) never reached this player, ${extra} of theirs never reached the match`);
      } else if (M.phase === 'over' && M.top && wall - (M.nextAt - CFG.INTERMISSION_MS) > 2500) {
        const a = JSON.stringify(M.top), b = JSON.stringify(g.top);
        C('podium' + id + ':' + M.ep, a !== b, 1, 'podium-differs', P, () => `client podium ${String(b).slice(0, 80)} vs match ${a.slice(0, 80)}`);
      }
    }
    this.peak.online = Math.max(this.peak.online, online); this.peak.matches = Math.max(this.peak.matches, matches.length);
    for (const M of matches) {
      const k = M.id, conns = [...M.conns.values()], bots = [...M.mowers.values()].filter(m => m.k === 0), anyP = null;
      const player = m => this.players.find(p => p.alive && p.client.S.you === m.i && p.client.S.match === M.id);
      const awake = conns.filter(m => { const p = player(m); return p && !p.frozen && !p.net.down; });
      for (const m of M.mowers.values()) if (m.since === undefined) m.since = now;
      C('cap' + k, conns.length > CFG.HUMAN_CAP, 0, 'match-over-capacity', anyP, () => `${k}: ${conns.length} players in a match for ${CFG.HUMAN_CAP}`);
      C('botn' + k, conns.length > 0 && bots.length !== this.cf.botTarget(conns.length), 3, 'wrong-bot-count', anyP, () => `${k}: ${bots.length} bots for ${conns.length} players (should be ${this.cf.botTarget(conns.length)})`);
      if (awake.length && M.phase === 'play' && now - this.serverFaultAt > 9000) {
        // every bot needs a driver who is really there, and has to keep moving
        const awakeIds = new Set(awake.map(m => m.i)); let orphans = 0, stuck = 0;
        for (const b of bots) {
          if (!awakeIds.has(b.o)) orphans++;
          const pm = this.botMoved.get(k + ':' + b.i); if (!pm || pm.x !== b.x || pm.z !== b.z) this.botMoved.set(k + ':' + b.i, { x: b.x, z: b.z, t: now }); else if (now - pm.t > 8000) stuck++;
        }
        C('orph' + k, orphans > 0, 7, 'bots-without-a-driver', anyP, () => `${k}: ${orphans} bot(s) seated with a player who is gone, asleep or offline`);
        C('stuck' + k, stuck > 0, 0, 'bots-standing-still', anyP, () => `${k}: ${stuck} bot(s) have not moved for 8 s`);
        // no bot may be driven by two players at once
        const drv = new Map(); for (const m of awake) { const p = player(m); if (!this.healthy(p)) continue; for (const id of p.game.bots.keys()) drv.set(id, (drv.get(id) || 0) + 1); }
        for (const b of bots) C('dup' + k + ':' + b.i, drv.get(b.i) > 1, 5, 'bot-with-two-drivers', anyP, () => `${k}: bot ${b.i} is being driven by ${drv.get(b.i)} players`);
      }
      const late = M.phase === 'play' ? wall - M.endsAt : M.phase === 'over' ? wall - M.nextAt - 9000 : 0;
      C('late' + k, late > 3000 && conns.length > 0, 2, 'round-clock-stuck', anyP, () => `${k}: phase ${M.phase} is ${(late / 1000).toFixed(0)}s overdue`);
      if (Math.round(now / 1000) % 5 === 0) { let n = 0; for (let i = 0; i < BYTES; i++) n += POP[M.cut[i]]; let ac = 0; for (const m of M.mowers.values()) ac += m.ac; if (n !== M.cutCount || ac > n) this.bug('match-lawn-count-wrong', null, `${k}: counted ${n} cut cells, match says ${M.cutCount}, credited ${ac}`); }
      const mm = this.cf.mm().matches[k];
      C('mm' + k, !mm || mm.h !== conns.length, 15, 'matchmaker-out-of-date', anyP, () => `${k}: matchmaker thinks ${mm ? mm.h : 'nothing'}, match has ${conns.length} players`);
    }
    for (const key of this.conds.keys()) if (!seen.has(key)) { const c = this.conds.get(key); if (c.hit) this.report('cleared', null, key); this.conds.delete(key); }
  }
  bugs() { return this.findings.filter(f => f.kind.startsWith('BUG:') || f.kind === 'server-error' || f.kind === 'client-error'); }
  summary() {
    const live = this.alive().length || 1, secs = this.t || 1;
    return { simSeconds: +secs.toFixed(0), players: this.players.length, peakOnline: this.peak.online, peakMatches: this.peak.matches, connects: this.stat.connects,
      upMsgsPerPlayerSec: +(this.stat.up / secs / Math.max(1, this.peak.online)).toFixed(1), peakDownKBs: +this.peak.downKB.toFixed(1), billedRequests: Math.round(this.cf.billed.msgs / 20 + this.cf.billed.connects) };
  }
}
