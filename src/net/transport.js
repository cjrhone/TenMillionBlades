// src/net/transport.js (generated split of the merged build; edit freely)
import { St } from '../state.js';
import { sizeOf, levelOf } from '../features/upgrade.js';
import { $, F, HALF } from '../core/config.js';
import { scene } from '../core/renderer.js';
import { COLORS, bots, clamp, myColor, myName, player, removeBot, wrap } from '../mowers/agents.js';
import { makeTag } from '../mowers/models.js';
import { dbgOn } from './pairGraph.js';
import { G, cut, resetLawn, setCut } from '../sim/coverage.js';
import { Shapes } from '../features/shapes.js';
import { SNAP, fsScene, rtPass, snapData, snapMat, snapTex } from '../sim/cutMask.js';

export let room, online, myPeer, needSnap, needT, snapServeT, remotes, NET, NS, listen, pubHz, myCnt, secT, secs, sectorsOK, secFails, lobbyHz, realRemotes, planT, secSeq, netAcc, netRate, lastLobbyBytes, encH, num, snapPayload, sims, simSeq;

export function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); }

export function unb64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }

export function encBotsOf(list) { const a = new Int16Array(list.length * 3); list.forEach((b, i) => { a[i * 3] = Math.round(b.x * 100); a[i * 3 + 1] = Math.round(b.z * 100); a[i * 3 + 2] = encH(b.h); }); return b64(new Uint8Array(a.buffer)); }

export function decBots(s) {
  try { const u = unb64(s); if (u.length % 6) return null; const a = new Int16Array(u.buffer, 0, Math.min(99 * 3, u.length / 2)); const out = [];
    for (let i = 0; i + 2 < a.length; i += 3) out.push({ x: clamp(a[i] / 100, -HALF, HALF), z: clamp(a[i + 1] / 100, -HALF, HALF), h: a[i + 2] / 5000 }); return out; } catch (e) { return null; }
}

// sectors
export function sectorOf(x, z) { return clamp(Math.floor((z + HALF) / NET.SS), 0, 3) * 4 + clamp(Math.floor((x + HALF) / NET.SS), 0, 3); }

export function rectDist(s, x, z) {
  const x0 = -HALF + (s & 3) * NET.SS, z0 = -HALF + (s >> 2) * NET.SS;
  const dx = Math.max(x0 - x, 0, x - x0 - NET.SS), dz = Math.max(z0 - z, 0, z - z0 - NET.SS);
  return Math.hypot(dx, dz);
}

// one sector's mowers as Int16 quads [index, x, z, heading]; index 0 is the human, 1.. are their bots
export function encSector(me, list, s) {
  const out = [];
  if (sectorOf(me.x, me.z) === s) out.push(0, Math.round(me.x * 100), Math.round(me.z * 100), encH(me.h));
  for (let i = 0; i < list.length; i++) { const b = list[i]; if (sectorOf(b.x, b.z) === s) out.push(i + 1, Math.round(b.x * 100), Math.round(b.z * 100), encH(b.h)); }
  return out.length ? b64(new Uint8Array(new Int16Array(out).buffer)) : '';
}

export function decSector(s) {
  try { const u = unb64(s); if (u.length % 8 || u.length > 800) return null; const a = new Int16Array(u.buffer, 0, u.length / 2), out = [];
    for (let k = 0; k + 3 < a.length; k += 4) { if (a[k] < 0 || a[k] > 99) continue; out.push({ i: a[k], x: clamp(a[k + 1] / 100, -HALF, HALF), z: clamp(a[k + 2] / 100, -HALF, HALF), h: a[k + 3] / 5000 }); }
    return out; } catch (e) { return null; }
}

// remote mower kinematics: glide to the newest target in about one update interval, so a 1.5 Hz
// mower moves as smoothly (and cuts as continuous a stripe) as a 10 Hz one
export function setTgt(e, x, z, h, now) {
  const iv = clamp((now - (e.lt || 0)) / 1000, .07, 1.2); e.lt = now; e.iv = iv;
  e.tx = x; e.tz = z; e.th = h;
  if (!e.has || Math.hypot(x - e.x, z - e.z) > 25) { e.x = x; e.z = z; e.h = h; e.has = true; }
  e.vx = (x - e.x) / iv; e.vz = (z - e.z) / iv; e.vh = wrap(h - e.h) / iv; // (not sx/sz: sz is the mower's size)
}

