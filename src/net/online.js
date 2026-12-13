// [ONLINE] The public-site adapter: plugs the game into a match on Cloudflare through matchClient.js.
//
// On the public site there is no lobby and no bot slider. Pressing Play connects, and the match
// answers with the lawn as it is right now. From then on the match is the referee:
//   * it seats bots with players. This browser drives its own mower plus the bots seated with it
//     (they live in the normal `bots` array); every other mower is a remote that glides between updates.
//   * the lawn: our mowers cut locally at once and claim those cells; everyone else's cuts arrive from
//     the match. Remote mowers still stamp the grass on the GPU as they pass, but only the match's
//     word changes the coverage grid, so every player's lawn is the same.
//   * the round clock, the world seed and the podium come from the match.
// Without a connection (or when the site is full) the game is a solo game with 25 local bots.
import * as THREE from 'three';
import { St } from '../state.js';
import { $, HALF } from '../core/config.js';
import { raw, scene } from '../core/renderer.js';
import { fsScene, fsVS, rtPass } from '../sim/cutMask.js';
import { G, claims, cut, own, resetLawn, setCut } from '../sim/coverage.js';
import { World } from '../world/lawnWorld.js';
import { addBot, bots, myColor, myName, player, wrap } from '../mowers/agents.js';
import { makeTag } from '../mowers/models.js';
import { levelOf, sizeOf, Upgrade } from '../features/upgrade.js';
import { Shapes, oidOf } from '../features/shapes.js';
import { Fences } from '../features/fences.js';
import { remotes, setTgt } from './transport.js';
import { createMatchClient } from './matchClient.js';

const SOLO_BOTS = 25, FALLBACK_MS = 4000;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let client = null, enabled = false, you = 0, byId = new Map(), pendCuts = [], shapeQ = 0, fallbackT = 0, offlineSince = 0, fillData, fillTex, fillMat, ghosts = new Map(), status = 'off', people = 1;

