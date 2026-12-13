// Simulator core: one virtual clock for everybody, simulated network links (latency, jitter, loss,
// blackouts, resets), and a local stand-in for Cloudflare that runs the real cloudflare/worker.js
// (Matchmaker and Match Durable Objects) inside this Node process. Nothing here touches the internet.
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
register('./hooks.mjs', import.meta.url); // maps `cloudflare:workers` to stubs/cloudflare-workers.js

const EPOCH = Date.UTC(2026, 11, 13, 12, 0, 0);
const real = { now: Date.now, setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, random: Math.random, Response };
export const immediate = () => new Promise(r => real.setImmediate(r));

export function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

// ---------- virtual clock: a heap of timed events ----------
const less = (a, b) => a.t < b.t || (a.t === b.t && a.s < b.s);
export class Clock {
  constructor() { this.now = 0; this.h = []; this.seq = 0; }
  at(t, fn) { const ev = { t: Math.max(t, this.now), s: this.seq++, fn }; const h = this.h; let i = h.push(ev) - 1; while (i > 0) { const p = (i - 1) >> 1; if (less(h[i], h[p])) { [h[i], h[p]] = [h[p], h[i]]; i = p; } else break; } return ev; }
  after(ms, fn) { return this.at(this.now + (ms > 0 ? ms : 0), fn); }
  cancel(ev) { if (ev) ev.fn = null; }
  next() { return this.h.length ? this.h[0].t : Infinity; }
  runOne() {
    const h = this.h, ev = h[0], last = h.pop();
    if (h.length) { h[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h.length && less(h[l], h[m])) m = l; if (r < h.length && less(h[r], h[m])) m = r; if (m === i) break; [h[i], h[m]] = [h[m], h[i]]; i = m; } }
    if (ev.fn) { this.now = ev.t; ev.fn(); }
  }
}

// ---------- one WebSocket connection, player <-> Durable Object ----------
// Ordered like TCP: a late packet holds back everything behind it, so a "lost" packet shows up as a
// stall of one retransmit timeout. A blackout (net.down) holds data in both directions.
export const NET_GOOD = { latency: 30, jitter: 15, loss: 0, rto: 300, down: false };
class Link {
  constructor(sim, P, ws) { this.sim = sim; this.P = P; this.ws = ws; this.lastUp = 0; this.lastDown = 0; this.heldUp = []; this.heldDown = []; this.server = null; this.clientOpen = true; this.serverOpen = true; P.links.add(this); }
  when(dir) { const c = this.P.net, r = this.P.rand, now = this.sim.clock.now; let d = c.latency + r() * c.jitter; if (c.loss && r() < c.loss) d += c.rto * (1 + r()); const k = dir ? 'lastUp' : 'lastDown', t = Math.max(this[k], now + d); this[k] = t; return t; }
  up(fn) { if (this.P.net.down) { this.heldUp.push(fn); this.P.held.add(this); } else this.sim.clock.at(this.when(1), fn); }                           // player -> server
  down(fn) { if (this.P.net.down) { this.heldDown.push(fn); this.P.held.add(this); } else this.sim.clock.at(this.when(0), () => this.P.run(fn)); }      // server -> player
  flush() { const u = this.heldUp, d = this.heldDown; this.heldUp = []; this.heldDown = []; for (const f of u) this.up(f); for (const f of d) this.down(f); }
  serverClosed(code, reason) { if (!this.serverOpen) return; this.serverOpen = false; this.down(() => this.ws._closed(code, reason)); }
}

export function makeWebSocket(P) {
  const sim = P.sim;
  return class SimWebSocket {
    constructor(url) {
      this.url = url; this.readyState = 0; this.onmessage = this.onclose = this.onerror = this.onopen = null;
      this.link = new Link(sim, P, this); sim.stat.connects++;
      this.link.up(() => sim.cf.accept(this.link, url));
    }
    send(data) { if (this.readyState !== 1) return; const s = String(data); sim.stat.up++; sim.stat.upB += s.length; P.upB += s.length; this.link.up(() => sim.cf.message(this.link, s)); }
    close(code = 1000, reason = '') { if (this.readyState >= 2) return; this.readyState = 3; const L = this.link; L.clientOpen = false; P.links.delete(L); L.up(() => sim.cf.closed(L, code, reason)); P.timers.setTimeout(() => this.onclose && this.onclose({ code, reason, wasClean: true }), 0); }
    _open() { if (this.readyState === 0) { this.readyState = 1; this.onopen && this.onopen({}); } }
    _message(data) { if (this.readyState > 1) return; this._open(); sim.stat.down++; sim.stat.downB += data.length; P.downB += data.length; P.downN++; this.onmessage && this.onmessage({ data }); }
    _closed(code, reason) { if (this.readyState === 3) return; this.readyState = 3; this.link.clientOpen = false; P.links.delete(this.link); this.onclose && this.onclose({ code, reason, wasClean: code === 1000 }); }
  };
}

