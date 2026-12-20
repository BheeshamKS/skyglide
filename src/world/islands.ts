/**
 * Floating islands decor: grass tops, jagged rock undersides, hanging vines,
 * trees, glowing crystals, pale ruins and animated waterfalls.
 *
 * OWNER: t03.
 * Self-recycling decor stream driven by a fixed seed. Purely cosmetic.
 * Public API used by Game: new Islands(), object3D, update(dt, speed),
 * reset(), setQuality(level), dispose().
 * Extra helper for spawners: placeCluster(position, seed?).
 */
import * as THREE from 'three';
import { FLIGHT, QUALITY_PRESETS } from '../config';
import type { QualityLevel } from '../types';

export const WORLD_SEED = 0x5eed1e;
export const MAX_ISLANDS = 14;
export const MIN_ACTIVE_ISLANDS = 4;
/** Spawn z for recycled decor (ahead of the player, past the fog). */
export const ISLAND_SPAWN_Z = FLIGHT.spawnZ - 10;
/** Decor is recycled once it passes this z (behind the camera). */
export const ISLAND_RECYCLE_Z = FLIGHT.recycleZ + 14;
export const ISLAND_SPAWN_JITTER = 14;
/** Keep-out rules: |x| >= 12 or y <= -5 (below) or y >= 19 (above). */
export const ISLAND_MIN_SIDE_X = 12;
export const ISLAND_LOW_MAX_Y = -5;
export const ISLAND_HIGH_MIN_Y = 19;

const TAU = Math.PI * 2;
const TREES_PER_ISLAND = 2;
const CRYSTALS_PER_ISLAND = 3;
const VINES_PER_ISLAND = 3;
const MAX_ENTRIES_PER_ISLAND = 16;

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------

/** Deterministic 32-bit PRNG (mulberry32). Same seed gives the same world. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Map a decor density (0..1) to an active instance count. */
export function activeCountFor(total: number, density: number, minActive: number): number {
  const d = Math.max(0, Math.min(1, density));
  const scaled = Math.round(total * d);
  const floor = Math.max(0, Math.min(minActive, total));
  return Math.max(floor, Math.min(total, scaled));
}

export type IslandZone = 'side' | 'low' | 'high';

export interface IslandPlacement {
  x: number;
  y: number;
  zone: IslandZone;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Pure island placement from four uniform random draws (0..1).
 * Side islands stay at |x| >= 12; centre islands pass below or above the
 * flight corridor so they never hide gameplay objects.
 */
export function computeIslandPlacement(
  uMode: number,
  uSide: number,
  uX: number,
  uY: number,
): IslandPlacement {
  const mode = clamp01(uMode);
  const sideRoll = clamp01(uSide);
  const xr = clamp01(uX);
  const yr = clamp01(uY);
  if (mode < 0.58) {
    const side = sideRoll < 0.5 ? -1 : 1;
    return { x: side * (ISLAND_MIN_SIDE_X + xr * 30), y: -9 + yr * 18, zone: 'side' };
  }
  if (mode < 0.84) {
    return { x: (xr - 0.5) * 52, y: -11 + yr * 6, zone: 'low' };
  }
  return { x: (xr - 0.5) * 50, y: ISLAND_HIGH_MIN_Y + yr * 9, zone: 'high' };
}

/** True when a decor position is outside the flight corridor. */
export function isIslandOutsideCorridor(x: number, y: number): boolean {
  return (
    Math.abs(x) >= ISLAND_MIN_SIDE_X ||
    y <= ISLAND_LOW_MAX_Y ||
    y >= ISLAND_HIGH_MIN_Y
  );
}

/** Z for a recycled island: ahead of the player with a small seeded jitter. */
export function respawnIslandZ(rng: () => number, spawnZ: number, jitter: number): number {
  return spawnZ - rng() * jitter;
}

// ---------------------------------------------------------------------------
// Geometry helpers (vertex colors, flat folded low-poly look)
// ---------------------------------------------------------------------------

function hash3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

type FaceColorFn = (cx: number, cy: number, cz: number, out: THREE.Color) => void;

/** Convert to non-indexed and bake one flat color per triangle. */
function paintFaces(geo: THREE.BufferGeometry, colorAt: FaceColorFn): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    colorAt(cx, cy, cz, c);
    for (let k = 0; k < 3; k++) {
      const o = (i + k) * 3;
      col[o] = c.r;
      col[o + 1] = c.g;
      col[o + 2] = c.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Merge non-indexed colored parts into one geometry (position/normal/color). */
function mergeColored(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const p of parts) total += p.getAttribute('position').count;
  const posArr = new Float32Array(total * 3);
  const norArr = new Float32Array(total * 3);
  const colArr = new Float32Array(total * 3);
  let offset = 0;
  for (const p of parts) {
    const pos = p.getAttribute('position');
    const nor = p.getAttribute('normal');
    const col = p.getAttribute('color');
    for (let i = 0; i < pos.count; i++) {
      const o = (offset + i) * 3;
      posArr[o] = pos.getX(i);
      posArr[o + 1] = pos.getY(i);
      posArr[o + 2] = pos.getZ(i);
      norArr[o] = nor.getX(i);
      norArr[o + 1] = nor.getY(i);
      norArr[o + 2] = nor.getZ(i);
      colArr[o] = col.getX(i);
      colArr[o + 1] = col.getY(i);
      colArr[o + 2] = col.getZ(i);
    }
    offset += pos.count;
    p.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norArr, 3));
  out.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  return out;
}

