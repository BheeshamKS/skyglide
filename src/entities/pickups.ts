/**
 * Pickups: glowing orbs, golden rings, rare star shards.
 * Owns pickup visuals (InstancedMesh pools), movement, magnet pull,
 * collection detection, combo registration and ring streak / miss tracking.
 *
 * OWNER: t06.
 * Baseline stub by lead: pooled meshes with one geometry/material per type.
 * t06 replaces visuals with InstancedMesh + shaders, adds magnet/orb
 * magnetism, squash-and-stretch, ring miss logic polish. Keep the API stable.
 */
import * as THREE from 'three';
import { FLIGHT, PICKUPS, PLAYER } from '../config';
import type { EventBus } from '../core/events';
import type { GameState } from '../systems/gameState';
import type { AudioSystem } from '../systems/audio';
import type { PickupType, QualityLevel } from '../types';
import type { ParticleSystem } from './particles';
import type { Player } from './player';

export interface PickupSpawnOptions {
  variant?: number;
  /** Override collection / visual radius. */
  radius?: number;
}

interface PickupSlot {
  id: number;
  active: boolean;
  type: PickupType;
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  radius: number;
  prevZ: number;
  phase: number;
  pulse: number;
}

const TYPE_COLORS: Record<PickupType, string> = {
  orb: '#ffd76a',
  ring: '#ffb03a',
  shard: '#8ae8ff',
};

export class PickupManager {
  readonly object3D = new THREE.Group();

  private readonly pool: PickupSlot[] = [];
  private readonly free: PickupSlot[] = [];
  private readonly active: PickupSlot[] = [];
  private nextId = 1;

  private readonly geometries: Record<PickupType, THREE.BufferGeometry>;
  private readonly materials: Record<PickupType, THREE.Material>;

  constructor(
    private readonly events: EventBus,
    private readonly state: GameState,
    private readonly particles: ParticleSystem,
    private readonly audio: AudioSystem,
  ) {
    const orbGeo = new THREE.OctahedronGeometry(PICKUPS.orbRadius, 0);
    const ringGeo = new THREE.TorusGeometry(PICKUPS.ringRadius, PICKUPS.ringTube, 8, 28);
    const shardGeo = new THREE.OctahedronGeometry(PICKUPS.shardRadius, 0);
    shardGeo.scale(0.8, 1.7, 0.8);
    this.geometries = { orb: orbGeo, ring: ringGeo, shard: shardGeo };

    this.materials = {
      orb: new THREE.MeshBasicMaterial({ color: TYPE_COLORS.orb }),
      ring: new THREE.MeshStandardMaterial({
        color: TYPE_COLORS.ring,
        emissive: '#ff8a2a',
        emissiveIntensity: 0.8,
        roughness: 0.3,
        metalness: 0.6,
      }),
      shard: new THREE.MeshStandardMaterial({
        color: TYPE_COLORS.shard,
        emissive: '#3a9aff',
        emissiveIntensity: 0.9,
        flatShading: true,
        roughness: 0.25,
      }),
    };
  }

  get activeCount(): number {
    return this.active.length;
  }

  /** Spawn a pickup at world position (x, y, z). Returns a slot id. */
  spawn(type: PickupType, x: number, y: number, z: number, opts: PickupSpawnOptions = {}): number {
    const slot = this.acquire();
    slot.active = true;
    slot.type = type;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.prevZ = z;
    slot.radius = opts.radius ?? (type === 'orb' ? PICKUPS.orbRadius : type === 'ring' ? PICKUPS.ringRadius : PICKUPS.shardRadius);
    slot.phase = Math.random() * Math.PI * 2;
    slot.pulse = 0;

    const mesh = slot.mesh;
    mesh.geometry = this.geometries[type];
    mesh.material = this.materials[type];
    mesh.visible = true;
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.setScalar(1);

    this.active.push(slot);
    return slot.id;
  }

  /** Scroll pickups, pull orbs with Magnet, detect collection, recycle behind. */
  update(dt: number, speed: number, player: Player): void {
    const dz = speed * dt;
    const p = player.position;
    const pr = PLAYER.collisionRadius;
    const magnetOn = this.state.magnet > 0;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const o = this.active[i];
      o.prevZ = o.z;
      o.z += dz;
      o.phase += dt * (o.type === 'ring' ? PICKUPS.ringSpinSpeed : PICKUPS.orbSpinSpeed);

      // Magnet: pull orbs (and shards) toward the player.
      if (magnetOn && o.type !== 'ring') {
        const dx = p.x - o.x;
        const dy = p.y - o.y;
        const dzp = p.z - o.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dzp * dzp);
        if (dist < 11 && dist > 0.001) {
          const step = Math.min(dist, PICKUPS.orbMagnetPullSpeed * dt);
          o.x += (dx / dist) * step;
          o.y += (dy / dist) * step;
          o.z += (dzp / dist) * step;
        }
      }