// ---------- local Cloudflare ----------
class ServerSocket {
  constructor() { this.link = null; this.att = undefined; this.open = true; this.early = []; this.key = null; }
  accept() { }
  send(s) { if (!this.open) throw new Error('socket closed'); const L = this.link; if (!L) { this.early.push(s); return; } L.down(() => L.ws._message(s)); }
  close(code = 1000, reason = '') { if (!this.open) return; this.open = false; if (this.link) this.link.serverClosed(code, reason); else this.earlyClose = [code, reason]; }
  serializeAttachment(v) { this.att = JSON.stringify(v); }
  deserializeAttachment() { return this.att === undefined ? null : JSON.parse(this.att); }
}
// just enough SQLite for the worker's key/value table
class FakeSql {
  constructor() { this.rows = new Map(); this.writes = 0; }
  exec(q, ...a) {
    if (q.startsWith('CREATE')) return { toArray: () => [] };
    if (q.startsWith('SELECT')) return { toArray: () => this.rows.has(a[0]) ? [{ v: this.rows.get(a[0]) }] : [] };
    if (q.startsWith('INSERT')) { this.rows.set(a[0], a[1]); this.writes++; return { toArray: () => [] }; }
    if (q.startsWith('DELETE')) { this.rows.clear(); this.writes++; return { toArray: () => [] }; }
    throw new Error('FakeSql: unsupported statement ' + q);
  }
}

