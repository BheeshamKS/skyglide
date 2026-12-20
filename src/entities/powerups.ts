/**
 * Power-ups: Magnet, Shield, Boost. Owns their floating pickups, movement,
 * collection detection and applying the effect through `GameState.addPowerUp`.
 *
 * OWNER: t05.
 *
 * Models are procedural low-poly icons built from shared geometries and
 * emissive materials. Slots are pooled with a fixed bound (`acquire` /
 * `release`), so no object is created while the game is running.
 */
import * as THREE from 'three';
import { FLIGHT, PLAYER } from '../config';
import type { EventBus } from '../core/events';
import type { GameState } from '../systems/gameState';
import type { AudioSystem } from '../systems/audio';
import type { PowerUpType, QualityLevel } from '../types';
import type { ParticleSystem } from './particles';
import type { Player } from './player';

export interface PowerUpVec3Like {
  x: number;
  y: number;
  z: number;
}

/** Hard cap on the power-up pool. */
export const POWERUP_POOL_CAPACITY = 16;

/** Radius of the pickup sphere before adding the player's collision radius. */
export const POWERUP_PICKUP_RADIUS = 1.6;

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

interface PowerUpSlot {
  id: number;
  active: boolean;
  type: PowerUpType;
  root: THREE.Group;
  icons: Record<PowerUpType, THREE.Group>;
  halo: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  phase: number;
}

const ICON_TYPES: readonly PowerUpType[] = ['magnet', 'shield', 'boost'];

export class PowerUpManager {
  readonly object3D = new THREE.Group();

  private readonly pool: PowerUpSlot[] = [];
  private readonly free: PowerUpSlot[] = [];
  private readonly active: PowerUpSlot[] = [];
  private nextId = 1;
  private collectedCount = 0;
  private showHalo = true;

  private readonly magnetGeos: THREE.BufferGeometry[];
  private readonly shieldGeos: THREE.BufferGeometry[];
  private readonly boostGeos: THREE.BufferGeometry[];
  private readonly haloGeo = new THREE.SphereGeometry(1, 12, 8);

  private readonly magnetMat = new THREE.MeshStandardMaterial({
    color: POWERUP_COLORS.magnet,
    emissive: POWERUP_COLORS.magnet,
    emissiveIntensity: 0.7,
    flatShading: true,
    roughness: 0.35,
    metalness: 0.2,
  });
  private readonly magnetTipMat = new THREE.MeshStandardMaterial({
    color: '#ffe0ee',
    emissive: '#ffb8d4',
    emissiveIntensity: 0.6,
    flatShading: true,
    roughness: 0.3,
    metalness: 0.3,
  });
  private readonly shieldMat = new THREE.MeshStandardMaterial({
    color: POWERUP_COLORS.shield,
    emissive: POWERUP_COLORS.shield,
    emissiveIntensity: 0.7,
    flatShading: true,
    roughness: 0.25,
    metalness: 0.15,
    transparent: true,
    opacity: 0.85,
  });
  private readonly shieldCoreMat = new THREE.MeshStandardMaterial({
    color: '#e8fbff',
    emissive: '#a8f0ff',
    emissiveIntensity: 0.9,
    flatShading: true,
    roughness: 0.2,
  });
  private readonly boostMat = new THREE.MeshStandardMaterial({
    color: POWERUP_COLORS.boost,
    emissive: POWERUP_COLORS.boost,
    emissiveIntensity: 0.75,
    flatShading: true,
    roughness: 0.3,
    metalness: 0.25,
  });
  private readonly boostCoreMat = new THREE.MeshStandardMaterial({
    color: '#fff6d0',
    emissive: '#ffe28a',
    emissiveIntensity: 0.9,
    flatShading: true,
    roughness: 0.2,
  });
  private readonly haloMat: Record<PowerUpType, THREE.MeshBasicMaterial>;

  private readonly scratchPos = new THREE.Vector3();

