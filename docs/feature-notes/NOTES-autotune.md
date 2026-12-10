# Ten Million Blades v2: Auto-tune (idea #5, AlphaEvolve-style tuning)

File: `games/v2/ten-million-blades-autotune.html`, copied from `games/ten-million-blades.html` (the original is untouched).
Every change is tagged `[AUTOTUNE]` in the source, so `grep -n AUTOTUNE` lists all of them.

## What it does

An in-browser evolutionary optimizer. A genome of nine render settings is mutated and crossed, each candidate is timed on the player's own GPU, the fittest survive, and the winner is applied and saved to `localStorage` (`tmb.autotune.v1`). A saved profile loads automatically on the next visit. The "Auto-tune" button in the bottom rail opens the lab panel, which shows the generation, candidate, measured FPS, quality, fitness, a fitness-by-generation chart and the best genome live.

- Genome: `blades` (250K to 10M, 3M cap on touch), `seg` (blade segments 1 to 4), `near` and `far` (LOD switch distances), `midR` and `farR` (grid-side density ratio of LOD 1 and LOD 2), `chunk` (8, 16 or 32 m), `shader` (0 full, 1 lite on LOD 1 and 2, 2 lite everywhere), `pr` (pixel ratio).
- Evolution: 8 seeds (current settings, saved best, tier presets, randoms), then 10 generations of 4 survivors plus 6 children (uniform crossover, Gaussian mutation with shrinking sigma). The champion is re-timed every generation and its FPS averaged, so one lucky reading can't win.
- Timing: each candidate gets 3 warm-up frames, then 3 fixed camera shots with 1 settle frame and 5 timed frames each (median per shot, weighted 0.4, 0.4, 0.2). A timed frame ends with a 1 pixel `gl.readPixels`, which blocks until the GPU is done, so the number is GPU headroom and is not capped by vsync. Very fast GPUs render each timed frame up to 6 times. A candidate over 220 ms a frame is abandoned early.
- Fitness: `100 * quality * min(1, fps / (target * 1.15))^2`, plus a 3% bonus for headroom. Quality is an analytic model of the genome (weighted geometric mean, weights in `GENES`), not a perceptual image measure. Target FPS is selectable (30 to 120, default 60, 45 on touch).
- Safety: while a profile is active the old auto step-down is paused, but if real play runs under 20 FPS for about 8 s the game drops back to Auto quality.

## Edits outside the self-contained block

1. `<title>` and `claude:search` meta: new name and one sentence about the lab.
2. CSS: one block between `/* [AUTOTUNE] panel styles: begin */` and `end`.
3. HTML: `#evoBtn` added to `#rail`; `#evo` panel and `#evoBanner` after the rail; one extra `<li>` on the start card.
4. `const F, HALF, CH, NC` became `const F, HALF; let CH, NC` (chunk size is tunable).
5. `common` uniforms gained `uCH`. In `grassVS` the three baked `${CH}` constants now read `uCH`, and `#ifdef LITE` blocks skip two hashes, the wind and the dry-blade tint.
6. The section from `const geos` to the first `applyTier()` call was rewritten (marked begin/end):
   - `geoFor(lod, seg)` caches blade geometries per LOD slot and segment count.
   - `matsFull` and `matsLite` (the `#define LITE` variant); `mats[k]` points at whichever is active.
   - `RDEF`, `R` (the live render config) and `evoOn`. When `evoOn` is false, `applyTier()` rebuilds `R` from the tier with the original values, so default rendering is unchanged.
   - Chunk creation moved into `buildChunks()`, called by `applyTier()` when the chunk size changes.
   - `applyTier()` also sets the pixel ratio and shows `evo` in the quality select.
7. `updateChunks()`: LOD thresholds 24 and 60 became `R.near` and `R.far`; "No LOD" is ignored during a benchmark.
8. Quality select handler: handles the `evo` option and turns the profile off for any other choice.
9. `frame()`: `AT.camera()` replaces `updateCamera()` while tuning; `AT.afterRender(t0)` (or `AT.watch(rdt)`) runs right after `renderer.render`; the auto step-down condition gained `!evoOn && !AT.busy`.
10. The `AT` module sits just above `// ---------- main loop`, between the `[AUTOTUNE] ... begin` and `end` banners. It reads or writes only `R`, `evoOn`, `autoQ`, `pr`, `tier`, `TIERS`, `RDEF`, `applyTier()`, `camera`, `sky`, `scene`, `renderer`, `isTouch`, `clamp`, `$`. It is also exposed as `window.__tmbAutotune` for testing.

## Merge advice

- Any other v2 thread that changes grass density, LOD distances, chunk layout or the grass shader should read from `R` (or add its own gene to `GENES` with a quality weight) so the tuner keeps control of those knobs. New genes need `min`/`max` or `opts`, a `q` function, a weight (rebalance so weights sum to 1) and a `fmt`.
- If the multiscale or packing threads replace `applyTier()` or the chunk loop, keep the `evoOn`, `R`, `buildChunks()` contract or re-point `applyG()` in the AT block.
- Multiplayer, bots, mask, audio and camera code are untouched. Tuning is local only and nothing about it is sent to other players.

## Testing done

Headless Chrome with a software renderer (no real GPU here): the page loads with no script errors, a full 10-generation run completes on a phone-sized touch view, Stop mid-run works on a desktop-sized view, the profile saves and reloads, and switching between Evolved, Auto and fixed tiers works. Not tested on real GPU hardware, and online play was not exercised in this build.
