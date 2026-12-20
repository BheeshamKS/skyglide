/**
 * Obstacles: floating rock pillars, spinning wind-blade rings, storm clouds.
 * Owns obstacle meshes, movement, collision detection and hit resolution
 * (lives, shield, invincibility, storm slow).
 *
 * OWNER: t05.
 *
 * Rendering: fixed-capacity InstancedMesh buffers for every obstacle part.
 * Pooling: slots are acquired from a bounded pool (`acquire` / `release`),
 * so no object is created while the game is running.
 * Collision: pure helpers per type below, broad phase on z first.
 */
import * as THREE from 'three';
import { CAMERA, FLIGHT, OBSTACLES, PLAYER, SPEED } from '../config';
import type { ChaseCamera } from '../core/camera';
import type { EventBus } from '../core/events';
import type { GameState } from '../systems/gameState';
import type { AudioSystem } from '../systems/audio';
import type { HitOutcome, ObstacleType, QualityLevel } from '../types';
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

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** Hard cap on the obstacle pool. */
export const OBSTACLE_POOL_CAPACITY = 64;

const PILLAR_SEGMENTS = 3;
const STORM_BLOBS = 4;
const STORM_COLLISION_FACTOR = 0.85;
/** How far (in z) a collision can still happen; also the broad-phase window. */
const Z_BROAD = 6;
/** Inner blade radius as a fraction of the ring radius. Leaves a safe center hole. */
const BLADE_INNER_RATIO = 0.58;
/** Half thickness (xy) and half depth (z) of a blade at the default radius. */
const BLADE_HALF_THICKNESS = 0.2;
const BLADE_HALF_DEPTH = 0.2;

const TAU = Math.PI * 2;

const STORM_BLOB_OFFSETS: readonly [number, number, number][] = [
  [0, 0, 0],
  [0.42, 0.12, 0.16],
  [-0.4, -0.06, -0.14],
  [0.06, -0.32, 0.22],
];
const STORM_BLOB_SCALES: readonly number[] = [0.62, 0.54, 0.56, 0.46];

/** Wind ring tube radius for a ring of the given radius (visuals + collision). */
export function windRingTube(radius: number): number {
  return radius * (OBSTACLES.windRingTube / OBSTACLES.windRingRadius);
}

/** Inner / outer radius of the dangerous blade span. */
export function windRingBladeSpan(radius: number): { inner: number; outer: number } {
  const tube = windRingTube(radius);
  return {
    inner: radius * BLADE_INNER_RATIO,
    outer: Math.max(radius * BLADE_INNER_RATIO + 0.01, radius - tube * 0.5),
  };
}

/** Pure pillar collision: vertical column in y, circular in the xz plane. */
export function pillarCollides(
  ox: number,
  oy: number,
  oz: number,
  radius: number,
  px: number,
  py: number,
  pz: number,
  pr: number,
): boolean {
  const reach = radius + pr;
  const dx = px - ox;
  const dz = pz - oz;
  if (dx * dx + dz * dz >= reach * reach) return false;
  return Math.abs(py - oy) < OBSTACLES.pillarHeight * 0.5 + pr;
}

/**
 * Pure wind ring collision. The ring lies in the xy plane.
 * Safe: the center hole (radial < blade inner radius). Dangerous: the torus
 * rim and the rotating radial blades, which use the current `angle`.
 */
export function windRingCollides(
  ox: number,
  oy: number,
  oz: number,
  radius: number,
  angle: number,
  px: number,
  py: number,
  pz: number,
  pr: number,
): boolean {
  const dx = px - ox;
  const dy = py - oy;
  const dz = pz - oz;
  const radial = Math.sqrt(dx * dx + dy * dy);

  // Rim: torus with major radius `radius` and tube radius `windRingTube`.
  const tube = windRingTube(radius);
  const ringReach = tube + pr;
  if (Math.abs(dz) < ringReach) {
    const tr = radial - radius;
    if (tr * tr + dz * dz < ringReach * ringReach) return true;
  }

  // Blades: thin radial segments between the hole edge and the rim.
  const { inner, outer } = windRingBladeSpan(radius);
  if (radial < inner - pr) return false;
  const depthReach = BLADE_HALF_DEPTH + pr;
  if (Math.abs(dz) >= depthReach) return false;

  const bladeReach = BLADE_HALF_THICKNESS + pr;
  const bladeReachSq = bladeReach * bladeReach;
  const count = OBSTACLES.windRingBladeCount;
  for (let k = 0; k < count; k++) {
    const a = angle + (k * TAU) / count;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const ax = c * inner;
    const ay = s * inner;
    const bx = c * outer;
    const by = s * outer;
    const ex = bx - ax;
    const ey = by - ay;
    const lenSq = ex * ex + ey * ey;
    let t = lenSq > 0 ? ((dx - ax) * ex + (dy - ay) * ey) / lenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const qx = dx - (ax + ex * t);
    const qy = dy - (ay + ey * t);
    if (qx * qx + qy * qy < bladeReachSq) return true;
  }
  return false;
}