const COL_ROCK_TOP = new THREE.Color('#8a5f86');
const COL_ROCK_BOTTOM = new THREE.Color('#3a2a52');
const COL_GRASS_TOP = new THREE.Color('#7cc79a');
const COL_GRASS_SIDE = new THREE.Color('#4f9a72');
const COL_GRASS_BOTTOM = new THREE.Color('#35705a');
const COL_TRUNK = new THREE.Color('#6b4636');
const COL_LEAF_TOP = new THREE.Color('#7fd0a2');
const COL_LEAF_LOW = new THREE.Color('#3f8f6a');
const COL_VINE_TOP = new THREE.Color('#4f9a6e');
const COL_VINE_TIP = new THREE.Color('#2a5f48');
const COL_STONE = new THREE.Color('#e9dfcf');
const COL_STONE_DARK = new THREE.Color('#b9ab97');

function buildBodyGeometry(): THREE.BufferGeometry {
  // Jagged rock underside: cone with tip down, base hidden under the grass slab.
  const rock = new THREE.ConeGeometry(1.0, 2.9, 7, 2);
  rock.rotateX(Math.PI);
  rock.translate(0, -1.73, 0);
  const rp = rock.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i);
    const y = rp.getY(i);
    const z = rp.getZ(i);
    if (y > 0.1) continue;
    const j = hash3(x, y, z);
    const radial = 0.82 + j * 0.34;
    rp.setX(i, x * radial);
    rp.setZ(i, z * radial);
    rp.setY(i, y + (j - 0.5) * 0.24);
  }
  rock.computeVertexNormals();
  const rockPainted = paintFaces(rock, (cx, cy, cz, out) => {
    const t = Math.max(0, Math.min(1, (-cy - 0.2) / 3.0));
    out.copy(COL_ROCK_TOP).lerp(COL_ROCK_BOTTOM, t);
    out.multiplyScalar(0.88 + hash3(cx, cy, cz) * 0.24);
  });

  // Flat grass slab: top at y = 0.
  const grass = new THREE.CylinderGeometry(1.08, 0.96, 0.34, 8, 1);
  grass.translate(0, -0.17, 0);
  const grassPainted = paintFaces(grass, (cx, cy, cz, out) => {
    if (cy > -0.05) out.copy(COL_GRASS_TOP);
    else if (cy > -0.28) out.copy(COL_GRASS_SIDE);
    else out.copy(COL_GRASS_BOTTOM);
    out.multiplyScalar(0.9 + hash3(cx * 2, cy, cz * 2) * 0.2);
  });

  return mergeColored([rockPainted, grassPainted]);
}

function buildTreeGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.08, 0.14, 0.75, 5, 1);
  trunk.translate(0, 0.375, 0);
  const trunkPainted = paintFaces(trunk, (cx, cy, cz, out) => {
    out.copy(COL_TRUNK).multiplyScalar(0.85 + hash3(cx, cy, cz) * 0.3);
  });

  const canopyA = new THREE.ConeGeometry(0.58, 1.2, 6, 1);
  canopyA.translate(0, 1.25, 0);
  const canopyAPainted = paintFaces(canopyA, (_cx, cy, _cz, out) => {
    const t = Math.max(0, Math.min(1, (cy - 0.65) / 1.2));
    out.copy(COL_LEAF_LOW).lerp(COL_LEAF_TOP, t);
    out.multiplyScalar(0.9 + hash3(_cx, cy, _cz) * 0.2);
  });

  const canopyB = new THREE.ConeGeometry(0.42, 0.9, 6, 1);
  canopyB.translate(0, 1.95, 0);
  const canopyBPainted = paintFaces(canopyB, (_cx, cy, _cz, out) => {
    const t = Math.max(0, Math.min(1, (cy - 1.5) / 0.9));
    out.copy(COL_LEAF_LOW).lerp(COL_LEAF_TOP, t);
    out.multiplyScalar(0.95 + hash3(_cx, cy, _cz) * 0.15);
  });

  return mergeColored([trunkPainted, canopyAPainted, canopyBPainted]);
}

function buildVineGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.16, 1.0, 1, 4);
  g.translate(0, -0.5, 0);
  return paintFaces(g, (_cx, cy, _cz, out) => {
    const t = Math.max(0, Math.min(1, -cy));
    out.copy(COL_VINE_TOP).lerp(COL_VINE_TIP, t);
  });
}

function paintStone(g: THREE.BufferGeometry): THREE.BufferGeometry {
  return paintFaces(g, (cx, cy, cz, out) => {
    const v = hash3(cx, cy, cz);
    out.copy(COL_STONE_DARK).lerp(COL_STONE, 0.35 + v * 0.65);
  });
}

function buildPillarGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.22, 0.3, 1.7, 6, 2);
  g.translate(0, 0.85, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y > 1.55) {
      const j = hash3(p.getX(i), y, p.getZ(i));
      p.setY(i, y - j * 0.35);
    }
  }
  g.computeVertexNormals();
  return paintStone(g);
}

function buildArchGeometry(): THREE.BufferGeometry {
  const left = new THREE.CylinderGeometry(0.2, 0.26, 1.9, 6, 1);
  left.translate(-0.85, 0.95, 0);
  const right = new THREE.CylinderGeometry(0.2, 0.26, 1.25, 6, 1);
  right.translate(0.85, 0.625, 0);
  const lintel = new THREE.BoxGeometry(2.0, 0.26, 0.46);
  lintel.rotateZ(-0.14);
  lintel.translate(0.05, 2.02, 0);
  return mergeColored([paintStone(left), paintStone(right), paintStone(lintel)]);
}

function buildRingGeometry(): THREE.BufferGeometry {
  return paintStone(new THREE.TorusGeometry(0.95, 0.17, 5, 12));
}

// ---------------------------------------------------------------------------
// Materials / shaders
// ---------------------------------------------------------------------------

const WATER_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uColor2;
varying vec2 vUv;
void main() {
  float x = vUv.x;
  float y = 1.0 - vUv.y; // 0 = top (island edge), 1 = bottom
  float edge = smoothstep(0.0, 0.24, x) * (1.0 - smoothstep(0.76, 1.0, x));
  float flow = sin((y * 22.0 - uTime * 9.0) + sin(x * 9.0 + y * 3.0) * 1.2);
  float streak = smoothstep(0.42, 0.95, flow * 0.5 + 0.5);
  float fadeBottom = 1.0 - smoothstep(0.74, 1.0, y);
  float fadeTop = smoothstep(0.0, 0.06, y);
  float alpha = edge * (0.24 + 0.58 * streak) * fadeBottom * fadeTop;
  vec3 col = mix(uColor, uColor2, streak);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const MIST_VERT = WATER_VERT;

const MIST_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - vec2(0.5, 0.42)) * vec2(1.0, 1.35);
  float d = length(p);
  float a = 1.0 - smoothstep(0.05, 0.5, d);
  float pulse = 0.85 + 0.15 * sin(uTime * 2.0 + vUv.x * 3.0);
  gl_FragColor = vec4(uColor, a * 0.55 * pulse);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------