  constructor(
    private readonly events: EventBus,
    private readonly state: GameState,
    private readonly particles: ParticleSystem,
    private readonly audio: AudioSystem,
  ) {
    // Magnet: open horseshoe (half torus) with two cap tips.
    this.magnetGeos = [
      new THREE.TorusGeometry(0.44, 0.15, 6, 12, Math.PI),
      new THREE.BoxGeometry(0.3, 0.3, 0.3),
    ];
    // Shield: diamond shell with a bright core.
    const shieldShell = new THREE.OctahedronGeometry(0.62, 0);
    shieldShell.scale(1, 1.15, 0.75);
    this.shieldGeos = [shieldShell, new THREE.OctahedronGeometry(0.3, 0)];
    // Boost: gold lightning chevron (two stacked faceted cones).
    this.boostGeos = [new THREE.ConeGeometry(0.44, 0.95, 4), new THREE.ConeGeometry(0.26, 0.55, 4)];

    const makeHalo = (type: PowerUpType): THREE.MeshBasicMaterial =>
      new THREE.MeshBasicMaterial({
        color: POWERUP_COLORS[type],
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
    this.haloMat = { magnet: makeHalo('magnet'), shield: makeHalo('shield'), boost: makeHalo('boost') };
  }

  /** Number of power-ups currently in play. */
  get activeCount(): number {
    return this.active.length;
  }

  /** Number of slots allocated in the pool (never above `POWERUP_POOL_CAPACITY`). */
  get poolSize(): number {
    return this.pool.length;
  }

  /** Number of power-ups collected since the last reset. */
  get collected(): number {
    return this.collectedCount;
  }

  /** Acquire a pooled power-up at `position`. Returns the slot id. */
  acquire(type: PowerUpType, position: PowerUpVec3Like): number {
    return this.activate(type, position.x, position.y, position.z);
  }

  /** Spawn a power-up pickup at world position (x, y, z). Returns a slot id. */
  spawn(type: PowerUpType, x: number, y: number, z: number): number {
    return this.activate(type, x, y, z);
  }

  /** Release one active power-up by id. Returns true if it was active. */
  release(id: number): boolean {
    for (let i = 0; i < this.active.length; i++) {
      if (this.active[i].id === id) {
        this.releaseSlot(this.active[i]);
        return true;
      }
    }
    return false;
  }

  /** Scroll power-ups, detect collection, recycle behind the player. */
  update(dt: number, speed: number, player: Player): void {
    const dz = speed * dt;
    const p = player.position;
    const reach = POWERUP_PICKUP_RADIUS + PLAYER.collisionRadius;
    const reachSq = reach * reach;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const o = this.active[i];
      o.z += dz;
      o.phase += dt;

      const root = o.root;
      const bob = Math.sin(o.phase * 2.1) * 0.22;
      root.position.set(o.x, o.y + bob, o.z);
      root.rotation.y += dt * 1.8;
      root.scale.setScalar(1 + Math.sin(o.phase * 3.1) * 0.06);

      const dx = p.x - o.x;
      const dy = p.y - o.y;
      const dzp = p.z - o.z;
      if (dx * dx + dy * dy + dzp * dzp <= reachSq) {
        this.collect(o);
        this.releaseSlot(o);
        continue;
      }
      if (o.z > FLIGHT.recycleZ) this.releaseSlot(o);
    }
  }

  /** Remove all active power-ups and reset counters (pool is kept). */
  reset(): void {
    for (let i = this.active.length - 1; i >= 0; i--) this.releaseSlot(this.active[i]);
    this.collectedCount = 0;
  }

  /** Apply quality level: low hides the additive glow halo. */
  setQuality(level: QualityLevel): void {
    this.showHalo = level !== 'low';
    for (let i = 0; i < this.active.length; i++) {
      this.active[i].halo.visible = this.showHalo;
    }
  }

  dispose(): void {
    this.reset();
    for (const g of this.magnetGeos) g.dispose();
    for (const g of this.shieldGeos) g.dispose();
    for (const g of this.boostGeos) g.dispose();
    this.haloGeo.dispose();
    this.magnetMat.dispose();
    this.magnetTipMat.dispose();
    this.shieldMat.dispose();
    this.shieldCoreMat.dispose();
    this.boostMat.dispose();
    this.boostCoreMat.dispose();
    for (const t of ICON_TYPES) this.haloMat[t].dispose();
    for (const slot of this.pool) slot.root.removeFromParent();
    this.object3D.removeFromParent();
  }

  private activate(type: PowerUpType, x: number, y: number, z: number): number {
    const slot = this.acquireSlot();
    slot.active = true;
    slot.type = type;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.phase = (slot.id * 0.61) % (Math.PI * 2);

    const root = slot.root;
    for (const t of ICON_TYPES) slot.icons[t].visible = t === type;
    slot.halo.material = this.haloMat[type];
    slot.halo.visible = this.showHalo;
    root.visible = true;
    root.position.set(x, y, z);
    root.rotation.set(0, 0, 0);
    root.scale.setScalar(1);

    this.active.push(slot);
    return slot.id;
  }

  private acquireSlot(): PowerUpSlot {
    const reused = this.free.pop();
    if (reused) return reused;
    if (this.pool.length < POWERUP_POOL_CAPACITY) {
      const slot = this.createSlot();
      this.pool.push(slot);
      return slot;
    }
    const victim = this.active[0];
    if (victim) {
      this.releaseSlot(victim);
      const slot = this.free.pop();
      if (slot) return slot;
    }
    return this.pool[0];
  }

  private createSlot(): PowerUpSlot {
    const root = new THREE.Group();
    root.visible = false;

    const icons = {
      magnet: this.buildMagnetIcon(),
      shield: this.buildShieldIcon(),
      boost: this.buildBoostIcon(),
    };
    for (const t of ICON_TYPES) {
      icons[t].visible = false;
      root.add(icons[t]);
    }

    const halo = new THREE.Mesh(this.haloGeo, this.haloMat.magnet);
    halo.scale.setScalar(1.15);
    root.add(halo);
    this.object3D.add(root);

    return {
      id: this.nextId++,
      active: false,
      type: 'magnet',
      root,
      icons,
      halo,
      x: 0,
      y: 0,
      z: 0,
      phase: 0,
    };
  }

  private buildMagnetIcon(): THREE.Group {
    const group = new THREE.Group();
    const arc = new THREE.Mesh(this.magnetGeos[0], this.magnetMat);
    group.add(arc);
    const tipL = new THREE.Mesh(this.magnetGeos[1], this.magnetTipMat);
    tipL.position.set(-0.44, -0.02, 0);
    const tipR = new THREE.Mesh(this.magnetGeos[1], this.magnetTipMat);
    tipR.position.set(0.44, -0.02, 0);
    group.add(tipL, tipR);
    group.position.y = 0.16;
    return group;
  }

  private buildShieldIcon(): THREE.Group {
    const group = new THREE.Group();
    const shell = new THREE.Mesh(this.shieldGeos[0], this.shieldMat);
    const core = new THREE.Mesh(this.shieldGeos[1], this.shieldCoreMat);
    group.add(shell, core);
    return group;
  }

  private buildBoostIcon(): THREE.Group {
    const group = new THREE.Group();
    const outer = new THREE.Mesh(this.boostGeos[0], this.boostMat);
    const inner = new THREE.Mesh(this.boostGeos[1], this.boostCoreMat);
    inner.position.y = 0.08;
    inner.rotation.y = Math.PI * 0.25;
    group.add(outer, inner);
    return group;
  }

  private releaseSlot(slot: PowerUpSlot): void {
    const index = this.active.indexOf(slot);
    if (index >= 0) {
      const last = this.active.pop();
      if (last && index < this.active.length) this.active[index] = last;
    }
    slot.active = false;
    slot.root.visible = false;
    this.free.push(slot);
  }

  private collect(o: PowerUpSlot): void {
    const pos = this.scratchPos.copy(o.root.position);
    const color = POWERUP_COLORS[o.type];
    this.state.addPowerUp(o.type);
    this.particles.burst('powerup', pos, color);
    this.audio.play('powerup');
    this.events.emit('powerup-collected', { type: o.type, position: pos.clone() });
    this.collectedCount += 1;
  }
}
