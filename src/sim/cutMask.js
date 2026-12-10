// src/sim/cutMask.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { HALF, isTouch } from '../core/config.js';
import { raw, renderer } from '../core/renderer.js';

export let MASK, maskRT, orthoCam, fsScene, fsVS, resetMat, SNAP, snapData, snapTex, snapMat, fsMesh, MAXM, stampScene, stampGeo, stampArr, stampAttr, stampMat, stampMesh;

export function rtPass(sc, mat) { if (mat) fsMesh.material = mat; renderer.setRenderTarget(maskRT); renderer.autoClear = false; renderer.render(sc, orthoCam); renderer.setRenderTarget(null); renderer.autoClear = true; }

// top-level setup
export function init() {
// ---------- cut mask (GPU) ----------
MASK = isTouch ? 1024 : 2048;
maskRT = new THREE.WebGLRenderTarget(MASK, MASK, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: THREE.UnsignedByteType, format: THREE.RGBAFormat });
orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
fsScene = new THREE.Scene();
fsVS = `in vec3 position; out vec2 vUv; void main(){ vUv = position.xy*0.5+0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
resetMat = raw({ vertexShader: fsVS, fragmentShader: `in vec2 vUv; out vec4 o; void main(){ o = vec4(0.0, 0.5, 0.5, 1.0); }`, depthTest: false, depthWrite: false });
SNAP = 128;
snapData = new Uint8Array(SNAP * SNAP);
snapTex = new THREE.DataTexture(snapData, SNAP, SNAP, THREE.RedFormat, THREE.UnsignedByteType);
snapTex.magFilter = snapTex.minFilter = THREE.LinearFilter;
snapMat = raw({ uniforms: { uSnap: { value: snapTex } }, vertexShader: fsVS, fragmentShader: `uniform sampler2D uSnap; in vec2 vUv; out vec4 o; void main(){ float a = texture(uSnap, vUv).r; if (a < 0.02) discard; o = vec4(1.0, 0.5, 1.0, a); }`, transparent: true, depthTest: false, depthWrite: false });
fsMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), resetMat);
fsMesh.frustumCulled = false;
 fsScene.add(fsMesh);
MAXM = 128;
stampScene = new THREE.Scene();
stampGeo = new THREE.InstancedBufferGeometry();
stampGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
stampGeo.setIndex([0, 1, 2, 0, 2, 3]);
stampArr = new Float32Array(MAXM * 4);
stampAttr = new THREE.InstancedBufferAttribute(stampArr, 4);
 stampAttr.setUsage(THREE.DynamicDrawUsage);
stampGeo.setAttribute('aS', stampAttr);
 stampGeo.instanceCount = 0;
stampMat = raw({
  uniforms: {},
  vertexShader: `in vec3 position; in vec4 aS; out vec2 vL; out vec2 vF;
  void main(){ vL = position.xy; float h = aS.z; vec2 f = vec2(sin(h), cos(h)); vec2 r = vec2(f.y, -f.x); vF = f;
    vec2 c = aS.xy + f*0.35*aS.w; vec2 w = c + (r*position.x*0.68 + f*position.y*0.45)*aS.w; // [UPGRADE] aS.w = mower size
    gl_Position = vec4(w/${HALF.toFixed(1)}, 0.0, 1.0); }`,
  fragmentShader: `in vec2 vL; in vec2 vF; out vec4 o;
  void main(){ float a = (1.0-smoothstep(0.72,1.0,abs(vL.x))) * (1.0-smoothstep(0.55,1.0,abs(vL.y))) * 0.9; o = vec4(1.0, vF*0.5+0.5, a); }`,
  transparent: true, depthTest: false, depthWrite: false
});
stampMesh = new THREE.Mesh(stampGeo, stampMat);
 stampMesh.frustumCulled = false;
 stampScene.add(stampMesh);
}
