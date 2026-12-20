/**
 * Clouds: layered parallax cloud clusters with soft translucency.
 *
 * OWNER: t03.
 * Three depth layers of low-poly puffs rendered with InstancedMesh. Clusters
 * drift slowly, wrap around the play area and never enter the flight corridor
 * at close range (z stays <= SKY.clouds.maxZ = -20, ahead of the player).
 * Tint follows the active theme and the same day-cycle math as the sky.
 * Public API used by Game: new Clouds(), object3D, update(dt, speed),
 * reset(), setQuality(level), setTheme(theme), dispose().
 */
import * as THREE from 'three';
import { QUALITY_PRESETS, SKY, SKY_THEMES } from '../config';
import type { QualityLevel, SkyThemeDef } from '../types';

export const CLOUD_LAYERS = 3;
export const CLOUD_SEED = 0xc10d5;
export const PUFFS_PER_CLOUD = 3;
/** Far, mid, near parallax factors (0..1). */
export const CLOUD_PARALLAX: readonly number[] = [
  SKY.clouds.parallax * 0.48,
  SKY.clouds.parallax,
  SKY.clouds.parallax * 1.5,
];
const LAYER_OPACITY: readonly number[] = [0.3, 0.4, 0.5];

const TAU = Math.PI * 2;
const IDENTITY_QUAT = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _clusterMatrix = new THREE.Matrix4();
const _puffMatrix = new THREE.Matrix4();
const _tmpMatrix = new THREE.Matrix4();
const _tint = new THREE.Color();

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** Deterministic mulberry32 PRNG (kept local so clouds has no cross-module coupling). */
export function createCloudRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Advance a cloud z by dz and wrap it inside [minZ, maxZ]. */
export function wrapCloudZ(z: number, dz: number, minZ: number, maxZ: number): number {
  const span = maxZ - minZ;
  let next = z + dz;
  if (span <= 0) return next;
  if (next > maxZ) {
    next = minZ + ((next - maxZ) % span);
  } else if (next < minZ) {
    next = maxZ - ((minZ - next) % span);
  }
  return next;
}

/** Wrap x inside [-halfSpan, halfSpan]. */
export function wrapAround(x: number, halfSpan: number): number {
  const span = halfSpan * 2;
  if (span <= 0) return x;
  if (x > halfSpan) return x - Math.ceil((x - halfSpan) / span) * span;
  if (x < -halfSpan) return x + Math.ceil((-halfSpan - x) / span) * span;
  return x;
}

/** Number of active clusters in one layer for a total active prefix. */
export function layerActiveCount(activeTotal: number, layer: number, layers: number): number {
  if (layers <= 0 || activeTotal <= layer) return 0;
  return Math.floor((activeTotal - 1 - layer) / layers) + 1;
}

/**
 * Pure cloud tint sample for a theme at a day-cycle position (0..1).
 * Same key blending as the sky: sunset -> dusk -> night -> dawn -> sunset.
 */
export function sampleCloudPalette(
  theme: SkyThemeDef,
  cycle: number,
): { lit: string; shadow: string; light: number } {
  const keys = SKY.keyOrder;
  const wrapped = ((cycle % 1) + 1) % 1;
  const pos = wrapped * keys.length;
  const i0 = Math.floor(pos) % keys.length;
  const i1 = (i0 + 1) % keys.length;
  let t = pos - Math.floor(pos);
  t = t * t * (3 - 2 * t);
  const a = theme.palettes[keys[i0]];
  const b = theme.palettes[keys[i1]];
  const lit = new THREE.Color(a.cloudLit).lerp(new THREE.Color(b.cloudLit), t);
  const shadow = new THREE.Color(a.cloudShadow).lerp(new THREE.Color(b.cloudShadow), t);
  const light = a.light + (b.light - a.light) * t;
  return { lit: `#${lit.getHexString()}`, shadow: `#${shadow.getHexString()}`, light };
}

// ---------------------------------------------------------------------------
// Geometry helper
// ---------------------------------------------------------------------------

/** Low-poly puff geometry with a soft top-lit vertex color gradient. */
function buildPuffGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const shade = 0.62 + 0.38 * (y * 0.5 + 0.5);
    col[i * 3] = shade;
    col[i * 3 + 1] = shade;
    col[i * 3 + 2] = shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// Cloud slots
// ---------------------------------------------------------------------------

/** Minimal palette source (the `Sky` provides this) so cloud tint never drifts from the sky. */
export interface CloudTintSource {
  copyCloudTint(outLit: THREE.Color, outShadow: THREE.Color): number;
}

interface CloudCluster {
  layer: number;
  slotInLayer: number;
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  driftX: number;
  driftY: number;
  shade: number;
  /** 3 puffs * (offset xyz, scale xyz). */
  puffs: Float32Array;
}

export class Clouds {
  readonly object3D = new THREE.Group();