/** Pure storm cloud collision: sphere around the cloud center. */
export function stormCloudCollides(
  ox: number,
  oy: number,
  oz: number,
  radius: number,
  px: number,
  py: number,
  pz: number,
  pr: number,
): boolean {
  const reach = radius * STORM_COLLISION_FACTOR + pr;
  const dx = px - ox;
  const dy = py - oy;
  const dz = pz - oz;
  return dx * dx + dy * dy + dz * dz < reach * reach;
}

interface ObstacleSlot {
  id: number;
  active: boolean;
  type: ObstacleType;
  x: number;
  y: number;
  z: number;
  radius: number;
  spin: number;
  angle: number;
  variant: number;
  /** True once this slot produced a real (non-ignored) hit. */
  struck: boolean;
}

export class ObstacleManager {
  readonly object3D = new THREE.Group();

  /** Optional hook for a hit flash effect (called for real outcomes only). */
  onHitFlash: ((outcome: HitOutcome, position: THREE.Vector3) => void) | null = null;

  private readonly pool: ObstacleSlot[] = [];
  private readonly free: ObstacleSlot[] = [];
  private readonly active: ObstacleSlot[] = [];
  private nextId = 1;
  private time = 0;

  private hitsAbsorbedCount = 0;
  private hitsTakenCount = 0;
  private hitsIgnoredCount = 0;

  private quality: QualityLevel = 'high';
  private showCrystals = true;
  private stormBlobLimit = STORM_BLOBS;

  // Shared geometries (unit sized, scaled per instance).
  private readonly pillarGeo = makeJaggedColumnGeometry();
  private readonly crystalGeo = new THREE.OctahedronGeometry(1, 0);
  private readonly ringGeo = makeRingGeometry();
  private readonly bladeGeo = new THREE.BoxGeometry(1, 0.18, 0.4);
  private readonly stormGeo = new THREE.IcosahedronGeometry(1, 1);

  // Shared materials.
  private readonly rockMat = new THREE.MeshStandardMaterial({
    color: '#6f5a86',
    flatShading: true,
    roughness: 0.95,
    metalness: 0.05,
  });
  private readonly crystalMat = new THREE.MeshStandardMaterial({
    color: '#9af0ff',
    emissive: '#2ab8e0',
    emissiveIntensity: 0.9,
    flatShading: true,
    roughness: 0.3,
  });
  private readonly ringMat = new THREE.MeshStandardMaterial({
    color: '#5fd8d0',
    emissive: '#1a8a9a',
    emissiveIntensity: 0.6,
    flatShading: true,
    roughness: 0.4,
    metalness: 0.2,
  });
  private readonly bladeMat = new THREE.MeshStandardMaterial({
    color: '#d8f4ff',
    emissive: '#3ab0c8',
    emissiveIntensity: 0.55,
    flatShading: true,
    roughness: 0.35,
    metalness: 0.3,
  });
  private readonly stormMat = new THREE.MeshStandardMaterial({
    color: '#3a2a5e',
    emissive: '#2a1a4a',
    emissiveIntensity: 0.5,
    flatShading: true,
    transparent: true,
    opacity: 0.82,
    roughness: 1,
    depthWrite: false,
  });

  // Fixed-capacity instanced meshes.
  private readonly pillarMesh: THREE.InstancedMesh;
  private readonly crystalMesh: THREE.InstancedMesh;
  private readonly ringMesh: THREE.InstancedMesh;
  private readonly bladeMesh: THREE.InstancedMesh;
  private readonly stormMesh: THREE.InstancedMesh;

  // Reused scratch objects: zero allocations in update / spawn.
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly hitPos = new THREE.Vector3();

