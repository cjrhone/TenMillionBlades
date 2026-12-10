// src/core/renderer.js (generated split of the merged build; edit freely)
import * as THREE from 'three';
import { St } from '../state.js';
import { $, isTouch } from './config.js';

export let canvas, renderer, scene, SKYH, camera, P, raw;



// top-level setup
export function init() {
// ---------- renderer ----------
canvas = $('c');

try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
catch (e) { $('fatal').style.display = 'grid'; throw e; }
St.pr = Math.min(devicePixelRatio || 1, isTouch ? 1.5 : 1.75);
renderer.setPixelRatio(St.pr);
renderer.setSize(innerWidth, innerHeight);
scene = new THREE.Scene(); window.__scene = scene; // debug handle
SKYH = new THREE.Vector3(0.80, 0.88, 0.90);
scene.fog = new THREE.Fog(new THREE.Color().setRGB(SKYH.x, SKYH.y, SKYH.z, THREE.SRGBColorSpace), 70, 320);
camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.05, 900);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
P = 'precision highp float;\nprecision highp int;\n';
raw = (o) => new THREE.RawShaderMaterial(Object.assign({ glslVersion: THREE.GLSL3 }, o, { vertexShader: P + o.vertexShader, fragmentShader: P + o.fragmentShader }));
}
