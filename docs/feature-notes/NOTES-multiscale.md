# Ten Million Blades v2: multiscale simulation (idea #2)

File: `/mnt/project-files/games/v2/ten-million-blades-multiscale.html` (copy of v1 plus this feature; v1 untouched)
Artifact: https://claude.ai/artifact/YQQTTTAYARS7aZRTcjP62z (slug `fe4fdc4b-9e38-47e6-9f55-337c16715397`, `room` declared, private)

## What it does

A new grass state field (bend vector xy, regrowth clock g, agitation e; RGBA16F) is simulated at two scales.

- **Fine grid** (1024², 512² on touch, whole lawn). Only a 52 m window ahead of the camera is stepped each frame (scissored pass). Blades in it lean away from mowers, spring back, and get a per-blade flutter.
- **Coarse grid** (128², 1.25 m cells, whole lawn). Stepped every frame. Far blades (LOD 1 and 2) and the ground read only this.
- **Restriction**: inside the window each coarse cell is overwritten with the block average of the fine cells (regrowth clock averaged over the cut part only). **Prolongation**: a fine cell entering the window starts from the coarse value. A 6 m band blends the two in the shaders.
- **Far lawn as a field**: with Multiscale on, blades fade out between 70 m and 95 m and chunks beyond 95 m are not drawn. The ground shader shows the block-averaged blade colour there (view-angle dependent). In Overview no blades are drawn at all.
- **Coarse bots**: bots within 45 m of the camera run full AI every frame, 45 to 90 m steer every 4th frame, beyond that every 8th. Between decisions they keep moving by dead reckoning, so speed and cutting are unchanged.
- **Regrowth** (checkbox, off by default): cut grass visibly regrows over 90 s and CPU coverage cells are handed back at about 63 s, so bots re-mow. Without the box, g only drives a "freshly cut" tint and stubble growth.
- **Sim select**: Multiscale, Uniform (brute force: fine grid stepped everywhere, all bots full rate, no far fade), Off (v1 behaviour, shaders skip the new fetches).
- **Readout** (four rows added to the stats panel): grass cells simulated per frame, bots thinking per frame, sim work saved, frame cost (GPU timer query when the browser has it, CPU time otherwise; shows the other mode's number once you have tried it).

## Tested (headless Chrome, software GL)

- No shader or JS errors in all three modes; reset, regrowth and CPU hand-back work; fine and coarse g agree (0.562 vs 0.561).
- Far-field colour with blades vs coarse field matches within about 2/255 per channel in chase view.
- Cells per frame: about 128K vs 1.06M (8.3x fewer) in chase view, 16K (65x) in Overview. Bots thinking: about 25 of 99 in chase, 12 of 99 in Overview.
- NOT measured: real GPU frame times (the test machine has no GPU), and multiplayer with two live clients (netcode is untouched).

## Where the code is

One block between `MULTISCALE MODULE : BEGIN` and `MULTISCALE MODULE : END`, placed right after the cut-mask stamp section and before the CPU coverage grid. It defines `const MS`. It builds its own UI in `MS.init()`, so the HTML and CSS are unchanged except `<title>` and the `claude:search` meta.

Hooks outside the block, each marked `MS-HOOK n`:

| # | Where | Change |
|---|-------|--------|
| 1 | `setCut` | `if (MS.cutT) MS.cutT[k] = MS.clock;` before the early return (records cut time for regrowth) |
| 2 | `resetLawn` | `MS.reset();` |
| 3 | `common` uniforms | `...MS.uniforms` spread in |
| 4a-d | `grassVS` | `${MS.glslDecl}` after the outs; `${MS.glslBladeA}` after `cutA`; `${MS.glslBladeB}` before `vec3 p;`; `${MS.glslBladeC}` after the tip yellowing line |
| 5a-b | ground fragment shader | `${MS.glslDecl}` and `${MS.glslGround}` (recomputes `c`) |
| 5c | ground fragment shader | fog now uses per-pixel distance instead of the interpolated `vD` (v1 over-fogged the far ground; it was hidden by blades) |
| 6 | `updateChunks` | `if (MS.cull(d)) { c.m.visible = false; continue; }` |
| 7 | before `resetLawn()` at startup | `MS.init();` |
| 8, 11 | `frame` | `MS.frameBegin()` at the top, `MS.frameEnd()` after `renderer.render` |
| 9 | `frame` | `if (!MS.bots(dt)) for (const b of bots) updateBot(b, dt);` |
| 10 | `frame` | `MS.step(dt);` right after `cutAndStamp()` |
| 12 | stats block | `MS.stats();` |
| 13 | auto quality | skipped while `MS.mode === 2` so the brute-force comparison doesn't drop the blade tier |

Also added at the end: `window.__mow = { MS, player, bots, cutCount }`, a test handle. `MS.probe(x, z)` returns the fine and coarse state at a world position. Safe to drop.

## Merge notes

- The module reads these v1 names: `renderer, raw, P, fsVS, maskRT, orthoCam, stampGeo, stampMat, F, HALF, isTouch, clamp, camera, overview, ultra, bots, updateBot, mats, G, CG, CPC, cut, cutCount, coarseUncut, $`. It writes `cut`, `cutCount`, `coarseUncut` only when Regrowth is on.
- It reuses `stampGeo` (the per-mower instance buffer), so `MS.step` must run after `cutAndStamp()` in the same frame.
- Bots get one extra field, `b.msAcc`. If another module changes how bots are updated or spawned (fair spawning, netcode), keep hook 9 wrapping whatever the per-bot update becomes.
- If another module changes the grass vertex shader, the three blade hooks need `wp`, `cutA`, `H`, `lean`, `tip`, `r1..r3`, `uTime`, `uCam` in scope.
- Needs `EXT_color_buffer_float` or `EXT_color_buffer_half_float`. Without it the mode is forced to Off and the select is disabled.
- Regrowth is local: each client regrows on its own clock. The cut mask is never un-cut, so snapshots and presence are unchanged, but "% mowed" can differ between players when one has Regrowth on.
- Known coarse-graining error: far from the camera, a re-cut stripe resets g for the whole 1.25 m cell, so regrowth edges are blurrier until the fine window arrives.
- Bot AI is not a bottleneck at 99 bots; the saving there is shown for the technique, and would matter with thousands.
