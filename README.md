# Ten Million Blades v2

A browser lawn-mowing game with a ten-million-blade lawn drawn on the GPU. You drive a ride-on mower, add up to 99 robot mowers, and mow the same lawn online with anyone who has the page open. Version 2 uses five ideas from recent mathematics as engine techniques. Each one can be switched on and off in the game, so you can compare it with the plain version.

> **Status: tested only on a software renderer.** Every feature was built and checked in headless Chrome running SwiftShader (a CPU renderer that manages about 1 to 3 FPS). Nothing has run on a real GPU yet, and online play has only been tried against a local mock of the room service. The frame-rate gains below are estimates, not measurements on a real GPU.

## The world

Each lawn is procedurally generated from the shared lawn epoch, so every player in a room gets the same one. Placement uses the same discrepancy-balanced stream as the pickups (`src/math/discrepancy.js`):

- **Trees:** 34 trunks, spread so that every region of the lawn gets its fair share, at least 11 m apart and clear of the spawn point. Trunks are solid, and bots steer around them. The cells under them are left out of the lawn total.
- **Grass levels:** 26 tall-grass patches across seven levels above normal grass. Each patch is a stepped mound: its peak level in the middle, dropping one level per ring toward the edge, so you meet easier grass before the hardest. The balancing walk splits the patches between *meadow* patches (peak level 1 to 3) and *thicket* patches (peak level 4 to 7). Blade height grows as `1 + 1.7L + 0.18L²`: about 0.7 m at level 1, 1.2 m at level 2, and roughly 5 m at level 7, as tall as the trees. Taller grass is darker and wider. The level field is a 64×64 texture that the blade shader reads, and the ground and minimap tint each level so you can see it from far away and in Overview.
- **Pickups:** 256 coins and gems, as before. They now stay clear of trees.

**Coins level your mower up.** Every 10 coins is an instant level-up, to a maximum of level 7. Each level adds 25% of the starting size (level 7 is 2.75× wide), so the mower cuts a wider strip (the CPU cut disc and the GPU stamp both scale), is drawn bigger and gets a camera that pulls back. **Bigger flattens smaller:** when a mower of a higher level touches one of a lower level, the smaller one is out. It restarts at the edge of the lawn as a beginner mower (level 0, no speed boosts) and keeps the grass it has already mowed. Each client decides this only for its own mowers. **Blue gems** add a permanent +4% speed for the rest of the run, up to +100%. **Tall grass is slow:** a mower driving into uncut grass taller than its level slows to `1 / (1 + 2.5d + 0.5d²)` of its normal speed (never below 0.08×), where d is how many levels too tall the grass is. That is 0.25× for one level and 0.125× for two. The check looks 1.25 mower-widths ahead, past the mower's own cut disc. Small bots prefer grass they can cut quickly. Coin counts are shared online (presence field `cz`), so every client sees other players' mowers at the right size and level.

**Feedback pop-ups** (`src/fx/popups.js`): each coin shows "+1 coin · N to upgrade", each gem shows "+1 SPEED", and a level-up sends a burst of up-arrows over the mower with "UPGRADE!". When grass slows your mower below 60% speed, a small bobbing down-arrow sits over it and "Too tall! Upgrade your mower" pops up (at most every 4 seconds).

## Closed shapes (`src/features/shapes.js`)

Mow a closed loop, then mow at least 75% of what's inside it, and the rest of the inside glows gold, cuts itself and bursts into confetti. You get the credit for every cell it cuts.

- **Math:** the discrete Jordan curve theorem. Each coverage cell remembers which mower cut it first. A few times a second the game floods in from the edge of a mower's trail box through every cell that mower did not cut (4-connected). Whatever the flood can't reach is sealed inside that mower's trail. Its own wall and trail tails (cells within one swath-width of the outside) don't count toward the 75%.
- **Rules that fall out of it:** another mower crossing your loop leaves a gap of their cells, so the flood leaks in and there is no shape. Any cell inside cut by another mower is an intrusion and blocks the shape. Your own finished shape inside a bigger loop counts as your mowing, so circling it works. The inside must be at least 80 cells (20 m²).
- **Your shapes in progress** (`src/features/shapeProgress.js`, only you see them): once a sealed shape of yours is at least 40 inside cells, soft fairy sparkles drift up from its outline and a counter in its middle shows how much of the inside you've mowed, with a tick at 75%. A shape with someone else's mowing inside shows *Blocked*. A ring on its own counts as 0%: the loop's wall (cells within half a swath of the outside) isn't inside.
- **Everyone plays:** bots complete shapes too. Completed shapes go out in lobby presence (`fl`, hole cells as row runs, kept 6 s) so other players' lawns match.
- **Cost:** one mower is checked every third frame at most (you every 0.35 s, bots every 1.2 s). A worst-case full-lawn check takes about 11 ms on the test machine's CPU.

