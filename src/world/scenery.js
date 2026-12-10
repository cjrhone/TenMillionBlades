// src/world/scenery.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { F, HALF } from '../core/config.js';
import { raw, scene } from '../core/renderer.js';
import { common } from '../grass/grass.js';
import { MS } from '../sim/multiscale.js';

export let ground, meadow, hedgeMat, seed, rnd, sky, sun;



// top-level setup
export function init() {
// ground under the lawn (shows through stubble), meadow, hedges, trees, sky
ground = new THREE.Mesh(new THREE.PlaneGeometry(F, F).rotateX(-Math.PI / 2), raw({
  uniforms: common,
  vertexShader: `in vec3 position; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec3 uCam; out vec2 vW; out float vD;
  void main(){ vec4 w = modelMatrix*vec4(position, 1.0); vW = w.xz; vD = distance(w.xyz, uCam); gl_Position = projectionMatrix*viewMatrix*w; }`,
  fragmentShader: `uniform sampler2D uMask, uLevel; uniform vec3 uFog, uCam; uniform vec2 uFogR; in vec2 vW; in float vD; out vec4 o;
${MS.glslDecl}/* MS-HOOK 5a */
  void main(){ vec4 m = texture(uMask, vW/${F.toFixed(1)}+0.5); float n = fract(sin(dot(floor(vW*3.0), vec2(12.9898,78.233)))*43758.5453);
    vec3 c = mix(vec3(0.15,0.29,0.08), vec3(0.34,0.52,0.17), smoothstep(0.2, 0.9, m.r)) * (0.9+0.2*n);
    vec2 md = m.gb*2.0-1.0; vec2 tv = normalize(vW - uCam.xz + 1e-4); c *= 1.0 + 0.3*dot(md, tv)*smoothstep(0.2,0.9,m.r);
${MS.glslGround}/* MS-HOOK 5b */
    { float lv = texture(uLevel, vW/${F.toFixed(1)}+0.5).r*7.0; c = mix(c, c*vec3(0.55,0.7,0.5)*(1.0-0.05*lv), min(1.0, lv*0.5)*(1.0-smoothstep(0.2,0.9,m.r))); } // [WORLD] tall grass shows from afar and in Overview
    o = vec4(mix(c, uFog, smoothstep(uFogR.x, uFogR.y, distance(vec3(vW.x, 0.0, vW.y), uCam) /* MS-HOOK 5c: per-pixel fog distance */)), 1.0); }`
}));
ground.position.y = 0.001;
 scene.add(ground);
meadow = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x4f7a2c }));
meadow.position.y = -0.03;
 scene.add(meadow);
hedgeMat = new THREE.MeshStandardMaterial({ color: 0x2d5a20, roughness: 1 });
for (const s of [-1, 1]) {
  const a = new THREE.Mesh(new THREE.BoxGeometry(F + 3.4, 1.3, 1.2), hedgeMat); a.position.set(0, .65, s * (HALF + 1.1)); scene.add(a);
  const b = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.3, F + 1), hedgeMat); b.position.set(s * (HALF + 1.1), .65, 0); scene.add(b);
}
seed = 7;
 rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
{
  const N = 90, trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(.25, .38, 2.6, 7), new THREE.MeshStandardMaterial({ color: 0x5b4030, roughness: 1 }), N);
  const leaf = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.6, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .9, flatShading: true }), N);
  const mt = new THREE.Matrix4(), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    let x, z; do { x = (rnd() * 2 - 1) * 170; z = (rnd() * 2 - 1) * 170; } while (Math.max(Math.abs(x), Math.abs(z)) < 90);
    const s = .8 + rnd() * .9;
    mt.makeScale(s, s, s).setPosition(x, 1.3 * s, z); trunk.setMatrixAt(i, mt);
    mt.makeScale(s * 1.1, s * 1.25, s * 1.1).setPosition(x, (2.6 + 2) * s, z); leaf.setMatrixAt(i, mt);
    leaf.setColorAt(i, c.setHSL(.22 + rnd() * .1, .45 + rnd() * .2, .26 + rnd() * .12));
  }
  scene.add(trunk, leaf);
}
sky = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 16), raw({
  uniforms: { uFog: common.uFog },
  vertexShader: `in vec3 position; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*viewMatrix*modelMatrix*vec4(position, 1.0); }`,
  fragmentShader: `uniform vec3 uFog; in vec3 vP; out vec4 o; void main(){ vec3 d = normalize(vP); float h = clamp(d.y, 0.0, 1.0);
    vec3 c = mix(uFog, vec3(0.36,0.58,0.86), pow(h, 0.55)); vec3 s = normalize(vec3(0.5, 0.55, 0.35)); float sun = max(dot(d, s), 0.0);
    c += vec3(1.0,0.9,0.7)*(pow(sun, 600.0)*1.5 + pow(sun, 12.0)*0.18); o = vec4(c, 1.0); }`,
  side: THREE.BackSide, depthWrite: false
}));
sky.frustumCulled = false;
 sky.renderOrder = -10;
 scene.add(sky);
scene.add(new THREE.HemisphereLight(0xd6ecff, 0x40622a, 1.6));
sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
 sun.position.set(50, 55, 35);
 scene.add(sun);
}
