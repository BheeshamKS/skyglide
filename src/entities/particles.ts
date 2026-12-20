/**
 * ParticleSystem: pooled GPU particles for collect bursts, ring bursts,
 * shard flashes, hit bursts, power-up bursts, ambient dust motes and wind
 * streaks.
 *
 * OWNER: t06.
 * Fixed pool (no allocation during play), additive soft point sprites with
 * per-particle color, size and alpha fade.
 */
import * as THREE from 'three';
import { QUALITY_PRESETS, SPEED } from '../config';
import type { QualityLevel } from '../types';

export type ParticleKind = 'collect' | 'ring' | 'shard' | 'hit' | 'powerup' | 'dust' | 'wind' | 'trail';

export const PARTICLE_CAPACITY = 480;
const MAX_PARTICLES = PARTICLE_CAPACITY;
const DEAD_Y = -9999;

const DEFAULT_COUNT: Record<ParticleKind, number> = {
  collect: 10,
  ring: 20,
  shard: 24,
  hit: 22,
  powerup: 18,
  dust: 1,
  wind: 1,
  trail: 1,
};

/** Base world-space particle size (scaled per particle by a random factor). */
const DEFAULT_SIZE: Record<ParticleKind, number> = {
  collect: 0.5,
  ring: 0.55,
  shard: 0.72,
  hit: 0.65,
  powerup: 0.6,
  dust: 0.26,
  wind: 0.42,
  trail: 0.36,
};

const SPEED_RANGE: Record<ParticleKind, [number, number]> = {
  collect: [2, 6],
  ring: [3, 8],
  shard: [4, 10],
  hit: [4, 11],
  powerup: [3, 8],
  dust: [0.2, 0.8],
  wind: [0.5, 1.5],
  trail: [0.5, 1.5],
};

const LIFE_RANGE: Record<ParticleKind, [number, number]> = {
  collect: [0.35, 0.7],
  ring: [0.4, 0.8],
  shard: [0.5, 1.0],
  hit: [0.4, 0.9],
  powerup: [0.4, 0.8],
  dust: [1.5, 3],
  wind: [0.4, 0.9],
  trail: [0.3, 0.6],
};

/** Downward acceleration per kind. */
const GRAVITY: Record<ParticleKind, number> = {
  collect: 3.5,
  ring: 2.2,
  shard: 2.0,
  hit: 4.5,
  powerup: 2.8,
  dust: 0.15,
  wind: 0,
  trail: 0.5,
};

/** Upward kick applied at spawn (bursts rise slightly). */
const RISE: Record<ParticleKind, number> = {
  collect: 1.2,
  ring: 1.0,
  shard: 0.8,
  hit: 1.4,
  powerup: 1.2,
  dust: 0.1,
  wind: 0,
  trail: 0.3,
};

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPixelScale;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * (uPixelScale / max(1.0, -mv.z)), 1.0, 72.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(vColor, vAlpha * soft);
  }