## Fences, jumping and rounds

- **Fences** (`src/features/fences.js`): every finished shape gets a knee-high picket fence around its border, traced from the shape's cells (directed cell edges linked into loops, posts every ~1.5 m). If the same mower finishes a shape that touches or overlaps its fenced lawn, the lawns merge: the old fence dissolves and a new one rises around the whole lawn. All posts and rails of all fences are one InstancedMesh; each instance carries birth and death times, and the shader grows it out of the ground and dissolves it with a noise threshold and glowing edge.
- **Jump:** `Space`, or the round **Jump** button on touch screens. A jump lasts 0.75 s and peaks at about 1.2 m. Mowers don't cut in mid-air.
- **Jump feel:** the mower lifts nose-up, tips nose-down to land, its shadow stays on the ground and shrinks, and there's a hop sound, a landing thud and a dust puff. Buttons and menus give focus back after a click, so Space always jumps. The Jump button shows on PC too.
- **Mowing sounds** (`src/fx/sfx.js`): a bright hiss on fresh grass, a soft hush on mowed grass, and a deep, straining chew in grass taller than your mower can take. Silent in mid-air.
- **Crash:** the game nearly freezes for a quarter second, then eases back to full speed over about a second while the camera shakes. A fireball swells and cools, a shockwave ring crosses the grass, sparks, debris and smoke fly (`src/fx/boom.js`, pooled meshes and points), and a layered boom plays. The wreck holds the camera for 1.7 s before you respawn.
- **Hitting a fence:** crossing a fence line (any fence, yours included) below fence height explodes your mower. You restart at the lawn edge as a beginner (level 0, no speed). Your score and your fences stay. Bots jump fences by themselves.
- **More ways to explode** (all through one `explode(m, why)` in `src/features/fences.js`): a bigger mower driving into a smaller one blows the smaller one up; hitting a tree trunk faster than 1.2 m/s; and engine heat, which builds for every second you push into grass taller than your mower can take and cools at 0.6× when you're out. At 10 s the engine blows. The heat bar appears under the mower readout only while the engine is warm, the mower smokes past half heat, and a warning pops at 70%. Every explosion shakes the camera a little, more the closer it is. Yours also gets the slow-motion beat.
- **Bonus coins:** a finished shape pays 3 coins plus 1 per 120 cells of shape, up to 12.
- **Rounds** (`src/features/round.js`): 5 minutes, starting when you press Play game and again with every new lawn. When the clock runs out everyone stops, and whoever mowed the most grass wins. Each player's clock is their own.

## Mower tiers, music, overview

- **Tiers:** Starter, Sprinter (headlights), Turbo (exhaust stacks), Racer (rear wing), Blaze (glowing side strips), Storm (roll bar), Golden (gold hubs), Legend (a glowing ring in your colour). Parts are instanced like the rest of the mower (`P_TIER` in `src/mowers/models.js`) and show for remote players' mowers too. A bar under the mower readout fills toward the next upgrade.
- **Music** (`src/fx/music.js`): an original 8-bar loop synthesized live, with its own Music on/off button (needs Sound on, remembered in localStorage `tmb.music`).
- **Overview:** the camera holds still (drag to turn it). When Multiscale is on, no blades are drawn up there and the multiscale ground field shows the whole lawn. Auto quality doesn't step down while in overview.

## How to win

Every mower gets credit for each patch of lawn it cuts first, and taller grass is worth more: each cell counts as 1 + its grass level. That includes you, your bots, other players and their bots. When the whole lawn is mowed (99.5% of the 0.5 m coverage cells), the mower that cut the most grass wins. A podium shows the top five, plus your place if you're not in it. The **Most grass wins** panel shows the leaders and your rank while you play. In online games, each player's client counts its own mowers and shares those totals in its lobby presence (`sc`). With Regrowth on, cut grass grows back and can be mowed again for more credit, so the lawn takes longer to finish.

## Online on the public site (built, not deployed yet)

