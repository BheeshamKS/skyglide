/**
 * Pickups: glowing orbs, golden rings, rare star shards.
 * Owns pickup visuals (InstancedMesh pools), movement, magnet pull,
 * collection detection, combo registration and ring streak / miss tracking.
 *
 * OWNER: t06.
 * Fixed-capacity pools (no allocation during play), per-instance matrix and
 * color updates, collection pop animation, smooth magnet pull.
 */
import * as THREE from 'three';
import { FLIGHT, PICKUPS, PLAYER, POWERUPS } from '../config';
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

export interface PickupDebugStats {
  active: number;
  popping: number;
  orb: number;
  ring: number;
  shard: number;
  pooled: number;
  capacity: number;
}

interface PickupSlot {
  id: number;
  type: PickupType;
  /** Instance index inside the type's InstancedMesh. */
  index: number;
  x: number;
  y: number;
  z: number;
  prevZ: number;
  radius: number;
  phase: number;
  spin: number;
  missed: boolean;
  collected: boolean;
  /** Remaining pop animation time (0 when not popping). */
  pop: number;
}

interface TypePool {
  type: PickupType;
  mesh: THREE.InstancedMesh;
  baseColor: THREE.Color;
  slots: PickupSlot[];
  free: PickupSlot[];
  live: PickupSlot[];
  popping: PickupSlot[];
  dirty: boolean;
}

const PICKUP_TYPES: readonly PickupType[] = ['orb', 'ring', 'shard'];

const TYPE_COLORS: Record<PickupType, string> = {
  orb: '#ffd76a',
  ring: '#ffb03a',
  shard: '#8ae8ff',
};

/** Fixed pool capacity per pickup type. Spawns beyond capacity return 0. */
const CAPACITY: Record<PickupType, number> = {
  orb: 96,
  ring: 24,
  shard: 16,
};

/** Seconds the collection pop animation lasts before the slot is recycled. */
const POP_TIME = 0.16;

const RECYCLE_Z = FLIGHT.recycleZ;

const ORB_COLOR = '#ffd76a';
const RING_COLOR = '#ffb03a';
const SHARD_COLOR = '#8ae8ff';
const SHARD_FLASH_COLOR = '#ffffff';

function defaultRadius(type: PickupType): number {
  if (type === 'ring') return PICKUPS.ringRadius;
  if (type === 'shard') return PICKUPS.shardRadius;
  return PICKUPS.orbRadius;
}

