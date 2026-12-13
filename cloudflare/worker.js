// Ten Million Blades: public hosting on Cloudflare.
//
// No lobby. A player opens /ws and lands in a running match:
//   Worker  ->  Matchmaker (one Durable Object)  ->  Match (one Durable Object per match)
//
// * The Matchmaker keeps a small table of live matches and sends each newcomer to the fullest one
//   that still has room. If there is none, it names a new match, which starts the moment its first
//   player arrives. At the end of a round, a small match can be folded into a bigger one.
// * A Match is the referee of one lawn. It owns the round clock, the list of mowers, which cells of
//   the lawn are cut (first claim wins), the scores, and the bot seats. It does NOT simulate mowers:
//   every player's browser drives its own mower plus the bots the match hands it. When a player
//   leaves, lags out or goes to a background tab, the match hands their bots to someone else, so
//   there is no "host" that can be lost.
// * A match always has about CFG.BOT_MAX bots. As more people join, bots give up their seats.
//
// Wire protocol (JSON, one object per WebSocket message) is documented in docs/ONLINE.md.
import { DurableObject } from 'cloudflare:workers';

export const CFG = {
  PROTO: 1,
  ROUND_MS: 300000,        // one round (the game's ROUND_SECS)
  INTERMISSION_MS: 12000,  // podium time between rounds
  HUMAN_CAP: 20,           // people per match
  TOTAL_TARGET: 30,        // people + bots the lawn is tuned for
  BOT_MAX: 25, BOT_MIN: 10,
  TICK_MS: 100,            // the match fans state out 10 times a second
  FAR_M: 45, FAR_EVERY: 4, // mowers further than this from you arrive at a quarter of the rate
  AWAY_MS: 3000,           // silent this long: your bots go to someone else
  DEAD_MS: 12000,          // silent this long: the connection is closed
  RESUME_MS: 20000,        // your seat and score are kept this long after a drop
  MERGE_MAX: 8,            // at round end, a match this small asks to be folded into a bigger one
  MAX_MATCHES: 40,         // spend guard: past this, newcomers are told "busy" and play offline
  MM_STALE_MS: 40000, RESERVE_MS: 8000,
  G: 320, F: 160,          // coverage grid (0.5 m cells) and lawn size in metres, as in the game
  DONE: 0.995,             // share of the lawn that ends a round early
  MAX_MSG: 16384, MAX_CLAIMS: 800, MAX_SHAPES: 240, MAX_RATE: 40
};
export const botTarget = humans => humans <= 0 ? 0 : Math.max(CFG.BOT_MIN, Math.min(CFG.BOT_MAX, CFG.TOTAL_TARGET - humans));