      // Pickup mesh transform.
      const mesh = o.mesh;
      mesh.position.set(o.x, o.y + Math.sin(o.phase * 0.9) * 0.15, o.z);
      if (o.type === 'ring') {
        mesh.rotation.z = o.phase * 0.4;
      } else {
        mesh.rotation.y = o.phase;
        const pulse = 1 + Math.sin(o.phase * 2.2) * PICKUPS.orbPulse;
        mesh.scale.setScalar(pulse);
      }

      if (this.tryCollect(o, p.x, p.y, p.z, pr)) {
        this.releaseAt(i);
        continue;
      }

      if (o.z > FLIGHT.recycleZ) {
        // A ring that passed the player's plane without being flown through is a miss.
        if (o.type === 'ring' && o.prevZ < FLIGHT.recycleZ) {
          this.state.missRing();
          this.events.emit('ring-missed', { position: new THREE.Vector3(o.x, o.y, o.z) });
        }
        this.releaseAt(i);
      }
    }
  }

  reset(): void {
    for (let i = this.active.length - 1; i >= 0; i--) this.releaseAt(i);
  }

  setQuality(_level: QualityLevel): void {}

  dispose(): void {
    this.reset();
    for (const g of Object.values(this.geometries)) g.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    for (const slot of this.pool) slot.mesh.removeFromParent();
    this.object3D.removeFromParent();
  }

  /** Returns true when the pickup was collected this frame. */
  private tryCollect(o: PickupSlot, px: number, py: number, pz: number, pr: number): boolean {
    const dx = px - o.x;
    const dy = py - o.y;
    const dz = pz - o.z;
    const dist2 = dx * dx + dy * dy;

    if (o.type === 'ring') {
      // Ring counts when the player crosses the ring plane (z = o.z) inside the opening.
      const crossed = o.z >= pz && o.prevZ < pz;
      if (!crossed) return false;
      if (Math.sqrt(dist2) <= Math.min(PICKUPS.ringPassRadius, o.radius)) {
        this.onCollected(o);
        return true;
      }
      this.state.missRing();
      this.events.emit('ring-missed', { position: new THREE.Vector3(o.x, o.y, o.z) });
      return false;
    }

    const reach = o.radius + pr * 0.9;
    if (Math.abs(dz) <= Math.max(PICKUPS.orbCollectZ, reach) && dist2 <= reach * reach) {
      this.onCollected(o);
      return true;
    }
    return false;
  }

  private onCollected(o: PickupSlot): void {
    const pos = new THREE.Vector3(o.x, o.y, o.z);
    if (o.type === 'orb') {
      const points = this.state.collectOrb();
      this.particles.burst('collect', pos, TYPE_COLORS.orb);
      this.audio.play('chime', { combo: this.state.combo.multiplier });
      this.events.emit('orb-collected', { position: pos, points, combo: this.state.combo.multiplier });
    } else if (o.type === 'ring') {
      const points = this.state.collectRing();
      this.particles.burst('ring', pos, TYPE_COLORS.ring);
      this.audio.play('ring', { combo: this.state.combo.multiplier });
      this.events.emit('ring-passed', { position: pos, points, combo: this.state.combo.multiplier });
    } else {
      const points = this.state.collectShard();
      this.particles.burst('shard', pos, TYPE_COLORS.shard);
      this.audio.play('shard', { combo: this.state.combo.multiplier });
      this.events.emit('shard-collected', { position: pos, points, combo: this.state.combo.multiplier });
    }
  }

  private acquire(): PickupSlot {
    const reused = this.free.pop();
    if (reused) return reused;
    const mesh = new THREE.Mesh(this.geometries.orb, this.materials.orb);
    mesh.visible = false;
    this.object3D.add(mesh);
    const slot: PickupSlot = {
      id: this.nextId++,
      active: false,
      type: 'orb',
      mesh,
      x: 0,
      y: 0,
      z: 0,
      radius: 0.5,
      prevZ: 0,
      phase: 0,
      pulse: 0,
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