// Pool slots
// ---------------------------------------------------------------------------

interface Pool {
  mesh: THREE.InstancedMesh;
  perIsland: number;
}

interface InstanceEntry {
  mesh: THREE.InstancedMesh | null;
  index: number;
  local: THREE.Matrix4;
}

interface IslandSlot {
  index: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  entries: InstanceEntry[];
  used: number;
}

const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _slotMatrix = new THREE.Matrix4();
const _tmpMatrix = new THREE.Matrix4();

function makeInstanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  capacity: number,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  return mesh;
}

export class Islands {
  readonly object3D = new THREE.Group();

  private readonly bodyMesh: THREE.InstancedMesh;
  private readonly treeMesh: THREE.InstancedMesh;
  private readonly tealMesh: THREE.InstancedMesh;
  private readonly goldMesh: THREE.InstancedMesh;
  private readonly vineMesh: THREE.InstancedMesh;
  private readonly pillarMesh: THREE.InstancedMesh;
  private readonly archMesh: THREE.InstancedMesh;
  private readonly ringMesh: THREE.InstancedMesh;
  private readonly waterMesh: THREE.InstancedMesh;
  private readonly mistMesh: THREE.InstancedMesh;

  private readonly tealMat: THREE.MeshStandardMaterial;
  private readonly goldMat: THREE.MeshStandardMaterial;
  private readonly waterTime = { value: 0 };

