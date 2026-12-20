/**
 * Clouds: layered parallax clouds with soft translucency.
 *
 * OWNER: t03.
 * Baseline stub by lead: low-poly semi-transparent blobs scrolling with parallax.
 * Keep the public API stable. Purely cosmetic.
 */
import * as THREE from 'three';
import { QUALITY_PRESETS, SKY } from '../config';
import type { QualityLevel, SkyThemeDef } from '../types';

const CLOUD_COUNT = SKY.clouds.count;
const RANGE_Z = SKY.clouds.maxZ - SKY.clouds.minZ;
const REAR_Z = SKY.clouds.maxZ + 24;

interface CloudSlot {
  group: THREE.Group;
  driftX: number;
  driftY: number;
  phase: number;
}

export class Clouds {
  readonly object3D = new THREE.Group();

  private readonly slots: CloudSlot[] = [];
  private readonly material: THREE.MeshBasicMaterial;
  private readonly geometry: THREE.IcosahedronGeometry;
  private activeCount: number = CLOUD_COUNT;

  constructor() {
    this.geometry = new THREE.IcosahedronGeometry(1, 0);
    this.material = new THREE.MeshBasicMaterial({
      color: '#ffb48a',
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      fog: true,
    });

    for (let i = 0; i < CLOUD_COUNT; i++) {
      const group = new THREE.Group();
      // A cloud is 2-4 flattened blobs sharing one geometry and one material.
      const puffs = 2 + Math.floor(Math.random() * 3);
      for (let p = 0; p < puffs; p++) {
        const mesh = new THREE.Mesh(this.geometry, this.material);
        mesh.position.set((p - (puffs - 1) / 2) * 1.5, Math.random() * 0.4, Math.random() * 0.6 - 0.3);
        mesh.scale.set(1.5 + Math.random(), 0.7 + Math.random() * 0.4, 1.1 + Math.random() * 0.6);
        group.add(mesh);
      }
      this.object3D.add(group);
      const slot: CloudSlot = {
        group,
        driftX: (Math.random() - 0.5) * 2 * SKY.clouds.driftX,
        driftY: (Math.random() - 0.5) * 2 * SKY.clouds.driftY,
        phase: Math.random() * Math.PI * 2,
      };
      this.slots.push(slot);
      this.place(slot, randomZ());
    }
  }

  update(dt: number, speed: number): void {
    const dz = speed * dt * SKY.clouds.parallax;
    for (let i = 0; i < this.activeCount; i++) {
      const slot = this.slots[i];
      const p = slot.group.position;
      p.z += dz;
      p.x += slot.driftX * dt;
      p.y += slot.driftY * dt;
      if (p.z > REAR_Z) {
        p.z -= RANGE_Z;
        this.place(slot, p.z);
      }
      const half = SKY.clouds.spanX;
      if (p.x > half) p.x -= half * 2;
      if (p.x < -half) p.x += half * 2;
    }
  }

  reset(): void {}

  setQuality(level: QualityLevel): void {
    const preset = QUALITY_PRESETS[level];
    this.activeCount = Math.min(CLOUD_COUNT, preset.cloudCount);
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].group.visible = i < this.activeCount;
    }
  }

  /** Tint clouds with the active sky theme (t03 should follow the time-of-day palette). */
  setTheme(theme: SkyThemeDef): void {
    this.material.color.set(theme.palettes.sunset.cloudLit);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.object3D.removeFromParent();
  }

  private place(slot: CloudSlot, z: number): void {
    const c = SKY.clouds;
    slot.group.position.set(
      (Math.random() - 0.5) * 2 * c.spanX,
      c.minY + Math.random() * (c.maxY - c.minY),
      z,
    );
    slot.group.scale.setScalar(2.2 + Math.random() * 3.2);
    slot.group.rotation.y = Math.random() * Math.PI;
  }
}

function randomZ(): number {
  return SKY.clouds.minZ + Math.random() * RANGE_Z;
}
