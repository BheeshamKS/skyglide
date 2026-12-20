/**
 * ParticleSystem: pooled GPU particles for collect bursts, hit bursts,
 * dust motes, wind streaks and trail sparkles.
 *
 * OWNER: t06.
 * Baseline stub by lead: one pooled THREE.Points cloud with bursts.
 * Keep the public API stable. No allocations in `update()`.
 */
import * as THREE from 'three';
import { QUALITY_PRESETS, SPEED } from '../config';
import type { QualityLevel } from '../types';

export type ParticleKind = 'collect' | 'ring' | 'shard' | 'hit' | 'powerup' | 'dust' | 'wind' | 'trail';

const MAX_PARTICLES = 480;

const DEFAULT_COUNT: Record<ParticleKind, number> = {
  collect: 10,
  ring: 18,
  shard: 22,
  hit: 20,
  powerup: 16,
  dust: 1,
  wind: 1,
  trail: 1,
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

const DEAD_Y = -9999;

export class ParticleSystem {
  readonly object3D: THREE.Points;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly velocities = new Float32Array(MAX_PARTICLES * 3);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly maxLife = new Float32Array(MAX_PARTICLES);
  private cursor = 0;
  private scale = 1;
  private readonly tmpColor = new THREE.Color();

  constructor() {
    for (let i = 0; i < MAX_PARTICLES; i++) this.positions[i * 3 + 1] = DEAD_Y;
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.material = new THREE.PointsMaterial({
      size: 0.42,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.object3D = new THREE.Points(this.geometry, this.material);
    this.object3D.frustumCulled = false;
  }

  /** Spawn a burst of particles. `color` is any THREE color representation. */
  burst(kind: ParticleKind, position: THREE.Vector3, color: THREE.ColorRepresentation = '#ffd76a', count?: number): void {
    const total = Math.max(1, Math.round((count ?? DEFAULT_COUNT[kind]) * this.scale));
    const [vMin, vMax] = SPEED_RANGE[kind];
    const [lMin, lMax] = LIFE_RANGE[kind];
    this.tmpColor.set(color);

    for (let n = 0; n < total; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      const i3 = i * 3;
      this.positions[i3] = position.x;
      this.positions[i3 + 1] = position.y;
      this.positions[i3 + 2] = position.z;
      // Random direction on a sphere.
      const theta = Math.random() * Math.PI * 2;
      const z = Math.random() * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - z * z));
      const speed = vMin + Math.random() * (vMax - vMin);
      this.velocities[i3] = Math.cos(theta) * r * speed;
      this.velocities[i3 + 1] = Math.sin(theta) * r * speed + 1.2;
      this.velocities[i3 + 2] = z * speed;
      this.colors[i3] = this.tmpColor.r;
      this.colors[i3 + 1] = this.tmpColor.g;
      this.colors[i3 + 2] = this.tmpColor.b;
      const l = lMin + Math.random() * (lMax - lMin);
      this.life[i] = l;
      this.maxLife[i] = l;
    }
    this.markDirty();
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
      this.life[i] -= dt;
      const i3 = i * 3;
      if (this.life[i] <= 0) {
        positions[i3 + 1] = DEAD_Y;
        continue;
      }
      velocities[i3 + 1] -= 3.5 * dt; // light gravity
      positions[i3] += velocities[i3] * dt;
      positions[i3 + 1] += velocities[i3 + 1] * dt;
      positions[i3 + 2] += velocities[i3 + 2] * dt + scroll;
    }

    // Ambient dust motes around the player.
    if (this.scale > 0 && speed > SPEED.menuDrift) {
      const dustChance = (boosting ? 0.95 : 0.5) * this.scale;
      if (Math.random() < dustChance) {
        this.spawnAmbient(
          playerPosition.x + (Math.random() - 0.5) * 22,
          playerPosition.y + (Math.random() - 0.5) * 12,
          playerPosition.z - 30 - Math.random() * 50,
          boosting ? '#fff0c8' : '#ffe6c8',
          boosting ? 26 : 6,
        );
      }
    }

    this.markDirty();
  }

  reset(): void {
    this.life.fill(0);
    for (let i = 0; i < MAX_PARTICLES; i++) this.positions[i * 3 + 1] = DEAD_Y;
    this.markDirty();
  }

  setQuality(level: QualityLevel): void {
    this.scale = QUALITY_PRESETS[level].particleScale;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.object3D.removeFromParent();
  }

  private spawnAmbient(x: number, y: number, z: number, color: THREE.ColorRepresentation, velZ: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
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
    const l = 0.8 + Math.random() * 0.8;
    this.life[i] = l;
    this.maxLife[i] = l;
  }

  private markDirty(): void {
    this.geometry.attributes.position.needsUpdate = true;
    (this.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }
}