  constructor(
    private readonly events: EventBus,
    private readonly state: GameState,
    private readonly particles: ParticleSystem,
    private readonly camera: ChaseCamera,
    private readonly audio: AudioSystem,
  ) {
    this.pillarMesh = this.makeInstanced(this.pillarGeo, this.rockMat, OBSTACLE_POOL_CAPACITY * PILLAR_SEGMENTS);
    this.crystalMesh = this.makeInstanced(this.crystalGeo, this.crystalMat, OBSTACLE_POOL_CAPACITY);
    this.ringMesh = this.makeInstanced(this.ringGeo, this.ringMat, OBSTACLE_POOL_CAPACITY);
    this.bladeMesh = this.makeInstanced(
      this.bladeGeo,
      this.bladeMat,
      OBSTACLE_POOL_CAPACITY * OBSTACLES.windRingBladeCount,
    );
    this.stormMesh = this.makeInstanced(this.stormGeo, this.stormMat, OBSTACLE_POOL_CAPACITY * STORM_BLOBS);
  }

  /** Number of obstacles currently in play. */
  get activeCount(): number {
    return this.active.length;
  }

  /** Number of slots allocated in the pool (never above `OBSTACLE_POOL_CAPACITY`). */
  get poolSize(): number {
    return this.pool.length;
  }

  /** Number of hits absorbed by a shield. */
  get hitsAbsorbed(): number {
    return this.hitsAbsorbedCount;
  }

  /** Number of real hits (lost lives, including the killing hit). */
  get hitsTaken(): number {
    return this.hitsTakenCount;
  }

  /** Number of contacts ignored because the player was invincible. */
  get hitsIgnored(): number {
    return this.hitsIgnoredCount;
  }

  /**
   * Acquire a pooled obstacle at `position`. Same as `spawn` with a position
   * object. Returns the slot id.
   */
  acquire(type: ObstacleType, position: Vec3Like, opts?: ObstacleSpawnOptions): number {
    return this.activate(type, position.x, position.y, position.z, opts);
  }

  /**
   * Spawn an obstacle at world position (x, y, z).
   * Returns a slot id (informational; obstacles recycle automatically).
   */
  spawn(type: ObstacleType, x: number, y: number, z: number, opts: ObstacleSpawnOptions = {}): number {
    return this.activate(type, x, y, z, opts);
  }

  /** Release one active obstacle by id. Returns true if it was active. */
  release(id: number): boolean {
    for (let i = 0; i < this.active.length; i++) {
      if (this.active[i].id === id) {
        this.releaseSlot(this.active[i]);
        this.syncInstances();
        return true;
      }
    }
    return false;
  }

  /** Move obstacles, spin blades, resolve collisions, recycle behind the player. */
  update(dt: number, speed: number, player: Player): void {
    this.time += dt;
    const dz = speed * dt;
    const p = player.position;
    const pr = PLAYER.collisionRadius;

    for (let i = this.active.length - 1; i >= 0; i--) {
      const o = this.active[i];
      o.z += dz;
      if (o.spin !== 0) o.angle += o.spin * dt;

      if (o.z > FLIGHT.recycleZ) {
        this.releaseSlot(o);
        continue;
      }

      if (o.struck) continue;

      // Broad phase: skip obstacles far from the player in z.
      const dzp = p.z - o.z;
      if (dzp > Z_BROAD || dzp < -Z_BROAD) continue;

      if (this.collides(o, p.x, p.y, p.z, pr)) {
        this.resolveHit(o, player);
      }
    }

    this.syncInstances();
  }

  /** Remove all active obstacles and reset per-run counters (pool is kept). */
  reset(): void {
    for (let i = this.active.length - 1; i >= 0; i--) this.releaseSlot(this.active[i]);
    this.hitsAbsorbedCount = 0;
    this.hitsTakenCount = 0;
    this.hitsIgnoredCount = 0;
    this.time = 0;
    this.syncInstances();
  }

  /** Apply quality level: low hides crystals and reduces storm blobs. */
  setQuality(level: QualityLevel): void {
    this.quality = level;
    this.showCrystals = level !== 'low';
    this.stormBlobLimit = level === 'low' ? 2 : level === 'medium' ? 3 : STORM_BLOBS;
    this.syncInstances();
  }

  /** Current quality level (read-only helper). */
  get qualityLevel(): QualityLevel {
    return this.quality;
  }

  dispose(): void {
    this.reset();
    this.pillarGeo.dispose();
    this.crystalGeo.dispose();
    this.ringGeo.dispose();
    this.bladeGeo.dispose();
    this.stormGeo.dispose();
    this.rockMat.dispose();
    this.crystalMat.dispose();
    this.ringMat.dispose();
    this.bladeMat.dispose();
    this.stormMat.dispose();
    this.pillarMesh.removeFromParent();
    this.crystalMesh.removeFromParent();
    this.ringMesh.removeFromParent();
    this.bladeMesh.removeFromParent();
    this.stormMesh.removeFromParent();
    this.object3D.removeFromParent();
  }

