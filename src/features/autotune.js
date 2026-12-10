// src/features/autotune.js (generated split of the merged build; edit freely)
import { St } from '../state.js';
import { $, TIERS, isTouch } from '../core/config.js';
import { camera, renderer, scene } from '../core/renderer.js';
import { RDEF, applyTier } from '../grass/grass.js';
import { ab } from '../grass/packingUi.js';
import { clamp } from '../mowers/agents.js';
import { MS } from '../sim/multiscale.js';
import { sky } from '../world/scenery.js';

export let AT;



// top-level setup
export function init() {
// ===== FAIR-SPAWN MODULE — END =======================================================
// =====================================================================================
// ====================== [AUTOTUNE] evolutionary GPU auto-tuner: begin ======================
// AlphaEvolve-style loop, in the browser: a genome of render settings is mutated and crossed,
// every candidate is timed on this machine's GPU on three fixed camera shots, the fittest
// survive, and the winner is applied and saved to localStorage.
// Touches the rest of the game only through: R, evoOn, autoQ, ultra, pr, applyTier(), camera, sky, renderer.
AT = (() => {
  const gl = renderer.getContext();
  const KEY = 'tmb.autotune.v1';
  const PRMAX = Math.min(devicePixelRatio || 1, isTouch ? 1.5 : 1.75), PRMIN = Math.min(.75, PRMAX);
  const BMAX = isTouch ? 3e6 : 10e6, BMIN = 2.5e5;
  const lin = (v, a, b) => b > a ? clamp((v - a) / (b - a), 0, 1) : 1;
  // w: weight of the gene in the visual-quality model (weights sum to 1). q: its 0..1 quality.
  const GENES = [
    { k: 'blades', name: 'Blades', min: BMIN, max: BMAX, log: true, w: .30, q: v => .3 + .7 * clamp(Math.log(v / BMIN) / Math.log(1e7 / BMIN), 0, 1), fmt: v => (v / 1e6).toFixed(2) + 'M' },
    { k: 'seg', name: 'Blade segments', min: 1, max: 4, int: true, w: .12, q: v => [0, .55, .82, .96, 1][v], fmt: v => String(v) },
    { k: 'near', name: 'Full-detail range', min: 8, max: 48, w: .14, q: v => .4 + .6 * lin(v, 8, 48), fmt: v => v.toFixed(0) + ' m' },
    // [MERGE] multiscale culls blades past MS.farCull, so range beyond it earns no quality there
    { k: 'far', name: 'Mid-detail range', min: 30, max: 140, w: .10, q: v => .5 + .5 * lin(Math.min(v, MS.farCull()), 30, 140), fmt: v => v.toFixed(0) + ' m' },
    { k: 'midR', name: 'Mid-range density', min: .3, max: 1, w: .08, q: v => .5 + .5 * lin(v, .3, 1), fmt: v => Math.round(v * v * 100) + '%' },
    { k: 'farR', name: 'Far-range density', min: .12, max: .5, w: .06, q: v => .6 + .4 * lin(v, .12, .5), fmt: v => Math.round(v * v * 100) + '%' },
    { k: 'chunk', name: 'Chunk size', opts: [8, 16, 32], w: 0, q: () => 1, fmt: v => v + ' m' },
    { k: 'shader', name: 'Shader variant', opts: [0, 1, 2], w: .10, q: v => [1, .93, .72][v], fmt: v => ['Full wind', 'Lite far', 'Lite all'][v] },
    // [MERGE] packing-aware: the layout is a gene. Both layouts are measured to give equal ground coverage,
    // so it carries no quality weight; the tuner keeps whichever one times faster on this GPU.
    { k: 'pack', name: 'Blade layout', opts: [0, 1], w: 0, q: () => 1, fmt: v => v ? 'Hex packed' : 'Classic grid' },
    { k: 'pr', name: 'Render scale', min: PRMIN, max: PRMAX, w: .10, q: v => v / PRMAX, fmt: v => v.toFixed(2) + 'x' }
  ];
  const MU = 4, LAMBDA = 6, WARM = 3, PER = 6; let MAXGEN = 10; // [AUTO-RUN] 6 generations for the automatic first run, 10 when started by hand
  // PER frames per shot: 1 settle + 5 timed
  // camera shots: [eye xyz, look-at xyz, weight]
  const SHOTS = [[0, 4.6, -74, 0, .9, -40, .4], [-76, 3.2, -76, 0, .9, 0, .4], [85, 110, 85, 0, 0, 0, .2]];
  const px = new Uint8Array(4);
  const A = { busy: false, best: null };
  let gen = 0, pop = [], queue = [], cur = null, step = 0, samples = [[], [], []], reps = 1, calibrated = false;
  let dots = [], bestLine = [], genEvals = 0, genSize = 0, target = isTouch ? 45 : 60, prev = null, stopAsked = false, saved = false;
  let wT = 0, wN = 0, wBad = 0;

  // ----- genome helpers -----
  const gauss = () => { let u = 0; for (let i = 0; i < 4; i++) u += Math.random(); return (u - 2) * 1.73; };
  function repair(g) {
    for (const G of GENES) {
      let v = g[G.k];
      if (G.opts) { if (!G.opts.includes(v)) v = G.opts[(G.opts.length / 2) | 0]; }
      else { if (typeof v !== 'number' || !isFinite(v)) v = (G.min + G.max) / 2; v = clamp(v, G.min, G.max); if (G.int) v = Math.round(v); }
      g[G.k] = v;
    }
    if (g.far < g.near + 6) g.far = Math.min(140, g.near + 6);
    return g;
  }
  const baseline = () => repair(Object.assign({ blades: TIERS[St.tier], pr: St.pr, pack: St.packed ? 1 : 0 }, RDEF));
  function randomG() {
    const g = {};
    for (const G of GENES) g[G.k] = G.opts ? G.opts[(Math.random() * G.opts.length) | 0] : G.log ? G.min * Math.pow(G.max / G.min, Math.random()) : G.min + Math.random() * (G.max - G.min);
    return repair(g);
  }
  function mutate(g, sigma) {
    const c = Object.assign({}, g); let changed = false;
    while (!changed) for (const G of GENES) {
      if (Math.random() > .35) continue;
      changed = true;
      if (G.opts) { const o = G.opts.filter(x => x !== c[G.k]); c[G.k] = o[(Math.random() * o.length) | 0]; }
      else if (G.int) c[G.k] += Math.random() < .5 ? -1 : 1;
      else if (G.log) c[G.k] *= Math.pow(G.max / G.min, gauss() * sigma);
      else c[G.k] += gauss() * sigma * (G.max - G.min);
    }
    return repair(c);
  }
  function cross(a, b) { const c = {}; for (const G of GENES) c[G.k] = (Math.random() < .5 ? a : b)[G.k]; return repair(c); }
  function quality(g) { let q = 1; for (const G of GENES) if (G.w) q *= Math.pow(G.q(g[G.k]), G.w); return q; }
  // fitness = quality (0..100) x a frame-rate factor that is 1 at or above target (with 15% headroom
  // for game logic the benchmark doesn't time) and falls off quadratically below it.
  function fitness(q, fps) { const r = fps / (target * 1.15); return 100 * q * Math.pow(Math.min(1, r), 2) * (1 + .03 * clamp(r - 1, 0, 1)); }
  const ind = g => ({ g, fit: 0, fps: 0, q: quality(g), n: 0 });
  const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 1000; };

  // ----- applying genomes -----
  function applyG(g) { St.evoOn = true; St.R = Object.assign({}, g); applyTier(); }
  function ensureOption() {
    if (!$('q').querySelector('option[value=evo]')) { const o = document.createElement('option'); o.value = 'evo'; o.textContent = 'Evolved profile'; $('q').appendChild(o); }
  }
  A.useBest = () => { if (!A.best) return; ensureOption(); St.autoQ = false; applyG(A.best.g); A.refresh(); };
  function useDefaults() { St.evoOn = false; St.autoQ = true; applyTier(); A.refresh(); }

  // ----- the run -----
  function start(auto) {
    if (A.busy || ab) return;
    MAXGEN = 5; A.auto = auto === true; // [AUTO-RUN] 5 generations (was 10)
    if (A.auto) { $('loader').hidden = false; $('start').style.visibility = 'hidden'; } // [LOADER] hide the camera fly-through // [MERGE] never tune while the packing A/B test is running
    target = +$('evoTarget').value || 60;
    prev = { evoOn: St.evoOn, autoQ: St.autoQ, R: Object.assign({}, St.R) };
    ensureOption();
    gen = 0; pop = []; dots = []; bestLine = []; stopAsked = false; calibrated = false; reps = 1; saved = false;
    const seeds = [baseline()];
    if (A.best) seeds.push(Object.assign({}, A.best.g));
    for (const b of [5e6, 2.5e6, 1e6]) if (b <= BMAX && b !== seeds[0].blades) seeds.push(repair(Object.assign({}, seeds[0], { blades: b })));
    while (seeds.length < MU + LAMBDA - 2) seeds.push(randomG());
    queue = seeds.map(ind); genSize = queue.length; genEvals = 0;
    A.busy = true; $('evoBanner').style.display = 'block';
    msg('Evolving. The camera flies three fixed shots per candidate so every genome is timed on the same view.');
    next(); A.refresh();
  }
  function next() {
    if (stopAsked) return finish();
    if (!queue.length) return endGeneration();
    cur = queue.shift(); step = 0; samples = [[], [], []]; tuneNote(); // [AUTO-RUN]
    applyG(cur.g);
  }
  A.camera = () => {
    const s = SHOTS[step < WARM ? 0 : Math.min(2, ((step - WARM) / PER) | 0)];
    camera.position.set(s[0], s[1], s[2]); camera.lookAt(s[3], s[4], s[5]); camera.updateMatrixWorld(); sky.position.copy(camera.position);
  };
  // Called right after the frame's render. readPixels blocks until the GPU has finished the
  // frame, so the elapsed time is real GPU cost and is not capped by the display's refresh rate.
  A.afterRender = t0 => {
    if (!cur) return;
    const timed = step >= WARM && (step - WARM) % PER !== 0;
    if (timed) for (let i = 1; i < reps; i++) renderer.render(scene, camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let abort = false;
    if (timed) { const ms = (performance.now() - t0) / reps; samples[((step - WARM) / PER) | 0].push(ms); abort = ms > 220; }
    step++;
    if (abort || step >= WARM + PER * 3) finishCandidate(abort);
  };
  function finishCandidate(aborted) {
    let ms = 0;
    if (aborted) ms = 400; else SHOTS.forEach((s, i) => ms += s[6] * median(samples[i]));
    ms = Math.max(ms, .05);
    if (!calibrated) { // very fast GPUs: render each timed frame several times so the timer can resolve it
      calibrated = true;
      if (ms < 6) { reps = clamp(Math.ceil(10 / ms), 2, 6); queue.unshift(cur); cur = null; return next(); }
    }
    const fps = 1000 / ms;
    cur.fps = (cur.fps * cur.n + fps) / (cur.n + 1); cur.n++;
    cur.fit = fitness(cur.q, cur.fps);
    if (!pop.includes(cur)) pop.push(cur);
    dots.push({ x: gen + (genEvals + .5) / genSize, y: cur.fit }); genEvals++; tuneNote();
    pop.sort((a, b) => b.fit - a.fit); A.best = pop[0];
    $('evoFps').textContent = cur.fps >= 100 ? Math.round(cur.fps) : cur.fps.toFixed(1);
    $('evoQ').textContent = Math.round(cur.q * 100) + '%'; $('evoFit').textContent = cur.fit.toFixed(1);
    next(); A.refresh();
  }
  function endGeneration() {
    pop.length = Math.min(pop.length, MU);
    bestLine.push(pop[0].fit);
    gen++;
    if (gen >= MAXGEN) return finish();
    const sigma = .24 * (1 - .6 * gen / MAXGEN);
    const pick = () => { const a = pop[(Math.random() * pop.length) | 0], b = pop[(Math.random() * pop.length) | 0]; return a.fit > b.fit ? a : b; };
    queue = [pop[0]]; // re-time the champion each generation so one lucky measurement can't win
    for (let i = 0; i < LAMBDA; i++) queue.push(ind(mutate(Math.random() < .6 ? cross(pick().g, pick().g) : pick().g, sigma)));
    genSize = queue.length; genEvals = 0;
    next();
  }
  function finish() {
    A.busy = false; cur = null; queue = []; $('evoBanner').style.display = 'none';
    if (A.auto) { $('loader').hidden = true; $('start').style.visibility = ''; } // [LOADER]
    if (!pop.length) { // stopped before anything was measured: put things back
      St.evoOn = prev.evoOn; St.autoQ = prev.autoQ; St.R = prev.R; A.best = A.best || null; applyTier();
      msg('Stopped before any candidate finished. Nothing changed.'); return A.refresh();
    }
    pop.sort((a, b) => b.fit - a.fit); A.best = pop[0];
    if (bestLine.length < gen + 1 && stopAsked) bestLine.push(pop[0].fit);
    A.useBest(); saved = save();
    const b = A.best;
    msg(`${stopAsked ? 'Stopped' : 'Done'} after ${gen} generation${gen === 1 ? '' : 's'}. The best genome scored ${b.fit.toFixed(1)}: about ${Math.round(b.fps)} FPS of GPU headroom at ${Math.round(b.q * 100)}% quality. It is now active${saved ? ' and saved in this browser, so it loads next time' : ''}.`);
    A.refresh();
  }
  // If a profile turns out too slow in real play (lots of bots, another tab), hand back to auto quality.
  A.watch = rdt => {
    if (!St.evoOn) { wT = wN = wBad = 0; return; }
    wT += rdt; wN++;
    if (wT > 4) { wBad = wN / wT < 20 ? wBad + 1 : 0; wT = wN = 0;
      if (wBad >= 2) { wBad = 0; useDefaults(); msg('The evolved profile ran under 20 FPS in play, so quality went back to automatic. Evolve again to re-tune.'); } }
  };

  // ----- storage -----
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ v: 1, g: A.best.g, fit: A.best.fit, fps: A.best.fps, target, at: Date.now() })); return true; } catch (e) { return false; }
  }
  function load() {
    try {
      const o = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!o || o.v !== 1 || !o.g || typeof o.g !== 'object') return false;
      const g = repair(Object.assign({}, o.g)), b = ind(g);
      b.fps = +o.fps || 0; b.fit = +o.fit || 0; b.n = 1; A.best = b; saved = true;
      if ([30, 45, 60, 90, 120].includes(o.target)) target = o.target;
      return true;
    } catch (e) { return false; }
  }
  function forget() { try { localStorage.removeItem(KEY); } catch (e) { } saved = false; msg('Saved profile removed from this browser.'); A.refresh(); }

  // ----- panel -----
  const msg = t => { $('evoMsg').textContent = t; };
  function drawChart() {
    const cv = $('evoChart'), w = cv.clientWidth, h = cv.clientHeight; if (!w) return;
    const d = Math.min(devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
    const c = cv.getContext('2d'); c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, w, h);
    const L = 26, B = 16, T = 6, Rt = 6, X = x => L + (w - L - Rt) * x / MAXGEN, Y = y => T + (h - T - B) * (1 - clamp(y, 0, 100) / 100);
    c.font = '10px Rubik, sans-serif'; c.fillStyle = '#b9cdb0'; c.strokeStyle = 'rgba(255,255,255,.12)'; c.lineWidth = 1;
    for (const y of [0, 50, 100]) { c.beginPath(); c.moveTo(L, Y(y)); c.lineTo(w - Rt, Y(y)); c.stroke(); c.textAlign = 'right'; c.fillText(String(y), L - 4, Y(y) + 3); }
    c.textAlign = 'center'; for (let g = 0; g <= MAXGEN; g += 2) c.fillText(String(g), X(g), h - 4);
    c.fillStyle = 'rgba(255,255,255,.55)'; for (const p of dots) { c.beginPath(); c.arc(X(p.x), Y(p.y), 1.8, 0, 7); c.fill(); }
    if (bestLine.length) {
      c.strokeStyle = '#ffd23f'; c.lineWidth = 2; c.beginPath();
      bestLine.forEach((y, i) => { const x = X(i + 1); if (i) c.lineTo(x, Y(y)); else { c.moveTo(X(i + .5), Y(y)); c.lineTo(x, Y(y)); } });
      c.stroke();
    }
    if (!dots.length) { c.fillStyle = '#b9cdb0'; c.fillText('Fitness by generation appears here', L + (w - L - Rt) / 2, T + (h - T - B) / 2 + 3); }
  }
  // [AUTO-RUN] progress line on the start card while the automatic first run is going
  function tuneNote() {
    const el = $('startTune'); if (!el) return;
    if (A.busy && A.auto) { // [LOADER] progress on the loading screen
      const f = Math.min(1, (gen + genEvals / Math.max(1, genSize)) / MAXGEN);
      $('ldBar').style.width = (4 + 96 * f).toFixed(1) + '%';
      $('ldMsg').textContent = `Generation ${Math.min(gen + 1, MAXGEN)} of ${MAXGEN} · candidate ${Math.min(genEvals + 1, genSize)} of ${genSize}${A.best ? ` · best so far ${Math.round(A.best.fps || 0)} FPS` : ''}`;
    }
    if (A.busy) { el.hidden = false; el.textContent = `Tuning graphics for this device: generation ${Math.min(gen + 1, MAXGEN)} of ${MAXGEN}. You can start now; the camera comes back when it finishes.`; }
    else if (A.auto && A.best) { el.hidden = false; el.textContent = `Graphics tuned: about ${Math.round(A.best.fps)} FPS of headroom at ${Math.round(A.best.q * 100)}% quality.`; }
    else el.hidden = true;
  }
  A.refresh = () => {
    tuneNote();
    $('evoGo').textContent = A.busy ? 'Stop' : A.best ? 'Evolve again' : 'Start evolving';
    $('evoGo').className = A.busy ? '' : 'pri';
    $('evoTarget').disabled = A.busy; $('evoTarget').value = String(target);
    $('evoGen').textContent = A.busy ? `${Math.min(gen + 1, MAXGEN)} / ${MAXGEN}` : bestLine.length ? `${bestLine.length} / ${MAXGEN}` : '–';
    $('evoCand').textContent = A.busy ? `${Math.min(genEvals + 1, genSize)} / ${genSize}` : '–';
    $('evoBest').textContent = A.best && A.best.fit ? A.best.fit.toFixed(1) : '–';
    $('evoAB').disabled = A.busy || !A.best; $('evoAB').textContent = St.evoOn && !A.busy ? 'Use defaults' : 'Use evolved profile';
    $('evoForget').disabled = A.busy || !saved;
    $('pack').disabled = A.busy || !!ab; $('ab').disabled = A.busy; // [MERGE] the tuner owns the layout while it runs
    if ($('msMode')) $('msMode').disabled = A.busy || !MS.supported; // [MERGE] and the sim mode, so every candidate is timed under the same sim
    $('evoBtn').textContent = A.busy ? 'Tuning…' : St.evoOn ? 'Auto-tune ✓' : 'Auto-tune';
    $('evoBestNote').textContent = A.best ? `· ${Math.round(A.best.fps)} FPS · ${Math.round(A.best.q * 100)}% quality` : '';
    const show = A.best ? A.best.g : baseline(), box = $('evoGenome');
    box.textContent = '';
    for (const G of GENES) {
      const pos = g => G.opts ? G.opts.indexOf(g[G.k]) / (G.opts.length - 1) : G.log ? Math.log(g[G.k] / G.min) / Math.log(G.max / G.min) : lin(g[G.k], G.min, G.max);
      const n = document.createElement('span'), bar = document.createElement('i'), fill = document.createElement('u'), val = document.createElement('b');
      n.textContent = G.name; fill.style.width = Math.max(3, clamp(pos(show), 0, 1) * 100) + '%'; bar.appendChild(fill);
      if (A.busy && cur) { const t = document.createElement('s'); t.style.left = `calc(${clamp(pos(cur.g), 0, 1) * 100}% - 1px)`; bar.appendChild(t); }
      val.textContent = G.fmt(show[G.k]);
      box.append(n, bar, val);
    }
    drawChart();
  };
  $('evoBtn').addEventListener('click', () => { $('evo').hidden = !$('evo').hidden; A.refresh(); });
  $('evoX').addEventListener('click', () => { $('evo').hidden = true; });
  $('evoGo').addEventListener('click', () => { if (A.busy) { stopAsked = true; } else start(); });
  $('ldSkip').addEventListener('click', () => { if (A.busy) { stopAsked = true; $('ldMsg').textContent = 'Finishing the current candidate…'; } }); // [LOADER]
  $('evoAB').addEventListener('click', () => { if (St.evoOn) useDefaults(); else A.useBest(); });
  $('evoForget').addEventListener('click', forget);
  $('evoTarget').addEventListener('change', e => { target = +e.target.value || 60; });
  addEventListener('resize', drawChart);

  if (load()) { A.useBest(); msg(`Your saved profile is active: about ${Math.round(A.best.fps)} FPS of GPU headroom at ${Math.round(A.best.q * 100)}% quality. Evolve again any time, for example after a driver update or on a different screen.`); }
  // [AUTO-RUN] no saved profile on this browser: evolve one automatically shortly after load
  else { // [LOADER] cover the screen right away, start the run once the first frames have compiled the shaders
    $('loader').hidden = false; $('start').style.visibility = 'hidden';
    setTimeout(() => { if (!A.busy && !St.evoOn) { msg('First visit on this device, so the grass settings are evolving automatically. Stop any time.'); start(true); }
      if (!A.busy) { $('loader').hidden = true; $('start').style.visibility = ''; } }, 1200);
  }
  A.refresh();
  return A;
})();
window.__tmbAutotune = AT;
}