export function stepRemote(e, dt) {
  if (!e.has) return;
  const dx = e.tx - e.x, dz = e.tz - e.z, mx = e.vx * dt, mz = e.vz * dt;
  if (mx * mx + mz * mz >= dx * dx + dz * dz) { e.x = e.tx; e.z = e.tz; } else { e.x += mx; e.z += mz; }
  const dh = wrap(e.th - e.h), mh = e.vh * dt;
  e.h = Math.abs(mh) >= Math.abs(dh) ? e.th : wrap(e.h + mh);
}

export function netIn(bytes) { netAcc.inN++; netAcc.inB += bytes; }

export function netOut(bytes) { netAcc.outN++; netAcc.outB += bytes; }

// lobby presence from one peer: identity, epoch, snapshot and the far-rate positions
export function updRemote(p) {
  const pr = p.presence; if (!pr || pr.v !== 2) return;
  const now = performance.now();
  let r = remotes.get(p.peer);
  const col = typeof pr.c === 'string' && /^#[0-9a-f]{6}$/i.test(pr.c) ? pr.c : '#cccccc';
  const name = typeof pr.n === 'string' ? pr.n.replace(/[^\w .'-]/g, '').slice(0, 14) || 'Mower' : 'Mower';
  if (!r) { r = { peer: p.peer, me: { x: 0, z: 0, h: 0, human: true, remote: true, col, tag: makeTag(name, col) }, bots: [], m: 0, e: 0, need: false, name, col, sr: false, sim: !!p.sim, sq: new Int32Array(NS).fill(-1) }; remotes.set(p.peer, r); }
  if (Array.isArray(pr.p) && pr.p.length === 3) {
    const x = num(pr.p[0], -HALF, HALF), z = num(pr.p[1], -HALF, HALF), h = num(pr.p[2], -10, 10);
    if (x !== null && z !== null && h !== null && now - (r.me.hiT || -1e9) > NET.HOLD) setTgt(r.me, x, z, h, now);
  }
  if (typeof pr.b === 'string') {
    const d = decBots(pr.b);
    if (d) {
      while (r.bots.length > d.length) r.bots.pop();
      while (r.bots.length < d.length) r.bots.push({ x: 0, z: 0, h: 0, human: false, remote: true, col });
      for (let i = 0; i < d.length; i++) { const b = r.bots[i]; if (now - (b.hiT || -1e9) > NET.HOLD) setTgt(b, d[i].x, d[i].z, d[i].h, now); }
    }
  }
  // [SCORE] each client is the authority on its own mowers' totals; until a total arrives, local credit stands
  r.me.name = r.name;
  r.bots.forEach((b, i) => { b.name = `${r.name}'s bot ${i + 1}`; });
  if (typeof pr.sc === 'string' && pr.e === St.epoch && pr.sc.length < 1200) {
    const v = pr.sc.split(',').map(x => Math.max(0, Math.min(1e6, parseInt(x, 10) || 0)));
    r.me.mowed = v[0] || 0; r.bots.forEach((b, i) => { b.mowed = v[i + 1] || 0; });
  }
  if (typeof pr.cz === 'string' && pr.e === St.epoch && pr.cz.length < 600) {
    const v = pr.cz.split(',').map(x => Math.max(0, Math.min(999, parseInt(x, 10) || 0)));
    r.me.coins = v[0] || 0; r.me.sz = sizeOf(r.me.coins); r.me.lv = levelOf(r.me.coins); r.bots.forEach((b, i) => { b.coins = v[i + 1] || 0; b.sz = sizeOf(b.coins); b.lv = levelOf(b.coins); });
  }
  if (pr.fl && pr.e === St.epoch) Shapes.remote(r, pr.fl); // [SHAPES]
  r.sr = pr.sr === 1;
  r.m = num(pr.m, 0, 1000) || 0; r.need = pr.need === 1;
  const e = num(pr.e, 0, 1e14) || 0; r.e = e;
  if (e > St.epoch) { St.epoch = e; resetLawn(); }
  if (needSnap && typeof pr.s0 === 'string' && pr.se === St.epoch) { try { applySnap(unb64(pr.s0 + (pr.s1 || '') + (pr.s2 || ''))); needSnap = false; } catch (err) { } }
}

// sector presence from one peer: near-rate positions for the mowers inside sector s
export function rxSector(peer, pr, s) {
  const r = remotes.get(peer); if (!r || !pr || pr.v !== 2 || typeof pr.k !== 'string') return;
  if (typeof pr.q === 'number') { if (pr.q === r.sq[s]) return; r.sq[s] = pr.q; }
  const d = decSector(pr.k); if (!d) return;
  const now = performance.now();
  for (const t of d) { const e = t.i === 0 ? r.me : r.bots[t.i - 1]; if (!e) continue; e.hiT = now; setTgt(e, t.x, t.z, t.h, now); }
}

export function removeRemote(peer) { const r = remotes.get(peer); if (!r) return; scene.remove(r.me.tag); r.me.tag.material.map.dispose(); r.me.tag.material.dispose(); remotes.delete(peer); }

export function buildSnap() {
  const bytes = new Uint8Array(SNAP * SNAP / 8);
  for (let j = 0; j < SNAP; j++) for (let i = 0; i < SNAP; i++) {
    const fi = Math.floor((i + .5) * G / SNAP), fj = Math.floor((j + .5) * G / SNAP);
    if (cut[fj * G + fi]) { const k = j * SNAP + i; bytes[k >> 3] |= 1 << (k & 7); }
  }
  return bytes;
}

export function applySnap(bytes) {
  if (bytes.length !== SNAP * SNAP / 8) return;
  for (let k = 0; k < SNAP * SNAP; k++) snapData[k] = (bytes[k >> 3] >> (k & 7)) & 1 ? 255 : 0;
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) if (snapData[Math.floor(j * SNAP / G) * SNAP + Math.floor(i * SNAP / G)]) setCut(i, j);
  snapTex.needsUpdate = true; rtPass(fsScene, snapMat);
}

export function shouldServe() {
  let best = myPeer, bm = Math.round(St.cutCount / (G * G - (St.blocked || 0)) * 1000);
  for (const r of remotes.values()) if (!r.sim && !r.need && (r.m > bm || (r.m === bm && r.peer < best))) { best = r.peer; bm = r.m; }
  return best === myPeer && bm > 0;
}

export function sendPresence() {
  const live = !!room && room.connected();
  if (!live && !sims.length) return;
  const o = { v: 2, n: myName, c: myColor, p: [+player.x.toFixed(2), +player.z.toFixed(2), +player.h.toFixed(3)], b: encBotsOf(bots), e: St.epoch, m: Math.round(St.cutCount / (G * G - (St.blocked || 0)) * 1000), need: needSnap ? 1 : null, sr: sectorsOK ? 1 : 0, sc: [player, ...bots].map(m => m.mowed | 0).join(','), cz: [player, ...bots].map(m => m.coins | 0).join(',') }; // [UPGRADE] cz: coins per mower, so others draw and cut our mowers at the right size // [SCORE] cells mowed by me, then each of my bots
  const fl = Shapes.outgoing(); if (fl) o.fl = fl; // [SHAPES] recently completed shapes, so other lawns match
  if (snapPayload) { o.s0 = snapPayload.slice(0, 950); o.s1 = snapPayload.slice(950, 1900); o.s2 = snapPayload.slice(1900); o.se = St.epoch; }
  else { o.s0 = o.s1 = o.s2 = o.se = null; }
  let len = JSON.stringify(o).length;
  if (len > 3900 && o.fl) { o.fl = o.fl.slice(-1); len = JSON.stringify(o).length; if (len > 3900) { delete o.fl; len = JSON.stringify(o).length; } }
  if (len > 3900) { delete o.b; len = JSON.stringify(o).length; }
  if (len > 3900) { delete o.sc; delete o.cz; len = JSON.stringify(o).length; } // [SCORE] scores are dropped before the lawn snapshot
  if (!snapPayload) lastLobbyBytes = len;
  netOut(len);
  if (live) room.presence(o).catch(() => { });
}

export function sendSector(s) {
  const sec = secs[s], live = sec.st === 2 && sec.nr;
  if (!live && !sims.length) return;
  const o = { v: 2, q: ++secSeq, k: encSector(player, bots, s) };
  netOut(o.k.length + 24);
  if (live) sec.nr.presence(o).catch(() => { });
}

export function disableSectors() {
  if (!sectorsOK) return; sectorsOK = false;
  for (let s = 0; s < NS; s++) leaveSector(s);
  St.presT = 0;
}

export function joinSector(s) {
  const sec = secs[s];
  if (!room || typeof room.join !== 'function') { disableSectors(); return; }
  sec.st = 1;
  room.join('lawn-s' + s).then(nr => {
    if (!sectorsOK || sec.st !== 1) { nr.leave().catch(() => { }); return; }
    sec.nr = nr; sec.st = 2;
    sec.unsub = nr.onPeers(ch => {
      for (const p of ch.updated) if (!p.sameTab && p.kind === 'viewer') { if (dbgOn) netIn(JSON.stringify(p.presence).length); else netIn(0); rxSector(p.peer, p.presence, s); }
    }, err => {
      sec.st = 0; sec.nr = null; sec.unsub = null; sec.retryT = performance.now() + 5000;
      if (!err || (err.code !== 'upstream_error' && err.code !== 'limit_reached')) disableSectors();
    });
  }).catch(err => {
    sec.st = 0; sec.retryT = performance.now() + 5000;
    const c = err && err.code;
    if (c !== 'limit_reached') secFails++;
    if ((c && c !== 'upstream_error' && c !== 'limit_reached') || secFails >= 4) disableSectors();
  });
}

export function leaveSector(s) {
  const sec = secs[s];
  if (sec.unsub) { try { sec.unsub(); } catch (e) { } }
  if (sec.nr) sec.nr.leave().catch(() => { });
  sec.nr = null; sec.unsub = null; sec.st = 0;
}

// the interest plan: which sectors I listen to, which I publish to and how often, and the lobby rate
export function planNet(now) {
  myCnt.fill(0); myCnt[sectorOf(player.x, player.z)]++;
  for (const b of bots) myCnt[sectorOf(b.x, b.z)]++;
  realRemotes = 0; for (const r of remotes.values()) if (!r.sim) realRemotes++;
  const any = remotes.size > 0; let legacyD = 1e9, tot = 0;
  for (let s = 0; s < NS; s++) {
    const dl = rectDist(s, player.x, player.z);
    listen[s] = any && (dl < NET.LISTEN_R || (listen[s] && dl < NET.LEAVE_R)) ? 1 : 0;
    let d = 1e9;
    for (const r of remotes.values()) {
      if (!r.me.has) continue;
      const dd = rectDist(s, r.me.tx, r.me.tz);
      if (r.sr && (sectorsOK || r.sim)) { if (dd < d) d = dd; } else if (myCnt[s] && dd < legacyD) legacyD = dd;
    }
    pubHz[s] = !myCnt[s] ? 0 : d < NET.HOT_R ? NET.HZ_HOT : d < NET.LISTEN_R ? NET.HZ_WARM : 0;
    tot += pubHz[s];
  }
  if (tot > NET.BUDGET) for (let s = 0; s < NS; s++) pubHz[s] *= NET.BUDGET / tot;
  const crowd = online > 30 ? .4 : online > 8 ? .6 : 1;
  lobbyHz = legacyD < NET.LISTEN_R ? 10 * crowd : legacyD < 60 ? 4 : NET.HZ_FAR;
  if (needSnap || snapPayload) lobbyHz = Math.max(lobbyHz, 5);
  const useRooms = !!room && sectorsOK && realRemotes > 0 && room.connected();
  for (let s = 0; s < NS; s++) {
    const sec = secs[s];
    if (useRooms && (listen[s] || pubHz[s] > 0)) { sec.wantT = now; if (sec.st === 0 && now > sec.retryT) joinSector(s); }
    else if (sec.st === 2 && now - sec.wantT > 2500) leaveSector(s);
  }
}

export function setNet() {
  const n = $('net');
  if (!room) { n.textContent = 'Solo'; n.className = ''; return; }
  if (!room.connected()) { n.textContent = 'Connecting…'; n.className = ''; return; }
  n.textContent = online > 1 ? `Online · ${online} players` : 'Online · just you'; n.className = 'on';
}

export function netTick(now) {
  if (now - planT > 250) { planT = now; planNet(now); }
  if (room) {
    if (needSnap && now - needT > 9000) needSnap = false;
    if (!snapPayload) { for (const r of remotes.values()) if (r.need && shouldServe()) { snapPayload = b64(buildSnap()); snapServeT = now; St.presT = 0; break; } }
    else if (now - snapServeT > 4000) snapPayload = null;
  }
  if (now - St.presT > 1000 / lobbyHz) { St.presT = now; sendPresence(); }
  for (let s = 0; s < NS; s++) if (pubHz[s] > 0 && now - secT[s] > 1000 / pubHz[s]) { secT[s] = now; sendSector(s); }
}

// [TITLE] after the title-screen demo: wipe our lawn and ask online peers for a fresh snapshot
export function resyncLawn() { resetLawn(); if (room) { needSnap = true; needT = performance.now(); } St.presT = 0; }

export function remoteMowerCount() { let n = 0; for (const r of remotes.values()) n += 1 + r.bots.length; return n; }

export function capBots() {
  const allowed = clamp(99 - remoteMowerCount(), 0, 99);
  const s = $('bots'); s.max = String(allowed);
  while (bots.length > allowed) removeBot();
  s.value = String(bots.length); $('bn').textContent = bots.length;
}

export function addSim() {
  if (sims.length >= 6 || 99 - remoteMowerCount() < 10) return;
  simSeq++;
  const mk = () => ({ x: (Math.random() * 2 - 1) * (HALF - 8), z: (Math.random() * 2 - 1) * (HALF - 8), h: Math.random() * 6.28, w: 0 });
  const s = { peer: 'sim-' + simSeq, name: 'Test ' + simSeq, col: COLORS[simSeq % COLORS.length], me: mk(), bots: Array.from({ length: 9 }, mk), lobT: 0, secT: new Float64Array(NS), q: 0 };
  sims.push(s); simLobby(s); capBots(); simLabel();
}

export function clearSims() { for (const s of sims) removeRemote(s.peer); sims.length = 0; capBots(); simLabel(); }

export function simLabel() { $('simN').textContent = sims.length ? sims.length + ' test player' + (sims.length > 1 ? 's' : '') : ''; }

export function simLobby(s) {
  const o = { v: 2, n: s.name, c: s.col, p: [+s.me.x.toFixed(2), +s.me.z.toFixed(2), +s.me.h.toFixed(3)], b: encBotsOf(s.bots), e: 0, m: 0, need: null, sr: 1 };
  netIn(JSON.stringify(o).length); updRemote({ peer: s.peer, presence: o, sim: true });
}

export function simMove(e, dt, sp) {
  e.w = (e.w + (Math.random() - .5) * dt * 4) * .985;
  let turn = e.w; const edge = HALF - 6;
  if (Math.abs(e.x) > edge || Math.abs(e.z) > edge) turn = clamp(wrap(Math.atan2(-e.x, -e.z) - e.h), -1, 1) * 2;
  e.h = wrap(e.h + turn * dt);
  e.x = clamp(e.x + Math.sin(e.h) * sp * dt, -HALF + 1, HALF - 1); e.z = clamp(e.z + Math.cos(e.h) * sp * dt, -HALF + 1, HALF - 1);
}

export function simTick(dt, now) {
  for (const s of sims) {
    simMove(s.me, dt, 5); for (const b of s.bots) simMove(b, dt, 3.8);
    if (now - s.lobT > 1000 / NET.HZ_FAR) { s.lobT = now; simLobby(s); }
    for (let k = 0; k < NS; k++) {
      if (!listen[k]) continue; // a sector I haven't joined never reaches me
      const d = rectDist(k, player.x, player.z), hz = d < NET.HOT_R ? NET.HZ_HOT : d < NET.LISTEN_R ? NET.HZ_WARM : 0;
      if (!hz || now - s.secT[k] < 1000 / hz) continue;
      s.secT[k] = now; const kx = encSector(s.me, s.bots, k); if (!kx) continue;
      netIn(kx.length + 24); rxSector(s.peer, { v: 2, q: ++s.q, k: kx }, k);
    }
  }
}

// top-level setup
export function init() {
// ---------- online (room capability) ----------
// [NETCODE v2] BEGIN distance-graph netcode: transport -------------------------------------------
// How it works:
//  * The lobby room carries identity, the lawn epoch/snapshot and EVERY mower's position at a slow
//    "far" rate (NET.HZ_FAR). That alone keeps every lawn consistent, and is the fallback.
//  * The lawn is split into 4x4 sectors. Each sector is a named room. A client listens to the
//    sectors within NET.LISTEN_R of its own mower, and publishes its mowers that sit in a sector
//    only when some other human is close to that sector: 10 Hz when they are inside or right next
//    to it, 5 Hz when they are within listening range, nothing extra beyond that.
//  * If named rooms are refused, the client says so in its lobby presence (sr: 0) and everyone
//    falls back to lobby-only sync with a rate that still depends on distance.
room = null; online = 1; myPeer = null; needSnap = false; needT = 0; snapServeT = 0;
remotes = new Map();
NET = { SS: F / 4, LISTEN_R: 20, LEAVE_R: 26, HOT_R: 8, HZ_HOT: 10, HZ_WARM: 5, HZ_FAR: 1.5, BUDGET: 24, HOLD: 700 };
NS = 16;
listen = new Uint8Array(NS); pubHz = new Float32Array(NS); myCnt = new Int16Array(NS); secT = new Float64Array(NS);
secs = Array.from({ length: NS }, () => ({ st: 0, nr: null, unsub: null, wantT: 0, retryT: 0 }));
sectorsOK = true; secFails = 0; lobbyHz = NET.HZ_FAR; realRemotes = 0; planT = 0; secSeq = 0;
netAcc = { outN: 0, outB: 0, inN: 0, inB: 0, t: performance.now() }; netRate = { outN: 0, outB: 0, inN: 0, inB: 0 };
lastLobbyBytes = 900;
encH = h => Math.round(((h + 7 * Math.PI) % (2 * Math.PI)) * 5000);
num = (v, a, b) => (typeof v === 'number' && isFinite(v)) ? clamp(v, a, b) : null;
St.presT = 0; snapPayload = null;
if (window.claude && typeof window.claude.use === 'function') {
  $('net').textContent = 'Connecting…';
  window.claude.use('room').then(r => {
    if (!r) { setNet(); $('startNet').textContent = 'Playing solo: online play isn\'t available in this view.'; return; }
    room = r; needSnap = true; needT = performance.now();
    $('startNet').textContent = 'Online play is on: anyone with this page open mows the same lawn.';
    r.onConnection(() => setNet(), () => setNet());
    r.onPeers(ch => {
      for (const p of ch.peers) if (p.sameTab) myPeer = p.peer;
      for (const p of ch.left) removeRemote(p.peer);
      for (const p of ch.joined) if (!p.sameTab && p.kind === 'viewer') updRemote(p);
      for (const p of ch.updated) if (!p.sameTab && p.kind === 'viewer') { netIn(dbgOn ? JSON.stringify(p.presence).length : 0); updRemote(p); }
      online = ch.peers.filter(p => p.kind === 'viewer').length || 1;
      setNet(); capBots();
    }, () => { room = null; for (const sec of secs) { sec.st = 0; sec.nr = null; sec.unsub = null; } setNet(); });
  }).catch(() => setNet());
}
// test players: local stand-ins that speak the same protocol through a loopback, so the netcode
// can be watched without a second person. They send to me exactly what a real peer would.
sims = [];
 simSeq = 0;
}
