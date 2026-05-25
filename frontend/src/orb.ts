/**
 * JARVIS — holographic living planet orb.
 */

import * as THREE from "three";

export type OrbState = "idle" | "listening" | "thinking" | "speaking";

export interface Orb {
  setState(s: OrbState): void;
  setAnalyser(a: AnalyserNode | null): void;
  destroy(): void;
}

const vertexShader = `
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const planetFragmentShader = `
precision highp float;
varying vec2 vUv;
varying vec3 vNormal;
uniform float uTime;
uniform float uPulse;
uniform vec3 uColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 6; i++) {
    v += a * noise(p);
    p *= 2.03;
    a *= 0.52;
  }
  return v;
}

void main() {
  vec2 uv = vUv;
  float land = fbm(vec2(uv.x * 5.4 + sin(uv.y * 9.0) * 0.35, uv.y * 3.1));
  land += 0.22 * fbm(vec2(uv.x * 13.0 - 1.7, uv.y * 8.0 + 2.1));
  float continents = smoothstep(0.58, 0.69, land);

  float gridLon = 1.0 - smoothstep(0.0, 0.018, abs(fract(uv.x * 24.0) - 0.5));
  float gridLat = 1.0 - smoothstep(0.0, 0.018, abs(fract(uv.y * 12.0) - 0.5));
  float grid = max(gridLon, gridLat) * 0.22;

  float scan = smoothstep(0.02, 0.0, abs(fract(uv.y * 2.0 - uTime * 0.18) - 0.5)) * 0.35;
  float rim = pow(1.0 - abs(dot(normalize(vNormal), vec3(0.0, 0.0, 1.0))), 2.2);
  float glow = 0.16 + continents * 0.78 + grid + scan + rim * 0.9 + uPulse * 0.25;

  vec3 ocean = vec3(0.015, 0.055, 0.075);
  vec3 landColor = uColor * vec3(0.7, 1.15, 1.25);
  vec3 color = mix(ocean, landColor, continents);
  color += uColor * (grid + scan + rim * 0.65 + uPulse * 0.18);

  gl_FragColor = vec4(color, clamp(glow, 0.18, 0.95));
}
`;

const atmosphereFragmentShader = `
precision highp float;
varying vec3 vNormal;
uniform float uPulse;
uniform vec3 uColor;
void main() {
  float rim = pow(1.0 - abs(dot(normalize(vNormal), vec3(0.0, 0.0, 1.0))), 3.0);
  gl_FragColor = vec4(uColor, rim * (0.45 + uPulse * 0.35));
}
`;

export function createOrb(canvas: HTMLCanvasElement): Orb {
  let destroyed = false;
  let state: OrbState = "idle";
  let analyser: AnalyserNode | null = null;
  let freqData: Uint8Array<ArrayBuffer> | null = null;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x050508, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 1, 1000);
  camera.position.z = 82;

  const group = new THREE.Group();
  scene.add(group);

  const uniforms = {
    uTime: { value: 0 },
    uPulse: { value: 0 },
    uColor: { value: new THREE.Color(0x55c8ff) },
  };

  const planet = new THREE.Mesh(
    new THREE.SphereGeometry(21, 128, 64),
    new THREE.ShaderMaterial({ vertexShader, fragmentShader: planetFragmentShader, uniforms, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  group.add(planet);

  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(23, 128, 64),
    new THREE.ShaderMaterial({ vertexShader, fragmentShader: atmosphereFragmentShader, uniforms, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide })
  );
  group.add(atmosphere);

  const ringMat = new THREE.LineBasicMaterial({ color: 0x55c8ff, transparent: true, opacity: 0.24, blending: THREE.AdditiveBlending });
  for (let i = -3; i <= 3; i++) {
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 192 }, (_, k) => {
        const a = (k / 192) * Math.PI * 2;
        return new THREE.Vector3(Math.cos(a) * 24, i * 5.5, Math.sin(a) * 24);
      })
    ), ringMat);
    group.add(ring);
  }

  const starsGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(900 * 3);
  for (let i = 0; i < 900; i++) {
    const r = 34 + Math.random() * 23;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    starPos[i * 3 + 2] = r * Math.cos(phi);
  }
  starsGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starsGeo, new THREE.PointsMaterial({ color: 0x75ddff, size: 0.22, transparent: true, opacity: 0.52, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(stars);

  const clock = new THREE.Clock();

  function audioLevel() {
    if (!analyser || !freqData) return 0;
    analyser.getByteFrequencyData(freqData);
    let sum = 0;
    for (let i = 0; i < freqData.length; i++) sum += freqData[i];
    return sum / freqData.length / 255;
  }

  function animate() {
    if (destroyed) return;
    requestAnimationFrame(animate);
    const t = clock.getElapsedTime();
    const level = audioLevel();
    const statePulse = state === "speaking" ? level * 1.7 : state === "thinking" ? 0.38 + Math.sin(t * 4) * 0.12 : state === "listening" ? 0.2 + Math.sin(t * 2.2) * 0.08 : 0.08;
    uniforms.uTime.value = t;
    uniforms.uPulse.value = THREE.MathUtils.lerp(uniforms.uPulse.value, statePulse, 0.08);

    const color = state === "thinking" ? 0xffcc66 : state === "speaking" ? 0x80f7ff : state === "listening" ? 0x63ffb5 : 0x55c8ff;
    uniforms.uColor.value.lerp(new THREE.Color(color), 0.04);
    group.rotation.y += state === "thinking" ? 0.009 : 0.0038;
    group.rotation.x = Math.sin(t * 0.23) * 0.11;
    const scale = 1 + uniforms.uPulse.value * 0.055;
    group.scale.setScalar(scale);
    stars.rotation.y -= 0.0009;
    renderer.render(scene, camera);
  }

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  window.addEventListener("resize", onResize);
  animate();

  return {
    setState(s: OrbState) { state = s; },
    setAnalyser(a: AnalyserNode | null) { analyser = a; if (a) freqData = new Uint8Array(a.frequencyBinCount); },
    destroy() { destroyed = true; window.removeEventListener("resize", onResize); renderer.dispose(); },
  };
}
