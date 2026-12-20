/**
 * Obstacles: floating rock pillars, spinning wind-blade rings, storm clouds.
 * Owns obstacle meshes, movement, collision detection and hit resolution
 * (lives, shield, invincibility, storm slow).
 *
 * OWNER: t05.
 * Baseline stub by lead: pooled meshes, one geometry/material per type,
 * simple collision. t05 replaces the visuals (InstancedMesh, spinning blades,
 * storms), tunes collisions and adds polish. Keep the public API stable.
 */
import * as THREE from 'three';
import { CAMERA, FLIGHT, OBSTACLES, PLAYER, SPEED } from '../config';
import type { ChaseCamera } from '../core/camera';
import type { EventBus } from '../core/events';
import type { GameState } from '../systems/gameState';
import type { AudioSystem } from '../systems/audio';
import type { ObstacleType, QualityLevel } from '../types';
import type { ParticleSystem } from './particles';
import type { Player } from './player';

export interface ObstacleSpawnOptions {
  /** Visual variation index (e.g. pillar silhouette, cloud tint). */
  variant?: number;
  /** Override spin speed for wind rings (rad/s). */
  spin?: number;
  /** Override collision radius. */
  radius?: number;
}

interface ObstacleSlot {
  id: number;
  active: boolean;
  type: ObstacleType;
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  radius: number;
  spin: number;
  variant: number;
}

export class ObstacleManager {
  readonly object3D = new THREE.Group();

  private readonly pool: ObstacleSlot[] = [];
  private readonly free: ObstacleSlot[] = [];
  private readonly active: ObstacleSlot[] = [];
  private nextId = 1;

  private readonly geometries: Record<ObstacleType, THREE.BufferGeometry>;
  private readonly materials: Record<ObstacleType, THREE.Material>;

  constructor(
    private readonly events: EventBus,
    private readonly state: GameState,
    private readonly particles: ParticleSystem,
    private readonly camera: ChaseCamera,
    private readonly audio: AudioSystem,
  ) {
    const pillarGeo = new THREE.CylinderGeometry(0.55, OBSTACLES.pillarRadius, OBSTACLES.pillarHeight, 6, 1);
    const ringGeo = new THREE.TorusGeometry(OBSTACLES.windRingRadius, OBSTACLES.windRingTube, 6, 20);
    const stormGeo = new THREE.IcosahedronGeometry(OBSTACLES.stormCloudRadius, 1);
    this.geometries = { pillar: pillarGeo, windRing: ringGeo, stormCloud: stormGeo };

    this.materials = {
      pillar: new THREE.MeshStandardMaterial({ color: '#7a5a86', flatShading: true, roughness: 0.9 }),
      windRing: new THREE.MeshStandardMaterial({
        color: '#5fd8d0',
        emissive: '#1a8a9a',
        emissiveIntensity: 0.6,
        flatShading: true,
        roughness: 0.4,
      }),
      stormCloud: new THREE.MeshStandardMaterial({
        color: '#3a2a5e',
        emissive: '#2a1a4a',
        flatShading: true,
        transparent: true,
        opacity: 0.88,
        roughness: 1,
      }),
    };
  }

  /** Number of obstacles currently in play. */
  get activeCount(): number {
    return this.active.length;
  }

  /**
   * Spawn an obstacle at world position (x, y, z).
   * Returns a slot id (informational; obstacles recycle automatically).
   */
  spawn(type: ObstacleType, x: number, y: number, z: number, opts: ObstacleSpawnOptions = {}): number {
    const slot = this.acquire();
    slot.active = true;
    slot.type = type;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.variant = opts.variant ?? 0;
    slot.spin = opts.spin ?? (type === 'windRing' ? OBSTACLES.windRingSpinSpeed : 0);
    slot.radius =
      opts.radius ?? (type === 'pillar' ? OBSTACLES.pillarRadius : type === 'windRing' ? OBSTACLES.windRingRadius : OBSTACLES.stormCloudRadius);

    const mesh = slot.mesh;
    mesh.geometry = this.geometries[type];
    mesh.material = this.materials[type];
    mesh.visible = true;
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.setScalar(type === 'stormCloud' ? OBSTACLES.stormCloudScale * (1 + (slot.variant % 3) * 0.08) : 1);

    this.active.push(slot);
    return slot.id;
  }

