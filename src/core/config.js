// src/core/config.js (generated split of the merged build; edit freely)
import { St } from '../state.js';

export let $, F, HALF, isTouch, TIERS, PACK_JIT, PACK_CTR;



// top-level setup
export function init() {
window.__mowOk = true;
$ = id => document.getElementById(id);
F = 160; HALF = 80;
 St.CH = 16; St.NC = 10; // [AUTOTUNE] chunk size and count are tunable (were const)
isTouch = matchMedia('(pointer:coarse)').matches;
TIERS = [10e6, 5e6, 2.5e6, 1e6, 5e5];
PACK_JIT = 0.3; PACK_CTR = 0.3; // PACKING v2: jitter (in lattice steps) and footprint-centring strength for the hex layout
St.tier = isTouch ? 3 : 0; St.autoQ = true; St.ultra = false;
}
