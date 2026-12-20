/**
 * ChaseCamera: third-person chase camera with smooth lag, speed FOV and shake.
 *
 * OWNER: t02.
 * Baseline stub by lead. Keep the public API stable.
 */
import * as THREE from 'three';
import { CAMERA } from '../config';

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly targetPos = new THREE.Vector3(0, 3.2, 0);
  private readonly lookTarget = new THREE.Vector3();
  private trauma = 0;
  private shakeTime = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(CAMERA.fovBase, aspect, CAMERA.near, CAMERA.far);
    this.camera.position.set(CAMERA.offset.x, CAMERA.offset.y + 3.2, CAMERA.offset.z);
    this.lookTarget.set(0, 3.2 + CAMERA.lookY, CAMERA.lookAhead);
    this.camera.lookAt(this.lookTarget);
  }

  /**
   * Follow `target` (the player position).
   * @param speedRatio 0..1 cruising speed ratio (drives FOV).
   * @param boosting true while boost is active (extra FOV kick).
   */
  update(dt: number, target: THREE.Vector3, speedRatio: number, boosting: boolean): void {
    const k = 1 - Math.exp(-CAMERA.followLag * dt);
    this.targetPos.set(
      target.x * CAMERA.followFactorX + CAMERA.offset.x,
      target.y * CAMERA.followFactorY + CAMERA.offset.y,
      CAMERA.offset.z,
    );
    this.camera.position.lerp(this.targetPos, k);

    const look = this.lookTarget;
    look.set(target.x * 0.35 + CAMERA.offset.x * 0.2, target.y * 0.35 + CAMERA.lookY, CAMERA.lookAhead);
    this.camera.lookAt(look);

    const wantedFov =
      CAMERA.fovBase + CAMERA.fovSpeedBoost * speedRatio + (boosting ? CAMERA.fovBoost : 0);
    this.camera.fov += (wantedFov - this.camera.fov) * (1 - Math.exp(-CAMERA.fovLerp * dt));
    this.camera.updateProjectionMatrix();

    // Screen shake (trauma decays over time).
    this.shakeTime += dt;
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - CAMERA.shakeDecay * dt);
      const amount = this.trauma * this.trauma;
      this.camera.position.x += Math.sin(this.shakeTime * 47) * CAMERA.shakeMaxOffset * amount;
      this.camera.position.y += Math.cos(this.shakeTime * 53) * CAMERA.shakeMaxOffset * amount;
      this.camera.rotation.z += Math.sin(this.shakeTime * 41) * CAMERA.shakeMaxRoll * amount;
    }
  }

  /** Add screen shake. `amount` 0..1; `CAMERA.shakeHit` is the value used for a hit. */
  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Snap back behind the player (new run / menu). */
  reset(): void {
    this.trauma = 0;
    this.camera.fov = CAMERA.fovBase;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(CAMERA.offset.x, CAMERA.offset.y + 3.2, CAMERA.offset.z);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