  /** Move obstacles, spin blades, resolve collisions, recycle behind the player. */
  update(dt: number, speed: number, player: Player): void {
    const dz = speed * dt;
    const p = player.position;
    const pr = PLAYER.collisionRadius;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const o = this.active[i];
      o.z += dz;
      if (o.spin !== 0) o.mesh.rotation.z += o.spin * dt;
      o.mesh.position.z = o.z;

      if (o.z > FLIGHT.recycleZ) {
        this.releaseAt(i);
        continue;
      }

      // Broad phase: skip obstacles far from the player in z.
      const dzp = p.z - o.z;
      if (Math.abs(dzp) > 4) continue;

      if (this.collides(o, p.x, p.y, p.z, pr)) {
        this.resolveHit(o, player);
      }
    }
  }

  /** Remove all active obstacles (new run / quit to menu). */
  reset(): void {
    for (let i = this.active.length - 1; i >= 0; i--) this.releaseAt(i);
  }

  /** Apply quality level (t05: hide detail / reduce storm particles). */
  setQuality(_level: QualityLevel): void {}

  dispose(): void {
    this.reset();
    for (const g of Object.values(this.geometries)) g.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    for (const slot of this.pool) slot.mesh.removeFromParent();
    this.object3D.removeFromParent();
  }

  private collides(o: ObstacleSlot, px: number, py: number, pz: number, pr: number): boolean {
    const dx = px - o.x;
    const dy = py - o.y;
    const dz = pz - o.z;
    if (o.type === 'pillar') {
      // Tall column: horizontal distance only (vertical axis is aligned with y).
      const reach = o.radius + pr;
      return dx * dx + dy * dy < reach * reach && Math.abs(dz) < reach;
    }
    if (o.type === 'windRing') {
      // Ring lies in the xy plane: only the rim is dangerous, the hole is safe.
      const radial = Math.sqrt(dx * dx + dy * dy);
      const inner = o.radius - OBSTACLES.windRingTube - pr;
      const outer = o.radius + OBSTACLES.windRingTube + pr;
      return radial > inner && radial < outer && Math.abs(dz) < 1.25;
    }
    // Storm cloud: sphere.
    const reach = o.radius * 0.85 + pr;
    return dx * dx + dy * dy + dz * dz < reach * reach;
  }

  private resolveHit(o: ObstacleSlot, player: Player): void {
    const outcome = this.state.applyHit();
    if (outcome === 'ignored') return;

    const pos = new THREE.Vector3(o.x, o.y, o.z);
    if (outcome === 'shielded') {
      this.audio.play('shield');
      this.particles.burst('hit', pos, '#6ae0ff', 14);
      this.camera.shake(CAMERA.shakeHit * 0.5);
    } else {
      this.audio.play('hit');
      this.particles.burst('hit', pos, '#ff6a6a');
      this.camera.shake(CAMERA.shakeHit);
      player.onHit();
    }
    if (o.type === 'stormCloud') {
      this.state.applySlow(SPEED.stormSlowDuration);
    }
    this.events.emit('hit', { obstacle: o.type, outcome, position: pos });
  }

  private acquire(): ObstacleSlot {
    const reused = this.free.pop();
    if (reused) return reused;
    const mesh = new THREE.Mesh(this.geometries.pillar, this.materials.pillar);
    mesh.visible = false;
    this.object3D.add(mesh);
    const slot: ObstacleSlot = {
      id: this.nextId++,
      active: false,
      type: 'pillar',
      mesh,
      x: 0,
      y: 0,
      z: 0,
      radius: 1,
      spin: 0,
      variant: 0,
    };
    this.pool.push(slot);
    return slot;
  }

  private releaseAt(index: number): void {
    const slot = this.active[index];
    const last = this.active.pop();
    if (last && index < this.active.length) this.active[index] = last;
    slot.active = false;
    slot.mesh.visible = false;
    this.free.push(slot);
  }
}
