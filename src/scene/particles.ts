// Flames, smoke and embers as soft point sprites. Purely visual: they follow the simulation's burning cells
// and the wind but don't feed back into the fire.
import * as THREE from "three";

interface Pool {
  points: THREE.Points;
  pos: Float32Array;
  vel: Float32Array;
  life: Float32Array; // remaining seconds
  maxLife: Float32Array;
  size: Float32Array;
  alpha: Float32Array;
  next: number;
  count: number;
}

function makePool(count: number, additive: boolean, color: THREE.Color, sizeScale: number): Pool {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const alpha = new Float32Array(count);
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("size", new THREE.BufferAttribute(size, 1));
  geo.setAttribute("alpha", new THREE.BufferAttribute(alpha, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: color }, uScale: { value: sizeScale }, uAdd: { value: additive ? 1 : 0 } },
    vertexShader: `
      attribute float size; attribute float alpha; varying float vA; varying float vH;
      uniform float uScale;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(size * uScale / -mv.z, 0.0, 400.0);
        vA = alpha; vH = position.y;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uAdd; varying float vA;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p);
        float a = smoothstep(0.5, 0.0, d);
        if (a * vA < 0.003) discard;
        vec3 c = uColor;
        if (uAdd > 0.5) c = mix(vec3(1.0, 0.25, 0.03), vec3(1.0, 0.85, 0.45), a) * 3.0;
        gl_FragColor = vec4(c, a * vA);
      }`,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, pos, vel: new Float32Array(count * 3), life: new Float32Array(count), maxLife: new Float32Array(count), size, alpha, next: 0, count };
}

export interface Particles {
  group: THREE.Group;
  /** flames: col,row,intensity triples from the sim. */
  update(dt: number, flames: Float32Array, wind: { speed: number; toward: number }, running: boolean): void;
  burst(x: number, y: number, z: number): void;
  clear(): void;
}

export function createParticles(toWorld: (col: number, row: number) => THREE.Vector3): Particles {
  const smoke = makePool(5000, false, new THREE.Color(0.36, 0.34, 0.33), 900);
  const fire = makePool(3000, true, new THREE.Color(1, 0.5, 0.1), 260);
  const group = new THREE.Group();
  group.add(smoke.points, fire.points);
  smoke.points.renderOrder = 2;
  fire.points.renderOrder = 3;

  const emit = (p: Pool, at: THREE.Vector3, vx: number, vy: number, vz: number, life: number, size: number, jitter: number) => {
    const i = p.next;
    p.next = (p.next + 1) % p.count;
    p.pos[3 * i] = at.x + (Math.random() - 0.5) * jitter;
    p.pos[3 * i + 1] = at.y + Math.random() * 2;
    p.pos[3 * i + 2] = at.z + (Math.random() - 0.5) * jitter;
    p.vel[3 * i] = vx;
    p.vel[3 * i + 1] = vy;
    p.vel[3 * i + 2] = vz;
    p.life[i] = p.maxLife[i] = life;
    p.size[i] = size;
  };

  const step = (p: Pool, dt: number, grow: number, fade: (k: number) => number, buoy: number) => {
    for (let i = 0; i < p.count; i++) {
      if (p.life[i] <= 0) {
        p.alpha[i] = 0;
        continue;
      }
      p.life[i] -= dt;
      p.pos[3 * i] += p.vel[3 * i] * dt;
      p.pos[3 * i + 1] += p.vel[3 * i + 1] * dt;
      p.pos[3 * i + 2] += p.vel[3 * i + 2] * dt;
      p.vel[3 * i + 1] *= 1 - buoy * dt;
      p.size[i] += grow * dt;
      p.alpha[i] = Math.max(0, fade(1 - p.life[i] / p.maxLife[i]));
    }
    p.points.geometry.attributes.position.needsUpdate = true;
    p.points.geometry.attributes.size.needsUpdate = true;
    p.points.geometry.attributes.alpha.needsUpdate = true;
  };

  let smokeAcc = 0, fireAcc = 0;
  return {
    group,
    update(dt, flames, wind, running) {
      const n = flames.length / 3;
      const wx = Math.cos(wind.toward) * Math.max(2, wind.speed) * 2.5;
      const wz = -Math.sin(wind.toward) * Math.max(2, wind.speed) * 2.5;
      if (n > 0) {
        fireAcc += dt * Math.min(900, n * 6);
        smokeAcc += dt * Math.min(260, n * 1.5) * (running ? 1 : 0.4);
        const at = new THREE.Vector3();
        while (fireAcc >= 1) {
          fireAcc -= 1;
          const k = Math.floor(Math.random() * n);
          at.copy(toWorld(flames[3 * k], flames[3 * k + 1]));
          const I = flames[3 * k + 2];
          const h = Math.min(30, 2 + 0.0775 * Math.pow(I, 0.46) * 1.5);
          emit(fire, at, wx * 0.15, h * (0.8 + Math.random()), wz * 0.15, 0.5 + Math.random() * 0.6, 6 + h * 0.8, 10);
        }
        while (smokeAcc >= 1) {
          smokeAcc -= 1;
          const k = Math.floor(Math.random() * n);
          at.copy(toWorld(flames[3 * k], flames[3 * k + 1]));
          const I = flames[3 * k + 2];
          emit(smoke, at, wx, 10 + Math.min(40, I / 300) + Math.random() * 10, wz, 14 + Math.random() * 10, 20 + Math.random() * 20, 12);
        }
      }
      step(fire, dt, 2, (k) => (1 - k) * 0.9, 0.5);
      step(smoke, dt, 18, (k) => Math.min(1, k * 6) * (1 - k) * 0.55, 0.08);
    },
    burst(x, y, z) {
      const at = new THREE.Vector3(x, y, z);
      for (let i = 0; i < 260; i++) {
        const a = Math.random() * Math.PI * 2, s = 10 + Math.random() * 40;
        emit(fire, at, Math.cos(a) * s, 10 + Math.random() * 50, Math.sin(a) * s, 0.6 + Math.random(), 20 + Math.random() * 30, 4);
      }
      for (let i = 0; i < 80; i++) emit(smoke, at, (Math.random() - 0.5) * 20, 20 + Math.random() * 30, (Math.random() - 0.5) * 20, 12 + Math.random() * 8, 40, 10);
    },
    clear() {
      smoke.life.fill(0);
      fire.life.fill(0);
    },
  };
}
