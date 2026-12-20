/**
 * Floating islands decor: grass tops, rock undersides, waterfalls, crystals, ruins.
 *
 * OWNER: t03.
 * Baseline stub by lead: a few low-poly islands scrolling and recycling.
 * Keep the public API stable. Purely cosmetic: no collisions, no gameplay.
 */
import * as THREE from 'three';
import { FLIGHT, QUALITY_PRESETS } from '../config';
import type { QualityLevel } from '../types';

const ISLAND_COUNT = 12;
const RANGE_Z = 250;
const RECYCLE_Z = FLIGHT.recycleZ + 14;

interface IslandSlot {
  group: THREE.Group;
}

export class Islands {
  readonly object3D = new THREE.Group();

  private readonly slots: IslandSlot[] = [];
  private activeCount = ISLAND_COUNT;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor() {
    const rockGeo = new THREE.ConeGeometry(1, 2.4, 6, 1);
    rockGeo.rotateX(Math.PI);
    const grassGeo = new THREE.CylinderGeometry(1.08, 1.0, 0.32, 7, 1);
    this.geometries.push(rockGeo, grassGeo);

    const rockMat = new THREE.MeshStandardMaterial({ color: '#6b4a6e', flatShading: true, roughness: 0.95 });
    const grassMat = new THREE.MeshStandardMaterial({ color: '#5fb08a', flatShading: true, roughness: 0.85 });
    this.materials.push(rockMat, grassMat);

    for (let i = 0; i < ISLAND_COUNT; i++) {
      const group = new THREE.Group();
      const rock = new THREE.Mesh(rockGeo, rockMat);
      rock.position.y = -1.2;
      const grass = new THREE.Mesh(grassGeo, grassMat);
      grass.position.y = -0.05;
      group.add(rock, grass);
      this.object3D.add(group);
      const slot: IslandSlot = { group };
      this.slots.push(slot);
      this.place(slot, -RANGE_Z + Math.random() * RANGE_Z);
    }
  }

  /** Scroll decor toward the camera and recycle what passes behind. */
  update(dt: number, speed: number): void {
    const dz = speed * dt;
    for (let i = 0; i < this.activeCount; i++) {
      const slot = this.slots[i];
      slot.group.position.z += dz;
      if (slot.group.position.z > RECYCLE_Z) {
        this.place(slot, RECYCLE_Z - RANGE_Z - Math.random() * 15);
      }
    }
  }

  reset(): void {}

  setQuality(level: QualityLevel): void {
    const density = QUALITY_PRESETS[level].decorDensity;
    this.activeCount = Math.max(3, Math.round(ISLAND_COUNT * density));
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].group.visible = i < this.activeCount;
    }
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.object3D.removeFromParent();
  }

  private place(slot: IslandSlot, z: number): void {
    const side = Math.random() < 0.5 ? -1 : 1;
    const s = 1.1 + Math.random() * 1.8;
    const x = side * (13 + Math.random() * 26);
    const y = -7 - Math.random() * 9;
    slot.group.position.set(x, y, z);
    slot.group.scale.setScalar(s);
    slot.group.rotation.y = Math.random() * Math.PI * 2;
  }
}
