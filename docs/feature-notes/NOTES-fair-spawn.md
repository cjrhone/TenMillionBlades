# Fair-spawn module (v2 idea #1): merge notes

File: `/mnt/project-files/games/v2/ten-million-blades-fair-spawn.html`
Base: `/mnt/project-files/games/ten-million-blades.html` (untouched)
Artifact: https://claude.ai/artifact/BFafahh23iCnJ9RMcAGVyM (slug `53048bd9-b707-4e6c-9d5c-81f32464467c`, `room` capability declared)

## What it adds

256 pickups on the lawn: gold coins (score) and blue gems (6 s turbo, +60% forward speed). A panel under the title has a Fair / Naive toggle (also the `F` key), a minimap with an 8x8 heat grid (red = starved, violet = flooded), and a table comparing both methods for the current lawn.

- **Naive**: independent uniform points, coin-flip kind.
- **Fair**: an online discrepancy-balanced stream. Each pickup takes the best of 14 random candidates, scored by how crowded every nested region containing it already is (2x2, 4x4, 8x8, 16x16 boxes, plus row and column strips, plus a 4 m minimum spacing). Its kind comes from a self-balancing random walk (in the style of Alweiss, Liu and Sawhney): the coin flip is biased against whichever kind is ahead in the regions containing the point. It is inspired by discrepancy theory; it does not implement the 2026 Komlós result itself.
- **Metric**: worst error over all 18,496 grid-aligned rectangles of a 16x16 grid. Averages over 40 seeds: pickup count ±5.0 fair vs ±20.5 naive; coin/turbo mix ±10.7 fair vs ±27.8 naive. Per 8x8 square, fair gives 3 to 5 pickups, naive typically 0 to 10.

## Every change to the base file

All blocks are marked with `FAIR-SPAWN` comments. Search for that string.

1. `<title>` and `<meta name="claude:search">`: text only.
2. CSS: one block `/* ===== FAIR-SPAWN MODULE ... styles BEGIN/END */` inserted just before the existing `@media(max-width:700px)` rule. All selectors are under `#fs`.
3. HTML: one block `<!-- FAIR-SPAWN MODULE: UI BEGIN/END -->` (the `#fs` panel) inserted just before `<div id="joy">`.
4. `#brand`: added a small `v2 · fair spawn` span (drop or rename on merge).
5. Start card: one extra `<li>` about coins, gems and the `F` key.
6. JS module: `const FairSpawn = (() => { ... })();` inserted just before `// ---------- main loop ----------`. It must stay after the UI section and before the first `resetLawn()` call.
7. Hook 1 of 2: last line of `resetLawn()` is `FairSpawn.reset();`.
8. Hook 2 of 2: in `frame()`, `FairSpawn.update(dt);` sits after the `mowers` array is built and before `separate()`.

Nothing else was edited. Shaders, cut mask, bot AI, presence payload and snapshot code are identical to the base.

## What the module reads and writes

Reads host variables: `F, HALF, G, CELL, cut, epoch, player, bots, mowers, overview, scene, time, actx, soundOn, isTouch, $, clamp, THREE`.
Writes: `x`/`z` of the player and local bots while boosted (extra displacement, clamped later by `separate()`), a `fsBoost` field on local bot objects, and its own DOM under `#fs`. It adds two `InstancedMesh` objects (256 instances each) to `scene`, and its own `keydown` listener for `KeyF`.

Public surface: `FairSpawn.reset()`, `.update(dt)`, `.setMode('fair'|'naive')`, `.mode`, `.stats`, `.items`, `.genFair(seed)`, `.genNaive(seed)`, `.measure(points)`. Also exposed as `window.__fairSpawn` for debugging.

## Multiplayer

No netcode changes and no new presence fields. The layout is seeded from `epoch`, which is already synced, so all players get the same layout. A pickup counts as taken once the grass under it (its cell or a 4-neighbour) is cut, and the cut lawn is already shared, so late joiners lose the right pickups when the snapshot lands. Credit goes to the nearest local mower within about 2.4 m; remote mowers score on their own screen.

Known limit: the Fair / Naive mode is a local setting. Two players on different modes see different layouts. If the merge wants it shared, add one presence field (for example `fs: 0|1`) in `sendPresence()` and call `FairSpawn.setMode` in `updRemote()`.

## Merge cautions

- Idea #2 (multiscale) or #3 (packing): pickups are independent meshes, no conflict expected. If the lawn size `F` or grid `G` changes, the module adapts through those constants.
- Idea #4 (netcode): if presence encoding changes, nothing here depends on it.
- Anything that changes bot or player speed code: turbo is applied as extra displacement in `update()`, so it stacks rather than conflicts.
- The `#fs` panel sits at left 14 px, top 68 px (mobile: left 8, top 190, collapsed by default). Other modules adding panels should avoid that slot.
- Cost: layout generation about 30 ms once per lawn reset; per frame one pass over 256 items and a 4 Hz minimap redraw.

## Testing done

Headless Chrome (software GL) at 1280x800 and 390x780: no page errors, 99 bots collect pickups, mode toggle, overview, regrow and the phone layout all work. Not tested: real GPU frame rate, and two live players in one room.