function createShardGeometry(radius: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const outer = radius * 1.55;
  const inner = radius * 0.5;
  const points = 8;
  for (let i = 0; i < points; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / points) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const depth = radius * 0.35;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

export class PickupManager {
  readonly object3D = new THREE.Group();

  private readonly pools: Record<PickupType, TypePool>;
  private nextId = 1;
  private quality: QualityLevel = 'high';

  // Reused scratch objects (no per-frame allocation).
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();

  constructor(
    private readonly events: EventBus,
    private readonly state: GameState,
    private readonly particles: ParticleSystem,
    private readonly audio: AudioSystem,
  ) {
    const geometries: Record<PickupType, THREE.BufferGeometry> = {
      orb: new THREE.IcosahedronGeometry(PICKUPS.orbRadius, 1),
      ring: new THREE.TorusGeometry(PICKUPS.ringRadius, PICKUPS.ringTube, 8, 24),
      shard: createShardGeometry(PICKUPS.shardRadius),
    };
    const materials: Record<PickupType, THREE.Material> = {
      orb: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
      ring: new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: '#ff8a2a',
        emissiveIntensity: 0.85,
        roughness: 0.3,
        metalness: 0.6,
      }),
      shard: new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: '#3a9aff',
        emissiveIntensity: 1.1,
        flatShading: true,
        roughness: 0.25,
      }),
    };

    const pools = {} as Record<PickupType, TypePool>;
    for (const type of PICKUP_TYPES) {
      const cap = CAPACITY[type];
      const mesh = new THREE.InstancedMesh(geometries[type], materials[type], cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.visible = true;
      const baseColor = new THREE.Color(TYPE_COLORS[type]);
      const slots: PickupSlot[] = [];
      const free: PickupSlot[] = [];
      // Hide every instance and prime instance colors.
      this.tmpMat.makeScale(0, 0, 0);
      for (let i = 0; i < cap; i++) {
        mesh.setMatrixAt(i, this.tmpMat);
        mesh.setColorAt(i, baseColor);
        const slot: PickupSlot = {
          id: 0,
          type,
          index: i,
          x: 0,
          y: 0,
          z: 0,
          prevZ: 0,
          radius: defaultRadius(type),
          phase: 0,
          spin: PICKUPS.orbSpinSpeed,
          missed: false,
          collected: false,
          pop: 0,
        };
        slots.push(slot);
        free.push(slot);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.object3D.add(mesh);
      pools[type] = {
        type,
        mesh,
        baseColor,
        slots,
        free,
        live: [],
        popping: [],
        dirty: false,
      };
    }
    this.pools = pools;
  }

  /** Number of live (non-popping) pickups. */
  get activeCount(): number {
    let count = 0;
    for (const type of PICKUP_TYPES) count += this.pools[type].live.length;
    return count;
  }

  /** Total slots allocated across all type pools (constant). */
  get poolSize(): number {
    let count = 0;
    for (const type of PICKUP_TYPES) count += this.pools[type].slots.length;
    return count;
  }

  /** Maximum total pickups that can be active at once. */
  get capacity(): number {
    return this.poolSize;
  }

  /** Small debug stat for tests and tuning. */
  debugStats(): PickupDebugStats {
    const orb = this.pools.orb.live.length;
    const ring = this.pools.ring.live.length;
    const shard = this.pools.shard.live.length;
    const popping =
      this.pools.orb.popping.length +
      this.pools.ring.popping.length +
      this.pools.shard.popping.length;
    return {
      active: orb + ring + shard,
      popping,
      orb,
      ring,
      shard,
      pooled: this.poolSize,
      capacity: this.poolSize,
    };
  }

  /** Spawn a pickup at world position (x, y, z). Returns a slot id (0 when pool is full). */
  spawn(type: PickupType, x: number, y: number, z: number, opts: PickupSpawnOptions = {}): number {
    const pool = this.pools[type];
    const slot = pool.free.pop();
    if (!slot) return 0;

    slot.id = this.nextId++;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.prevZ = z;
    slot.radius = opts.radius ?? defaultRadius(type);
    slot.phase = Math.random() * Math.PI * 2;
    slot.spin =
      type === 'ring'
        ? PICKUPS.ringSpinSpeed
        : type === 'shard'
          ? PICKUPS.orbSpinSpeed * 1.8
          : PICKUPS.orbSpinSpeed;
    slot.missed = false;
    slot.collected = false;
    slot.pop = 0;

    pool.live.push(slot);
    pool.dirty = true;
    this.flush(pool);
    return slot.id;
  }

  /** Pool-friendly acquire by position vector. Returns a slot id (0 when full). */
  acquire(kind: PickupType, position: THREE.Vector3, opts: PickupSpawnOptions = {}): number {
    return this.spawn(kind, position.x, position.y, position.z, opts);
  }

  /** Release a live or popping pickup by id. Returns true when it was found. */
  release(id: number): boolean {
    for (const type of PICKUP_TYPES) {
      const pool = this.pools[type];
      const live = pool.live;
      for (let i = live.length - 1; i >= 0; i--) {
        if (live[i].id === id) {
          const slot = live[i];
          this.removeAt(live, i);
          this.releaseSlot(pool, slot);
          this.flush(pool);
          return true;
        }
      }
      const popping = pool.popping;
      for (let i = popping.length - 1; i >= 0; i--) {
        if (popping[i].id === id) {
          const slot = popping[i];
          this.removeAt(popping, i);
          this.releaseSlot(pool, slot);
          this.flush(pool);
          return true;
        }
      }
    }
    return false;
  }

  /** Debug helper: read a pickup position by id (null when not found). */
  getPosition(id: number): { x: number; y: number; z: number } | null {
    for (const type of PICKUP_TYPES) {
      const pool = this.pools[type];
      for (const slot of pool.live) {
        if (slot.id === id) return { x: slot.x, y: slot.y, z: slot.z };
      }
      for (const slot of pool.popping) {
        if (slot.id === id) return { x: slot.x, y: slot.y, z: slot.z };
      }
    }
    return null;
  }

  /** Game path: scroll pickups, pull with Magnet, detect collection, recycle. */
  update(dt: number, speed: number, player: Player): void;
  /** Pool path: advance pickups relative to a player position with an explicit magnet radius. */
  update(playerPosition: THREE.Vector3, delta: number, magnetRadius: number): void;
  update(a: number | THREE.Vector3, b: number, c: Player | number): void {
    if (typeof a === 'number') {
      const player = c as Player;
      const p = player.position;
      const magnetRadius = this.state.magnet > 0 ? POWERUPS.magnetRadius : 0;
      this.runStep(a, b * a, p.x, p.y, p.z, PLAYER.collisionRadius, magnetRadius);
    } else {
      this.runStep(b, 0, a.x, a.y, a.z, PLAYER.collisionRadius, c as number);
    }
  }

  reset(): void {
    for (const type of PICKUP_TYPES) {
      const pool = this.pools[type];
      for (const slot of pool.live) this.releaseSlot(pool, slot);
      for (const slot of pool.popping) this.releaseSlot(pool, slot);
      pool.live.length = 0;
      pool.popping.length = 0;
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  setQuality(level: QualityLevel): void {
    this.quality = level;
    for (const type of PICKUP_TYPES) this.pools[type].dirty = true;
  }

  dispose(): void {
    this.reset();
    for (const type of PICKUP_TYPES) {
      const pool = this.pools[type];
      pool.mesh.removeFromParent();
      pool.mesh.geometry.dispose();
      const material = pool.mesh.material;
      if (Array.isArray(material)) {
        for (const m of material) m.dispose();
      } else {
        material.dispose();
      }
    }
    this.object3D.removeFromParent();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private pulseAmount(): number {
    return this.quality === 'low' ? PICKUPS.orbPulse * 0.5 : PICKUPS.orbPulse;
  }

  private runStep(
    dt: number,
    dz: number,
    px: number,
    py: number,
    pz: number,
    pr: number,
    magnetRadius: number,
  ): void {
    for (const type of PICKUP_TYPES) {
      const pool = this.pools[type];
      if (pool.live.length === 0 && pool.popping.length === 0) continue;
      this.stepType(pool, dt, dz, px, py, pz, pr, magnetRadius);
      pool.dirty = true;
      this.flush(pool);
    }
  }

  private stepType(
    pool: TypePool,
    dt: number,
    dz: number,
    px: number,
    py: number,
    pz: number,
    pr: number,
    magnetRadius: number,
  ): void {
    const type = pool.type;
    const live = pool.live;
    const magnetSq = magnetRadius * magnetRadius;

    for (let i = live.length - 1; i >= 0; i--) {
      const o = live[i];
      o.prevZ = o.z;
      o.z += dz;
      o.phase += dt * o.spin;

      // Magnet: pull orbs and shards toward the player with a smooth, capped step.
      if (magnetRadius > 0 && type !== 'ring') {
        const dx = px - o.x;
        const dy = py - o.y;
        const dzp = pz - o.z;
        const distSq = dx * dx + dy * dy + dzp * dzp;
        if (distSq < magnetSq && distSq > 0.000001) {
          const dist = Math.sqrt(distSq);
          const step = Math.min(dist, PICKUPS.orbMagnetPullSpeed * dt);
          const inv = step / dist;
          o.x += dx * inv;
          o.y += dy * inv;
          o.z += dzp * inv;
        }
      }

      if (this.checkCollect(pool, o, px, py, pz, pr)) {
        this.removeAt(live, i);
        continue;
      }

      if (o.z > RECYCLE_Z) {
        if (type === 'ring') this.triggerRingMiss(o);
        this.removeAt(live, i);
        this.releaseSlot(pool, o);
      }
    }

    const popping = pool.popping;
    for (let i = popping.length - 1; i >= 0; i--) {
      const o = popping[i];
      o.phase += dt * o.spin * 2;
      o.pop -= dt;
      if (o.pop <= 0) {
        o.pop = 0;
        this.removeAt(popping, i);
        this.releaseSlot(pool, o);
      }
    }
  }

  /** Returns true when the pickup was collected this frame. */
  private checkCollect(pool: TypePool, o: PickupSlot, px: number, py: number, pz: number, pr: number): boolean {
    const dx = px - o.x;
    const dy = py - o.y;

    if (o.type === 'ring') {
      const crossed = o.z >= pz && o.prevZ < pz;
      if (!crossed) return false;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= Math.min(PICKUPS.ringPassRadius, o.radius)) {
        this.onCollected(o);
        o.collected = true;
        o.pop = POP_TIME;
        pool.popping.push(o);
        pool.dirty = true;
        return true;
      }
      this.triggerRingMiss(o);
      return false;
    }

    const dzz = pz - o.z;
    const reach = o.radius + pr * 0.9;
    const dist2 = dx * dx + dy * dy;
    if (Math.abs(dzz) <= Math.max(PICKUPS.orbCollectZ, reach) && dist2 <= reach * reach) {
      this.onCollected(o);
      o.collected = true;
      o.pop = POP_TIME;
      pool.popping.push(o);
      pool.dirty = true;
      return true;
    }
    return false;
  }

  private triggerRingMiss(o: PickupSlot): void {
    if (o.missed) return;
    o.missed = true;
    this.state.missRing();
    // Missing a ring drops the combo one level (same decay as a hit).
    this.state.combo.onHit();
    this.events.emit('ring-missed', { position: new THREE.Vector3(o.x, o.y, o.z) });
  }

  private onCollected(o: PickupSlot): void {
    const pos = new THREE.Vector3(o.x, o.y, o.z);
    if (o.type === 'orb') {
      const points = this.state.collectOrb();
      this.particles.burst('collect', pos, ORB_COLOR);
      this.audio.play('chime', { combo: this.state.combo.multiplier });
      this.events.emit('orb-collected', {
        position: pos,
        points,
        combo: this.state.combo.multiplier,
      });
    } else if (o.type === 'ring') {
      const points = this.state.collectRing();
      this.particles.burst('ring', pos, RING_COLOR);
      this.audio.play('ring', { combo: this.state.combo.multiplier });
      this.events.emit('ring-passed', {
        position: pos,
        points,
        combo: this.state.combo.multiplier,
      });
    } else {
      const points = this.state.collectShard();
      this.particles.burst('shard', pos, SHARD_COLOR, 26, 0.7);
      // Extra white flash burst for the rare shard pickup.
      this.particles.burst('shard', pos, SHARD_FLASH_COLOR, 12, 1.05);
      this.audio.play('shard', { combo: this.state.combo.multiplier });
      this.events.emit('shard-collected', {
        position: pos,
        points,
        combo: this.state.combo.multiplier,
      });
    }
  }

  private releaseSlot(pool: TypePool, o: PickupSlot): void {
    this.tmpMat.makeScale(0, 0, 0);
    pool.mesh.setMatrixAt(o.index, this.tmpMat);
    pool.dirty = true;
    o.collected = false;
    o.pop = 0;
    o.missed = false;
    pool.free.push(o);
  }

  private removeAt(list: PickupSlot[], index: number): void {
    const last = list.pop();
    if (last && index < list.length) list[index] = last;
  }

  private flush(pool: TypePool): void {
    if (!pool.dirty) return;
    for (const slot of pool.live) this.writeSlot(pool, slot);
    for (const slot of pool.popping) this.writePopSlot(pool, slot);
    pool.mesh.instanceMatrix.needsUpdate = true;
    if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
    pool.dirty = false;
  }

  private writeSlot(pool: TypePool, o: PickupSlot): void {
    const phase = o.phase;
    const bob = Math.sin(phase * 0.9) * 0.15;
    let rx = 0;
    let ry = 0;
    let rz = 0;
    let scale = 1;
    let brightness = 1;

    if (o.type === 'ring') {
      rz = phase;
      ry = Math.sin(phase * 0.7) * 0.14;
      brightness = 0.94 + 0.06 * Math.sin(phase * 2.4);
    } else if (o.type === 'shard') {
      rx = phase * 0.4;
      ry = phase * 1.7;
      scale = 1 + Math.sin(phase * 2.6) * 0.08;
      brightness = 0.88 + 0.12 * Math.sin(phase * 4.0);
    } else {
      ry = phase;
      scale = 1 + Math.sin(phase * 2.2) * this.pulseAmount();
      brightness = 0.86 + 0.14 * Math.sin(phase * 3.1);
    }

    this.compose(pool, o.index, o.x, o.y + bob, o.z, rx, ry, rz, scale, brightness);
  }

  private writePopSlot(pool: TypePool, o: PickupSlot): void {
    const t = Math.max(0, o.pop / POP_TIME);
    // Quick pop-out then shrink to zero.
    const scale = t * (1.25 + Math.sin((1 - t) * Math.PI) * 0.35);
    const bob = Math.sin(o.phase * 0.9) * 0.1;
    let rx = 0;
    let ry = o.phase;
    let rz = 0;
    if (o.type === 'ring') {
      ry = 0;
      rz = o.phase;
    } else if (o.type === 'shard') {
      rx = o.phase * 0.6;
      ry = o.phase * 2;
    }
    this.compose(pool, o.index, o.x, o.y + bob, o.z, rx, ry, rz, scale, 1.15);
  }

  private compose(
    pool: TypePool,
    index: number,
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    scale: number,
    brightness: number,
  ): void {
    this.tmpEuler.set(rx, ry, rz);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpPos.set(x, y, z);
    this.tmpScale.setScalar(scale);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
    pool.mesh.setMatrixAt(index, this.tmpMat);
    this.tmpColor.copy(pool.baseColor).multiplyScalar(brightness);
    pool.mesh.setColorAt(index, this.tmpColor);
  }
}
