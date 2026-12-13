// The public-site connection: one WebSocket to a match on Cloudflare (cloudflare/worker.js).
// No DOM and no three.js in here, so the same file runs in the browser and in the network stress
// tests (tools/netsim). The game plugs in through `game`, a set of callbacks:
//
//   collect()            -> { p:[x,z,h], b:[id,x,z,h,...], k:[[id,cell,...],...], sc:[id,score,coins,...], tot, f:[shape,...] }
//                           called 10x a second. Positions are integers: centimetres and milliradians.
//                           k = cells each of my mowers cut since the last call; f = shapes finished since then.
//   onWelcome(w)            joined or re-joined a match. The lawn becomes w.snap (a bitmap of cut cells).
//                           w.same = same round as before a drop: keep my mowers and scores, and cut
//                           w.keep (my claims the server has not confirmed yet) on top of w.snap.
//   onRoster(list, you)     everyone in the match: {i,k,n,c,a} for people, {i,k,n,c,o,p} for bots
//   adoptBots(list)         bots I now drive, each {i, n, c, p:[x,z,h,score,coins]}
//   dropBots(ids)           bots somebody else drives from now on (or that left)
//   onMowers(flat, t)       [id,x,z,h,...] for mowers I do not drive
//   onCuts(cells)           cells that are now cut for everybody
//   onReject(flat)          [id,cell,...]: my mower was second to that cell; take the credit back
//   onScores(flat)          [id,score,coins,...]
//   onShapes(list)          shapes other players finished
//   onRound(r) / onEnd(e)   a new round began / the round is over (e.top = podium, same for everyone)
//   onStatus(s)             'connecting' | 'online' | 'reconnecting' | 'busy' | 'old' | 'off'
export const PROTO = 1;
const SEND_MS = 100, WATCHDOG_MS = 6000, MAX_PEND = 6000, CHUNK = 700;