  private activate(
    type: ObstacleType,
    x: number,
    y: number,
    z: number,
    opts: ObstacleSpawnOptions = {},
  ): number {
    const slot = this.acquireSlot();
    slot.active = true;
    slot.type = type;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.variant = opts.variant ?? 0;
    slot.spin = opts.spin ?? (type === 'windRing' ? OBSTACLES.windRingSpinSpeed : 0);
    slot.angle = type === 'windRing' ? slot.variant * 0.7 : 0;
    slot.struck = false;
    slot.radius =
      opts.radius ??
      (type === 'pillar'
        ? OBSTACLES.pillarRadius
        : type === 'windRing'
          ? OBSTACLES.windRingRadius
          : OBSTACLES.stormCloudRadius);

    this.active.push(slot);
    this.syncInstances();
    return slot.id;
  }

  private acquireSlot(): ObstacleSlot {
    const reused = this.free.pop();
    if (reused) return reused;
    if (this.pool.length < OBSTACLE_POOL_CAPACITY) {
      const slot: ObstacleSlot = {
        id: this.nextId++,
        active: false,
        type: 'pillar',
        x: 0,
        y: 0,
        z: 0,
        radius: 1,
        spin: 0,
        angle: 0,
        variant: 0,
        struck: false,
      };
      this.pool.push(slot);
      return slot;
    }
    // Pool is full: recycle the oldest active obstacle so the pool stays bound.
    const victim = this.active[0];
    if (victim) {
      this.releaseSlot(victim);
      const slot = this.free.pop();
      if (slot) return slot;
    }
    // Unreachable while the active list is non-empty and the pool is full.
    return this.pool[0];
  }

  private releaseSlot(slot: ObstacleSlot): void {
    const index = this.active.indexOf(slot);
    if (index >= 0) {
      const last = this.active.pop();
      if (last && index < this.active.length) this.active[index] = last;
    }
    slot.active = false;
    slot.struck = false;
    this.free.push(slot);
  }

  private collides(o: ObstacleSlot, px: number, py: number, pz: number, pr: number): boolean {
    if (o.type === 'pillar') {
      return pillarCollides(o.x, o.y, o.z, o.radius, px, py, pz, pr);
    }
    if (o.type === 'windRing') {
      return windRingCollides(o.x, o.y, o.z, o.radius, o.angle, px, py, pz, pr);
    }
    return stormCloudCollides(o.x, o.y, o.z, o.radius, px, py, pz, pr);
  }

  private resolveHit(o: ObstacleSlot, player: Player): void {
    const outcome = this.state.applyHit();
    if (outcome === 'ignored') {
      this.hitsIgnoredCount += 1;
      return;
    }

    o.struck = true;
    const pos = this.hitPos.set(o.x, o.y, o.z);

    if (outcome === 'shielded') {
      this.hitsAbsorbedCount += 1;
      this.audio.play('shield');
      this.particles.burst('hit', pos, '#6ae0ff', 14);
      this.camera.shake(CAMERA.shakeHit * 0.5);
    } else {
      this.hitsTakenCount += 1;
      this.audio.play('hit');
      this.particles.burst('hit', pos, '#ff6a6a');
      this.camera.shake(CAMERA.shakeHit);
      player.onHit();
    }

    if (o.type === 'stormCloud') {
      this.state.applySlow(SPEED.stormSlowDuration);
    }

    const cloned = pos.clone();
    this.events.emit('hit', { obstacle: o.type, outcome, position: cloned });
    if (this.onHitFlash) this.onHitFlash(outcome, cloned);
  }

  private makeInstanced(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    this.object3D.add(mesh);
    return mesh;
  }

