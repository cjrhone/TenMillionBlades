// [SHAPES] Your shapes in progress (only you see these): soft fairy sparkles drift up from the outline of every
// sealed shape you've drawn, and a small counter in the middle shows how much of the inside you've mowed.
// The shape completes at 75%. A shape with someone else's mowing inside shows "Blocked" and no sparkles.
import * as THREE from 'three';
import { camera, scene } from '../core/renderer.js';

const PN = 1200, GOAL = 75;
let shapes = [], layer, tags = [], pos, life, max, seed, geo, pts, head = 0, t = 0;
const v = new THREE.Vector3();

function set(list) { shapes = list || []; }

function spawn(s, n) {
  const ol = s.ol, cnt = ol.length / 2; if (!cnt) return;
  for (let c = 0; c < n; c++) {
    const k = (Math.random() * cnt) | 0, i = head; head = (head + 1) % PN;
    pos[i * 3] = ol[k * 2] + (Math.random() - .5) * .8; pos[i * 3 + 1] = .5 + Math.random() * .9; pos[i * 3 + 2] = ol[k * 2 + 1] + (Math.random() - .5) * .8;
    max[i] = life[i] = 1.2 + Math.random() * 1.2; seed[i] = Math.random();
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
    pos[i * 3] += Math.sin(t * 1.7 + ph) * .25 * dt; pos[i * 3 + 1] += (.28 + seed[i] * .2) * dt; pos[i * 3 + 2] += Math.cos(t * 1.3 + ph) * .25 * dt;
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
    el.style.transform = `translate(${((v.x * .5 + .5) * innerWidth).toFixed(1)}px,${((-v.y * .5 + .5) * innerHeight).toFixed(1)}px) translate(-50%,-50%) scale(${Math.max(.7, Math.min(1.1, 18 / d)).toFixed(2)})`;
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
        gl_PointSize = max(2.5, (9.0 + 9.0 * tw) * (16.0 / max(1.0, -mv.z)));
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
