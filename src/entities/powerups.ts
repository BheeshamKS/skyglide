/**
 * Power-ups: Magnet, Shield, Boost. Owns their floating pickups, movement,
 * collection detection and applying the effect through `GameState.addPowerUp`.
 *
 * OWNER: t05.
 * Baseline stub by lead: pooled meshes, simple float + collect.
 * t05 adds proper models (glowing icons, colours, bobbing, pickup burst).
 * Keep the public API stable.
 */
import * as THREE from 'three';
import { FLIGHT, PLAYER } from '../config';
import type { EventBus } from '../core/events';
import type { GameState } from '../systems/gameState';
import type { AudioSystem } from '../systems/audio';
import type { PowerUpType, QualityLevel } from '../types';
import type { ParticleSystem } from './particles';
import type { Player } from './player';

interface PowerUpSlot {
  id: number;
  active: boolean;
  type: PowerUpType;
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  phase: number;
}

export const POWERUP_COLORS: Record<PowerUpType, string> = {
  magnet: '#ff6aa8',
  shield: '#6ae0ff',
  boost: '#ffd24a',
};

export const POWERUP_LABELS: Record<PowerUpType, string> = {
  magnet: 'Magnet',
  shield: 'Shield',
  boost: 'Boost',
};

const PICKUP_RADIUS = 1.6;

export class PowerUpManager {
  readonly object3D = new THREE.Group();

  private readonly pool: PowerUpSlot[] = [];
  private readonly free: PowerUpSlot[] = [];
  private readonly active: PowerUpSlot[] = [];
  private nextId = 1;

  private readonly geometries: Record<PowerUpType, THREE.BufferGeometry>;
  private readonly materials: Record<PowerUpType, THREE.Material>;

  constructor(
    private readonly events: EventBus,
    private readonly state: GameState,
    private readonly particles: ParticleSystem,
    private readonly audio: AudioSystem,
  ) {
    this.geometries = {
      magnet: new THREE.TorusKnotGeometry(0.42, 0.14, 32, 6),
      shield: new THREE.IcosahedronGeometry(0.56, 1),
      boost: new THREE.ConeGeometry(0.48, 1.0, 4),
    };
    const make = (type: PowerUpType): THREE.Material =>
      new THREE.MeshStandardMaterial({
        color: POWERUP_COLORS[type],
        emissive: POWERUP_COLORS[type],
        emissiveIntensity: 0.65,
        flatShading: true,
        roughness: 0.35,
        metalness: 0.2,
      });
    this.materials = { magnet: make('magnet'), shield: make('shield'), boost: make('boost') };
  }

  get activeCount(): number {
    return this.active.length;
  }

  /** Spawn a power-up pickup at world position (x, y, z). Returns a slot id. */
  spawn(type: PowerUpType, x: number, y: number, z: number): number {
    const slot = this.acquire();
    slot.active = true;
    slot.type = type;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.phase = Math.random() * Math.PI * 2;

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

  /** Scroll power-ups, detect collection, recycle behind the player. */
  update(dt: number, speed: number, player: Player): void {
    const dz = speed * dt;
    const p = player.position;
    const reach = PICKUP_RADIUS + PLAYER.collisionRadius;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const o = this.active[i];
      o.z += dz;
      o.phase += dt;

      const mesh = o.mesh;
      mesh.position.set(o.x, o.y + Math.sin(o.phase * 2) * 0.22, o.z);
      mesh.rotation.y += dt * 1.8;
      mesh.rotation.x = Math.sin(o.phase * 1.3) * 0.25;

      const dx = p.x - o.x;
      const dy = p.y - o.y;
      const dzp = p.z - o.z;
      if (dx * dx + dy * dy + dzp * dzp <= reach * reach) {
        this.collect(o);
        this.releaseAt(i);
        continue;
      }
      if (o.z > FLIGHT.recycleZ) this.releaseAt(i);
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

  private collect(o: PowerUpSlot): void {
    const pos = new THREE.Vector3(o.x, o.y, o.z);
    this.state.addPowerUp(o.type);
    this.particles.burst('powerup', pos, POWERUP_COLORS[o.type]);
    this.audio.play('powerup');
    this.events.emit('powerup-collected', { type: o.type, position: pos });
  }

  private acquire(): PowerUpSlot {
    const reused = this.free.pop();
    if (reused) return reused;
    const mesh = new THREE.Mesh(this.geometries.magnet, this.materials.magnet);
    mesh.visible = false;
    this.object3D.add(mesh);
    const slot: PowerUpSlot = { id: this.nextId++, active: false, type: 'magnet', mesh, x: 0, y: 0, z: 0, phase: 0 };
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