// ---------- where and whether ----------
function serverUrl() {
  const q = new URLSearchParams(location.search);
  if (import.meta.env.MODE === 'single') return null; // the one-file build is the Claude artifact, which uses the artifact room instead
  if (q.has('solo') || (window.claude && typeof window.claude.use === 'function')) return null;
  if (q.get('server')) return q.get('server').replace(/\/$/, '');
  if (!/^https?:$/.test(location.protocol)) return null;
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
}
function pid() {
  let p = null; try { p = localStorage.getItem('tmb.pid'); } catch (e) { }
  if (!p || !/^[a-z0-9-]{8,40}$/.test(p)) { p = 'p-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => (b % 36).toString(36)).join(''); try { localStorage.setItem('tmb.pid', p); } catch (e) { } }
  return p;
}

// ---------- mowers ----------
const key = id => 'm' + id;
function remoteOf(m) { // a mower somebody else drives; kept in transport's `remotes`, so the loop, the scoreboard and collisions see it
  let r = remotes.get(key(m.i));
  if (!r) {
    const me = { id: m.i, x: 0, z: 0, h: 0, human: m.k === 1, remote: true, col: m.c, name: m.n, mowed: 0, coins: 0, sz: 1, lv: 0, tag: m.k === 1 ? makeTag(m.n, m.c) : null };
    if (m.p) { me.x = me.tx = m.p[0] / 100; me.z = me.tz = m.p[1] / 100; me.h = me.th = m.p[2] / 1000; me.has = true; me.vx = me.vz = me.vh = 0; }
    r = { peer: key(m.i), me, bots: [], sim: false, online: true }; remotes.set(r.peer, r); byId.set(m.i, me);
  }
  return r;
}
function dropRemote(id) {
  const r = remotes.get(key(id)); if (!r) return;
  if (r.me.tag) { scene.remove(r.me.tag); r.me.tag.material.map.dispose(); r.me.tag.material.dispose(); }
  remotes.delete(r.peer); if (byId.get(id) === r.me) byId.delete(id);
}
function clearRemotes() { for (const r of [...remotes.values()]) if (r.online) dropRemote(r.me.id); }
function takeBot(i) { const b = bots[i]; if (b.co >= 0) claims[b.co]--; bots.splice(i, 1); return b; }
function clearBots() { while (bots.length) takeBot(bots.length - 1); }
function applyCoins(m, c) { m.coins = c; m.lv = levelOf(c); m.sz = sizeOf(c); }
function soloBots() { // no match: a solo game against local bots
  while (bots.length < SOLO_BOTS) { addBot(); const b = bots[bots.length - 1]; b.col = '#d9dde0'; }
  syncBotUi();
}
function syncBotUi() { const s = $('bots'); if (s) { s.value = String(bots.length); $('bn').textContent = bots.length; } }

// ---------- lawn ----------
// cells our own mowers cut are queued as [owner id, cell] and claimed with the match
function onCut(k, o) { if (o) pendCuts.push(o, k); }
function harvest() {
  if (!pendCuts.length) return [];
  const idOf = new Map([[player.oid, you]]); for (const b of bots) if (b.id && b.oid) idOf.set(b.oid, b.id);
  const rows = new Map();
  for (let i = 0; i < pendCuts.length; i += 2) { const id = idOf.get(pendCuts[i]); if (!id) continue; let r = rows.get(id); if (!r) rows.set(id, r = [id]); r.push(pendCuts[i + 1]); }
  pendCuts = []; return [...rows.values()];
}
function paintLawn() { // the whole coverage grid onto the GPU cut mask
  for (let k = 0; k < G * G; k++) fillData[k] = cut[k] ? 255 : 0;
  fillTex.needsUpdate = true; rtPass(fsScene, fillMat);
}
function loadSnap(bytes, keep) {
  for (let k = 0; k < G * G; k++) if ((bytes[k >> 3] >> (k & 7)) & 1) setCut(k % G, (k / G) | 0, 0);
  for (const row of keep) for (let i = 1; i < row.length; i++) setCut(row[i] % G, (row[i] / G) | 0, 0);
  paintLawn();
}

// ---------- shapes and fences ----------
function ownerOf(id) { // the mower a fence belongs to, even if it has left the match
  if (id === you) return player;
  const b = bots.find(x => x.id === id); if (b) return b;
  if (byId.has(id)) return byId.get(id);
  if (!ghosts.has(id)) ghosts.set(id, { id, remote: true, human: false, col: '#cccccc', x: 0, z: 0, h: 0 });
  return ghosts.get(id);
}
function shapeIn(s, quiet) {
  const bar = s.indexOf('|'), id = +s.slice(0, bar); if (!(id > 0)) return;
  const m = ownerOf(id); oidOf(m); // fences are keyed by the owner's trail id
  if (quiet || !m.remote) { const cells = Shapes.decode(s.slice(bar + 1)); if (cells) Fences.claim(m, cells); } // joining late (or a bot handed to us mid-shape): just the fence, no fireworks
  else Shapes.remote({ me: m, bots: [], flq: 0 }, [[1, 0, s.slice(bar + 1)]]);
}
function shapesOut() {
  const out = [], box = Shapes.pending();
  for (const f of box) { if (f.q <= shapeQ) continue; shapeQ = f.q; const id = f.i === 0 ? you : (bots[f.i - 1] && bots[f.i - 1].id); if (id) out.push(id + '|' + f.d); }
  return out;
}

// ---------- the callbacks matchClient drives ----------
const game = {
  onStatus(s) {
    status = s; paintNet();
    if (s === 'online') { offlineSince = 0; clearTimeout(fallbackT); } else if (!offlineSince) offlineSince = performance.now();
    if (s === 'busy' || s === 'old') goSolo(s === 'old' ? 'This page is out of date. Reload to play online.' : 'Every lawn is full right now. Playing solo until a seat frees up.');
  },
  onWelcome(w) {
    you = w.you; St.online = true; document.body.classList.add('online');
    if (!w.same) {
      clearBots(); clearRemotes(); ghosts.clear(); pendCuts = [];
      St.epoch = w.seed; resetLawn();                     // same seed = same trees, tall grass and pickups for everyone
      player.x = w.me[0] / 100; player.z = w.me[1] / 100; player.h = w.me[2] / 1000; player.v = 0; player.mowed = w.me[3]; applyCoins(player, w.me[4]); Upgrade.paint();
      loadSnap(w.snap, []);
      for (const s of w.shapes) shapeIn(s, true);
    } else { // back after a drop in the same round: the match's lawn plus our own unconfirmed cuts
      const mine = new Map(); for (let k = 0; k < G * G; k++) if (cut[k] && own[k]) mine.set(k, own[k]);
      for (let i = bots.length - 1; i >= 0; i--) if (!bots[i].id) takeBot(i);       // solo fillers from while we were offline
      const sc = [player, ...bots].map(m => [m, m.mowed, m.coins, m.gems]);
      resetLawn(); for (const [m, a, b, c] of sc) { m.mowed = a; applyCoins(m, b || 0); m.gems = c; } Upgrade.paint();
      loadSnap(w.snap, w.keep); for (const [k, o] of mine) if (cut[k]) own[k] = o;
      for (const s of w.shapes) shapeIn(s, true);
    }
    St.roundOver = w.phase !== 'play'; if (w.phase === 'over') podium(w.top, w.nextAt);
  },
  onRoster(list, me) {
    you = me; const ids = new Set(list.map(m => m.i)); people = list.filter(m => m.k === 1).length;
    for (const m of list) {
      if (m.i === you || bots.some(b => b.id === m.i)) continue;
      const r = remoteOf(m).me; r.name = m.n; r.col = m.c;
    }
    for (const r of [...remotes.values()]) if (r.online && !ids.has(r.me.id)) dropRemote(r.me.id);
    paintNet();
  },
  adoptBots(list) {
    for (const m of list) {
      if (bots.some(b => b.id === m.i)) continue;
      const r = remotes.get(key(m.i)), was = r && r.me.has ? r.me : null;
      addBot(); const b = bots[bots.length - 1];
      b.id = m.i; b.name = m.n; b.col = m.c; b.x = was ? was.x : m.p[0] / 100; b.z = was ? was.z : m.p[1] / 100; b.h = was ? was.h : m.p[2] / 1000;
      b.mowed = m.p[3]; applyCoins(b, m.p[4]); b.oid = was && was.oid ? was.oid : undefined; // keep its trail's owner id, so its shapes still close
      dropRemote(m.i); byId.set(m.i, b);
    }
    syncBotUi();
  },
  dropBots(ids) {
    const k = harvest(); if (k.length) lateClaims.push(...k); // its last cuts still count
    for (const id of ids) {
      const i = bots.findIndex(b => b.id === id); if (i < 0) continue;
      const b = takeBot(i); byId.delete(id);
      const r = remoteOf({ i: id, k: 0, n: b.name, c: b.col, p: [b.x * 100, b.z * 100, b.h * 1000] }).me; r.mowed = b.mowed; applyCoins(r, b.coins || 0); r.oid = b.oid;
    }
    syncBotUi();
  },
  onMowers(m) { const now = performance.now(); for (let i = 0; i + 3 < m.length; i += 4) { const r = byId.get(m[i]); if (r && r.remote) setTgt(r, m[i + 1] / 100, m[i + 2] / 100, m[i + 3] / 1000, now); } },
  onCuts(cells) { for (const c of cells) if (c >= 0 && c < G * G) setCut(c % G, (c / G) | 0, 0); },
  onReject(j) { // somebody else got to that cell first: hand the credit back
    for (let i = 0; i + 1 < j.length; i += 2) { const m = j[i] === you ? player : bots.find(b => b.id === j[i]); if (m && own[j[i + 1]] === m.oid) { own[j[i + 1]] = 0; m.mowed = Math.max(0, (m.mowed || 0) - World.cellWeight(j[i + 1])); } }
  },
  onScores(s) { for (let i = 0; i + 2 < s.length; i += 3) { const m = byId.get(s[i]); if (m && m.remote) { m.mowed = s[i + 1]; if (m.coins !== s[i + 2]) applyCoins(m, s[i + 2]); } } },
  onShapes(list) { for (const s of list) shapeIn(s, false); },
  onRound(r) {
    ghosts.clear(); pendCuts = []; lateClaims = [];
    St.epoch = r.seed; resetLawn(); St.roundOver = false;
    for (const rm of remotes.values()) if (rm.online) { rm.me.mowed = 0; applyCoins(rm.me, 0); }
    Upgrade.respawn(player);
  },
  onEnd(e) { St.roundOver = true; St.finished = true; podium(e.top, e.nextAt); },
  collect() {
    const q = v => Math.round(v * 100), p = [q(player.x), q(player.z), Math.round(wrap(player.h) * 1000)], b = [], sc = [you, Math.round(player.mowed || 0), player.coins | 0];
    for (const m of bots) if (m.id) { b.push(m.id, q(m.x), q(m.z), Math.round(wrap(m.h) * 1000)); sc.push(m.id, Math.round(m.mowed || 0), m.coins | 0); }
    const k = lateClaims.concat(harvest()); lateClaims = [];
    return { p, b, k, sc, tot: G * G - (St.blocked || 0), f: shapesOut() };
  }
};
let lateClaims = [];

function podium(top, nextAt) {
  if (!top || !top.length) return;
  const w = top[0], mine = top.findIndex(t => t[0] === you), pct = n => { const p = n / World.totalW * 100; return (p >= 10 ? p.toFixed(1) : p.toFixed(2)) + '%'; };
  const name = t => t[0] === you ? 'You' : t[1];
  $('toastT').textContent = "Time's up! " + (w[0] === you ? 'You win!' : `${w[1]} wins!`);
  const rows = top.slice(0, 5).map((t, i) => `<li${t[0] === you ? ' class="me"' : ''}><span>${i + 1}. ${esc(name(t))}</span><b>${pct(t[3])}</b></li>`).join('');
  $('toastS').innerHTML = `<p>${esc(name(w))} mowed ${pct(w[3])} of the lawn.</p><ol class="podium">${rows}</ol>${mine < 0 ? `<p>You mowed ${pct(player.mowed || 0)}.</p>` : ''}<p class="hint">The next round starts in a few seconds. Stay put.</p>`;
  $('toast').style.display = 'block';
}
function paintNet() {
  const n = $('net'); if (!n) return;
  if (status === 'online') { n.textContent = people > 1 ? `Online · ${people} players` : 'Online · just you'; n.className = 'on'; }
  else { n.textContent = status === 'connecting' || status === 'reconnecting' ? 'Connecting…' : 'Solo'; n.className = ''; }
}
function goSolo(why) {
  if (St.online) { St.online = false; document.body.classList.remove('online'); clearRemotes(); St.roundOver = false; $('toast').style.display = 'none'; }
  soloBots(); if (why) Upgrade.flash(why);
}

// ---------- hooks for the rest of the game ----------
function start() { // called when the player presses Play
  if (!enabled || client) return;
  client = createMatchClient({ url: serverUrl(), pid: pid(), name: myName, color: myColor, game });
  client.start();
  fallbackT = setTimeout(() => { if (status !== 'online') goSolo('No connection yet. Playing solo; you will drop into a match when it connects.'); }, FALLBACK_MS);
  addEventListener('pagehide', () => { if (client) client.leave(); });
  setInterval(() => { // offline for a while in the middle of a match: carry on solo until the line is back
    if (St.online && status !== 'online' && offlineSince && performance.now() - offlineSince > 20000) goSolo('Connection lost. Playing solo until it is back.');
  }, 2000);
}
function timeLeft() { return client && St.online ? client.timeLeft() / 1000 : null; }

export function init() {
  enabled = !!serverUrl(); St.online = false; St.onCut = null; St.netLeft = timeLeft;
  if (!enabled) return;
  St.onCut = onCut;
  fillData = new Uint8Array(G * G);
  fillTex = new THREE.DataTexture(fillData, G, G, THREE.RedFormat, THREE.UnsignedByteType); fillTex.magFilter = fillTex.minFilter = THREE.NearestFilter;
  fillMat = raw({ uniforms: { uF: { value: fillTex } }, vertexShader: fsVS, fragmentShader: `uniform sampler2D uF; in vec2 vUv; out vec4 o; void main(){ if (texture(uF, vUv).r < 0.5) discard; o = vec4(1.0, 0.5, 1.0, 1.0); }`, depthTest: false, depthWrite: false });
  document.body.classList.add('public');
  const note = $('startNet'); if (note) note.textContent = 'Press Play to drop straight into a lawn that is being mowed right now.';
  fetch(serverUrl().replace(/^ws/, 'http') + '/api/status').then(r => r.json()).then(s => { if (note && s.players > 0) note.textContent = `${s.players} ${s.players === 1 ? 'person is' : 'people are'} mowing right now. Press Play to drop in.`; }).catch(() => { });
  window.__online = { get client() { return client; }, game, get status() { return status; }, get you() { return you; }, byId };
}
export const Online = { init, start, timeLeft, get enabled() { return enabled; }, get active() { return !!St.online; } };