`;

export class ParticleSystem {
  readonly object3D: THREE.Points;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;

  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly sizes = new Float32Array(MAX_PARTICLES);
  private readonly alphas = new Float32Array(MAX_PARTICLES);
  private readonly velocities = new Float32Array(MAX_PARTICLES * 3);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly maxLife = new Float32Array(MAX_PARTICLES);
  private readonly baseSize = new Float32Array(MAX_PARTICLES);
  private readonly gravity = new Float32Array(MAX_PARTICLES);

  private cursor = 0;
  private alive = 0;
  private scale = 1;
  private dustAccum = 0;
  private windAccum = 0;
  private readonly tmpColor = new THREE.Color();

  constructor() {
    for (let i = 0; i < MAX_PARTICLES; i++) this.positions[i * 3 + 1] = DEAD_Y;

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.colorAttr = new THREE.BufferAttribute(this.colors, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aColor', this.colorAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: { uPixelScale: { value: 320 } },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.object3D = new THREE.Points(this.geometry, this.material);
    this.object3D.frustumCulled = false;
    this.object3D.renderOrder = 10;
  }

  /** Fixed pool capacity. */
  get capacity(): number {
    return MAX_PARTICLES;
  }

  /** Allocated pool size (constant; the pool never grows). */
  get poolSize(): number {
    return MAX_PARTICLES;
  }

  /** Number of live particles. */
  get activeCount(): number {
    return this.alive;
  }

  /** Small debug stat for tests and tuning. */
  debugStats(): { active: number; capacity: number } {
    return { active: this.alive, capacity: MAX_PARTICLES };
  }

  /** Spawn a burst of particles. `color` is any THREE color representation. */
  burst(
    kind: ParticleKind,
    position: THREE.Vector3,
    color: THREE.ColorRepresentation = '#ffd76a',
    count?: number,
    size?: number,
  ): void {
    const total = Math.max(1, Math.round((count ?? DEFAULT_COUNT[kind]) * this.scale));
    const speedRange = SPEED_RANGE[kind];
    const lifeRange = LIFE_RANGE[kind];
    const vMin = speedRange[0];
    const vMax = speedRange[1];
    const lMin = lifeRange[0];
    const lMax = lifeRange[1];
    const baseSize = size ?? DEFAULT_SIZE[kind];
    const grav = GRAVITY[kind];
    const rise = RISE[kind];

    this.tmpColor.set(color);
    const cr = this.tmpColor.r;
    const cg = this.tmpColor.g;
    const cb = this.tmpColor.b;

    for (let n = 0; n < total; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      if (this.life[i] <= 0) this.alive += 1;
      const i3 = i * 3;

      this.positions[i3] = position.x;
      this.positions[i3 + 1] = position.y;
      this.positions[i3 + 2] = position.z;

      // Random direction on a unit sphere.
      const theta = Math.random() * Math.PI * 2;
      const z = Math.random() * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const speed = vMin + Math.random() * (vMax - vMin);
      this.velocities[i3] = Math.cos(theta) * r * speed;
      this.velocities[i3 + 1] = Math.sin(theta) * r * speed + rise;
      this.velocities[i3 + 2] = z * speed;

      this.colors[i3] = cr;
      this.colors[i3 + 1] = cg;
      this.colors[i3 + 2] = cb;

      const l = lMin + Math.random() * (lMax - lMin);
      this.life[i] = l;
      this.maxLife[i] = l;
      this.baseSize[i] = baseSize * (0.8 + Math.random() * 0.4);
      this.sizes[i] = this.baseSize[i];
      this.alphas[i] = 1;
      this.gravity[i] = grav;
    }

    this.markDirty(true);
  }

  /**
   * Advance particles and spawn ambient effects (dust motes, wind streaks).
   * Called only while playing (or drifting on the menu).
   */
  update(dt: number, speed: number, playerPosition: THREE.Vector3, boosting: boolean): void {
    const positions = this.positions;
    const velocities = this.velocities;
    const scroll = speed * dt;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.life[i] <= 0) continue;
      let l = this.life[i] - dt;
      const i3 = i * 3;
      if (l <= 0) {
        this.life[i] = 0;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        positions[i3 + 1] = DEAD_Y;
        if (this.alive > 0) this.alive -= 1;
        continue;
      }
      this.life[i] = l;
      const g = this.gravity[i];
      if (g !== 0) velocities[i3 + 1] -= g * dt;
      positions[i3] += velocities[i3] * dt;
      positions[i3 + 1] += velocities[i3 + 1] * dt;
      positions[i3 + 2] += velocities[i3 + 2] * dt + scroll;

      const ratio = l / this.maxLife[i];
      this.alphas[i] = ratio;
      this.sizes[i] = this.baseSize[i] * (0.55 + 0.45 * ratio);
    }

    this.spawnAmbient(dt, speed, playerPosition, boosting);
    this.markDirty(false);
  }

  reset(): void {
    this.life.fill(0);
    this.alphas.fill(0);
    this.sizes.fill(0);
    for (let i = 0; i < MAX_PARTICLES; i++) this.positions[i * 3 + 1] = DEAD_Y;
    this.cursor = 0;
    this.alive = 0;
    this.dustAccum = 0;
    this.windAccum = 0;
    this.markDirty(true);
  }

  setQuality(level: QualityLevel): void {
    this.scale = QUALITY_PRESETS[level].particleScale;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.object3D.removeFromParent();
  }

  private spawnAmbient(
    dt: number,
    speed: number,
    playerPosition: THREE.Vector3,
    boosting: boolean,
  ): void {
    const scale = this.scale;
    if (scale <= 0) return;
    const speedRatio = Math.min(1, Math.max(0, speed / SPEED.max));
    const moving = speed > SPEED.menuDrift;

    if (!moving) {
      this.dustAccum = 0;
      this.windAccum = 0;
      return;
    }

    // Dust motes around the flight path.
    this.dustAccum += (boosting ? 38 : 16) * scale * (0.4 + speedRatio * 0.6) * dt;
    let budget = 3;
    while (this.dustAccum >= 1 && budget > 0) {
      this.dustAccum -= 1;
      budget -= 1;
      this.spawnAmbientParticle(
        playerPosition.x + (Math.random() - 0.5) * 20,
        playerPosition.y + (Math.random() - 0.5) * 11,
        playerPosition.z - 28 - Math.random() * 46,
        boosting ? '#fff0c8' : '#ffe6c8',
        boosting ? 26 : 6,
        0.24 + Math.random() * 0.14,
        1.0 + Math.random() * 0.9,
      );
    }
    if (this.dustAccum > 4) this.dustAccum = 4;

    // Speed-scaled wind streaks while flying fast or boosting.
    if (boosting || speedRatio > 0.35) {
      this.windAccum += (boosting ? 34 : 8) * scale * (0.3 + speedRatio) * dt;
      budget = 3;
      while (this.windAccum >= 1 && budget > 0) {
        this.windAccum -= 1;
        budget -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        this.spawnAmbientParticle(
          playerPosition.x + side * (5 + Math.random() * 12),
          playerPosition.y + (Math.random() - 0.5) * 10,
          playerPosition.z - 22 - Math.random() * 36,
          boosting ? '#fff4d8' : '#ffe9d2',
          boosting ? 20 : 4,
          0.38 + Math.random() * 0.22,
          0.28 + Math.random() * 0.22,
        );
      }
      if (this.windAccum > 4) this.windAccum = 4;
    } else {
      this.windAccum = 0;
    }
  }

  private spawnAmbientParticle(
    x: number,
    y: number,
    z: number,
    color: THREE.ColorRepresentation,
    velZ: number,
    size: number,
    life: number,
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    if (this.life[i] <= 0) this.alive += 1;
    const i3 = i * 3;

    this.tmpColor.set(color);
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = (Math.random() - 0.5) * 1.5;
    this.velocities[i3 + 1] = (Math.random() - 0.3) * 1.2;
    this.velocities[i3 + 2] = velZ;
    this.colors[i3] = this.tmpColor.r;
    this.colors[i3 + 1] = this.tmpColor.g;
    this.colors[i3 + 2] = this.tmpColor.b;

    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSize[i] = size;
    this.sizes[i] = size;
    this.alphas[i] = 0.85;
    this.gravity[i] = 0;
  }

  private markDirty(colors: boolean): void {
    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    if (colors) this.colorAttr.needsUpdate = true;
  }
}