  private readonly geometry: THREE.BufferGeometry;
  private readonly layerMeshes: THREE.InstancedMesh[] = [];
  private readonly layerMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly clusters: CloudCluster[] = [];
  private readonly totalClusters: number;

  private readonly keyLit: THREE.Color[] = [];
  private readonly keyShadow: THREE.Color[] = [];
  private readonly keyLight: number[] = [];
  private readonly litColor = new THREE.Color();
  private readonly shadowColor = new THREE.Color();
  private light = 1;

  private rng: () => number;
  private theme: SkyThemeDef;
  private cycle: number = SKY.startTime;
  private activeCount: number;
  private tintTimer = 0;
  private tintSource: CloudTintSource | null = null;

  constructor() {
    const c = SKY.clouds;
    this.totalClusters = c.count;
    this.activeCount = c.count;
    this.theme = SKY_THEMES[0];
    this.rng = createCloudRng(CLOUD_SEED);

    this.geometry = buildPuffGeometry();
    const perLayerCapacity = Math.ceil(this.totalClusters / CLOUD_LAYERS);
    for (let l = 0; l < CLOUD_LAYERS; l++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        vertexColors: true,
        transparent: true,
        opacity: LAYER_OPACITY[l],
        depthWrite: false,
        fog: true,
      });
      const mesh = new THREE.InstancedMesh(
        this.geometry,
        mat,
        perLayerCapacity * PUFFS_PER_CLOUD,
      );
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;
      mesh.count = 0;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(
        new Float32Array(perLayerCapacity * PUFFS_PER_CLOUD * 3),
        3,
      );
      this.layerMaterials.push(mat);
      this.layerMeshes.push(mesh);
      this.object3D.add(mesh);
    }

    for (let i = 0; i < SKY.keyOrder.length; i++) {
      this.keyLit.push(new THREE.Color());
      this.keyShadow.push(new THREE.Color());
      this.keyLight.push(1);
    }
    for (let i = 0; i < this.totalClusters; i++) {
      this.clusters.push({
        layer: i % CLOUD_LAYERS,
        slotInLayer: Math.floor(i / CLOUD_LAYERS),
        x: 0, y: 0, z: 0, scale: 1, rotY: 0,
        driftX: 0, driftY: 0, shade: 0.5,
        puffs: new Float32Array(PUFFS_PER_CLOUD * 6),
      });
    }

    this.applyTheme(this.theme);
    this.reset();
  }

  update(dt: number, speed: number): void {
    if (!this.tintSource) this.cycle = (this.cycle + dt / SKY.cycleSeconds) % 1;
    this.samplePalette();

    const c = SKY.clouds;
    const dz = speed * dt;
    for (const cl of this.clusters) {
      const factor = CLOUD_PARALLAX[cl.layer];
      cl.z = wrapCloudZ(cl.z, dz * factor, c.minZ, c.maxZ);
      cl.x = wrapAround(cl.x + cl.driftX * dt, c.spanX);
      cl.y += cl.driftY * dt;
      if (cl.y > c.maxY) cl.y = c.minY + (cl.y - c.maxY);
      else if (cl.y < c.minY) cl.y = c.maxY - (c.minY - cl.y);
    }
    this.writeMatrices();

    this.tintTimer += dt;
    if (this.tintTimer >= 0.1) {
      this.tintTimer = 0;
      this.writeTints();
    }
    this.applyMaterialOpacity();
  }

  /** Re-spread the clouds from the seed (current day cycle is kept). */
  reset(): void {
    const c = SKY.clouds;
    this.rng = createCloudRng(CLOUD_SEED);
    const rng = this.rng;
    for (const cl of this.clusters) {
      cl.x = (rng() * 2 - 1) * c.spanX;
      cl.y = c.minY + rng() * (c.maxY - c.minY);
      cl.z = c.minZ + rng() * (c.maxZ - c.minZ);
      cl.scale = 2.0 + rng() * 2.8;
      cl.rotY = rng() * TAU;
      const dir = rng() < 0.5 ? -1 : 1;
      cl.driftX = dir * c.driftX * (0.5 + rng() * 0.9);
      cl.driftY = (rng() - 0.5) * 2 * c.driftY;
      cl.shade = 0.35 + rng() * 0.65;
      for (let p = 0; p < PUFFS_PER_CLOUD; p++) {
        const o = p * 6;
        cl.puffs[o] = (p - 1) * 1.35 + (rng() - 0.5) * 0.5;
        cl.puffs[o + 1] = (rng() - 0.25) * 0.5;
        cl.puffs[o + 2] = (rng() - 0.5) * 0.8;
        cl.puffs[o + 3] = 1.2 + rng() * 0.7;
        cl.puffs[o + 4] = 0.55 + rng() * 0.3;
        cl.puffs[o + 5] = 0.9 + rng() * 0.4;
      }
    }
    this.setQualityCount(this.activeCount);
    this.writeMatrices();
    this.writeTints();
    this.applyMaterialOpacity();
  }

  setQuality(level: QualityLevel): void {
    const preset = QUALITY_PRESETS[level];
    this.activeCount = Math.max(1, Math.min(this.totalClusters, preset.cloudCount));
    this.setQualityCount(this.activeCount);
    this.writeMatrices();
    this.writeTints();
  }

  /** Tint clouds with the active sky theme and day cycle. */
  setTheme(theme: SkyThemeDef): void {
    this.applyTheme(theme);
    this.writeTints();
    this.applyMaterialOpacity();
  }

  /**
   * Read the cloud tint from a live palette source (the `Sky`) instead of the
   * internal day-cycle clock. Pass `null` to go back to the internal clock.
   */
  setTintSource(source: CloudTintSource | null): void {
    this.tintSource = source;
    this.samplePalette();
    this.writeTints();
    this.applyMaterialOpacity();
  }

  dispose(): void {
    this.geometry.dispose();
    for (const m of this.layerMaterials) m.dispose();
    this.object3D.removeFromParent();
    this.object3D.clear();
  }

  get activeCloudCount(): number {
    return this.activeCount;
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private applyTheme(theme: SkyThemeDef): void {
    this.theme = theme;
    const keys = SKY.keyOrder;
    for (let i = 0; i < keys.length; i++) {
      const p = theme.palettes[keys[i]];
      this.keyLit[i].set(p.cloudLit);
      this.keyShadow[i].set(p.cloudShadow);
      this.keyLight[i] = p.light;
    }
    this.samplePalette();
    this.writeTints();
    this.applyMaterialOpacity();
  }

  private samplePalette(): void {
    if (this.tintSource) {
      this.light = this.tintSource.copyCloudTint(this.litColor, this.shadowColor);
      return;
    }
    const keys = SKY.keyOrder;
    const pos = this.cycle * keys.length;
    const i0 = Math.floor(pos) % keys.length;
    const i1 = (i0 + 1) % keys.length;
    let t = pos - Math.floor(pos);
    t = t * t * (3 - 2 * t);
    this.litColor.lerpColors(this.keyLit[i0], this.keyLit[i1], t);
    this.shadowColor.lerpColors(this.keyShadow[i0], this.keyShadow[i1], t);
    this.light = this.keyLight[i0] + (this.keyLight[i1] - this.keyLight[i0]) * t;
  }

  private setQualityCount(active: number): void {
    for (let l = 0; l < CLOUD_LAYERS; l++) {
      const n = layerActiveCount(active, l, CLOUD_LAYERS);
      const mesh = this.layerMeshes[l];
      mesh.count = n * PUFFS_PER_CLOUD;
      mesh.visible = n > 0;
    }
  }

  private writeMatrices(): void {
    for (let i = 0; i < this.activeCount; i++) {
      const cl = this.clusters[i];
      _pos.set(cl.x, cl.y, cl.z);
      _euler.set(0, cl.rotY, 0);
      _quat.setFromEuler(_euler);
      _scale.set(cl.scale, cl.scale * 0.7, cl.scale);
      _clusterMatrix.compose(_pos, _quat, _scale);
      const mesh = this.layerMeshes[cl.layer];
      const base = cl.slotInLayer * PUFFS_PER_CLOUD;
      for (let p = 0; p < PUFFS_PER_CLOUD; p++) {
        const o = p * 6;
        _pos.set(cl.puffs[o], cl.puffs[o + 1], cl.puffs[o + 2]);
        _scale.set(cl.puffs[o + 3], cl.puffs[o + 4], cl.puffs[o + 5]);
        _puffMatrix.compose(_pos, IDENTITY_QUAT, _scale);
        _tmpMatrix.multiplyMatrices(_clusterMatrix, _puffMatrix);
        mesh.setMatrixAt(base + p, _tmpMatrix);
      }
    }
    for (let l = 0; l < CLOUD_LAYERS; l++) {
      const mesh = this.layerMeshes[l];
      if (mesh.count > 0) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private writeTints(): void {
    const brightness = 0.55 + 0.45 * this.light;
    for (let i = 0; i < this.activeCount; i++) {
      const cl = this.clusters[i];
      _tint.copy(this.shadowColor).lerp(this.litColor, cl.shade).multiplyScalar(brightness);
      const mesh = this.layerMeshes[cl.layer];
      const base = cl.slotInLayer * PUFFS_PER_CLOUD;
      for (let p = 0; p < PUFFS_PER_CLOUD; p++) {
        mesh.setColorAt(base + p, _tint);
      }
    }
    for (let l = 0; l < CLOUD_LAYERS; l++) {
      const mesh = this.layerMeshes[l];
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private applyMaterialOpacity(): void {
    const k = 0.68 + 0.36 * this.light;
    for (let l = 0; l < CLOUD_LAYERS; l++) {
      this.layerMaterials[l].opacity = Math.min(0.7, LAYER_OPACITY[l] * k);
    }
  }
}