  private readonly pools: Pool[];
  private readonly slots: IslandSlot[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private rng: () => number;
  private time = 0;
  private activeCount = MAX_ISLANDS;
  private quality: QualityLevel = 'high';

  constructor() {
    const bodyGeo = buildBodyGeometry();
    const treeGeo = buildTreeGeometry();
    const crystalGeo = new THREE.OctahedronGeometry(0.5, 0);
    crystalGeo.translate(0, 0.5, 0);
    const vineGeo = buildVineGeometry();
    const pillarGeo = buildPillarGeometry();
    const archGeo = buildArchGeometry();
    const ringGeo = buildRingGeometry();
    const waterGeo = new THREE.PlaneGeometry(1, 1, 1, 6);
    waterGeo.translate(0, -0.5, 0);
    const mistGeo = new THREE.PlaneGeometry(1, 1, 1, 1);

    this.geometries.push(
      bodyGeo, treeGeo, crystalGeo, vineGeo, pillarGeo, archGeo, ringGeo, waterGeo, mistGeo,
    );

    const bodyMat = new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0,
    });
    const treeMat = new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 0.88, metalness: 0,
    });
    const vineMat = new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide,
    });
    const ruinMat = new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 0.88, metalness: 0,
    });
    this.tealMat = new THREE.MeshStandardMaterial({
      color: '#3fcfb8', emissive: '#5fe0c8', emissiveIntensity: 1.4,
      flatShading: true, roughness: 0.35, metalness: 0.1,
    });
    this.goldMat = new THREE.MeshStandardMaterial({
      color: '#e8b84a', emissive: '#ffd76a', emissiveIntensity: 1.3,
      flatShading: true, roughness: 0.35, metalness: 0.15,
    });
    const waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: {
        uTime: this.waterTime,
        uColor: { value: new THREE.Color('#b8f2ff') },
        uColor2: { value: new THREE.Color('#ffffff') },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const mistMat = new THREE.ShaderMaterial({
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      uniforms: {
        uTime: this.waterTime,
        uColor: { value: new THREE.Color('#d8f6ff') },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.materials.push(bodyMat, treeMat, vineMat, ruinMat, this.tealMat, this.goldMat, waterMat, mistMat);

    this.bodyMesh = makeInstanced(bodyGeo, bodyMat, MAX_ISLANDS);
    this.treeMesh = makeInstanced(treeGeo, treeMat, MAX_ISLANDS * TREES_PER_ISLAND);
    this.tealMesh = makeInstanced(crystalGeo, this.tealMat, MAX_ISLANDS * CRYSTALS_PER_ISLAND);
    this.goldMesh = makeInstanced(crystalGeo, this.goldMat, MAX_ISLANDS * CRYSTALS_PER_ISLAND);
    this.vineMesh = makeInstanced(vineGeo, vineMat, MAX_ISLANDS * VINES_PER_ISLAND);
    this.pillarMesh = makeInstanced(pillarGeo, ruinMat, MAX_ISLANDS);
    this.archMesh = makeInstanced(archGeo, ruinMat, MAX_ISLANDS);
    this.ringMesh = makeInstanced(ringGeo, ruinMat, MAX_ISLANDS);
    this.waterMesh = makeInstanced(waterGeo, waterMat, MAX_ISLANDS);
    this.mistMesh = makeInstanced(mistGeo, mistMat, MAX_ISLANDS);
    this.waterMesh.renderOrder = 2;
    this.mistMesh.renderOrder = 3;

    this.pools = [
      { mesh: this.bodyMesh, perIsland: 1 },
      { mesh: this.treeMesh, perIsland: TREES_PER_ISLAND },
      { mesh: this.tealMesh, perIsland: CRYSTALS_PER_ISLAND },
      { mesh: this.goldMesh, perIsland: CRYSTALS_PER_ISLAND },
      { mesh: this.vineMesh, perIsland: VINES_PER_ISLAND },
      { mesh: this.pillarMesh, perIsland: 1 },
      { mesh: this.archMesh, perIsland: 1 },
      { mesh: this.ringMesh, perIsland: 1 },
      { mesh: this.waterMesh, perIsland: 1 },
      { mesh: this.mistMesh, perIsland: 1 },
    ];
    for (const p of this.pools) this.object3D.add(p.mesh);

    for (let i = 0; i < MAX_ISLANDS; i++) {
      const entries: InstanceEntry[] = [];
      for (let k = 0; k < MAX_ENTRIES_PER_ISLAND; k++) {
        entries.push({ mesh: null, index: 0, local: new THREE.Matrix4() });
      }
      this.slots.push({
        index: i, x: 0, y: 0, z: 0, rotY: 0,
        scaleX: 1, scaleY: 1, scaleZ: 1, entries, used: 0,
      });
    }

    this.rng = createRng(WORLD_SEED);
    this.resetWorld();
  }

  /** Scroll decor toward the camera and recycle what passes behind. */
  update(dt: number, speed: number): void {
    this.time += dt;
    this.waterTime.value += dt * (1.0 + Math.min(speed, 120) * 0.015);

    const pulse = 1.25 + 0.45 * Math.sin(this.time * 2.4);
    this.tealMat.emissiveIntensity = pulse;
    this.goldMat.emissiveIntensity = pulse * 0.95;

    const dz = speed * dt;
    for (const slot of this.slots) {
      slot.z += dz;
      if (slot.z > ISLAND_RECYCLE_Z) {
        const z = respawnIslandZ(this.rng, ISLAND_SPAWN_Z, ISLAND_SPAWN_JITTER);
        const p = computeIslandPlacement(this.rng(), this.rng(), this.rng(), this.rng());
        this.buildLayout(slot, z, p.x, p.y, p.zone, this.rng);
      }
    }
    this.writeActive();
  }

  /** Restore the initial seeded spread (menu background). */
  reset(): void {
    this.resetWorld();
  }

  setQuality(level: QualityLevel): void {
    this.quality = level;
    const density = QUALITY_PRESETS[level].decorDensity;
    this.activeCount = activeCountFor(MAX_ISLANDS, density, MIN_ACTIVE_ISLANDS);
    for (const p of this.pools) {
      p.mesh.count = this.activeCount * p.perIsland;
    }
    this.writeActive();
  }

  /**
   * Spawner-facing helper: place a decor cluster at an explicit world position.
   * It reuses the slot farthest behind (no pool growth).
   */
  placeCluster(position: THREE.Vector3, seed?: number): void {
    let target = this.slots[0];
    for (let i = 1; i < this.slots.length; i++) {
      if (this.slots[i].z > target.z) target = this.slots[i];
    }
    const rng = seed === undefined ? this.rng : createRng(seed);
    let zone: IslandZone = 'side';
    if (Math.abs(position.x) < ISLAND_MIN_SIDE_X) {
      zone = position.y <= ISLAND_LOW_MAX_Y ? 'low' : 'high';
    }
    this.buildLayout(target, position.z, position.x, position.y, zone, rng);
    this.writeActive();
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.object3D.removeFromParent();
    this.object3D.clear();
  }

  get qualityLevel(): QualityLevel {
    return this.quality;
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private resetWorld(): void {
    this.rng = createRng(WORLD_SEED);
    this.time = 0;
    this.waterTime.value = 0;
    const span = ISLAND_RECYCLE_Z - ISLAND_SPAWN_Z;
    for (const slot of this.slots) {
      const z = ISLAND_SPAWN_Z + this.rng() * span;
      const p = computeIslandPlacement(this.rng(), this.rng(), this.rng(), this.rng());
      this.buildLayout(slot, z, p.x, p.y, p.zone, this.rng);
    }
    this.setQuality(this.quality);
  }

  private buildLayout(
    slot: IslandSlot,
    z: number,
    x: number,
    y: number,
    zone: IslandZone,
    rng: () => number,
  ): void {
    const idx = slot.index;

    // Zero this slot's instance ranges so unused entries never draw.
    for (const p of this.pools) {
      const base = idx * p.perIsland;
      for (let k = 0; k < p.perIsland; k++) p.mesh.setMatrixAt(base + k, ZERO_MATRIX);
    }
    slot.used = 0;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.rotY = rng() * TAU;

    let s = 1.15 + rng() * 1.45;
    if (zone === 'low' && rng() < 0.22) s *= 1.35;
    if (zone === 'high' && rng() < 0.3) s *= 1.2;
    slot.scaleX = s * (0.85 + rng() * 0.4);
    slot.scaleY = s * (0.85 + rng() * 0.3);
    slot.scaleZ = s * (0.85 + rng() * 0.4);

    // Island body.
    this.addInstance(slot, this.bodyMesh, idx, 0, 0, 0, 0, 0, 0, 1, 1, 1);

    // Small trees.
    if (rng() < 0.72) {
      const treeCount = rng() < 0.45 ? 2 : 1;
      for (let t = 0; t < treeCount; t++) {
        const a = rng() * TAU;
        const r = 0.12 + rng() * 0.55;
        const ts = 0.55 + rng() * 0.4;
        this.addInstance(
          slot, this.treeMesh, idx * TREES_PER_ISLAND + t,
          Math.cos(a) * r, 0, Math.sin(a) * r,
          0, rng() * TAU, (rng() - 0.5) * 0.12,
          ts, ts * (0.8 + rng() * 0.4), ts,
        );
      }
    }

    // Crystal cluster (teal and gold shards).
    if (rng() < 0.7) {
      const a = rng() * TAU;
      const r = 0.42 + rng() * 0.4;
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const count = 1 + Math.floor(rng() * 3);
      let tealUsed = 0;
      let goldUsed = 0;
      for (let k = 0; k < count; k++) {
        const isTeal = rng() < 0.62;
        const mesh = isTeal ? this.tealMesh : this.goldMesh;
        const local = isTeal ? tealUsed++ : goldUsed++;
        if (local >= CRYSTALS_PER_ISLAND) continue;
        const cs = 0.55 + rng() * 0.4;
        this.addInstance(
          slot, mesh, idx * CRYSTALS_PER_ISLAND + local,
          cx + (rng() - 0.5) * 0.35, 0, cz + (rng() - 0.5) * 0.35,
          (rng() - 0.5) * 0.5, rng() * TAU, (rng() - 0.5) * 0.5,
          cs, cs * (1.0 + rng() * 1.0), cs,
        );
      }
    }

    // Hanging vines on the camera-facing edge.
    if (rng() < 0.62) {
      const vineCount = 1 + Math.floor(rng() * 3);
      for (let v = 0; v < vineCount; v++) {
        const a = (0.08 + rng() * 0.84) * Math.PI;
        const vs = 0.8 + rng() * 0.5;
        const vy = 0.8 + rng() * 1.6;
        this.addInstance(
          slot, this.vineMesh, idx * VINES_PER_ISLAND + v,
          Math.cos(a) * 0.92, 0.02, Math.sin(a) * 0.92,
          0, Math.PI / 2 - a, 0,
          vs, vy, vs,
        );
      }
    }

    // Sparse ruins: broken pillar, broken arch or fallen ring.
    if (rng() < 0.36) {
      const a = rng() * TAU;
      const rad = 0.32 + rng() * 0.36;
      const px = Math.cos(a) * rad;
      const pz = Math.sin(a) * rad;
      const kind = rng();
      if (kind < 0.4) {
        const rs = 0.8 + rng() * 0.45;
        this.addInstance(
          slot, this.pillarMesh, idx,
          px, 0, pz,
          (rng() - 0.5) * 0.5, rng() * TAU, (rng() - 0.5) * 0.5,
          rs, rs, rs,
        );
      } else if (kind < 0.72) {
        const rs = 0.72 + rng() * 0.35;
        this.addInstance(
          slot, this.archMesh, idx,
          px, 0, pz,
          0, rng() * TAU, (rng() - 0.5) * 0.12,
          rs, rs, rs,
        );
      } else {
        const rs = 0.75 + rng() * 0.35;
        this.addInstance(
          slot, this.ringMesh, idx,
          px, 0.24 * rs, pz,
          1.2 + (rng() - 0.5) * 0.3, rng() * TAU, 0.2,
          rs, rs, rs,
        );
      }
    }

    // Waterfall: thin scrolling water plane + soft mist at the base.
    if (rng() < 0.42) {
      const a = (0.2 + rng() * 0.6) * Math.PI;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      const width = 0.75 + rng() * 0.45;
      const height = 4.5 + rng() * 3.0;
      const ry = Math.PI / 2 - a;
      this.addInstance(
        slot, this.waterMesh, idx,
        nx * 1.02, -0.04, nz * 1.02,
        0, ry, 0,
        width, height, 1,
      );
      this.addInstance(
        slot, this.mistMesh, idx,
        nx * 1.32, -0.04 - height + 0.4, nz * 1.32,
        0, 0, 0,
        2.4 + rng() * 0.8, 1.5 + rng() * 0.4, 1,
      );
    }
  }

  private addInstance(
    slot: IslandSlot,
    mesh: THREE.InstancedMesh,
    index: number,
    px: number,
    py: number,
    pz: number,
    rx: number,
    ry: number,
    rz: number,
    sx: number,
    sy: number,
    sz: number,
  ): void {
    if (slot.used >= slot.entries.length) return;
    const entry = slot.entries[slot.used++];
    _pos.set(px, py, pz);
    _euler.set(rx, ry, rz);
    _quat.setFromEuler(_euler);
    _scale.set(sx, sy, sz);
    entry.local.compose(_pos, _quat, _scale);
    entry.mesh = mesh;
    entry.index = index;
    mesh.setMatrixAt(index, entry.local);
  }

  private writeActive(): void {
    const quat = _quat;
    for (let i = 0; i < this.activeCount; i++) {
      const slot = this.slots[i];
      _pos.set(slot.x, slot.y, slot.z);
      _euler.set(0, slot.rotY, 0);
      quat.setFromEuler(_euler);
      _scale.set(slot.scaleX, slot.scaleY, slot.scaleZ);
      _slotMatrix.compose(_pos, quat, _scale);
      for (let k = 0; k < slot.used; k++) {
        const entry = slot.entries[k];
        if (!entry.mesh) continue;
        _tmpMatrix.multiplyMatrices(_slotMatrix, entry.local);
        entry.mesh.setMatrixAt(entry.index, _tmpMatrix);
      }
    }
    for (const p of this.pools) {
      if (p.mesh.count > 0) p.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