  /** Write the current active set into the instanced buffers. Zero allocations. */
  private syncInstances(): void {
    let rockCount = 0;
    let crystalCount = 0;
    let ringCount = 0;
    let bladeCount = 0;
    let stormCount = 0;

    const pos = this.tmpPos;
    const scl = this.tmpScale;
    const quat = this.tmpQuat;
    const euler = this.tmpEuler;
    const mat = this.tmpMat;
    const time = this.time;
    const bladePerRing = OBSTACLES.windRingBladeCount;
    const blobs = Math.min(this.stormBlobLimit, STORM_BLOBS);

    for (let i = 0; i < this.active.length; i++) {
      const o = this.active[i];

      if (o.type === 'pillar') {
        const r = o.radius;
        const lateral = r / OBSTACLES.pillarRadius;
        for (let k = 0; k < PILLAR_SEGMENTS; k++) {
          const yOff = (k - 1) * OBSTACLES.pillarHeight * 0.27;
          const sway = Math.sin(o.variant * 1.7 + k * 2.3) * r * 0.12;
          const swayZ = Math.cos(o.variant * 1.1 + k * 1.9) * r * 0.1;
          pos.set(o.x + sway, o.y + yOff, o.z + swayZ);
          euler.set(0, o.variant * 0.9 + k * 1.3, 0);
          quat.setFromEuler(euler);
          const width = k === 0 ? 1.04 : k === 1 ? 0.94 : 0.78;
          scl.set(r * width, OBSTACLES.pillarHeight * 0.45, r * width * (0.92 + 0.08 * lateral));
          mat.compose(pos, quat, scl);
          this.pillarMesh.setMatrixAt(rockCount++, mat);
        }
        if (this.showCrystals) {
          const cs = r * 0.28;
          pos.set(
            o.x + Math.sin(o.variant * 2.4) * r * 0.45,
            o.y + Math.sin(time * 1.5 + o.variant) * 0.15,
            o.z + Math.cos(o.variant * 1.9) * r * 0.35,
          );
          euler.set(time * 0.6, time * 0.9 + o.variant, 0);
          quat.setFromEuler(euler);
          scl.set(cs, cs * 1.6, cs);
          mat.compose(pos, quat, scl);
          this.crystalMesh.setMatrixAt(crystalCount++, mat);
        }
      } else if (o.type === 'windRing') {
        pos.set(o.x, o.y, o.z);
        euler.set(0, 0, o.angle * 0.35);
        quat.setFromEuler(euler);
        scl.setScalar(o.radius);
        mat.compose(pos, quat, scl);
        this.ringMesh.setMatrixAt(ringCount++, mat);

        const span = windRingBladeSpan(o.radius);
        const mid = (span.inner + span.outer) * 0.5;
        const len = Math.max(0.01, span.outer - span.inner);
        const bladeDepth = 0.4 * (o.radius / OBSTACLES.windRingRadius);
        for (let k = 0; k < bladePerRing; k++) {
          const a = o.angle + (k * TAU) / bladePerRing;
          pos.set(o.x + Math.cos(a) * mid, o.y + Math.sin(a) * mid, o.z);
          euler.set(0, 0, a);
          quat.setFromEuler(euler);
          scl.set(len, 0.18, bladeDepth);
          mat.compose(pos, quat, scl);
          this.bladeMesh.setMatrixAt(bladeCount++, mat);
        }
      } else {
        const variantMod = ((o.variant % 3) + 3) % 3;
        const base = o.radius * OBSTACLES.stormCloudScale * (1 + variantMod * 0.06);
        const pulse = 1 + Math.sin(time * 2 + o.variant * 0.9) * 0.05;
        for (let k = 0; k < blobs; k++) {
          const off = STORM_BLOB_OFFSETS[k];
          pos.set(o.x + off[0] * base, o.y + off[1] * base, o.z + off[2] * base);
          euler.set(o.variant * 0.5 + k, o.variant + k * 0.7, time * 0.15 + k);
          quat.setFromEuler(euler);
          const bs = base * STORM_BLOB_SCALES[k] * pulse;
          scl.set(bs, bs * 0.82, bs);
          mat.compose(pos, quat, scl);
          this.stormMesh.setMatrixAt(stormCount++, mat);
        }
      }
    }

    this.flush(this.pillarMesh, rockCount);
    this.flush(this.crystalMesh, crystalCount);
    this.flush(this.ringMesh, ringCount);
    this.flush(this.bladeMesh, bladeCount);
    this.flush(this.stormMesh, stormCount);
  }

  private flush(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count > 0) mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Jagged low-poly stone column, unit radius and unit height, flat shaded. */
function makeJaggedColumnGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.68, 1, 1, 6, 3, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const radial = Math.sqrt(x * x + z * z);
    if (radial < 1e-4) continue;
    // Deterministic jagged displacement by height ring + angle.
    const wobble = 1 + 0.13 * Math.sin(y * 11.3 + Math.atan2(z, x) * 3.1);
    pos.setXYZ(i, x * wobble, y, z * wobble);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Unit torus: major radius 1, tube thickness proportional to the config ratio. */
function makeRingGeometry(): THREE.BufferGeometry {
  const tubeRatio = OBSTACLES.windRingTube / OBSTACLES.windRingRadius;
  return new THREE.TorusGeometry(1, tubeRatio, 6, 24);
}