let workerMod = null, defaults = null;
export class Cloudflare {
  constructor(sim) { this.sim = sim; this.objects = new Map(); this.state = new Map(); this.errors = []; this.billed = { msgs: 0, connects: 0 }; }
  async load() {
    workerMod = workerMod || await import(pathToFileURL(join(ROOT, 'cloudflare/worker.js')).href);
    defaults = defaults || { ...workerMod.CFG };
    Object.assign(workerMod.CFG, defaults, this.sim.opts.cfg || {}); // each scenario starts from the shipped settings
    this.worker = workerMod.default; this.CFG = workerMod.CFG; this.botTarget = workerMod.botTarget;
    this.classes = { MM: workerMod.Matchmaker, MATCH: workerMod.Match };
    const ns = name => ({ idFromName: n => name + ':' + n, get: key => ({ fetch: (url, init) => { this.sim.needYield = true; return Promise.resolve().then(() => this.object(key).fetch(this.request(url, init))); } }) });
    this.env = { MM: ns('MM'), MATCH: ns('MATCH'), ASSETS: { fetch: async () => new real.Response('asset') } };
  }
  request(url, init = {}) {
    const body = init.body == null ? '' : String(init.body), headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers || {});
    return { url, method: (init.method || 'GET').toUpperCase(), headers, text: async () => body, json: async () => JSON.parse(body) };
  }
  // a Durable Object: its storage and sockets outlive the JS instance (evict() drops only the instance)
  object(key) {
    let o = this.objects.get(key); if (o) return o;
    let st = this.state.get(key);
    if (!st) { st = { sockets: [], sql: new FakeSql(), ctx: null }; st.ctx = { getWebSockets: () => st.sockets.filter(s => s.open), acceptWebSocket: ws => { ws.key = key; st.sockets.push(ws); }, storage: { sql: st.sql } }; this.state.set(key, st); }
    st.sockets = st.sockets.filter(s => s.open);
    o = new this.classes[key.split(':')[0]](st.ctx, this.env); this.objects.set(key, o); return o;
  }
  matches() { const out = []; for (const [k, o] of this.objects) if (k.startsWith('MATCH:') && o.phase !== 'idle') out.push(o); return out; }
  mm() { return this.object('MM:mm'); }
  // the object's memory is thrown away (its timers with it); storage and open sockets stay
  evict(key) { const o = this.objects.get(key); if (!o) return; if (o.timer) { clearInterval(o.timer); o.timer = null; } o.tick = () => { }; this.objects.delete(key); }
  // the object dies and takes its connections with it (a deploy, or a crash)
  crash(key) { this.evict(key); const st = this.state.get(key); if (st) for (const s of st.sockets) if (s.open) { s.open = false; if (s.link) s.link.serverClosed(1006, 'crash'); } }
  wipe(key) { this.evict(key); const st = this.state.get(key); if (st) st.sql.rows.clear(); }
  guard(what, fn) { try { const r = fn(); if (r && r.catch) r.catch(e => this.fail(what, e)); return r; } catch (e) { this.fail(what, e); } }
  fail(what, e) { this.errors.push({ t: this.sim.clock.now, what, msg: String(e && e.message || e) }); this.sim.report('server-error', null, `${what}: ${e && e.stack || e}`); }
  // --- WebSocket lifecycle (called by links, already delayed by the network) ---
  accept(link, url) {
    this.sim.needYield = true; this.billed.connects++;
    const u = new URL(url.replace(/^ws/, 'http'));
    Promise.resolve(this.guard('upgrade', () => this.worker.fetch(this.request(u.href, { headers: { Upgrade: 'websocket' } }), this.env))).then(res => {
      if (!res || res.status !== 101) { link.serverClosed(1006, 'refused'); return; }
      const s = res.webSocket.server; s.link = link; link.server = s;
      for (const m of s.early) link.down(() => link.ws._message(m)); s.early = [];
      if (s.earlyClose) link.serverClosed(...s.earlyClose); else link.down(() => link.ws._open());
      if (!link.clientOpen) this.closed(link, 1001, 'gone'); // the tab went away while connecting
    });
  }
  message(link, data) { const s = link.server; if (!s || !s.open || !s.key) return; this.billed.msgs++; this.guard('message', () => this.object(s.key).webSocketMessage(s, data)); }
  closed(link, code, reason) {
    const s = link.server; link.serverOpen = false; if (!s || !s.open) return; s.open = false;
    if (s.key) this.guard('close', () => this.object(s.key).webSocketClose(s, code, reason, code === 1000));
  }
}

// ---------- the whole process runs on virtual time while a simulation is active ----------
export function virtualize(sim) {
  const clock = sim.clock, rand = rng(hash(sim.seed + ':server'));
  const timer = (fn, ms, rep, args) => { const h = { ev: null, dead: false }; const arm = () => { h.ev = clock.after(Math.max(rep ? 1 : 0, +ms || 0), () => { if (h.dead) return; if (rep) arm(); sim.cf.guard('timer', () => fn(...args)); }); }; arm(); return h; };
  const clear = h => { if (h && typeof h === 'object') { h.dead = true; clock.cancel(h.ev); } };
  Date.now = () => EPOCH + clock.now;
  globalThis.setTimeout = (fn, ms, ...a) => timer(fn, ms, false, a); globalThis.clearTimeout = clear;
  globalThis.setInterval = (fn, ms, ...a) => timer(fn, ms, true, a); globalThis.clearInterval = clear;
  Math.random = rand;
  const hex = n => { let s = ''; for (let i = 0; i < n; i++) s += (rand() * 16 | 0).toString(16); return s; };
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}` });
  function SimResponse(body, init) { if (init && init.status === 101) return { status: 101, webSocket: init.webSocket, ok: false }; return new real.Response(body, init); }
  SimResponse.json = (v, init) => real.Response.json(v, init);
  globalThis.Response = SimResponse;
  globalThis.WebSocketPair = function WebSocketPair() { const server = new ServerSocket(); this[0] = { server }; this[1] = server; };
}
export function devirtualize() {
  Date.now = real.now; globalThis.setTimeout = real.setTimeout; globalThis.clearTimeout = real.clearTimeout; globalThis.setInterval = real.setInterval; globalThis.clearInterval = real.clearInterval;
  Math.random = real.random; globalThis.Response = real.Response; delete globalThis.crypto.randomUUID; delete globalThis.WebSocketPair;
}