const PID_RE = /^[a-z0-9-]{8,40}$/, MATCH_RE = /^m[a-z0-9]{3,14}$/;
const COLORS = ['#e63946', '#f4a261', '#ffd23f', '#2a9d8f', '#4cc9f0', '#9b5de5', '#f15bb5', '#ff7f11', '#06d6a0', '#118ab2'];
const BOT_NAMES = ['Swift', 'Lucky', 'Mossy', 'Turbo', 'Dewy', 'Clover', 'Sunny', 'Zippy', 'Breezy', 'Fern', 'Dandy', 'Sprout', 'Thistle', 'Bramble', 'Pip', 'Rusty', 'Nettle', 'Burdock', 'Sorrel', 'Yarrow', 'Tansy', 'Sedge', 'Bracken', 'Juniper', 'Hazel'];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const int = (v, a, b) => (typeof v === 'number' && Number.isFinite(v)) ? clamp(Math.round(v), a, b) : null;
const cleanName = s => (typeof s === 'string' ? s.replace(/[^\w .'-]/g, '').slice(0, 14).trim() : '') || 'Mower';
const cleanColor = s => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : '#cccccc';
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

// A WebSocket that says one thing and closes: how the Worker and a Match turn someone away.
function refuse(why) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept(); server.send(JSON.stringify({ t: why })); server.close(1008, why);
  return new Response(null, { status: 101, webSocket: client });
}
const mmOf = env => env.MM.get(env.MM.idFromName('mm'));
// Settings can be overridden without a code change: a TMB_CFG variable holding JSON, e.g. {"ROUND_MS":120000}
let tuned = false; function tune(env) { if (tuned) return; tuned = true; try { if (env && env.TMB_CFG) Object.assign(CFG, JSON.parse(env.TMB_CFG)); } catch { } }

export default {
  async fetch(req, env) {
    tune(env); const url = new URL(req.url);
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const q = url.searchParams, pid = q.get('pid') || '';
      if (!PID_RE.test(pid)) return new Response('bad pid', { status: 400 });
      if (+q.get('v') !== CFG.PROTO) return refuse('old'); // an old page talking to a new server: the page should reload
      let m = q.get('m'), fresh = false;
      if (m && !MATCH_RE.test(m)) m = null;
      if (!m) {
        const skip = (q.get('x') || '').split(',').filter(s => MATCH_RE.test(s)).slice(0, 8).join(',');
        const r = await (await mmOf(env).fetch(`https://mm/assign?pid=${pid}&x=${skip}`)).json();
        if (!r.m) return refuse('busy');
        m = r.m; fresh = true; q.set('m', m);
      }
      // only the Matchmaker may bring a match to life; a made-up ?m= on its own never does
      const headers = new Headers(req.headers); if (fresh) headers.set('x-tmb-fresh', '1'); else headers.delete('x-tmb-fresh');
      return env.MATCH.get(env.MATCH.idFromName(m)).fetch(url.href, { headers });
    }
    if (url.pathname === '/api/status') return mmOf(env).fetch('https://mm/status');
    return env.ASSETS.fetch(req);
  }
};

// ------------------------------------------------------------------------------------------------
// Small synchronous key/value on the object's SQLite storage.
class Store {
  constructor(ctx) { this.sql = ctx.storage.sql; this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)'); }
  get(k) { const r = this.sql.exec('SELECT v FROM kv WHERE k = ?', k).toArray(); return r.length ? JSON.parse(r[0].v) : undefined; }
  put(k, v) { this.sql.exec('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, JSON.stringify(v)); }
  clear() { this.sql.exec('DELETE FROM kv'); }
}

// ------------------------------------------------------------------------------------------------
export class Matchmaker extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); tune(env); this.store = new Store(ctx);
    const s = this.store.get('tbl') || { seq: 0, matches: {} }; this.seq = s.seq; this.matches = s.matches;
  }
  save() { this.store.put('tbl', { seq: this.seq, matches: this.matches }); }
  seats(m, now) { let n = m.h; for (const p in m.res) { if (m.res[p] > now) n++; else delete m.res[p]; } return n; }
  prune(now) { for (const id in this.matches) { const m = this.matches[id]; if (now - m.seen > CFG.MM_STALE_MS) delete this.matches[id]; } }
  async fetch(req) {
    const url = new URL(req.url), now = Date.now(); this.prune(now);
    if (url.pathname === '/assign') {
      const pid = url.searchParams.get('pid'), skip = new Set((url.searchParams.get('x') || '').split(','));
      let best = null, bs = -1;
      for (const id in this.matches) {
        const m = this.matches[id]; if (skip.has(id) || m.moving) continue;
        const s = this.seats(m, now); if (s >= CFG.HUMAN_CAP) continue;
        if (s > bs || (s === bs && m.born < best.born)) { best = m; bs = s; } // fullest first, then oldest
      }
      if (!best) {
        if (Object.keys(this.matches).length >= CFG.MAX_MATCHES) return Response.json({ m: null, why: 'busy' });
        const id = 'm' + (this.seq++).toString(36) + crypto.randomUUID().replace(/-/g, '').slice(0, 5);
        best = this.matches[id] = { id, h: 0, res: {}, phase: 'new', endsAt: 0, seen: now, born: now + this.seq / 1e4 };
      }
      best.res[pid] = now + CFG.RESERVE_MS; this.save();
      return Response.json({ m: best.id });
    }
    if (url.pathname === '/report') { // a match tells us who is in it; "idle" means it has ended
      const r = await req.json(); if (!r || !MATCH_RE.test(r.id)) return new Response('bad', { status: 400 });
      if (r.phase === 'idle') delete this.matches[r.id];
      else {
        const m = this.matches[r.id] || (this.matches[r.id] = { id: r.id, res: {}, born: now });
        m.h = r.h | 0; m.phase = r.phase; m.endsAt = r.endsAt; m.seen = now; m.moving = !!r.moving;
        for (const p of r.pids || []) delete m.res[p]; // these seats are now really taken
      }
      this.save(); return new Response('ok');
    }
    if (url.pathname === '/merge') { // a small match at round end: is there a bigger one with room for all of us?
      const r = await req.json(), me = this.matches[r.id]; let best = null, bs = -1;
      if (me) for (const id in this.matches) {
        const m = this.matches[id]; if (id === r.id || m.moving || m.phase === 'new') continue;
        const s = this.seats(m, now); if (s < 1 || s + r.h > CFG.HUMAN_CAP) continue;
        if (!(m.h > r.h || (m.h === r.h && m.born < me.born))) continue; // always toward the bigger (or older) match, so two never swap
        if (s > bs) { best = m; bs = s; }
      }
      if (!best) return Response.json({ m: null });
      for (const p of r.pids || []) best.res[p] = now + CFG.RESERVE_MS;
      me.moving = true; this.save();
      return Response.json({ m: best.id });
    }
    if (url.pathname === '/status') {
      const list = Object.values(this.matches).map(m => ({ id: m.id, players: m.h, phase: m.phase }));
      return Response.json({ matches: list.length, players: list.reduce((s, m) => s + m.players, 0), list }, { headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' } });
    }
    return new Response('not found', { status: 404 });
  }
}

// ------------------------------------------------------------------------------------------------
export class Match extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); tune(env); this.store = new Store(ctx);
    this.id = null; this.phase = 'idle'; this.ep = 0; this.seed = 0; this.endsAt = 0; this.nextAt = 0;
    this.mowers = new Map(); this.conns = new Map(); this.hseq = 100; this.rv = 0; this.dirty = false;
    this.cut = new Uint8Array(CFG.G * CFG.G / 8); this.cutCount = 0; this.tot = 0; this.shapes = [];
    this.pendCuts = []; this.pendShapes = []; this.tickN = 0; this.lastTick = 0; this.timer = null;
    this.lastSave = 0; this.lastReport = 0; this.reportDue = false; this.moving = false; this.top = null;
    this.restore();
  }

  // ---------- storage: enough to carry a match across a restart of this object ----------
  restore() {
    const s = this.store.get('meta');
    if (!s || s.phase === 'idle') { for (const ws of this.ctx.getWebSockets()) { try { ws.close(1012, 'restart'); } catch { } } return; }
    Object.assign(this, { id: s.id, phase: s.phase, ep: s.ep, seed: s.seed, endsAt: s.endsAt, nextAt: s.nextAt, hseq: s.hseq, tot: s.tot, top: s.top || null });
    const sh = this.store.get('shapes'); if (sh && sh.ep === this.ep) this.shapes = sh.f;
    for (const m of s.mowers) { m.ws = null; this.mowers.set(m.i, m); }
    const c = this.store.get('cut'); if (c && c.ep === this.ep) { this.cut = unb64(c.b); this.cutCount = c.n; }
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) { // connections outlive the object's memory
      const a = ws.deserializeAttachment(), me = a && this.mowers.get(a.hid);
      if (!me || me.k !== 1) { try { ws.close(1012, 'restart'); } catch { } continue; }
      me.ws = ws; me.last = now; me.held = 0; me.rej = []; me.rate = 0; me.pt = null; me.q = 0; me.qa = 0; this.conns.set(ws, me);
    }
    for (const m of this.mowers.values()) if (m.k === 1 && !m.ws && !m.held) m.held = now + CFG.RESUME_MS;
    // we may have lost the last few seconds of cuts: send everyone the lawn as we now know it
    this.seats(now); for (const me of this.conns.values()) this.welcome(me, now);
    this.dirty = true; this.reportDue = true; this.start();
  }
  saveMeta() {
    const mowers = []; for (const m of this.mowers.values()) { const { ws, rej, rate, pt, q, qa, ...rest } = m; mowers.push(rest); }
    this.store.put('meta', { id: this.id, phase: this.phase, ep: this.ep, seed: this.seed, endsAt: this.endsAt, nextAt: this.nextAt, hseq: this.hseq, tot: this.tot, top: this.top, mowers });
  }
  saveCut() { this.store.put('cut', { ep: this.ep, n: this.cutCount, b: b64(this.cut) }); }
  start() { if (!this.timer) this.timer = setInterval(() => this.tick(), CFG.TICK_MS); }
  stop() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }

  // ---------- who is here ----------
  humans() { const a = []; for (const m of this.mowers.values()) if (m.k === 1) a.push(m); return a; }
  online() { return [...this.conns.values()]; }
  active() { return this.online().filter(m => !m.away); }
  byPid(pid) { for (const m of this.mowers.values()) if (m.k === 1 && m.pid === pid) return m; return null; }
  roster() { const r = []; for (const m of this.mowers.values()) r.push(m.k === 1 ? { i: m.i, k: 1, n: m.n, c: m.c, a: m.away || !m.ws ? 1 : 0, p: [m.x, m.z, m.h] } : { i: m.i, k: 0, n: m.n, c: m.c, o: m.o, p: [m.x, m.z, m.h, m.sc, m.cz] }); return r; } // a bot's entry carries its state, so a new driver picks it up where it was
  info() { return [this.phase, this.ep, this.seed, this.endsAt, this.nextAt]; }
  edgeSpot(m) { const s = Math.random() * 4, u = Math.round((Math.random() * 2 - 1) * (CFG.F / 2 - 2) * 100), e = (CFG.F / 2 - 1.5) * 100; [m.x, m.z] = s < 1 ? [u, -e] : s < 2 ? [u, e] : s < 3 ? [-e, u] : [e, u]; m.h = Math.round(Math.atan2(-m.x, -m.z) * 1000); }

  // ---------- joining ----------
  async fetch(req) {
    const q = new URL(req.url).searchParams, now = Date.now(), pid = q.get('pid');
    const fresh = req.headers.get('x-tmb-fresh') === '1';
    let me = this.byPid(pid);
    if (!me) {
      if (this.phase === 'idle' && !fresh) return refuse('go');     // this match is over: ask the Matchmaker for another
      if (this.moving) return refuse('go');                         // this match is being folded into another
      if (this.humans().length >= CFG.HUMAN_CAP) return refuse('full');
    }
    if (!this.id) this.id = q.get('m');
    if (this.phase === 'idle') this.newRound(now, true);            // first player in: the match starts right now
    if (me && me.ws) { const old = me.ws; this.conns.delete(old); me.ws = null; try { old.close(4000, 'replaced'); } catch { } }
    if (!me) { me = { i: this.hseq++, k: 1, pid, o: 0, x: 0, z: 0, h: 0, sc: 0, cz: 0, ac: 0, t: 0, n: '', c: '' }; this.edgeSpot(me); this.mowers.set(me.i, me); }
    me.n = cleanName(q.get('n')); me.c = cleanColor(q.get('c')); me.last = now; me.away = false; me.held = 0; me.rej = []; me.rate = 0; me.pt = null; me.q = 0; me.qa = 0;
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server); server.serializeAttachment({ hid: me.i });
    me.ws = server; this.conns.set(server, me);
    this.seats(now); this.welcome(me, now);
    this.dirty = true; this.reportDue = true; this.saveMeta(); this.start();
    return new Response(null, { status: 101, webSocket: client });
  }

  // everything a player needs to draw the match as it is right now
  welcome(me, now) {
    try {
      me.ws.send(JSON.stringify({
        t: 'w', v: CFG.PROTO, you: me.i, m: this.id, now, ph: this.info(), tick: CFG.TICK_MS, rv: ++this.rv, r: this.roster(),
        me: [me.x, me.z, me.h, me.sc, me.cz], sc: this.scores(), snap: b64(this.cut), n: this.cutCount, f: this.shapes, top: this.phase === 'over' ? this.top : null
      }));
    } catch { }
  }

  // ---------- messages from a player ----------
  webSocketMessage(ws, data) {
    const me = this.conns.get(ws); if (!me || typeof data !== 'string' || data.length > CFG.MAX_MSG) return;
    if (++me.rate > CFG.MAX_RATE * 5) { this.conns.delete(ws); me.ws = null; this.drop(me, Date.now(), false); try { ws.close(1008, 'too fast'); } catch { } return; } // counted over 5 s
    let d; try { d = JSON.parse(data); } catch { return; }
    const now = Date.now(); me.last = now;
    if (me.away) { me.away = false; this.dirty = true; }
    if (d.t === 'bye') { this.conns.delete(ws); me.ws = null; this.drop(me, now, false); try { ws.close(1000, 'bye'); } catch { } return; }
    if (d.t !== 's') return;
    if (typeof d.pt === 'number') me.pt = d.pt;
    if (Number.isInteger(d.q) && d.q > me.q) me.q = d.q;            // echoed back, so the player knows which claims arrived
    if (d.e !== this.ep) return;                                    // talking about a round that is over
    const lim = CFG.F * 50;
    if (Array.isArray(d.p)) { const x = int(d.p[0], -lim, lim), z = int(d.p[1], -lim, lim), h = int(d.p[2], -7000, 7000); if (x !== null && z !== null && h !== null) { me.x = x; me.z = z; me.h = h; me.t = now; } }
    if (Array.isArray(d.b)) for (let i = 0; i + 3 < d.b.length && i < 400; i += 4) {
      const b = this.mowers.get(d.b[i]); if (!b || b.k !== 0 || b.o !== me.i) continue; // only the bot's current driver moves it
      const x = int(d.b[i + 1], -lim, lim), z = int(d.b[i + 2], -lim, lim), h = int(d.b[i + 3], -7000, 7000);
      if (x !== null && z !== null && h !== null) { b.x = x; b.z = z; b.h = h; b.t = now; }
    }
    if (this.phase === 'play' && Array.isArray(d.k)) { // claims: [mower, cell, cell, ...] per mower; first claim on a cell wins
      let n = 0;
      for (const row of d.k) {
        if (!Array.isArray(row)) continue;
        const m = this.mowers.get(row[0]), mine = m && (m === me || m.o === me.i || (m.po === me.i && now - m.pt < 4000)); // a bot just handed on still counts
        for (let i = 1; i < row.length && n < CFG.MAX_CLAIMS; i++, n++) {
          const c = row[i]; if (!Number.isInteger(c) || c < 0 || c >= CFG.G * CFG.G) continue;
          if (this.cut[c >> 3] & (1 << (c & 7))) { if (mine && !d.re) me.rej.push(row[0], c); continue; } // (a re-sent claim may be our own earlier one)
          this.cut[c >> 3] |= 1 << (c & 7); this.cutCount++; this.pendCuts.push(c); if (mine) m.ac++;
        }
      }
    }
    if (Array.isArray(d.sc)) for (let i = 0; i + 2 < d.sc.length && i < 120; i += 3) { // each driver keeps the weighted score of its own mowers
      const m = this.mowers.get(d.sc[i]); if (!m || (m !== me && m.o !== me.i)) continue;
      const sc = int(d.sc[i + 1], 0, 1e7), cz = int(d.sc[i + 2], 0, 999); if (sc !== null) m.sc = sc; if (cz !== null) m.cz = cz;
    }
    if (!this.tot && typeof d.tot === 'number') { const t = int(d.tot, CFG.G * CFG.G * .7, CFG.G * CFG.G); if (t) this.tot = t; }
    if (this.phase === 'play' && Array.isArray(d.f)) for (const f of d.f.slice(0, 4)) { // finished shapes (fences): kept for late joiners
      if (typeof f !== 'string' || f.length > 1500 || this.shapes.length >= CFG.MAX_SHAPES || this.shapes.includes(f)) continue;
      this.shapes.push(f); this.pendShapes.push({ f, by: me.i }); this.store.put('shapes', { ep: this.ep, f: this.shapes }); // fences are rare and must survive a restart
    }
  }
  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
  gone(ws) { const me = this.conns.get(ws); if (!me || me.ws !== ws) return; this.conns.delete(ws); me.ws = null; this.drop(me, Date.now(), !this.moving); try { ws.close(); } catch { } }
  // a player is no longer connected. keep = hold the seat and score for a while in case they come back
  drop(me, now, keep) {
    for (const b of this.mowers.values()) if (b.k === 0 && b.o === me.i) { b.po = me.i; b.pt = now; b.o = 0; }
    if (keep) me.held = now + CFG.RESUME_MS; else this.mowers.delete(me.i);
    this.dirty = true; this.reportDue = true; this.seats(now); this.saveMeta();
  }

  // ---------- bot seats ----------
  // Keep the bot count on target, and make sure every bot has a driver who is actually responding.
  seats(now) {
    const act = this.active(), want = botTarget(this.online().length), bots = [...this.mowers.values()].filter(m => m.k === 0);
    for (let i = bots.length; i > want; i--) { const b = bots.pop(); this.mowers.delete(b.i); this.dirty = true; } // newest bots yield first
    for (let id = 1; bots.length < want; id++) {
      if (this.mowers.has(id)) continue;
      const b = { i: id, k: 0, n: 'Bot ' + BOT_NAMES[(id - 1) % BOT_NAMES.length], c: COLORS[id % COLORS.length], o: 0, x: 0, z: 0, h: 0, sc: 0, cz: 0, ac: 0, t: now, po: 0, pt: 0 };
      this.edgeSpot(b); this.mowers.set(id, b); bots.push(b); this.dirty = true;
    }
    if (!act.length) return;
    const load = new Map(act.map(m => [m.i, 0]));
    for (const b of bots) { if (load.has(b.o)) load.set(b.o, load.get(b.o) + 1); else if (b.o) { b.po = b.o; b.pt = now; b.o = 0; } }
    const least = () => { let k = 0, v = 1e9; for (const [i, n] of load) if (n < v) { v = n; k = i; } return k; };
    for (const b of bots) if (!b.o) { b.o = least(); load.set(b.o, load.get(b.o) + 1); this.dirty = true; }
    for (let guard = 0; guard < 2; guard++) { // even out slowly (two moves per call), so seats don't thrash
      let hi = 0, hv = -1; for (const [i, n] of load) if (n > hv) { hv = n; hi = i; }
      const lo = least(); if (hv - load.get(lo) < 3) break;       // a gap of two is fine: every handover is a small hiccup for that bot
      const b = bots.findLast(x => x.o === hi); b.po = hi; b.pt = now; b.o = lo; load.set(hi, hv - 1); load.set(lo, load.get(lo) + 1); this.dirty = true;
    }
  }

  // ---------- rounds ----------
  newRound(now, first) {
    this.phase = 'play'; this.ep++; this.seed = (Math.random() * 0x7fffffff) | 0; this.endsAt = now + CFG.ROUND_MS; this.nextAt = 0;
    this.cut.fill(0); this.cutCount = 0; this.tot = 0; this.shapes = []; this.pendCuts = []; this.pendShapes = []; this.top = null; this.moving = false;
    for (const m of this.mowers.values()) { m.sc = 0; m.cz = 0; m.ac = 0; if (m.k === 0) this.edgeSpot(m); m.t = now; if (m.rej) m.rej = []; }
    this.saveCut();
    if (!first) { this.cast({ t: 'round', now, ph: this.info() }); this.dirty = true; this.reportDue = true; this.saveMeta(); }
  }
  scores() { const s = []; for (const m of this.mowers.values()) s.push(m.i, m.sc, m.cz); return s; }
  endRound(now) {
    this.phase = 'over'; this.nextAt = now + CFG.INTERMISSION_MS;
    this.top = [...this.mowers.values()].sort((a, b) => b.sc - a.sc || a.i - b.i).slice(0, 10).map(m => [m.i, m.n, m.c, m.sc, m.k]);
    this.cast({ t: 'end', now, ph: this.info(), top: this.top, sc: this.scores() });
    this.reportDue = true; this.saveMeta(); this.saveCut();
    const on = this.online();
    if (on.length && on.length <= CFG.MERGE_MAX) this.askMerge(on);
  }
  async askMerge(on) {
    try {
      const r = await (await mmOf(this.env).fetch('https://mm/merge', { method: 'POST', body: JSON.stringify({ id: this.id, h: on.length, pids: on.map(m => m.pid) }) })).json();
      if (!r.m || this.phase !== 'over') return;
      this.moving = true; this.cast({ t: 'move', m: r.m }); // everyone hops to the bigger match
    } catch { }
  }
  report(now) {
    this.reportDue = false; this.lastReport = now;
    const on = this.online();
    mmOf(this.env).fetch('https://mm/report', { method: 'POST', body: JSON.stringify({ id: this.id, h: on.length, pids: on.map(m => m.pid), phase: this.phase, endsAt: this.endsAt, moving: this.moving }) }).catch(() => { });
  }
  cast(o) { const s = JSON.stringify(o); for (const ws of this.conns.keys()) { try { ws.send(s); } catch { } } }

  // ---------- the 10 Hz heartbeat ----------
  tick() {
    const now = Date.now(), n = ++this.tickN;
    if (n % 5 === 0) { // who has gone quiet
      let ch = false;
      for (const [ws, me] of this.conns) {
        const q = now - me.last;
        if (q > CFG.DEAD_MS) { this.conns.delete(ws); me.ws = null; this.drop(me, now, true); try { ws.close(1001, 'silent'); } catch { } }
        else if (q > CFG.AWAY_MS && !me.away) { me.away = true; ch = true; }
      }
      for (const m of this.humans()) if (!m.ws && m.held && now > m.held) { this.mowers.delete(m.i); ch = true; this.saveMeta(); }
      if (n % 50 === 0) for (const me of this.conns.values()) me.rate = 0;
      if (ch) this.dirty = true;
      this.seats(now);
    }
    if (this.phase === 'play' && (now >= this.endsAt || (this.tot && this.cutCount >= this.tot * CFG.DONE))) this.endRound(now);
    else if (this.phase === 'over' && now >= this.nextAt) {
      if (this.conns.size && !this.moving) this.newRound(now, false);
      else if (!this.conns.size) return this.close(now);
      else if (now > this.nextAt + 8000) { this.moving = false; this.reportDue = true; } // the move never happened: carry on here
    }
    if (!this.conns.size && !this.humans().length) return this.close(now); // nobody left, nobody expected back

    // one message per player: the mowers they don't drive, new cuts, and now and then scores and the roster
    let kd = null;
    if (this.pendCuts.length) { const c = this.pendCuts.sort((a, b) => a - b); kd = new Array(c.length); let p = 0; for (let i = 0; i < c.length; i++) { kd[i] = c[i] - p; p = c[i]; } this.pendCuts = []; }
    const sc = n % 10 === 0 ? this.scores() : null, roster = this.dirty || n % 50 === 0 ? this.roster() : null;
    if (this.dirty) { this.rv++; this.dirty = false; }
    const shapes = this.pendShapes; this.pendShapes = [];
    const far2 = (CFG.FAR_M * 100) ** 2, since = this.lastTick, farSince = now - CFG.FAR_EVERY * CFG.TICK_MS - 20;
    for (const [ws, me] of this.conns) {
      const o = { t: 'u', now };
      if (me.pt !== null) { o.pe = me.pt; me.pt = null; }
      if (me.q !== me.qa) { o.a = me.q; me.qa = me.q; }
      if (!me.away) {
        const m = [];
        for (const x of this.mowers.values()) {
          if (x === me || x.o === me.i) continue;
          const dx = x.x - me.x, dz = x.z - me.z;
          if (dx * dx + dz * dz < far2) { if (x.t > since) m.push(x.i, x.x, x.z, x.h); }
          else if ((n + x.i) % CFG.FAR_EVERY === 0 && x.t > farSince) m.push(x.i, x.x, x.z, x.h);
        }
        if (m.length) o.m = m;
      }
      if (kd) o.k = kd;
      if (me.rej.length) { o.j = me.rej; me.rej = []; }
      if (sc) o.sc = sc;
      if (roster) { o.r = roster; o.rv = this.rv; o.ph = this.info(); }
      if (shapes.length) { const f = shapes.filter(s => s.by !== me.i).map(s => s.f); if (f.length) o.f = f; }
      try { ws.send(JSON.stringify(o)); } catch { }
    }
    this.lastTick = now;
    if (now - this.lastSave > 5000) { this.lastSave = now; this.saveMeta(); if (this.phase === 'play') this.saveCut(); }
    if (this.reportDue ? now - this.lastReport > 500 : now - this.lastReport > 10000) this.report(now);
  }
  close(now) { // the match is over for good: tell the Matchmaker and forget everything
    this.stop(); this.phase = 'idle'; this.report(now); this.mowers.clear(); this.store.clear(); this.ep = 0; this.moving = false;
  }
}
