# Ten Million Blades v2: distance-graph netcode (idea #4)

- Source: `/mnt/project-files/games/v2/ten-million-blades-netcode.html` (copy of `games/ten-million-blades.html`, original untouched)
- Artifact: https://claude.ai/artifact/TZgJxs68M3xWYrFaVXDr6J (slug `d71da19a-d9ed-4f15-9a38-2f0aefda4897`, declares `room: {}`)
- Every change is tagged `[NETCODE v2]` in the file (17 tags). Two large blocks are fenced with `BEGIN` / `END` comments.

## What it does

1. **Pair graph for local simulation.** Every 100 ms the mowers go into a uniform grid (8 m cells) and only mowers in the same or touching cells are compared. Pairs under 8 m are graph edges. Pairs under 4 m form a contact list, and collision walks only that list each frame. Pairs of two remote mowers are skipped.
2. **Avoidance and crowd logic on the same graph.** Bots steer around neighbours ahead of them within 6 m, yield to humans and remote mowers, pick targets away from cells that other mowers (remote ones included) occupy, and give up a patch when boxed in by four or more neighbours.
3. **Distance-scaled sync.** The lawn is split into 4x4 sectors of 40 m, each a named room (`lawn-s0` to `lawn-s15`). The lobby carries every mower at 1.5 Hz. A client listens to sectors within 20 m of its own mower and publishes a sector's mowers at 10 Hz (another human within 8 m of that sector) or 5 Hz (within 20 m). Total sector sends are capped at 24 per second.
4. **Fallback.** If `room.join` is missing or refused, the client sets `sr: 0` in its lobby presence. Peers then send it lobby updates at 10, 4 or 1.5 Hz depending on distance.
5. **Debug overlay** (button "Net graph" or key G, on by default on desktop): 3D lines for contact pairs, in-range pairs, 10 Hz and 5 Hz sync links, listening and publishing sectors, and the listening radius. Panel shows pair checks per frame vs naive N(N-1)/2, graph edges, messages and bytes per second in and out, what broadcast-all (v1) would cost, remote mowers per rate tier, and sector state.
6. **Test players.** "Add test player" creates a local stand-in (1 human plus 9 bots, up to 6) that feeds the real receive path through a loopback, so the netcode can be seen solo.

## Exact edits, in file order

| Where | Change |
|---|---|
| `<title>`, `claude:search` meta | Renamed, one sentence added |
| CSS, before `#fatal` | New `#dbg` panel rules, plus one line in the 700 px media query |
| HTML after `#brand` | New `#dbg` panel |
| HTML in `#rail` | New `#dbgBtn` button after the No LOD checkbox |
| HTML start card list | One extra `<li>` about key G |
| `addBot()` | Bots gain `av`, `slow`, `nb`, `crT` |
| `pickTarget()` | `own` cell and `- (occ[c] - self) * 9` term in the score |
| `updateBot()` | Steering adds `b.av`, speed target multiplies by `b.slow` |
| `keydown` handler | `KeyG` calls `toggleDbg()` |
| Whole "online (room capability)" section | Replaced by the `BEGIN/END transport` block (old helpers kept: `b64`, `unb64`, `decBots`, snapshot functions, `setNet`, `capBots`) |
| `separate()` | Replaced by the `BEGIN/END distance graph` block: `rebuildPairs`, `avoid`, `pairTick`, new `separate`, overlay and readout |
| UI section | Listeners for `dbgBtn`, `simAdd`, `simClr`; `if (!isTouch) toggleDbg()`; Regrow sets `presT = 0` |
| `frame()` | Remote smoothing loop replaced by `simTick` + `stepRemote`; `pairTick(now)` before `separate()`; `drawDbg(now)` after `updateCamera`; `dbgReadout(now)` in the 0.5 s stats block |

## Things a merge must know

- **Protocol is v2 and not compatible with v1.** Lobby presence has `v: 2` and a new `sr` field. `encBots()` became `encBotsOf(list)`. Remote objects no longer have `tgt`/`btg`; each remote mower carries its own target (`tx, tz, th`), speeds, `hiT` (last sector update) and `iv` (update interval).
- Remote mowers now move at constant speed toward the latest target over one update interval (`setTgt`/`stepRemote`) instead of exponential smoothing. This is what keeps 1.5 Hz mowers smooth and their stripes continuous.
- `remote: true` is set when a remote mower is created, not each frame.
- Other v2 threads that change where bots spawn or how they pick targets touch `addBot`/`pickTarget`/`updateBot` too. The netcode edits there are one line each.
- Anything that adds per-mower state to sync should go in the lobby object (`sendPresence`) for slow state, or `encSector` for fast state.
- Tunables are in `NET` (transport) and `PAIR_R`, `NEAR_R`, `AVOID_R`, `PAIR_MS` (graph).

## Tested, and not tested

- Headless Chrome (software GPU): solo with 99 bots, 3 test players, and three clients over a mock room built on BroadcastChannel (lobby plus named rooms, one client with joins refused). No page errors. Remote mowers appeared on all clients, sector rooms were joined, and the refused client fell back to lobby only.
- Measured with 99 bots: about 220 pair checks per frame vs 4,950 naive. With 3 test players and 30 bots: net in about 2.5 kB/s vs about 7.9 kB/s for broadcast-all.
- **Not tested on the real room service with real people.** Named rooms and their rate limits are only exercised by the mock.
- Message count can be higher than v1 with only two or three players, because each sector is its own small message. Bytes are lower, and the saving grows with player count.

## Honest note on the math

The linear bound on pairs comes from a packing argument: mowers cannot overlap, so only a fixed number fit within range of any one mower. The unit-distance problem (how many pairs can sit at exactly one distance) is the inspiration, not what the code relies on.
