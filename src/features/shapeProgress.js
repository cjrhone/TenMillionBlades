// [SHAPES] Your shapes in progress (only you see these): soft fairy sparkles drift up from the outline of every
// sealed shape you've drawn, and a small counter in the middle shows how much of the inside you've mowed.
// The shape completes at 75%. A shape with someone else's mowing inside shows "Blocked" and no sparkles.
import * as THREE from 'three';
import { camera, scene } from '../core/renderer.js';
import { St } from '../state.js';
import { actx } from '../fx/audio.js';

const PN = 1200, GOAL = 75;
let shapes = [], layer, tags = [], pos, life, max, seed, geo, pts, head = 0, t = 0;
const v = new THREE.Vector3();

let lastChimeT = -9;
// a shape is "new" if no shape from the last check had its centre within 4 m; new unblocked shapes get a soft shimmer
function set(list) {
  list = list || [];
  const fresh = list.some(s => !s.blocked && !shapes.some(o => (o.x - s.x) ** 2 + (o.z - s.z) ** 2 < 16));
  shapes = list;
  if (fresh && t - lastChimeT > 1.2) { lastChimeT = t; shimmer(); }
}
function shimmer() {
  if (!actx || !St.soundOn) return;
  try {
    const t0 = actx.currentTime, out = actx.createGain(); out.gain.value = .05; out.connect(actx.destination);
    [1568, 1976, 2349, 3136].forEach((f, i) => { // G6 B6 D7 G7, rising and soft
      const o = actx.createOscillator(), g = actx.createGain(), tt = t0 + i * .055;
      o.type = 'sine'; o.frequency.setValueAtTime(f, tt); o.frequency.exponentialRampToValueAtTime(f * 1.01, tt + .4);
      g.gain.setValueAtTime(.0001, tt); g.gain.exponentialRampToValueAtTime(1, tt + .015); g.gain.exponentialRampToValueAtTime(.0001, tt + .45);
      o.connect(g); g.connect(out); o.start(tt); o.stop(tt + .5);
    });
  } catch (e) { }
}

function spawn(s, n) {
  const ol = s.ol, cnt = ol.length / 2; if (!cnt) return;
  for (let c = 0; c < n; c++) {
    const k = (Math.random() * cnt) | 0, i = head; head = (head + 1) % PN;
    pos[i * 3] = ol[k * 2] + (Math.random() - .5) * .45; pos[i * 3 + 1] = .04 + Math.random() * .18; pos[i * 3 + 2] = ol[k * 2 + 1] + (Math.random() - .5) * .45; // hug the ground along the border
    max[i] = life[i] = .9 + Math.random() * .9; seed[i] = Math.random();
  }
}

function step(dt) {
  t += dt;
  // sparkles: a gentle trickle along each live outline, more for bigger outlines
  for (const s of shapes) {
    if (s.blocked) continue;
    s.acc = (s.acc || 0) + dt * Math.min(60, 10 + s.ol.length * .2);
    const n = s.acc | 0; s.acc -= n; spawn(s, n);
  }
  for (let i = 0; i < PN; i++) {
    if (life[i] <= 0) continue;
    life[i] -= dt; if (life[i] <= 0) { pos[i * 3 + 1] = -50; continue; }
    const ph = seed[i] * 6.28;
    pos[i * 3] += Math.sin(t * 1.7 + ph) * .12 * dt; pos[i * 3 + 1] += (.06 + seed[i] * .08) * dt; pos[i * 3 + 2] += Math.cos(t * 1.3 + ph) * .12 * dt;
  }
  geo.attributes.position.needsUpdate = true; geo.attributes.aLife.needsUpdate = true;
  pts.material.uniforms.uT.value = t;
  // counters
  while (tags.length < shapes.length) {
    const el = document.createElement('div'); el.className = 'stag';
    el.innerHTML = '<b></b><i><u></u><s></s></i>'; layer.appendChild(el); tags.push(el);
  }
  for (let i = 0; i < tags.length; i++) {
    const el = tags[i], s = shapes[i];
    if (!s) { el.style.display = 'none'; continue; }
    v.set(s.x, .9, s.z); const d = v.distanceTo(camera.position); v.project(camera);
    if (v.z > 1 || d > 70 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) { el.style.display = 'none'; continue; }
    el.style.display = '';
    el.style.transform = `translate(${((v.x * .5 + .5) * innerWidth).toFixed(1)}px,${((-v.y * .5 + .5) * innerHeight).toFixed(1)}px) translate(-50%,-50%) scale(${Math.max(.85, Math.min(1.25, 22 / d)).toFixed(2)})`;
    const p = Math.min(99, Math.floor(s.pct * 100));
    el.classList.toggle('blk', s.blocked);
    el.firstChild.textContent = s.blocked ? 'Blocked' : `${p}%`;
    el.querySelector('u').style.width = (s.blocked ? 0 : p) + '%';
    el.title = s.blocked ? 'Someone else mowed inside this shape, so it can\'t complete' : `${p}% mowed. Completes at ${GOAL}%`;
  }
}

function init() {
  layer = document.createElement('div'); layer.id = 'shapeTags'; layer.setAttribute('aria-hidden', 'true'); document.body.appendChild(layer);
  pos = new Float32Array(PN * 3).fill(-50); life = new Float32Array(PN); max = new Float32Array(PN).fill(1); seed = new Float32Array(PN);
  geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aLife', new THREE.BufferAttribute(life, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aMax', new THREE.BufferAttribute(max, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  pts = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 } },
    vertexShader: `attribute float aLife, aMax, aSeed; uniform float uT; varying float vA; varying vec3 vC;
      void main(){
        float k = clamp(aLife / aMax, 0.0, 1.0);
        float tw = 0.55 + 0.45 * sin(uT * (9.0 + aSeed * 8.0) + aSeed * 40.0);
        vA = sin(k * 3.14159) * tw;
        vC = mix(vec3(1.0, 0.9, 0.5), vec3(0.75, 1.0, 0.85), aSeed);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = max(1.5, (4.0 + 4.0 * tw) * (16.0 / max(1.0, -mv.z)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vA; varying vec3 vC;
      void main(){ vec2 c = gl_PointCoord - 0.5; float r = length(c); float a = smoothstep(0.5, 0.0, r); a = a * a;
        gl_FragColor = vec4(vC * (1.4 * a + 0.9 * smoothstep(0.14, 0.0, r)) * vA, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  }));
  pts.frustumCulled = false; scene.add(pts);
}

export const Progress = { init, set, step, get shapes() { return shapes; }, get live() { let n = 0; for (let i = 0; i < PN; i++) if (life[i] > 0) n++; return n; } };
window.__prog = Progress; // test handle
