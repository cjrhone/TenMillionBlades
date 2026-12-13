# Network stress tests

`npm run test:net` runs simulated players through the real connection code (`src/net/matchClient.js`)
against the real server code (`cloudflare/worker.js`), all inside one Node process on a virtual
clock. Nothing touches the internet and no browser is needed.

```
npm run test:net                          # the 23 quick scenarios (about 10 s)
npm run test:net -- --all                 # plus chaos-100 and many-matches-300 (about 45 s)
npm run test:net -- --list                # what exists
npm run test:net -- stampede-100 --seed 7 # same seed = same run, so a failure can be replayed
npm run test:net -- --all --seeds 10 --json out.json --verbose
node tools/netsim/live.mjs                # 30 real sockets against `npx wrangler dev` on this machine
```

Exit code 1 means at least one problem was found.

## What is real and what is simulated

Real: `cloudflare/worker.js` (Matchmaker and Match, loaded unchanged) and `src/net/matchClient.js`.

Simulated:
- **the game** (`FakeGame` in `sim.mjs`): a mower and bots that drive around and cut a real 320x320
  coverage grid, claim cells, keep scores and finish "shapes". It is not the 3D game.
- **time**: one virtual clock; 300 players for four minutes takes about 20 s.
- **the network**: per-player latency, jitter and loss (loss shows up as a stall, as on TCP),
  blackouts, resets.
- **Cloudflare**: Durable Object plumbing, sockets that outlive an object's memory, and the small
  SQLite table the worker uses (`core.mjs`).

## Faults a scenario can inject

| call | what happens |
| --- | --- |
| `sim.kill(p)` | tab closed: no goodbye, the server sees the socket close |
| `sim.vanish(p)` | phone dies: the server is never told |
| `sim.leave(p)` | the player leaves on purpose |
| `sim.freeze(p)` / `sim.thaw(p)` | page in the background: nothing runs, the socket stays open |
| `sim.blackout(p, true/false)` | signal lost: nothing gets through, nobody is told |
| `sim.cut(p)` | connection reset; the client reconnects |
| `sim.evictMatch(m)` / `sim.crashMatch(m)` | the match loses its memory / also drops every connection |
| `sim.cf.wipe('MM:mm')` | the matchmaker loses its table |
| `sim.join({ net, device, afk, v })` | slow line, same player again, idle player, old page |
| scenario `opts.cfg` | any server setting (round length, caps) for that scenario |

## What counts as a problem (`Sim.observe`, once a simulated second)

A condition has to last a few seconds (longer on a slow line) before it is reported.

- entry: not in a match; "online" in a match that has no connection for you
- round: wrong round or phase; round clock off; round overdue; podium differs from the match's
- people and mowers: roster differs; a mower never drawn; a mower drawn far from where it is
- lawn: cut cells differ from the match; cells cut locally that never reach the match
- scores and fences differ from the match
- bots: wrong count; a bot seated with someone gone, asleep or offline; a bot standing still; a bot
  driven by two players; a player driving bots the match gave to someone else
- capacity: match over its limit; matchmaker's count out of date
- any exception in the server or a client, any NaN

Scenarios add their own checks with `t.expect`. To add one, add an entry to `scenarios.mjs`.
