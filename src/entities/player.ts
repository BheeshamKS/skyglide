/**
 * Player: glowing origami paper-crane creature. Model, wing flap, banking,
 * ribbon trail, skin / trail application, hit feedback.
 *
 * OWNER: t02.
 * Baseline stub by lead: simple low-poly body + flapping wings, steering and
 * banking. No trail yet (t02 adds the ribbon trail and shield visual).
 * Keep the public API stable.
 */
import * as THREE from 'three';
import { FLIGHT, PLAYER } from '../config';
import type { InputState, PlayerFrame, SkinDef, TrailDef } from '../types';

export class Player {
  readonly object3D = new THREE.Group();
  /** Logical position (no bob). The player never moves in z. */
  readonly position = new THREE.Vector3(0, FLIGHT.bounds.centerY, FLIGHT.playerZ);

  private trail: TrailDef;
  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly wingMat: THREE.MeshStandardMaterial;
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly wingL: THREE.Group;
  private readonly wingR: THREE.Group;
  private readonly geometries: THREE.BufferGeometry[] = [];

  private vx = 0;
  private vy = 0;
  private bank = 0;
  private pitch = 0;
  private flapPhase = 0;
  private time = 0;
  private flash = 0;

  constructor(skin: SkinDef, trail: TrailDef) {
    this.trail = trail;

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: skin.colors.primary,
      emissive: skin.colors.glow,
      emissiveIntensity: 0.25,
      flatShading: true,
      roughness: 0.55,
      metalness: 0.05,
    });
    this.wingMat = new THREE.MeshStandardMaterial({
      color: skin.colors.secondary,
      emissive: skin.colors.glow,
      emissiveIntensity: 0.18,
      flatShading: true,
      roughness: 0.6,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.coreMat = new THREE.MeshBasicMaterial({ color: skin.colors.glow });

    // Body: elongated octahedron (diamond) pointing forward (-Z).
    const bodyGeo = new THREE.OctahedronGeometry(0.6, 0);
    bodyGeo.scale(0.6, 0.5, 1.45);
    this.geometries.push(bodyGeo);
    const body = new THREE.Mesh(bodyGeo, this.bodyMat);
    this.object3D.add(body);

    // Glowing core.
    const coreGeo = new THREE.OctahedronGeometry(0.22, 0);
    this.geometries.push(coreGeo);
    const core = new THREE.Mesh(coreGeo, this.coreMat);
    core.position.set(0, 0.05, -0.15);
    this.object3D.add(core);

    // Wing geometry: a folded triangle fan rooted at x = 0.
    const wingGeo = new THREE.BufferGeometry();
    const verts = new Float32Array([
      0, 0, 0.5, 1.0, 0.2, 0.1, 0, 0, -0.45,
      1.0, 0.2, 0.1, 1.95, -0.12, -0.4, 0, 0, -0.45,
    ]);
    wingGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    wingGeo.computeVertexNormals();
    this.geometries.push(wingGeo);

    this.wingR = new THREE.Group();
    const wingRMesh = new THREE.Mesh(wingGeo, this.wingMat);
    this.wingR.add(wingRMesh);
    this.wingR.position.set(0.16, 0.12, 0.02);

    this.wingL = new THREE.Group();
    const wingLMesh = new THREE.Mesh(wingGeo, this.wingMat);
    this.wingL.add(wingLMesh);
    this.wingL.position.set(-0.16, 0.12, 0.02);
    this.wingL.scale.x = -1;

    this.object3D.add(this.wingR, this.wingL);
    this.syncTransform();
  }

  /** Advance steering + animation. Call once per frame (also on menu / game over). */
  update(dt: number, input: InputState, frame: PlayerFrame): void {
    this.time += dt;
    this.flapPhase += dt * (PLAYER.flapRateMin + (PLAYER.flapRateMax - PLAYER.flapRateMin) * frame.speedRatio);

    // Steering: exponential approach to target velocity (frame-rate independent).
    const k = 1 - Math.exp(-PLAYER.steerAccel * dt);
    this.vx += (input.steerX * PLAYER.steerSpeedX - this.vx) * k;
    this.vy += (input.steerY * PLAYER.steerSpeedY - this.vy) * k;
    this.position.x += this.vx * dt;
    this.position.y += this.vy * dt;

    const b = FLIGHT.bounds;
    const minX = -b.halfWidth;
    const maxX = b.halfWidth;
    const minY = b.centerY - b.halfHeight;
    const maxY = b.centerY + b.halfHeight;
    if (this.position.x < minX) {
      this.position.x = minX;
      this.vx = 0;
    } else if (this.position.x > maxX) {
      this.position.x = maxX;
      this.vx = 0;
    }
    if (this.position.y < minY) {
      this.position.y = minY;
      this.vy = 0;
    } else if (this.position.y > maxY) {
      this.position.y = maxY;
      this.vy = 0;
    }

    // Visual bank / pitch.
    const kb = 1 - Math.exp(-8 * dt);
    this.bank += (-(this.vx / PLAYER.steerSpeedX) * PLAYER.bankMax - this.bank) * kb;
    this.pitch += ((this.vy / PLAYER.steerSpeedY) * PLAYER.pitchMax * 0.6 - this.pitch) * kb;
    this.object3D.rotation.set(this.pitch, 0, this.bank);

    // Wing flap.
    const flap = Math.sin(this.flapPhase) * 0.55 + 0.12;
    this.wingR.rotation.z = flap;
    this.wingL.rotation.z = flap;

    // Hit flash.
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 2.5);
      this.bodyMat.emissiveIntensity = 0.25 + this.flash * 2.5;
    }

    // Invincibility blink (skip during boost).
    const blink = frame.invincible && !frame.boosting && Math.sin(this.time * PLAYER.blinkHz * Math.PI * 2) < -0.2;
    this.bodyMat.opacity = 1;
    this.wingMat.transparent = blink;
    this.wingMat.opacity = blink ? 0.35 : 1;

    this.syncTransform();
  }

  /** Reset position and motion for a new run. */
  reset(): void {
    this.position.set(0, FLIGHT.bounds.centerY, FLIGHT.playerZ);
    this.vx = 0;
    this.vy = 0;
    this.bank = 0;
    this.pitch = 0;
    this.flash = 0;
    this.bodyMat.emissiveIntensity = 0.25;
    this.syncTransform();
  }

  setSkin(skin: SkinDef): void {
    this.bodyMat.color.set(skin.colors.primary);
    this.bodyMat.emissive.set(skin.colors.glow);
    this.wingMat.color.set(skin.colors.secondary);
    this.wingMat.emissive.set(skin.colors.glow);
    this.coreMat.color.set(skin.colors.glow);
  }

  setTrail(trail: TrailDef): void {
    this.trail = trail;
  }

  /** Current trail definition (used by the trail renderer). */
  get activeTrail(): TrailDef {
    return this.trail;
  }

  /** Visual feedback for a real hit (t02: flash, squash, trail burst). */
  onHit(): void {
    this.flash = 1;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.bodyMat.dispose();
    this.wingMat.dispose();
    this.coreMat.dispose();
    this.object3D.removeFromParent();
  }

  private syncTransform(): void {
    const bob = Math.sin(this.time * PLAYER.bobSpeed) * PLAYER.bobAmplitude;
    this.object3D.position.set(this.position.x, this.position.y + bob, this.position.z);
  }
}