export function createMatchClient(o) {
  const WS = o.WebSocket || globalThis.WebSocket, now = o.now || (() => performance.now()), rand = o.random || Math.random, game = o.game;
  const T = o.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: h => clearTimeout(h) };
  const S = { status: 'off', you: 0, match: null, ep: 0, phase: 'idle', seed: 0, endsAt: 0, nextAt: 0, offset: 0, rtt: 0, roster: [], rv: 0, owned: new Set(), joins: 0, moves: 0 };
  let ws = null, stopped = true, tries = 0, resumeFails = 0, skip = [], retryH = null, loopH = null, lastRx = 0, lastSc = 0, lastPt = 0, seq = 0, bestRtt = 1e9;
  let sent = [], pend = [], pendN = 0, pendF = []; // claims (and finished shapes) sent but not yet confirmed, and those made while offline

  const status = s => { if (S.status !== s) { S.status = s; game.onStatus && game.onStatus(s); } };
  const serverNow = () => now() + S.offset;
  const phase = ph => { S.phase = ph[0]; S.ep = ph[1]; S.seed = ph[2]; S.endsAt = ph[3]; S.nextAt = ph[4]; };

  function connect() {
    retryH = null; if (stopped) return;
    status(S.joins ? 'reconnecting' : 'connecting');
    let url = `${o.url}/ws?v=${PROTO}&pid=${o.pid}&n=${encodeURIComponent(o.name || '')}&c=${encodeURIComponent(o.color || '')}`;
    if (S.match) url += '&m=' + S.match; else if (skip.length) url += '&x=' + skip.join(',');
    let sock; try { sock = new WS(url); } catch (e) { return retry(); }
    ws = sock; lastRx = now();
    sock.onmessage = ev => { if (sock !== ws) return; lastRx = now(); let d; try { d = JSON.parse(ev.data); } catch (e) { return; } handle(d); };
    sock.onclose = () => { if (sock !== ws) return; ws = null; if (S.status === 'online') { status('reconnecting'); } retry(); };
    sock.onerror = () => { };
  }
  function retry(fast) {
    if (stopped || retryH) return;
    if (S.match && ++resumeFails > 3) { S.match = null; resumeFails = 0; } // that match is not coming back: get a new one
    const wait = fast ? 50 + rand() * 350 : Math.min(8000, 500 * 2 ** Math.min(tries++, 5)) * (.5 + rand());
    retryH = T.setTimeout(connect, wait);
  }
  function hangUp() { const s = ws; ws = null; if (s) { try { s.close(); } catch (e) { } } }

  function roster(list, rv) {
    S.roster = list; S.rv = rv;
    const mine = new Set(), gained = [];
    for (const m of list) if (m.k === 0 && m.o === S.you) { mine.add(m.i); if (!S.owned.has(m.i)) gained.push(m); }
    const lost = [...S.owned].filter(i => !mine.has(i));
    S.owned = mine;
    if (lost.length) game.dropBots(lost);
    if (gained.length) game.adoptBots(gained);
    game.onRoster(list, S.you);
  }
  const undelta = k => { const out = new Array(k.length); let p = 0; for (let i = 0; i < k.length; i++) { p += k[i]; out[i] = p; } return out; };

  function handle(d) {
    switch (d.t) {
      case 'w': {
        const same = S.match === d.m && S.ep === d.ph[1] && S.joins > 0;
        S.match = d.m; S.you = d.you; phase(d.ph); S.offset = d.now - now(); bestRtt = 1e9; tries = 0; resumeFails = 0; skip = []; S.joins++;
        if (!same) { sent = []; pend = []; pendN = 0; pendF = []; S.owned = new Set(); }
        const snap = Uint8Array.from(atob(d.snap), c => c.charCodeAt(0));
        // keep = my cuts the server has not confirmed. On a same-round rejoin the lawn becomes snap + keep.
        game.onWelcome({ same, keep: same ? sent.map(b => b.k).flat().concat(pend) : [], you: d.you, match: d.m, ep: S.ep, seed: S.seed, phase: S.phase, endsAt: S.endsAt, nextAt: S.nextAt, snap, cutCount: d.n, shapes: d.f || [], me: d.me, top: d.top });
        roster(d.r, d.rv); game.onScores(d.sc);       // (the server may have re-seated my bots while I was gone)
        if (same) for (const b of sent) push({ t: 's', e: S.ep, q: b.q, k: b.k, f: b.f, re: 1 }); // claims that may not have arrived
        status('online');
        break;
      }
      case 'u': {
        if (typeof d.pe === 'number') { const rtt = now() - d.pe; if (rtt >= 0 && rtt < bestRtt + 30) { bestRtt = Math.min(bestRtt, rtt); S.rtt = rtt; S.offset = d.now + rtt / 2 - now(); } }
        if (typeof d.a === 'number') { let i = 0; while (i < sent.length && sent[i].q <= d.a) i++; if (i) sent.splice(0, i); }
        if (d.ph && d.ph[1] !== S.ep) { phase(d.ph); newRound(); } else if (d.ph) { const was = S.phase; phase(d.ph); if (was === 'play' && S.phase === 'over') game.onEnd({ top: null, nextAt: S.nextAt }); }
        if (d.r) roster(d.r, d.rv);
        if (d.m) game.onMowers(d.m, d.now);
        if (d.k) game.onCuts(undelta(d.k));
        if (d.j) game.onReject(d.j);
        if (d.sc) game.onScores(d.sc);
        if (d.f) game.onShapes(d.f);
        break;
      }
      case 'end': phase(d.ph); if (d.sc) game.onScores(d.sc); game.onEnd({ top: d.top, nextAt: S.nextAt }); break;
      case 'round': phase(d.ph); newRound(); break;
      case 'move': S.match = d.m; S.moves++; S.ep = 0; hangUp(); retry(true); break; // this small match is folding into a bigger one
      case 'full': skip.push(S.match || ''); skip = skip.filter(Boolean).slice(-8); S.match = null; hangUp(); retry(true); break;
      case 'go': S.match = null; S.ep = 0; hangUp(); retry(true); break;
      case 'busy': status('busy'); hangUp(); if (!stopped && !retryH) retryH = T.setTimeout(connect, 30000 + rand() * 10000); break;
      case 'old': status('old'); stop(); break;
    }
  }
  function newRound() { sent = []; pend = []; pendN = 0; pendF = []; game.onRound({ ep: S.ep, seed: S.seed, endsAt: S.endsAt }); }
  function push(msg) { if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(msg)); return true; } catch (e) { } } return false; }

  function loop() {
    loopH = stopped ? null : T.setTimeout(loop, SEND_MS); if (stopped) return;
    const t = now();
    if (ws && t - lastRx > WATCHDOG_MS) { hangUp(); if (S.status === 'online') status('reconnecting'); retry(); } // the line went quiet
    const c = game.collect(); if (!c) return;
    if (c.k) for (const row of c.k) if (row.length > 1 && pendN < MAX_PEND) { pend.push(row); pendN += row.length - 1; }
    if (c.f) for (const f of c.f) if (pendF.length < 40) pendF.push(f);
    if (S.status !== 'online' || !ws || ws.readyState !== 1) return;
    const msg = { t: 's', e: S.ep, p: c.p };
    if (c.b && c.b.length) msg.b = c.b;
    if (pend.length || pendF.length) { // at most CHUNK cells and 4 shapes a message; numbered, so the match can confirm them
      const k = [], f = pendF.splice(0, 4); let n = 0;
      while (pend.length && n < CHUNK) {
        const row = pend[0];
        if (row.length - 1 <= CHUNK - n) { k.push(row); n += row.length - 1; pend.shift(); }
        else { k.push([row[0], ...row.splice(1, CHUNK - n)]); n = CHUNK; } // the rest of this row goes in the next message
      }
      pendN -= n; msg.k = k; msg.q = ++seq; if (f.length) msg.f = f; sent.push({ q: seq, k, f: f.length ? f : undefined });
    }
    if (t - lastSc > 1000) { lastSc = t; if (c.sc) msg.sc = c.sc; if (c.tot) msg.tot = c.tot; }
    if (t - lastPt > 2000) { lastPt = t; msg.pt = t; }
    push(msg);
  }

  function start() { if (!stopped) return; stopped = false; connect(); loopH = T.setTimeout(loop, SEND_MS); }
  function stop() { stopped = true; if (retryH) T.clearTimeout(retryH); if (loopH) T.clearTimeout(loopH); retryH = loopH = null; hangUp(); if (S.status !== 'old') status('off'); }
  function leave() { push({ t: 'bye' }); stop(); } // the player chose to go: no seat is held

  return { S, start, stop, leave, serverNow, timeLeft: () => Math.max(0, (S.phase === 'play' ? S.endsAt : S.nextAt) - serverNow()), debug: () => ({ sent: sent.length, pend: pendN, tries, resumeFails }) };
}
