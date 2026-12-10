// src/sim/multiscale.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { St } from '../state.js';
import { $, F, HALF, isTouch } from '../core/config.js';
import { P, camera, raw, renderer } from '../core/renderer.js';
import { AT } from '../features/autotune.js';
import { overview } from '../game/camera.js';
import { matsFull, matsLite } from '../grass/grass.js';
import { bots, clamp, updateBot } from '../mowers/agents.js';
import { remotes } from '../net/transport.js';
import { CG, CPC, G, coarseUncut, cut } from './coverage.js';
import { fsVS, maskRT, orthoCam, stampGeo, stampMat } from './cutMask.js';

export let MS;



// top-level setup
export function init() {
// ================================================================================================
// MULTISCALE MODULE (v2 idea #2, renormalization-style simulation) : BEGIN
// Everything for the feature lives in this block. The rest of the file only calls MS.* at the
// places marked "MS-HOOK". Set MS mode to 0 and the game behaves exactly like v1.
//
// State per lawn cell (RGBA16F): xy = bend vector, z = regrowth clock g (0 just cut, 1 regrown),
// w = agitation. Two grids hold it:
//   fine   (FINE x FINE over the whole lawn)   : only a window near the camera is stepped each frame
//   coarse (COARSE x COARSE, 1.25 m cells)     : the whole lawn, stepped every frame, it is tiny
// Restriction (fine to coarse): inside the window the coarse cell is overwritten by the block
// average of the fine cells, so the coarse field always carries matching averages.
// Prolongation (coarse to fine): a fine cell that enters the window starts from the coarse value.
// The dynamics are linear, so block averaging commutes with the update. What gets integrated out
// far away is the zero-mean per-blade flutter, which only exists in the near shader path.
// ================================================================================================
MS = (() => {
  const FINE = isTouch ? 512 : 1024, COARSE = 128;
  const R_FINE = 26, BAND = 6, AHEAD = 14;     // fine window half size, blend band, lead (metres)
  const T_REGROW = 90;                         // seconds for g to run 0 to 1
  const UNCUT_AT = 0.7;                        // CPU cell counts as uncut again at this g
  const BOT_NEAR = 45, BOT_FAR = 90;           // bot AI: full rate, 1/4 rate, 1/8 rate
  const FAR0 = 70, FAR1 = 95;                  // blades fade into the coarse ground field
  const ok = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const S = { mode: ok ? 1 : 0, regrow: false, clock: 0, cutT: null, supported: ok };

  const uniforms = {
    uMsFine: { value: null }, uMsCoarse: { value: null }, uMsWin: { value: new THREE.Vector4(0, 0, -1, BAND) },
    uMsFar: { value: new THREE.Vector2(FAR0, FAR1) }, uMsMode: { value: S.mode }, uMsRegrow: { value: 0 }, uMsLod: { value: 0 }
  };
  S.uniforms = uniforms;

  // ---- GLSL chunks spliced into the grass and ground shaders ----
  const glslW = `float msW(vec2 wp, vec4 win){ vec2 d = abs(wp - win.xy); return smoothstep(0.0, 1.0, clamp((win.z - 1.0 - max(d.x, d.y))/win.w, 0.0, 1.0)); }`;
  S.glslDecl = `
uniform sampler2D uMsFine, uMsCoarse; uniform vec4 uMsWin; uniform vec2 uMsFar; uniform float uMsMode, uMsRegrow, uMsLod;
${glslW}
vec4 msDyn(vec2 wp, float coarseOnly){ vec2 uv = wp/${F.toFixed(1)}+0.5; float w = coarseOnly > 0.5 ? 0.0 : msW(wp, uMsWin);
  if (w <= 0.0) return textureLod(uMsCoarse, uv, 0.0); if (w >= 1.0) return textureLod(uMsFine, uv, 0.0);
  return mix(textureLod(uMsCoarse, uv, 0.0), textureLod(uMsFine, uv, 0.0), w); }
`;
  // after cutA is known: fetch the state, apply regrowth
  S.glslBladeA = `
  vec4 msD = vec4(0.0); float msNear = 0.0, msFade = 0.0, msFresh = 0.0;
  if (uMsMode > 0.5) {
    float msDist = distance(vec3(wp.x, 0.0, wp.y), uCam);
    msD = msDyn(wp, (uMsMode < 1.5 && uMsLod > 0.5) ? 1.0 : 0.0);
    cutA *= 1.0 - uMsRegrow*smoothstep(0.35, 1.0, msD.z);
    msFresh = 1.0 - smoothstep(0.0, 0.12, msD.z);
    if (uMsMode < 1.5) { msNear = 1.0 - smoothstep(16.0, 32.0, msDist); msFade = smoothstep(uMsFar.x, uMsFar.y, msDist); } else msNear = 1.0;
  }
`;
  // before the blade position is built: H and lean are final apart from this
  S.glslBladeB = `
  if (uMsMode > 0.5) {
    float msSt = 1.0 - 0.85*cutA, msE = min(msD.w, 1.0);
    vec2 msFl = vec2(sin(uTime*7.3 + r1*41.0), cos(uTime*6.1 + r2*37.0))*(0.045 + 0.30*msE);
    lean += msNear*msFl*msSt + msD.xy*msSt*(1.0 + msNear*0.4*msE*sin(uTime*10.0 + r3*31.0));
    H *= mix(1.0, mix(1.35, 0.8, msFresh), cutA);
    H *= 1.0 - msFade;
  }
`;
  S.glslBladeC = `
  tip = mix(tip, vec3(0.74,0.82,0.40), msFresh*cutA*0.45*step(0.5, uMsMode));
`;
  // ground: same effective cut as the blades, and the block-averaged blade colour where blades fade out
  S.glslGround = `
  if (uMsMode > 0.5) {
    vec4 msD = msDyn(vW, 0.0);
    float cs = smoothstep(0.2, 0.9, m.r)*(1.0 - uMsRegrow*smoothstep(0.35, 1.0, msD.z));
    float fresh = (1.0 - smoothstep(0.0, 0.12, msD.z))*cs;
    c = mix(vec3(0.15,0.29,0.08), vec3(0.34,0.52,0.17), cs)*(0.9+0.2*n);
    float msVD = distance(vec3(vW.x, 0.0, vW.y), uCam);   // per pixel: the plane is two big triangles
    float fd = uMsMode < 1.5 ? smoothstep(uMsFar.x - 14.0, uMsFar.y - 6.0, msVD) : 0.0;
    vec3 ren = mix(vec3(0.205,0.34,0.075), vec3(0.40,0.585,0.21), cs)*(0.93+0.14*n);
    ren = mix(ren, mix(c, ren, 0.4), smoothstep(0.08, 0.6, uCam.y/max(msVD, 1.0)));   // seen from above, soil shows between blades
    c = mix(c, ren, fd);
    c = mix(c, c*vec3(1.10,1.04,1.12), fresh*0.6);
    c *= 1.0 + mix(0.3, 0.34, fd)*dot(md, tv)*cs;
  }
`;

  // ---- render targets and passes ----
  const mk = n => new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.HalfFloatType, format: THREE.RGBAFormat });
  let fA = null, fB = null, cA = null, cB = null, fineMat, coarseMat, restrictMat, deckMat, ringMat, quad, qScene, sScene;
  if (ok) {
    fA = mk(FINE); fB = mk(FINE); cA = mk(COARSE); cB = mk(COARSE);
    uniforms.uMsFine.value = fA.texture; uniforms.uMsCoarse.value = cA.texture;
    const evolve = `uniform float uKb, uKe, uDg, uReset;
    vec4 evolve(vec4 s, float mr){ s.xy *= uKb; float l = length(s.xy); if (l > 0.9) s.xy *= 0.9/l;
      s.z = mr < 0.05 ? 0.0 : min(1.0, s.z + uDg); s.w = min(s.w, 1.0)*uKe; return uReset > 0.5 ? vec4(0.0) : s; }`;
    const evU = () => ({ uKb: { value: 1 }, uKe: { value: 1 }, uDg: { value: 0 }, uReset: { value: 0 } });
    fineMat = raw({
      uniforms: Object.assign(evU(), { uF: { value: null }, uC: { value: null }, uMask: { value: maskRT.texture }, uPrev: { value: new THREE.Vector4(2, 2, -1, -1) } }),
      vertexShader: fsVS,
      fragmentShader: `uniform sampler2D uF, uC, uMask; uniform vec4 uPrev; in vec2 vUv; out vec4 o; ${evolve}
      void main(){ bool inP = vUv.x > uPrev.x && vUv.y > uPrev.y && vUv.x < uPrev.z && vUv.y < uPrev.w;
        vec4 s; if (inP) s = textureLod(uF, vUv, 0.0); else s = textureLod(uC, vUv, 0.0);
        o = evolve(s, textureLod(uMask, vUv, 0.0).r); }`,
      depthTest: false, depthWrite: false
    });
    coarseMat = raw({
      uniforms: Object.assign(evU(), { uC: { value: null }, uMask: { value: maskRT.texture } }),
      vertexShader: fsVS,
      fragmentShader: `uniform sampler2D uC, uMask; in vec2 vUv; out vec4 o; ${evolve}
      void main(){ float q = ${(0.25 / COARSE).toFixed(8)};
        float mr = textureLod(uMask, vUv, 0.0).r;
        mr = max(mr, max(max(textureLod(uMask, vUv+vec2(q,q), 0.0).r, textureLod(uMask, vUv+vec2(-q,q), 0.0).r), max(textureLod(uMask, vUv+vec2(q,-q), 0.0).r, textureLod(uMask, vUv+vec2(-q,-q), 0.0).r)));
        o = evolve(textureLod(uC, vUv, 0.0), mr); }`,
      depthTest: false, depthWrite: false
    });
    // restriction: inside the fine window the coarse cell becomes the block average of the fine cells.
    // The regrowth clock is averaged over the cut part of the block only (weighted by the cut mask).
    restrictMat = raw({
      uniforms: { uF: { value: null }, uC: { value: null }, uMask: { value: maskRT.texture }, uWin: { value: new THREE.Vector4(0, 0, -1, BAND) } },
      vertexShader: fsVS,
      fragmentShader: `uniform sampler2D uF, uC, uMask; uniform vec4 uWin; in vec2 vUv; out vec4 o; ${glslW}
      void main(){ float q = ${(0.25 / COARSE).toFixed(8)};
        vec4 s = textureLod(uC, vUv, 0.0);
        float w = msW((vUv-0.5)*${F.toFixed(1)}, uWin);
        if (w > 0.0) { vec4 a = vec4(0.0); float gs = 0.0, gw = 0.0;
          for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { vec2 u = vUv + (vec2(float(i), float(j)) - 1.5)*q;
            vec4 f = textureLod(uF, u, 0.0); float r = textureLod(uMask, u, 0.0).r; a += f; gs += f.z*r; gw += r; }
          a /= 16.0; a.z = gw > 0.01 ? gs/gw : 0.0; s = mix(s, a, w); }
        o = s; }`,
      depthTest: false, depthWrite: false
    });
    qScene = new THREE.Scene(); quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), fineMat); quad.frustumCulled = false; qScene.add(quad);
    // stamps: reuse the cut-mask instance buffer (x, z, heading per mower)
    ringMat = raw({
      uniforms: { uPush: { value: 0 } },
      vertexShader: `in vec3 position; in vec4 aS; out vec2 vL; void main(){ vL = position.xy; gl_Position = vec4((aS.xy + position.xy*2.6)/${HALF.toFixed(1)}, 0.0, 1.0); }`,
      fragmentShader: `uniform float uPush; in vec2 vL; out vec4 o; void main(){ float d = length(vL); if (d > 1.0) discard;
        float fall = 1.0 - smoothstep(0.25, 1.0, d); o = vec4(vL/max(d, 1e-3)*uPush, 0.0, fall); }`,
      transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false
    });
    deckMat = raw({
      uniforms: {},
      vertexShader: stampMat.vertexShader.replace(P, ''),
      fragmentShader: `in vec2 vL; in vec2 vF; out vec4 o;
      void main(){ float a = (1.0-smoothstep(0.72,1.0,abs(vL.x)))*(1.0-smoothstep(0.55,1.0,abs(vL.y)))*0.9; o = vec4(vF*0.5, 0.0, a); }`,
      transparent: true, depthTest: false, depthWrite: false
    });
    sScene = new THREE.Scene();
    const ring = new THREE.Mesh(stampGeo, ringMat), deck = new THREE.Mesh(stampGeo, deckMat);
    ring.frustumCulled = deck.frustumCulled = false; ring.renderOrder = 0; deck.renderOrder = 1; sScene.add(ring, deck);
  }
  function pass(rt, sc, mat, sx) {
    if (mat) quad.material = mat;
    rt.scissorTest = !!sx; if (sx) rt.scissor.set(sx[0], sx[1], sx[2], sx[3]);
    renderer.setRenderTarget(rt); renderer.autoClear = false; renderer.render(sc, orthoCam); renderer.setRenderTarget(null); renderer.autoClear = true;
  }

  // ---- per-frame step ----
  let prev = [2, 2, -1, -1], resetFlag = true, frameN = 0, scanAt = 0;
  let cellsNow = 0, cellsUniform = FINE * FINE + COARSE * COARSE, aiSteps = 0, aiTotal = 0;
  const fwd = new THREE.Vector3();
  S.reset = () => { resetFlag = true; if (S.cutT) S.cutT.fill(0); };
  S.step = (dt) => {
    S.clock += dt;
    if (!ok || S.mode === 0) { cellsNow = 0; return; }
    { const noLod = St.ultra && !AT.busy; uniforms.uMsFar.value.set(noLod ? 1e5 : FAR0, noLod ? 2e5 : FAR1); } // [MERGE] No LOD is ignored while auto-tuning
    // window
    let rect = null, win = uniforms.uMsWin.value;
    if (S.mode === 2) { rect = [0, 0, FINE, FINE]; win.set(0, 0, 1e4, 1); }
    else if (!overview && camera.position.y < 30) {
      camera.getWorldDirection(fwd); const l = Math.hypot(fwd.x, fwd.z) || 1;
      const cx = camera.position.x + fwd.x / l * AHEAD, cz = camera.position.z + fwd.z / l * AHEAD, k = FINE / F;
      const x0 = clamp(Math.floor((cx - R_FINE + HALF) * k), 0, FINE), x1 = clamp(Math.ceil((cx + R_FINE + HALF) * k), 0, FINE);
      const y0 = clamp(Math.floor((cz - R_FINE + HALF) * k), 0, FINE), y1 = clamp(Math.ceil((cz + R_FINE + HALF) * k), 0, FINE);
      if (x1 > x0 && y1 > y0) { rect = [x0, y0, x1 - x0, y1 - y0]; win.set(cx, cz, R_FINE, BAND); }
    }
    if (!rect) win.set(0, 0, -1, BAND);
    const kb = Math.exp(-dt * 1.5), ke = Math.exp(-dt * 0.9), dg = dt / T_REGROW, rs = resetFlag ? 1 : 0;
    for (const m of [fineMat, coarseMat]) { const u = m.uniforms; u.uKb.value = kb; u.uKe.value = ke; u.uDg.value = dg; u.uReset.value = rs; }
    ringMat.uniforms.uPush.value = 5.5 * dt;
    if (resetFlag) { rect = [0, 0, FINE, FINE]; }
    if (rect) {
      const u = fineMat.uniforms; u.uF.value = fA.texture; u.uC.value = cA.texture; u.uPrev.value.set(prev[0], prev[1], prev[2], prev[3]);
      pass(fB, qScene, fineMat, rect); if (!resetFlag) pass(fB, sScene, null, rect);
      prev = [rect[0] / FINE, rect[1] / FINE, (rect[0] + rect[2]) / FINE, (rect[1] + rect[3]) / FINE];
      const t = fA; fA = fB; fB = t;
    } else prev = [2, 2, -1, -1];
    coarseMat.uniforms.uC.value = cA.texture;
    pass(cB, qScene, coarseMat, null); if (!resetFlag) pass(cB, sScene, null, null);
    { const u = restrictMat.uniforms; u.uF.value = fA.texture; u.uC.value = cB.texture; u.uWin.value.copy(win); pass(cA, qScene, restrictMat, null); }
    if (resetFlag) { prev = [2, 2, -1, -1]; resetFlag = false; }
    uniforms.uMsFine.value = fA.texture; uniforms.uMsCoarse.value = cA.texture;
    cellsNow = (rect ? rect[2] * rect[3] : 0) + COARSE * COARSE;
    // CPU side of regrowth: hand regrown cells back to the coverage grid, a slice per frame
    if (S.regrow && S.cutT) {
      const n = Math.ceil(G * G / 90), lim = T_REGROW * UNCUT_AT;
      for (let i = 0; i < n; i++) {
        const k = scanAt; scanAt = (scanAt + 1) % (G * G);
        if (cut[k] && S.clock - S.cutT[k] > lim) { cut[k] = 0; St.cutCount--; coarseUncut[((((k / G) | 0) / CPC) | 0) * CG + (((k % G) / CPC) | 0)]++; }
      }
    }
  };
  // bots: full AI near the camera, coarse-grained in time far away (same mean speed, fewer decisions)
  S.bots = (dt) => {
    aiTotal = bots.length;
    if (!ok || S.mode !== 1) { aiSteps = bots.length; return false; }
    frameN++; let n = 0;
    const px = camera.position.x, py = camera.position.y, pz = camera.position.z;
    // [MERGE] with netcode, our bots are also watched by other players: a bot near any remote human (or
    // in a contact pair, where avoidance matters) thinks at full rate even if it is far from our camera.
    const eyes = []; for (const r of remotes.values()) if (r.me && !r.sim) eyes.push(r.me);
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i], dx = b.x - px, dz = b.z - pz;
      let d2 = dx * dx + dz * dz + py * py;
      for (const e of eyes) { const ex = b.x - e.x, ez = b.z - e.z; d2 = Math.min(d2, ex * ex + ez * ez); }
      if (b.nb >= 2) d2 = 0;
      if (d2 < BOT_NEAR * BOT_NEAR) { updateBot(b, dt); b.msAcc = 0; n++; continue; }
      b.msAcc = (b.msAcc || 0) + dt;
      const stride = d2 < BOT_FAR * BOT_FAR ? 3 : 7;
      if (((frameN + i) & stride) === 0) {
        const x = b.x, z = b.z; updateBot(b, Math.min(b.msAcc, .25)); b.msAcc = 0; n++;
        b.x = x + Math.sin(b.h) * b.v * dt; b.z = z + Math.cos(b.h) * b.v * dt;
      } else { b.x += Math.sin(b.h) * b.v * dt; b.z += Math.cos(b.h) * b.v * dt; }
    }
    aiSteps = n; return true;
  };
  // debug: read the state at a world position, [fine xyzw, coarse xyzw]. Not used by the game.
  S.probe = (x, z) => { if (!ok) return null; const out = [], buf = new Uint16Array(4);
    for (const [rt, n] of [[fA, FINE], [cA, COARSE]]) { renderer.readRenderTargetPixels(rt, clamp(Math.floor((x + HALF) / F * n), 0, n - 1), clamp(Math.floor((z + HALF) / F * n), 0, n - 1), 1, 1, buf); for (let i = 0; i < 4; i++) out.push(+THREE.DataUtils.fromHalfFloat(buf[i]).toFixed(3)); }
    return out; };
  S.cull = (d) => S.mode === 1 && ok && !(St.ultra && !AT.busy) && d > FAR1;
  S.farCull = () => (S.mode === 1 && ok) ? FAR1 : 1e9; // [MERGE] read by the auto-tune quality model

  // ---- timing: GPU timer query when the browser offers it, CPU time otherwise ----
  const gl = renderer.getContext();
  let tq = null; try { tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'); } catch (e) { }
  let qAct = null, qPend = null, t0 = 0;
  const cost = [{ gpu: 0, cpu: 0, n: 0 }, { gpu: 0, cpu: 0, n: 0 }, { gpu: 0, cpu: 0, n: 0 }];
  let aiAvg = 0, cellAvg = 0;
  S.frameBegin = () => {
    t0 = performance.now();
    if (!tq) return;
    try {
      if (qPend && gl.getQueryParameter(qPend.q, gl.QUERY_RESULT_AVAILABLE)) {
        if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) { const ms = gl.getQueryParameter(qPend.q, gl.QUERY_RESULT) / 1e6, c = cost[qPend.mode]; c.gpu = c.gpu ? c.gpu + (ms - c.gpu) * .08 : ms; }
        gl.deleteQuery(qPend.q); qPend = null;
      }
      if (!qPend) { qAct = { q: gl.createQuery(), mode: S.mode }; gl.beginQuery(tq.TIME_ELAPSED_EXT, qAct.q); }
    } catch (e) { tq = null; }
  };
  S.frameEnd = () => {
    if (qAct) { try { gl.endQuery(tq.TIME_ELAPSED_EXT); qPend = qAct; } catch (e) { tq = null; } qAct = null; }
    const ms = performance.now() - t0, c = cost[S.mode]; c.cpu = c.cpu ? c.cpu + (ms - c.cpu) * .08 : ms; c.n++;
    aiAvg += (aiSteps - aiAvg) * .1; cellAvg += (cellsNow - cellAvg) * .2;
  };

  // ---- UI (built here so the page markup needs no edits) ----
  const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n));
  const ms1 = c => { const g = c.gpu > 0; return (g ? c.gpu : c.cpu).toFixed(1) + ' ms'; };
  let el = {};
  S.init = () => {
    S.cutT = new Float32Array(G * G);
    [matsFull, matsLite].forEach(set => set.forEach((m, k) => { m.uniforms.uMsLod = { value: k }; })); // [MERGE] auto-tune swaps between full and lite materials
    const stats = $('stats'), meter = stats.querySelector('.meter');
    const row = (label, id) => { const s = document.createElement('span'), b = document.createElement('b'); s.textContent = label; b.id = id; b.textContent = '–'; stats.insertBefore(s, meter); stats.insertBefore(b, meter); return b; };
    el.cells = row('Grass cells simulated', 'msCells'); el.ai = row('Bots thinking', 'msAi'); el.save = row('Sim work saved', 'msSave'); el.cost = row('Frame cost', 'msCost');
    const rail = $('rail'), snd = $('snd');
    const sel = document.createElement('select'); sel.id = 'msMode'; sel.setAttribute('aria-label', 'Simulation mode');
    sel.innerHTML = '<option value="1">Sim: Multiscale</option><option value="2">Sim: Uniform</option><option value="0">Sim: Off</option>';
    sel.value = String(S.mode);
    if (!ok) { sel.disabled = true; sel.title = 'This device cannot render to float textures, so the simulation is off.'; }
    sel.addEventListener('change', () => { S.mode = +sel.value; uniforms.uMsMode.value = S.mode; prev = [2, 2, -1, -1]; rg.disabled = S.mode === 0; S.stats(); });
    const lab = document.createElement('label'); lab.className = 'chk'; lab.title = 'Cut grass grows back after about a minute';
    const rg = document.createElement('input'); rg.type = 'checkbox'; rg.id = 'msRegrow'; rg.disabled = !ok;
    rg.addEventListener('change', () => { S.regrow = rg.checked; uniforms.uMsRegrow.value = S.regrow ? 1 : 0; });
    lab.append(rg, 'Regrowth'); snd.parentNode.insertBefore(sel, snd); snd.parentNode.insertBefore(lab, snd); // [MOBILE] #snd now sits inside #railMore
    // [MERGE] brand already shows v2; the per-feature tag was dropped
    const ul = document.querySelector('#start ul');
    if (ul) { const li = document.createElement('li'); li.textContent = 'New in v2: grass bends and springs back near you, and the far lawn runs as a coarse field. Switch Sim to Uniform to see the cost without it.'; ul.appendChild(li); }
  };
  S.stats = () => {
    if (!el.cells) return;
    if (S.mode === 0) { el.cells.textContent = 'off'; el.ai.textContent = aiTotal + ' of ' + aiTotal; el.save.textContent = '–'; }
    else {
      el.cells.textContent = fmt(cellAvg) + ' of ' + fmt(cellsUniform);
      el.ai.textContent = Math.round(aiAvg) + ' of ' + aiTotal;
      el.save.textContent = S.mode === 2 ? '1× (brute force)' : (cellsUniform / Math.max(1, cellAvg)).toFixed(1) + '× fewer cells';
    }
    const me = cost[S.mode], other = cost[S.mode === 2 ? 1 : 2], kind = me.gpu > 0 ? 'GPU ' : 'CPU ';
    let t = me.n ? kind + ms1(me) : '–';
    if (S.mode > 0 && other.n > 30) t += (S.mode === 2 ? ' · multiscale ' : ' · uniform ') + ms1(other);
    el.cost.textContent = t;
  };
  return S;
})();
}