The normal build (`npm run build`) plays online through a match server on Cloudflare: no lobby, you drop into a running match, each match has about 25 bots that thin out as people join, and bots are handed to another player when their driver leaves. Details and the message format are in `docs/ONLINE.md`; the game-side adapter is `src/net/online.js`. The one-file artifact build keeps using the Claude room.

```bash
npm install && npm run build
npx wrangler dev                 # the game and its match server on http://localhost:8787 (nothing is deployed)
npx wrangler dev --ip 0.0.0.0    # same, reachable from a phone on the same Wi-Fi at http://<this computer's address>:8787
npm run test:net -- --all        # network stress tests (tools/netsim/README.md)
node tools/netsim/browser.mjs    # the real game in three headless tabs against wrangler dev
```

Open the page in two or more tabs and press Play in each. `?solo` forces an offline game.

## Run it

```bash
npm install
npm run dev            # local dev server
npm run build          # static site in dist/
npm run build:single   # one self-contained HTML file in dist-single/ (this is what the artifact publishes)
```

The game needs WebGL 2. Multiplayer uses the Claude artifact `room` capability. Run anywhere else, the game plays solo.

## Controls

| Input | Action |
|---|---|
| `W A S D` / arrows, `Shift` | Drive, turbo (joystick on touch screens) |
| Drag, scroll, `V` | Look around, zoom, overview |
| `F` | Fair or Naive pickup spawning |
| `G` | Net graph overlay |
| `` ` `` or **Debug** button | Debug mode: engine stats, Fair spawn map, quality, LOD, layout, A/B test, Net graph, Sim, Regrowth, Auto-tune (off by default, remembered in localStorage `tmb.debug`) |
| Bottom bar | Bots, Fill to 100, Regrow lawn, quality, No LOD, **Packed layout**, **A/B test**, **Net graph**, **Sim** (Multiscale / Uniform / Off), **Regrowth**, Sound, **Auto-tune** |

## The five features

### 1. Fair spawn: discrepancy-balanced pickups
`src/features/fairSpawn.js`

256 pickups are scattered on the lawn: gold coins for score and blue gems for 6 s of turbo. If you drop points uniformly at random, some regions get far too many and others get none. That is the "discrepancy" of a point set.

- **Math:** discrepancy theory asks how evenly points (or ±1 colours) can be spread so that every region in a family has close to its fair share. Komlós-type results bound how small that error can be, and the online balancing work of Alweiss, Liu and Sawhney shows that a *self-balancing random walk* keeps the error polylogarithmic as points arrive one at a time, where independent coin flips drift like √n.
- **Here:** every pickup is the best of 14 random candidates, scored by how crowded each nested region around it already is (2×2 to 16×16 boxes plus row and column strips). Its kind (coin or gem) is a coin flip biased against whichever kind is ahead nearby, which is the self-balancing walk. This is *inspired by* those results. It does not implement the 2026 Komlós work.
- **Result** (worst error over all 18,496 grid-aligned rectangles, averaged over 40 seeds): pickup count ±5.0 fair vs ±20.5 naive, and coin/gem mix ±10.7 fair vs ±27.8 naive.
- **Netcode:** nothing extra is sent. The layout is seeded from the shared lawn epoch, and a pickup counts as taken once the grass under it is cut. Fair or Naive is a local setting.

### 2. Multiscale simulation: renormalization for grass
`src/sim/multiscale.js`

Each blade now has state: a bend vector, a regrowth clock and an agitation value. These live in two textures.

- **Math:** renormalization and multigrid methods simulate a system at a coarse scale and add fine detail only where it matters. *Restriction* averages fine cells into coarse ones, and *prolongation* starts fine cells from the coarse value. The dynamics are linear, so block averaging commutes with the update, and the only thing lost far away is zero-mean per-blade flutter.
- **Here:** a fine grid (1024², or 512² on touch devices) is stepped only in a 52 m window ahead of the camera. A coarse grid (128² cells of 1.25 m) covers the whole lawn every frame. A 6 m band blends the two. Past 70 to 95 m, blades fade into a ground shader that draws the block-averaged blade colour. Bots also think less often when far away: full rate within 45 m, every 4th frame to 90 m, every 8th frame beyond that, and dead reckoning in between.
- **Result (headless):** about 8.3× fewer grass cells simulated in chase view and 65× fewer in overview. **Sim: Uniform** is the brute-force comparison, and **Off** turns the feature off.
- **Regrowth** (off by default): cut grass grows back over about 90 s, and bots mow it again. This is local only, so "% mowed" can differ between players.
- Needs `EXT_color_buffer_float` or `EXT_color_buffer_half_float`. Without either one, the simulation switches itself off.

### 3. Packing: hexagonal blade lattice
`src/grass/packing.js`, `src/grass/packingUi.js`, grass vertex shader in `src/grass/grass.js`

- **Math:** sphere-packing results (and the 2D fact that the hexagonal lattice is the densest circle packing) say how to cover space with the least overlap. A jittered square grid wastes blades where they overlap, and a hex lattice spreads the same coverage more evenly.
- **Here:** with **Packed layout** on, blades sit on a jittered hex lattice computed from `gl_InstanceID`, with no per-blade buffers. The game does not *assume* a saving. It *measures* one: it renders a patch of grass top-down into an offscreen target, counts covered pixels for the classic layout, then bisects for the smallest hex blade count that covers at least as much ground.
- **Result (headless):** 10% fewer blades at the 10M tier for the same coverage, shrinking to 0% at 500K, where sparse blades rarely overlap anyway. The **A/B test** button times both layouts on your machine.

### 4. Distance-graph netcode
`src/net/transport.js`, `src/net/pairGraph.js`

- **Math:** the unit-distance problem (Erdős) asks how many pairs among n points can be exactly one unit apart. The packing argument behind it also bounds how many points fit within range of any one point, so the number of *close* pairs among non-overlapping mowers grows linearly with n, not quadratically. That is the inspiration. The code relies on the simple packing bound, not on the unit-distance theorem itself.
- **Local simulation:** every 100 ms the mowers go into a spatial hash with 8 m cells, and only neighbouring cells are compared. Pairs under 8 m become graph edges, and pairs under 4 m become the contact list that collision walks. With 99 bots that is about 200 pair checks per frame instead of 4,950. Bots also use the graph to avoid one another, to yield to people, and to pick targets away from crowds.
- **Sync:** the lawn is split into 4×4 sectors, and each sector is its own room. The lobby carries everyone at 1.5 Hz. You publish your mowers at 10 Hz to people within 8 m and at 5 Hz to people within 20 m, capped at 24 sector messages a second. If named rooms are unavailable, the game falls back to lobby-only updates whose rate also scales with distance.
- **Protocol v2 is not compatible with v1.** Lobby presence carries `v: 2` and an `sr` flag.
- **Net graph** (`G`) draws the pair graph, sync links and sectors, and shows messages and bytes per second next to what broadcast-to-all (v1) would cost. **Add test player** creates local stand-ins that feed the real receive path, so you can see the netcode working when you play alone.

### 5. Auto-tune: evolutionary GPU tuning
`src/features/autotune.js`

- **Math/AI:** AlphaEvolve-style search, an evolutionary loop that mutates and recombines candidates, scores each one on a real measurement and keeps the fittest.
- **Genome (10 genes):** blade count, blade segments, near and far LOD distances, mid and far density, chunk size, shader variant (full or lite), **blade layout (classic or hex packed)** and render scale.
- **Measurement:** each candidate flies three fixed camera shots. A 1-pixel `readPixels` at the end of each timed frame blocks until the GPU finishes, so the number is real GPU headroom and is not capped by vsync.
- **Runs by itself:** on the first visit (no saved profile in this browser), a loading screen covers the camera fly-through while a 5-generation run times candidates, and its progress bar follows the generations. **Skip tuning** ends the run early and keeps the best genome found so far. Later visits load the saved profile, and **Auto-tune → Evolve again** runs another 5 generations.
- **Fitness:** `100 × quality × min(1, fps / (target × 1.15))²`, plus a small bonus for headroom. Quality comes from a weighted model of the settings, not from comparing images. The best genome is applied and saved in `localStorage` (`tmb.autotune.v1`), and it loads on your next visit.

## How the merge fits together

These features were built separately, each on its own copy of v1. The places where they meet:

| Conflict | Resolution |
|---|---|
| Packing and auto-tune both rewrote the grass vertex shader and `applyTier()` | One shader. Packing's `vec2 uG` spacing is computed from auto-tune's live chunk size `uCH`, and auto-tune's `LITE` variant still drops two hashes and the wind. One `applyTier()`: auto-tune's render config `R` decides the classic-equivalent density, LOD and chunk size, then packing turns that density into hex instance counts. |
| **Auto-tune had to know about the packing toggle** | The layout is a gene (`pack`). Both layouts are measured to give equal ground coverage, so the gene carries no quality weight and the tuner keeps whichever one times faster. An evolved profile restores its own layout. Toggling Packed layout while a profile is active overrides that gene. The checkbox and A/B test are locked during tuning, and tuning will not start during an A/B test. The coverage cache is keyed by blade density *and* chunk size, because both are now continuous. |
| **Auto-tune and multiscale LOD** | Under Multiscale, chunks past 95 m are culled, so the tuner's quality model no longer rewards a mid-detail range beyond that point. The Sim select is locked while tuning, so every candidate is timed under the same simulation. No LOD is ignored during tuning in both the LOD picker and the multiscale far fade. |
| **Multiscale bot throttling and netcode** | Far bots think less often, but with netcode other players also watch your bots. A bot runs full AI if it is near *any* remote human (not only your camera), or if it has two or more neighbours in the pair graph, where avoidance matters. Netcode's avoidance fields are refreshed by the 10 Hz pair graph whichever rate a bot thinks at. |
| Netcode replaced remote-mower smoothing, and multiscale wrapped the bot update | Netcode's constant-speed remote interpolation stays (`stepRemote`). Multiscale's `MS.bots()` wraps the per-bot update. |
| Name clash: packing's measurement size and multiscale were both `MS` | Packing's constant is now `MEAS`. |
| Multiscale sets per-LOD uniforms on `mats` | It now sets them on both the full and lite material sets, because auto-tune swaps between them. |
| The packing coverage measurement uses the real blade shader | Its material includes the multiscale uniforms with the simulation set to off, and re-centres on the current chunk size. |
| Panels overlapped | The stats and net graph panels share a right-hand column. On phones the stats panel shows FPS to Mowed, and you tap it for the other rows. The net graph starts hidden; press `G` to show it. |
| Auto quality step-down | Paused while a profile is active, during tuning, during the A/B test and in Sim: Uniform. |

Merge-related edits are marked `[MERGE]` in the source. Each feature's own edits keep their original tags (`FAIR-SPAWN`, `PACKING v2`, `[NETCODE v2]`, `[AUTOTUNE]`, `MS-HOOK`). The original per-feature notes are in [`docs/feature-notes/`](docs/feature-notes).

## Code layout

```
index.html               markup for the HUD, panels and start card
src/main.js              runs each module's setup in order
src/state.js             values that more than one module reassigns (tier, R, packed, mowers, ...)
src/style.css
src/core/                config constants, renderer/scene/camera
src/sim/                 cut mask (GPU), CPU coverage grid, multiscale simulation
src/grass/               blade shader, LOD chunks and applyTier(), hex packing and its UI
src/world/scenery.js     ground, meadow, hedges, trees, sky
src/mowers/              mower models, player and bot AI, per-frame cutting and drawing
src/net/                 room transport (sectors, lobby, fallback) and the distance pair graph
src/fx/                  clippings, engine audio
src/game/                camera, main frame loop
src/ui/controls.js       bottom bar, joystick, start card
src/features/            fair spawn, auto-tune
```

Each module exports its functions plus an `init()` that holds its top-level setup. `main.js` calls the `init`s in the order of the original single file, because grass setup must run after the cut mask and multiscale textures exist, and so on. Some modules have `init2()` where their setup was split around another module.

## Phones

At widths up to 700 px, or heights up to 500 px (a phone held sideways), the bottom bar shows only Bots, Fill, Overview and **More**. More opens the other controls. The stats panel shows FPS and Mowed, and you tap it to see the other rows. The leaderboard stays visible, the fair-spawn panel starts collapsed, the joystick rests at the bottom middle but jumps to wherever your thumb lands: touch and drag anywhere on the lawn to steer from that spot, and it slides back when you let go. A second finger still turns the camera. and the Auto-tune lab opens as a bottom sheet.

## Known limits

- **No real-GPU testing yet.** Every performance number comes from a software renderer.
- **Netcode** has only been run against a BroadcastChannel mock of the room service, never with real people. With two or three players it can send *more* messages than v1, though fewer bytes.
- **Multiscale regrowth** is local to each player.
- **Fair or Naive** mode is local, so two players on different modes see different pickup layouts.
- The auto-tune quality model is an analytic guess, not a perceptual image metric.
