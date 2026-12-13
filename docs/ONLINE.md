# Online play on the public site

Server: `cloudflare/worker.js`. Client: `src/net/matchClient.js`. Tests: `tools/netsim/`.
The plan and test results are in the project doc "Ten Million Blades online".
Status: the game is wired to it (`src/net/online.js`) and proven locally with `wrangler dev`; nothing is deployed.
Settings can be overridden with a `TMB_CFG` variable holding JSON, e.g. `npx wrangler dev --var 'TMB_CFG:{"ROUND_MS":30000}'`.

## Shape

`/ws` -> Worker -> Matchmaker (one Durable Object) -> Match (one per match). `/api/status` lists matches.

- Matchmaker: fullest match with a free seat, else a new one (up to `MAX_MATCHES`, then `busy`).
  Seats are reserved for 8 s so a stampede fills matches evenly.
- Match: the referee. Owns round clock, roster, cut bitmap (first claim wins), score ledger, finished
  shapes, and bot seats. It does not simulate mowers: each client drives its own mower and the bots
  seated with it. Bots are re-seated when their driver leaves or is silent for `AWAY_MS`.
- Settings: `CFG` at the top of the worker.

## Messages (JSON)

Client to match, 10 a second: `{t:'s', e:round, p:[x,z,h], b:[id,x,z,h,...], k:[[mower,cell,...]], q:n, sc:[id,score,coins,...], f:[shape], pt, tot}`.
Positions are integers (cm, milliradians). `k` are claimed cells and `f` finished shapes, numbered by
`q`; the match echoes the highest `q` it has seen (`a`), and the client re-sends unconfirmed ones
(`re:1`) after a reconnect. `{t:'bye'}` leaves without holding the seat.

Match to client:
- `w` welcome: `you, m, now, ph:[phase,round,seed,endsAt,nextAt], r:roster, me, sc, snap (base64 cut bitmap), f, top`
- `u` every 100 ms: `m` mowers you do not drive (far ones at a quarter rate), `k` new cuts (sorted, delta coded),
  `j` rejected claims, `sc` scores (1 Hz), `r`/`rv`/`ph` roster when it changed and every 5 s, `f` shapes, `a`, `pe`
- `end` (podium `top`), `round`, `move` (this match folds into match `m`), and the refusals `full`, `go`, `busy`, `old`

## Run it

```
npm run test:net -- --all        # stress tests
npm run build && npx wrangler dev # local Cloudflare runtime on :8787
node tools/netsim/live.mjs        # real sockets against it
```
