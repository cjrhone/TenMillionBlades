# Ten Million Blades v2: packing-based instancing (idea #3)

File: `games/v2/ten-million-blades-packing.html`, copied from `games/ten-million-blades.html` and edited.
Artifact: https://claude.ai/artifact/2TWfH9qTqKqHs1kWuGwoXK (slug `0bccc15a-943c-4919-9da2-c2dccda05cf6`, `room` declared like the original).

Every code change is marked with a `PACKING v2` comment. Search for that string to find them all.

## What it does

- **Classic layout (unchanged):** one blade per cell of a square grid, jittered by 0.1 to 0.9 of a cell.
- **Packed layout (new, on by default):** blades sit on a hexagonal lattice, the densest circle packing in the plane. Odd rows shift half a step, rows are sqrt(3)/2 of a step apart, jitter is 0.3 of a step, and each blade's root is moved back so its leaning footprint is centred on its lattice site. Still computed from `gl_InstanceID` in the vertex shader, with no per-blade buffers.
- **Measured saving:** at start and on each quality change, the page draws a patch of uncut grass straight down into an offscreen target with the real blade shader, counts covered pixels for the classic layout, then bisects for the smallest hex blade count that covers at least as much ground. Blade width is held at the classic value so the saving comes only from placement. The packed layout then draws that smaller count.

Measured in headless Chrome (software GL), top-down coverage:

| Quality tier | Classic blades | Hex blades for equal coverage | Saving |
|---|---|---|---|
| 10M | 10.05M | 9.07M | 10% |
| 5M | 5.02M | about 4.63M | 8% |
| 2.5M | 2.53M | about 2.42M | 4% |
| 1M | 1.00M | about 0.99M | 1% |
| 500K | 504K | same | 0% |

The saving shrinks at low density because sparse blades rarely overlap in either layout, so there is no wasted overlap to recover. FPS could not be measured meaningfully in the test environment (software rendering, about 1 FPS); vertex work scales with blade count, so expect up to about 10% less grass vertex load at 10M.

## Exact changes

1. `<title>` and `claude:search` meta: mention packing.
2. CSS: one rule `#stats .sep`.
3. HTML: three stat rows (`sLay`, `sEq`, `sAB`) after the meter; `#pack` checkbox and `#ab` button in the rail before `#snd`; one `<li>` on the start card.
4. JS constants: `PACK_JIT = 0.3`, `PACK_CTR = 0.3` after `TIERS`.
5. Grass vertex shader: uniform `uGrid` (float) replaced by `uG` (vec2, blades per chunk along x and z); new uniforms `uPack`, `uJit`, `uCtr`. `sp` is now a vec2. The single `wp = ...` line became the marked block that mixes classic and packed positions. Nothing after `wp` changed.
6. Grass materials: uniforms `uG`, `uPack`, `uJit`, `uCtr` instead of `uGrid`.
7. `applyTier()` rewritten inside the marked block, with new helpers `hexGrid`, `bladeWidth`, `measInit`, `coverage`, `packScale`, and state `packed`, `packInfo`, `classicTotal`. With `packed = false` it produces the same instance counts, widths and positions as the original. `window.__pack` is a debug hook.
8. UI block after the `#ultra` listener: `setPacked`, `showAB`, `abTick`, and the `#pack` / `#ab` listeners. The A/B test runs classic then packed for 3 seconds each (after a 0.8 second settle) and restores the previous layout.
9. Main loop: one line in the 0.5 second stats tick records FPS for the active layout; `abTick(rdt)` is called before auto quality; auto quality is paused while the A/B test runs (`&& !ab`).

## Merge notes

- Anything else that touches the grass vertex shader (multiscale / LOD work especially) must use `uG` (vec2) and vec2 `sp` instead of `uGrid` / float `sp`. If another branch changes how `wp` is derived, keep the `uvC` / `uvP` mix and apply their change after it.
- If another branch changes blade width, lean, or height, the measurement adapts automatically because it renders with the same `grassVS`. `PACK_CTR` assumes the lean formula `vec2(r2-0.5, r3-0.5)*0.7` and height `mix(0.17, 0.34, r3*r3)`; update that one line if those change.
- If another branch rewrites `applyTier()`, keep its tier logic and re-apply: `dims` from `hexGrid`, `uG` / `uPack` uniform updates, and the `sLay` / `sEq` text.
- No netcode, mask, bot, or coverage-grid changes. The layout is a local visual choice, so players can use different layouts on the same lawn.
- The measurement costs about nine offscreen renders plus a `readPixels` per tier the first time that tier is used (cached after). It falls back to "not measured" and no saving if the read fails.
- The default is packed on, so "Blades in lawn" reads 9,072,000 at the 10M tier. Set `let packed = true` to `false` if the merged v2 should open on the classic layout.
