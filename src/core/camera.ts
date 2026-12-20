/**
 * ChaseCamera: third-person chase camera with smooth lag, look-ahead, speed
 * FOV, boost FOV kick, slight bank roll and trauma-based screen shake.
 *
 * OWNER: t02.
 * Keep the public API stable (`camera`, `update`, `shake`, `reset`, `resize`);
 * `setMode` is an optional addition for menu / play / game-over framing.
 */
import * as THREE from 'three';
import { CAMERA, FLIGHT } from '../config';

export type CameraMode = 'menu' | 'play' | 'gameover';

export interface RigPoint {
  x: number;
  y: number;
  z: number;
}

export interface ShakeOffset {
  x: number;
  y: number;
  roll: number;
}

interface CameraPreset {
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  followX: number;
  followY: number;
  lookAhead: number;
  lookY: number;
  lookFactorX: number;
  lookFactorY: number;
}

const PRESETS: Record<CameraMode, CameraPreset> = {
  play: {
    offsetX: CAMERA.offset.x,
    offsetY: CAMERA.offset.y,
    offsetZ: CAMERA.offset.z,
    followX: CAMERA.followFactorX,
    followY: CAMERA.followFactorY,
    lookAhead: CAMERA.lookAhead,
    lookY: CAMERA.lookY,
    lookFactorX: 0.45,
    lookFactorY: 0.5,
  },
  menu: {
    offsetX: 2.4,
    offsetY: 2.8,
    offsetZ: 9.8,
    followX: 0.4,
    followY: 0.4,
    lookAhead: -14,
    lookY: 1.5,
    lookFactorX: 0.4,
    lookFactorY: 0.45,
  },
  gameover: {
    offsetX: -2.0,
    offsetY: 2.9,
    offsetZ: 10.2,
    followX: 0.35,
    followY: 0.4,
    lookAhead: -13,
    lookY: 1.4,
    lookFactorX: 0.4,
    lookFactorY: 0.45,
  },
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

function approachNumber(current: number, target: number, rate: number, dt: number): number {
  if (!(dt > 0) || !(rate > 0)) return current;
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

/** Target vertical FOV in degrees, clamped to the configured range. */
export function desiredFov(speedRatio: number, boosting: boolean): number {
  const ratio = clampUnit(speedRatio);
  const raw = CAMERA.fovBase + CAMERA.fovSpeedBoost * ratio + (boosting ? CAMERA.fovBoost : 0);
  const min = CAMERA.fovBase;
  const max = CAMERA.fovBase + CAMERA.fovSpeedBoost + CAMERA.fovBoost;
  return raw < min ? min : raw > max ? max : raw;
}

/** Smoothly move the current FOV toward the target. */
export function approachFov(current: number, target: number, rate: number, dt: number): number {
  return approachNumber(current, target, rate, dt);
}

/** Add screen-shake trauma, clamped to 0..1. Invalid / negative amounts are ignored. */
export function addTrauma(current: number, amount: number): number {
  const base = Number.isFinite(current) ? clamp01(current) : 0;
  if (!Number.isFinite(amount) || amount <= 0) return base;
  return clamp01(base + amount);
}

/** Decay screen-shake trauma by the configured rate. */
export function decayTrauma(trauma: number, dt: number): number {
  if (!Number.isFinite(trauma)) return 0;
  const base = clamp01(trauma);
  if (!(dt > 0)) return base;
  return Math.max(0, base - CAMERA.shakeDecay * dt);
}

/** Deterministic trauma-based shake offsets (amount = trauma^2). */
export function shakeOffset(
  trauma: number,
  time: number,
  out: ShakeOffset = { x: 0, y: 0, roll: 0 },
): ShakeOffset {
  const amount = clamp01(trauma) ** 2;
  const t = Number.isFinite(time) ? time : 0;
  if (amount === 0) {
    out.x = 0;
    out.y = 0;
    out.roll = 0;
    return out;
  }
  out.x = Math.sin(t * 47) * CAMERA.shakeMaxOffset * amount;
  out.y = Math.cos(t * 53) * CAMERA.shakeMaxOffset * amount;
  out.roll = Math.sin(t * 41) * CAMERA.shakeMaxRoll * amount;
  return out;
}

/** Desired camera position for a target and mode (follow factors add depth). */
export function cameraOffsetTarget(
  target: RigPoint,
  mode: CameraMode,
  out: RigPoint = { x: 0, y: 0, z: 0 },
): RigPoint {
  const p = PRESETS[mode] ?? PRESETS.play;
  out.x = target.x * p.followX + p.offsetX;
  out.y = target.y * p.followY + p.offsetY;
  out.z = target.z + p.offsetZ;
  return out;
}

/** Desired look-at point, ahead of the player. */
export function cameraLookTarget(
  target: RigPoint,
  mode: CameraMode,
  out: RigPoint = { x: 0, y: 0, z: 0 },
): RigPoint {
  const p = PRESETS[mode] ?? PRESETS.play;
  out.x = target.x * p.lookFactorX;
  out.y = target.y * p.lookFactorY + p.lookY;
  out.z = target.z + p.lookAhead;
  return out;
}

/** Slight camera roll (radians) from lateral follow lag: leaning right rolls right (negative z). */
export function bankRollFromLag(lagX: number, maxRoll = 0.05): number {
  const v = Number.isFinite(lagX) ? lagX : 0;
  const limit = Math.abs(maxRoll);
  const roll = -v * 0.03;
  if (roll === 0) return 0;
  return roll < -limit ? -limit : roll > limit ? limit : roll;
}

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;

  private mode: CameraMode = 'play';
  private readonly basePos = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly lookGoal = new THREE.Vector3();
  private readonly lookPos = new THREE.Vector3();
  private readonly rig: RigPoint = { x: 0, y: 0, z: 0 };
  private readonly lookRig: RigPoint = { x: 0, y: 0, z: 0 };
  private readonly shakeOut: ShakeOffset = { x: 0, y: 0, roll: 0 };

  private trauma = 0;
  private shakeTime = 0;
  private roll = 0;

  constructor(aspect: number) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
    this.camera = new THREE.PerspectiveCamera(CAMERA.fovBase, safeAspect, CAMERA.near, CAMERA.far);
    this.snapTo(0, FLIGHT.bounds.centerY, FLIGHT.playerZ);
  }

  /**
   * Follow `target` (the player position).
   * @param speedRatio 0..1 cruising speed ratio (drives FOV).
   * @param boosting true while boost is active (extra FOV kick).
   */
  update(dt: number, target: THREE.Vector3, speedRatio: number, boosting: boolean): void {
    const d = dt > 0 && Number.isFinite(dt) ? dt : 0;

    cameraOffsetTarget(target, this.mode, this.rig);
    this.desiredPos.set(this.rig.x, this.rig.y, this.rig.z);
    const kFollow = d > 0 ? 1 - Math.exp(-CAMERA.followLag * d) : 0;
    this.basePos.lerp(this.desiredPos, kFollow);

    cameraLookTarget(target, this.mode, this.lookRig);
    this.lookGoal.set(this.lookRig.x, this.lookRig.y, this.lookRig.z);
    const kLook = d > 0 ? 1 - Math.exp(-CAMERA.lookLag * d) : 0;
    this.lookPos.lerp(this.lookGoal, kLook);

    const rollGoal = bankRollFromLag(this.desiredPos.x - this.basePos.x);
    this.roll = approachNumber(this.roll, rollGoal, 6, d);

    const wantedFov = desiredFov(speedRatio, boosting);
    this.camera.fov = approachFov(this.camera.fov, wantedFov, CAMERA.fovLerp, d);
    this.camera.updateProjectionMatrix();

    this.shakeTime += d;
    this.trauma = decayTrauma(this.trauma, d);
    const s = shakeOffset(this.trauma, this.shakeTime, this.shakeOut);
    this.camera.position.set(this.basePos.x + s.x, this.basePos.y + s.y, this.basePos.z);
    this.camera.lookAt(this.lookPos);
    this.camera.rotation.z += this.roll + s.roll;
  }

  /** Add screen shake. `amount` 0..1; `CAMERA.shakeHit` is the value used for a hit. */
  shake(amount: number): void {
    this.trauma = addTrauma(this.trauma, amount);
  }

  /** Change framing preset for the start screen, gameplay or game over. */
  setMode(mode: CameraMode): void {
    if (mode === 'menu' || mode === 'play' || mode === 'gameover') this.mode = mode;
  }

  /** Snap back behind the player (new run / menu). */
  reset(): void {
    this.trauma = 0;
    this.shakeTime = 0;
    this.roll = 0;
    this.camera.fov = CAMERA.fovBase;
    this.camera.updateProjectionMatrix();
    this.snapTo(0, FLIGHT.bounds.centerY, FLIGHT.playerZ);
  }

  resize(aspect: number): void {
    this.camera.aspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
    this.camera.updateProjectionMatrix();
  }

  private snapTo(x: number, y: number, z: number): void {
    const target: RigPoint = { x, y, z };
    cameraOffsetTarget(target, this.mode, this.rig);
    cameraLookTarget(target, this.mode, this.lookRig);
    this.desiredPos.set(this.rig.x, this.rig.y, this.rig.z);
    this.basePos.copy(this.desiredPos);
    this.lookGoal.set(this.lookRig.x, this.lookRig.y, this.lookRig.z);
    this.lookPos.copy(this.lookGoal);
    this.camera.position.copy(this.basePos);
    this.camera.lookAt(this.lookPos);
    this.camera.rotation.z = 0;
  }
}
