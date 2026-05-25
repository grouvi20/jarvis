import { useEffect, useRef } from "react";
import * as THREE from "three";

type OrbState = "idle" | "wake" | "listening" | "thinking" | "speaking";

interface OrbProps {
  state: OrbState;
  /** 0..1 — current audio level from mic or TTS */
  level: number;
}

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uLevel;
  uniform float uStateMix;
  varying vec3 vNormal;
  varying vec3 vPos;
  varying float vDisplace;

  // 3D simplex noise (Ashima)
  vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x){ return mod289(((x*34.0)+1.0)*x); }
  vec4 taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v){
    const vec2 C = vec2(1.0/6.0, 1.0/3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod289(i);
    vec4 p = permute( permute( permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ *ns.x + ns.yyyy;
    vec4 y = y_ *ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0)*2.0 + 1.0;
    vec4 s1 = floor(b1)*2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
  }

  void main() {
    vNormal = normal;
    float t = uTime * 0.35;
    // Layered noise → liquid plasma deformation
    float n =
      snoise(position * 1.6 + vec3(0.0, t, 0.0)) * 0.55 +
      snoise(position * 3.1 + vec3(t, 0.0, t * 0.7)) * 0.28 +
      snoise(position * 6.0 + vec3(-t * 1.2, t * 0.6, 0.0)) * 0.14;

    // Audio reactivity
    float pulse = uLevel * (0.6 + uStateMix * 0.6);
    float displace = n * (0.18 + pulse * 0.45) + pulse * 0.12;
    vDisplace = displace;

    vec3 displaced = position + normal * displace;
    vPos = displaced;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uLevel;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  varying vec3 vNormal;
  varying vec3 vPos;
  varying float vDisplace;

  void main() {
    vec3 viewDir = normalize(cameraPosition - vPos);
    float fres = pow(1.0 - max(dot(normalize(vNormal), viewDir), 0.0), 2.4);

    // Internal gradient driven by displacement + time
    float t = uTime * 0.12;
    float k = clamp(vDisplace * 1.8 + 0.5 + sin(t + vPos.x * 1.6) * 0.18, 0.0, 1.0);
    vec3 inner = mix(uColorA, uColorB, k);
    vec3 col = mix(inner, uColorC, fres);

    // Rim glow boosted by level
    col += uColorC * fres * (0.7 + uLevel * 1.2);

    // Sparkle highlights along noise ridges
    float ridge = smoothstep(0.18, 0.32, vDisplace);
    col += vec3(0.4, 0.55, 1.0) * ridge * 0.35;

    gl_FragColor = vec4(col, 0.96);
  }
`;

export default function Orb({ state, level }: OrbProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  const levelRef = useRef(level);

  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { levelRef.current = level; }, [level]);

  useEffect(() => {
    const mount = mountRef.current!;
    const width = mount.clientWidth;
    const height = mount.clientHeight;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    camera.position.set(0, 0, 4.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    mount.appendChild(renderer.domElement);

    // Core orb
    const geometry = new THREE.IcosahedronGeometry(1, 64);
    const uniforms = {
      uTime: { value: 0 },
      uLevel: { value: 0 },
      uStateMix: { value: 0 },
      uColorA: { value: new THREE.Color("#1a2b6b") },
      uColorB: { value: new THREE.Color("#7aa2ff") },
      uColorC: { value: new THREE.Color("#a78bfa") },
    };
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms,
      transparent: true,
    });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);

    // Halo (back layer)
    const haloGeo = new THREE.SphereGeometry(1.35, 64, 64);
    const haloMat = new THREE.ShaderMaterial({
      uniforms: { uTime: uniforms.uTime, uLevel: uniforms.uLevel },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec3 vN; varying vec3 vP;
        void main() {
          vN = normal; vP = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime; uniform float uLevel;
        varying vec3 vN; varying vec3 vP;
        void main() {
          float f = pow(1.0 - abs(vN.z), 3.0);
          vec3 col = mix(vec3(0.18,0.32,0.86), vec3(0.55,0.42,1.0), 0.5 + 0.5 * sin(uTime*0.4 + vP.y*2.0));
          gl_FragColor = vec4(col, f * (0.35 + uLevel * 0.55));
        }
      `,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    scene.add(halo);

    // Particles
    const particleCount = 220;
    const positions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      const r = 1.55 + Math.random() * 0.7;
      const t = Math.random() * Math.PI * 2;
      const p = Math.acos(2 * Math.random() - 1);
      positions[i * 3 + 0] = r * Math.sin(p) * Math.cos(t);
      positions[i * 3 + 1] = r * Math.sin(p) * Math.sin(t);
      positions[i * 3 + 2] = r * Math.cos(p);
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x7aa2ff,
      size: 0.018,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const points = new THREE.Points(pGeo, pMat);
    scene.add(points);

    // Animation loop
    const clock = new THREE.Clock();
    let rafId = 0;
    let smoothedLevel = 0;
    let smoothedStateMix = 0;

    const stateTargets: Record<OrbState, { mix: number; speed: number; colors: [string, string, string] }> = {
      idle:      { mix: 0.0, speed: 0.35, colors: ["#0e1a3a", "#7aa2ff", "#cfe0ff"] },
      wake:      { mix: 0.18, speed: 0.55, colors: ["#0e1a3a", "#9ec0ff", "#dceaff"] },
      listening: { mix: 0.55, speed: 0.55, colors: ["#0b3a2e", "#6ee7b7", "#a7f3d0"] },
      thinking:  { mix: 0.45, speed: 0.65, colors: ["#4a2b00", "#fbbf24", "#fcd34d"] },
      speaking:  { mix: 1.00, speed: 1.10, colors: ["#1a2b6b", "#7aa2ff", "#e0e7ff"] },
    };

    const animate = () => {
      const dt = clock.getDelta();
      const target = stateTargets[stateRef.current];

      // smooth level (fast attack, slow decay)
      const targetLevel = levelRef.current;
      const attack = targetLevel > smoothedLevel ? 0.6 : 0.06;
      smoothedLevel += (targetLevel - smoothedLevel) * attack;

      smoothedStateMix += (target.mix - smoothedStateMix) * 0.04;

      // Smooth colors
      const cA = new THREE.Color(target.colors[0]);
      const cB = new THREE.Color(target.colors[1]);
      const cC = new THREE.Color(target.colors[2]);
      uniforms.uColorA.value.lerp(cA, 0.04);
      uniforms.uColorB.value.lerp(cB, 0.04);
      uniforms.uColorC.value.lerp(cC, 0.04);

      uniforms.uTime.value += dt * target.speed * 2.2;
      uniforms.uLevel.value = smoothedLevel;
      uniforms.uStateMix.value = smoothedStateMix;

      mesh.rotation.y += dt * (0.08 + smoothedLevel * 0.4);
      mesh.rotation.x += dt * 0.04;
      halo.rotation.y -= dt * 0.05;
      points.rotation.y += dt * 0.03;
      points.rotation.x += dt * 0.015;

      const scale = 1 + smoothedLevel * 0.12;
      mesh.scale.setScalar(scale);
      halo.scale.setScalar(1 + smoothedLevel * 0.18);

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };
    animate();

    const onResize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(mount);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      geometry.dispose();
      material.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      pGeo.dispose();
      pMat.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={mountRef} style={{ width: "100%", height: "100%" }} />;
}
