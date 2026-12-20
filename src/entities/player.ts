/**
 * Player: glowing origami paper-crane creature. Model, wing flap, banking,
 * ribbon trail, skin / trail application, hit feedback.
 *
 * OWNER: t02.
 * Procedural low-poly folded crane built from flat triangle planes, additive
 * edge highlights, glow core, shield / magnet visuals and a pooled ribbon /
 * sparkle trail. No external assets. Keep the public API stable.
 */
import * as THREE from 'three';
import { CAMERA, FLIGHT, PLAYER, getSkin, getTrail } from '../config';
import type { InputState, PlayerFrame, SkinDef, SkinPattern, TrailDef, TrailStyle } from '../types';

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests and reused by the class)
// ---------------------------------------------------------------------------

export interface TrailPoint {
  x: number;
  y: number;
  z: number;
  age: number;
}

export const TRAIL_MAX_POINTS = 28;
export const TRAIL_MAX_PARTICLES = TRAIL_MAX_POINTS * 2;
/** Trail points farther behind the player than this are dropped (keeps the ribbon out of the camera). */
export const TRAIL_MAX_BEHIND = Math.max(1, CAMERA.offset.z - 2.0);

const HIT_TUMBLE_TIME = 0.55;
const PICKUP_PULSE_TIME = 0.28;

export function clampSigned(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Frame-rate independent exponential approach: current -> target. */
export function approach(current: number, target: number, rate: number, dt: number): number {
  if (!(dt > 0) || !(rate > 0)) return current;
  const k = 1 - Math.exp(-rate * dt);
  return current + (target - current) * k;
}

export function clampToBoundsX(x: number): number {
  if (!Number.isFinite(x)) return 0;
  const b = FLIGHT.bounds;
  if (x < -b.halfWidth) return -b.halfWidth;
  if (x > b.halfWidth) return b.halfWidth;
  return x;
}

export function clampToBoundsY(y: number): number {
  const b = FLIGHT.bounds;
  if (!Number.isFinite(y)) return b.centerY;
  const min = b.centerY - b.halfHeight;
  const max = b.centerY + b.halfHeight;
  return y < min ? min : y > max ? max : y;
}

/** Clamp (x, y) into the steering rectangle; writes into `out` to avoid allocations. */
export function clampToBounds(
  x: number,
  y: number,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  out.x = clampToBoundsX(x);
  out.y = clampToBoundsY(y);
  return out;
}

/** Target roll (radians): steering right (positive) banks right (negative z rotation). */
export function bankTarget(steer: number): number {
  const roll = -clampSigned(steer) * PLAYER.bankMax;
  return roll === 0 ? 0 : roll;
}

/** Target pitch (radians): steering up (positive) pitches the nose up. */
export function pitchTarget(steer: number): number {
  return clampSigned(steer) * PLAYER.pitchMax;
}

/** Wing flap frequency (flaps/s) from speed; boost flaps faster. */
export function flapRateFor(speedRatio: number, boosting: boolean): number {
  const r = clamp01(speedRatio);
  const base = PLAYER.flapRateMin + (PLAYER.flapRateMax - PLAYER.flapRateMin) * r;
  return boosting ? base * 1.6 : base;
}

export function flapAmplitudeFor(boosting: boolean): number {
  return boosting ? 0.62 : 0.46;
}

export function trailMaxAge(trail: TrailDef, boosting: boolean): number {
  let base: number;
  switch (trail.style) {
    case 'comet':
      base = 0.7;
      break;
    case 'sparkle':
      base = 0.95;
      break;
    case 'embers':
      base = 1.15;
      break;
    default:
      base = 0.58;
      break;
  }
  return boosting ? base * 1.4 : base;
}

export function trailWidthFor(trail: TrailDef, boosting: boolean): number {
  const w = trail.width > 0 ? trail.width : 0.5;
  return boosting ? w * 1.22 : w;
}

/** Width / size multiplier along the trail. `t` = 0 at the head, 1 at the tail. */
export function trailTaper(style: TrailStyle, t: number): number {
  const u = clamp01(t);
  if (style === 'comet') return Math.pow(1 - u, 1.6);
  if (style === 'sparkle' || style === 'embers') return Math.pow(1 - u, 0.9);
  return Math.pow(1 - u, 0.75);
}

/**
 * Age every trail point, drift it back with the world speed and compact out
 * expired points in place. Order is oldest -> newest. Returns the new count.
 */
export function advanceTrailPoints(
  points: TrailPoint[],
  count: number,
  dt: number,
  maxAge: number,
  speed = 0,
  maxZ = Infinity,
): number {
  const d = dt > 0 && Number.isFinite(dt) ? dt : 0;
  const drift = Number.isFinite(speed) ? speed * d : 0;
  const maxPoints = Math.min(count, points.length);
  let write = 0;
  for (let i = 0; i < maxPoints; i++) {
    const p = points[i];
    p.age += d;
    p.z += drift;
    if (p.age < maxAge && p.z <= maxZ) {
      if (write !== i) {
        const q = points[write];
        q.x = p.x;
        q.y = p.y;
        q.z = p.z;
        q.age = p.age;
      }
      write++;
    }
  }
  return write;
}

/** Push a new head point at the newest slot. Drops the oldest when full. */
export function pushTrailPoint(
  points: TrailPoint[],
  count: number,
  x: number,
  y: number,
  z: number,
  maxPoints = TRAIL_MAX_POINTS,
): number {
  const cap = Math.min(maxPoints, points.length);
  if (cap <= 0) return 0;
  let n = Math.min(count, cap);
  if (n < cap) {
    const p = points[n];
    p.x = x;
    p.y = y;
    p.z = z;
    p.age = 0;
    return n + 1;
  }
  for (let i = 1; i < n; i++) {
    const src = points[i];
    const dst = points[i - 1];
    dst.x = src.x;
    dst.y = src.y;
    dst.z = src.z;
    dst.age = src.age;
  }
  const last = points[n - 1];
  last.x = x;
  last.y = y;
  last.z = z;
  last.age = 0;
  n = cap;
  return n;
}

export function resolveSkin(skin: SkinDef | string): SkinDef {
  return typeof skin === 'string' ? getSkin(skin) : skin;
}

export function resolveTrail(trail: TrailDef | string): TrailDef {
  return typeof trail === 'string' ? getTrail(trail) : trail;
}

const skinTmp = new THREE.Color();

/**
 * Pure skin color picker for a surface coordinate. Used to paint vertex
 * colors for the folded crane; also exported for tests.
 * - `u`: 0..1 along the body / wing span (drives stripes)
 * - `v`: 0..1 bottom -> top (drives gradient)
 * - `facet`: triangle index (drives facet pattern)
 */
export function skinColorFor(
  skin: SkinDef,
  u: number,
  v: number,
  facet = 0,
  out = new THREE.Color(),
): THREE.Color {
  const colors = skin.colors;
  const pattern: SkinPattern = skin.pattern;
  if (pattern === 'stripes') {
    const band = Math.floor(clamp01(u) * 6) % 2;
    out.set(band === 0 ? colors.primary : colors.secondary);
    return out;
  }
  if (pattern === 'gradient') {
    const t = clamp01(v);
    out.set(colors.primary);
    if (t > 0) {
      skinTmp.set(colors.secondary);
      out.lerp(skinTmp, t);
    }
    return out;
  }
  if (pattern === 'facet') {
    const idx = ((Math.floor(facet) % 3) + 3) % 3;
    out.set(idx === 0 ? colors.primary : idx === 1 ? colors.secondary : colors.accent);
    return out;
  }
  out.set(colors.primary);
  return out;
}

function fract(v: number): number {
  return v - Math.floor(v);
}

// ---------------------------------------------------------------------------
// Procedural folded-crane geometry
// ---------------------------------------------------------------------------

interface PartBuilder {
  positions: number[];
  coords: number[];
}

interface FoldedPart {
  geometry: THREE.BufferGeometry;
  edges: THREE.BufferGeometry;
  coords: Float32Array;
}

function newBuilder(): PartBuilder {
  return { positions: [], coords: [] };
}

type AxisFn = (x: number, y: number, z: number) => number;

function addTri(
  part: PartBuilder,
  a: number[],
  b: number[],
  c: number[],
  facet: number,
  uOf: AxisFn,
  vOf: AxisFn,
): void {
  const pts = [a, b, c];
  for (const p of pts) {
    part.positions.push(p[0], p[1], p[2]);
    part.coords.push(clamp01(uOf(p[0], p[1], p[2])), clamp01(vOf(p[0], p[1], p[2])), facet);
  }
}

function finishPart(part: PartBuilder): FoldedPart {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.positions, 3));
  const colors = new Float32Array(part.positions.length);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const edgePositions: number[] = [];
  const p = part.positions;
  for (let i = 0; i < p.length; i += 9) {
    edgePositions.push(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]);
    edgePositions.push(p[i + 3], p[i + 4], p[i + 5], p[i + 6], p[i + 7], p[i + 8]);
    edgePositions.push(p[i + 6], p[i + 7], p[i + 8], p[i], p[i + 1], p[i + 2]);
  }
  const edges = new THREE.BufferGeometry();
  edges.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));

  return { geometry, edges, coords: new Float32Array(part.coords) };
}

function paintPart(part: FoldedPart, skin: SkinDef): void {
  const attr = part.geometry.getAttribute('color') as THREE.BufferAttribute;
  const c = new THREE.Color();
  const n = attr.count;
  for (let i = 0; i < n; i++) {
    skinColorFor(skin, part.coords[i * 3], part.coords[i * 3 + 1], part.coords[i * 3 + 2], c);
    attr.setXYZ(i, c.r, c.g, c.b);
  }
  attr.needsUpdate = true;
}

function buildBodyPart(): FoldedPart {
  const part = newBuilder();
  const uOf: AxisFn = (_x, _y, z) => (z + 1.3) / 2.4;
  const vOf: AxisFn = (_x, y) => (y + 0.3) / 0.9;

  // Folded diamond body (nose forward -Z, ridge on top, keel below).
  const N = [0, 0.0, -1.0];
  const T = [0, 0.3, -0.08];
  const B = [0, 0.14, 0.6];
  const K = [0, -0.26, 0.16];
  const R = [0.34, 0.02, -0.22];
  const L = [-0.34, 0.02, -0.22];

  addTri(part, N, R, T, 0, uOf, vOf);
  addTri(part, R, B, T, 1, uOf, vOf);
  addTri(part, N, R, K, 2, uOf, vOf);
  addTri(part, R, K, B, 3, uOf, vOf);
  addTri(part, N, T, L, 4, uOf, vOf);
  addTri(part, L, T, B, 5, uOf, vOf);
  addTri(part, N, L, K, 6, uOf, vOf);
  addTri(part, L, B, K, 7, uOf, vOf);

  // Folded neck planes rising forward.
  const nBase = [0, 0.16, -0.72];
  const nHead = [0, 0.66, -1.24];
  const nR = [0.15, 0.4, -1.0];
  const nL = [-0.15, 0.4, -1.0];
  addTri(part, nBase, nR, nHead, 8, uOf, vOf);
  addTri(part, nBase, nHead, nL, 9, uOf, vOf);

  // Folded tail fan.
  const tBase = [0, 0.16, 0.5];
  const tTip = [0, 0.56, 1.05];
  const tR = [0.28, 0.34, 0.74];
  const tL = [-0.28, 0.34, 0.74];
  addTri(part, tBase, tR, tTip, 10, uOf, vOf);
  addTri(part, tBase, tTip, tL, 11, uOf, vOf);

  return finishPart(part);
}

function buildAccentPart(): FoldedPart {
  const part = newBuilder();
  const uOf: AxisFn = (_x, _y, z) => (z + 1.8) / 0.7;
  const vOf: AxisFn = (_x, y) => (y - 0.4) / 0.4;

  // Folded head + beak in the accent color.
  const hTop = [0, 0.74, -1.14];
  const hR = [0.14, 0.64, -1.34];
  const hL = [-0.14, 0.64, -1.34];
  const beak = [0, 0.48, -1.78];
  addTri(part, hTop, hR, beak, 0, uOf, vOf);
  addTri(part, hTop, beak, hL, 1, uOf, vOf);
  return finishPart(part);
}

function buildWingPart(): FoldedPart {
  const part = newBuilder();
  const uOf: AxisFn = (x) => x / 1.8;
  const vOf: AxisFn = (x) => x / 1.8;

  // Right wing, root at x = 0, creased between inner and outer panel.
  const RF = [0, 0, -0.42];
  const RB = [0, 0.02, 0.38];
  const MF = [0.95, 0.18, -0.26];
  const MB = [0.92, 0.12, 0.32];
  const T = [1.78, -0.08, -0.36];
  const TB = [1.58, -0.12, 0.2];

  addTri(part, MF, RF, RB, 0, uOf, vOf);
  addTri(part, RB, MF, MB, 1, uOf, vOf);
  addTri(part, T, MF, MB, 2, uOf, vOf);
  addTri(part, MB, T, TB, 3, uOf, vOf);
  return finishPart(part);
}

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

export class Player {
  readonly object3D = new THREE.Group();
  /** Logical position (no bob). The player never moves in z. */
  readonly position = new THREE.Vector3(FLIGHT.startX, FLIGHT.bounds.centerY, FLIGHT.playerZ);

  private skin: SkinDef;
  private trail: TrailDef;

  private readonly rig = new THREE.Group();
  private readonly wingL: THREE.Group;
  private readonly wingR: THREE.Group;

  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly wingMat: THREE.MeshStandardMaterial;
  private readonly accentMat: THREE.MeshStandardMaterial;
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly edgeMat: THREE.LineBasicMaterial;
  private readonly haloMat: THREE.MeshBasicMaterial;
  private readonly shieldMat: THREE.MeshBasicMaterial;
  private readonly magnetMat: THREE.MeshBasicMaterial;
  private readonly ribbonMat: THREE.ShaderMaterial;
  private readonly sparkleMat: THREE.ShaderMaterial;

  private readonly bodyPart: FoldedPart;
  private readonly accentPart: FoldedPart;
  private readonly wingPart: FoldedPart;
  private readonly shieldMesh: THREE.Mesh;
  private readonly magnetMesh: THREE.Mesh;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  // Trail buffers (fixed size, updated in place).
  private readonly ribbonGeo: THREE.BufferGeometry;
  private readonly ribbonMesh: THREE.Mesh;
  private readonly ribbonPosAttr: THREE.BufferAttribute;
  private readonly ribbonColAttr: THREE.BufferAttribute;
  private readonly ribbonPos: Float32Array;
  private readonly ribbonCol: Float32Array;

  private readonly sparkleGeo: THREE.BufferGeometry;
  private readonly sparkleMesh: THREE.Points;
  private readonly sparklePosAttr: THREE.BufferAttribute;
  private readonly sparkleColAttr: THREE.BufferAttribute;
  private readonly sparkleSizeAttr: THREE.BufferAttribute;
  private readonly sparklePos: Float32Array;
  private readonly sparkleCol: Float32Array;
  private readonly sparkleSize: Float32Array;

  private readonly trailPoints: TrailPoint[] = [];
  private trailCount = 0;
  private readonly headColor = new THREE.Color();
  private readonly tailColor = new THREE.Color();

  private vx = 0;
  private vy = 0;
  private bank = 0;
  private pitch = 0;
  private flapPhase = 0;
  private time = 0;
  private flash = 0;
  private hitTumble = 0;
  private pickupTimer = 0;
  private forceShield = false;
  private magnetVisible = false;

  constructor(skin: SkinDef, trail: TrailDef) {
    this.skin = resolveSkin(skin);
    this.trail = resolveTrail(trail);

    // Materials ------------------------------------------------------------
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      emissive: this.skin.colors.glow,
      emissiveIntensity: 0.35,
      flatShading: true,
      roughness: 0.55,
      metalness: 0.05,
      side: THREE.DoubleSide,
      transparent: true,
    });
    this.wingMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      emissive: this.skin.colors.glow,
      emissiveIntensity: 0.28,
      flatShading: true,
      roughness: 0.6,
      metalness: 0.05,
      side: THREE.DoubleSide,
      transparent: true,
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: this.skin.colors.accent,
      emissive: this.skin.colors.accent,
      emissiveIntensity: 0.45,
      flatShading: true,
      roughness: 0.5,
      metalness: 0.05,
      side: THREE.DoubleSide,
      transparent: true,
    });
    this.coreMat = new THREE.MeshBasicMaterial({
      color: this.skin.colors.glow,
      transparent: true,
      opacity: 0.95,
    });
    this.edgeMat = new THREE.LineBasicMaterial({
      color: this.skin.colors.accent,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.haloMat = new THREE.MeshBasicMaterial({
      color: this.skin.colors.glow,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: '#6ae0ff',
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.magnetMat = new THREE.MeshBasicMaterial({
      color: '#ff7ad8',
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.materials.push(
      this.bodyMat,
      this.wingMat,
      this.accentMat,
      this.coreMat,
      this.edgeMat,
      this.haloMat,
      this.shieldMat,
      this.magnetMat,
    );

    // Geometry -------------------------------------------------------------
    this.bodyPart = buildBodyPart();
    this.accentPart = buildAccentPart();
    this.wingPart = buildWingPart();
    this.geometries.push(
      this.bodyPart.geometry,
      this.bodyPart.edges,
      this.accentPart.geometry,
      this.accentPart.edges,
      this.wingPart.geometry,
      this.wingPart.edges,
    );
    paintPart(this.bodyPart, this.skin);
    paintPart(this.wingPart, this.skin);

    // Crane rig ------------------------------------------------------------
    const bodyMesh = new THREE.Mesh(this.bodyPart.geometry, this.bodyMat);
    const bodyEdges = new THREE.LineSegments(this.bodyPart.edges, this.edgeMat);
    const accentMesh = new THREE.Mesh(this.accentPart.geometry, this.accentMat);
    const accentEdges = new THREE.LineSegments(this.accentPart.edges, this.edgeMat);
    this.rig.add(bodyMesh, bodyEdges, accentMesh, accentEdges);

    const coreGeo = new THREE.OctahedronGeometry(0.21, 0);
    this.geometries.push(coreGeo);
    const coreMesh = new THREE.Mesh(coreGeo, this.coreMat);
    coreMesh.position.set(0, 0.02, -0.18);

    const haloGeo = new THREE.IcosahedronGeometry(0.82, 0);
    this.geometries.push(haloGeo);
    const haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    haloMesh.position.copy(coreMesh.position);

    this.rig.add(coreMesh, haloMesh);

    // Wings: right + mirrored left.
    this.wingR = new THREE.Group();
    this.wingR.add(new THREE.Mesh(this.wingPart.geometry, this.wingMat));
    this.wingR.add(new THREE.LineSegments(this.wingPart.edges, this.edgeMat));
    this.wingR.position.set(0.18, 0.14, -0.02);

    this.wingL = new THREE.Group();
    this.wingL.add(new THREE.Mesh(this.wingPart.geometry, this.wingMat));
    this.wingL.add(new THREE.LineSegments(this.wingPart.edges, this.edgeMat));
    this.wingL.position.set(-0.18, 0.14, -0.02);
    this.wingL.scale.x = -1;

    this.rig.add(this.wingL, this.wingR);

    // Shield + magnet visuals.
    const shieldGeo = new THREE.IcosahedronGeometry(1.15, 1);
    this.geometries.push(shieldGeo);
    this.shieldMesh = new THREE.Mesh(shieldGeo, this.shieldMat);
    this.shieldMesh.visible = false;
    this.rig.add(this.shieldMesh);

    const magnetGeo = new THREE.TorusGeometry(0.8, 0.045, 4, 18);
    this.geometries.push(magnetGeo);
    this.magnetMesh = new THREE.Mesh(magnetGeo, this.magnetMat);
    this.magnetMesh.visible = false;
    this.rig.add(this.magnetMesh);

    this.rig.position.set(this.position.x, this.position.y, this.position.z);

    // Trail ----------------------------------------------------------------
    this.ribbonPos = new Float32Array(TRAIL_MAX_POINTS * 2 * 3);
    this.ribbonCol = new Float32Array(TRAIL_MAX_POINTS * 2 * 4);
    this.ribbonGeo = new THREE.BufferGeometry();
    this.ribbonPosAttr = new THREE.BufferAttribute(this.ribbonPos, 3).setUsage(THREE.DynamicDrawUsage);
    this.ribbonColAttr = new THREE.BufferAttribute(this.ribbonCol, 4).setUsage(THREE.DynamicDrawUsage);
    this.ribbonGeo.setAttribute('position', this.ribbonPosAttr);
    this.ribbonGeo.setAttribute('aColor', this.ribbonColAttr);
    const indices = new Uint16Array((TRAIL_MAX_POINTS - 1) * 6);
    for (let i = 0; i < TRAIL_MAX_POINTS - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices[i * 6] = a;
      indices[i * 6 + 1] = b;
      indices[i * 6 + 2] = c;
      indices[i * 6 + 3] = b;
      indices[i * 6 + 4] = d;
      indices[i * 6 + 5] = c;
    }
    this.ribbonGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    this.ribbonGeo.setDrawRange(0, 0);

    this.ribbonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec4 aColor;
        varying vec4 vColor;
        void main() {
          vColor = aColor;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec4 vColor;
        void main() {
          gl_FragColor = vColor;
        }
      `,
    });
    this.materials.push(this.ribbonMat);
    this.ribbonMesh = new THREE.Mesh(this.ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.renderOrder = 2;
    this.ribbonMesh.visible = false;

    this.sparklePos = new Float32Array(TRAIL_MAX_PARTICLES * 3);
    this.sparkleCol = new Float32Array(TRAIL_MAX_PARTICLES * 4);
    this.sparkleSize = new Float32Array(TRAIL_MAX_PARTICLES);
    this.sparkleGeo = new THREE.BufferGeometry();
    this.sparklePosAttr = new THREE.BufferAttribute(this.sparklePos, 3).setUsage(THREE.DynamicDrawUsage);
    this.sparkleColAttr = new THREE.BufferAttribute(this.sparkleCol, 4).setUsage(THREE.DynamicDrawUsage);
    this.sparkleSizeAttr = new THREE.BufferAttribute(this.sparkleSize, 1).setUsage(THREE.DynamicDrawUsage);
    this.sparkleGeo.setAttribute('position', this.sparklePosAttr);
    this.sparkleGeo.setAttribute('aColor', this.sparkleColAttr);
    this.sparkleGeo.setAttribute('aSize', this.sparkleSizeAttr);
    this.sparkleGeo.setDrawRange(0, 0);

    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    this.sparkleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 300 * dpr } },
      vertexShader: `
        attribute vec4 aColor;
        attribute float aSize;
        uniform float uScale;
        varying vec4 vColor;
        void main() {
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(1.0, -mv.z);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec4 vColor;
        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          float r = length(d);
          if (r > 0.5) discard;
          float a = smoothstep(0.5, 0.0, r);
          gl_FragColor = vec4(vColor.rgb, vColor.a * a);
        }
      `,
    });
    this.materials.push(this.sparkleMat);
    this.sparkleMesh = new THREE.Points(this.sparkleGeo, this.sparkleMat);
    this.sparkleMesh.frustumCulled = false;
    this.sparkleMesh.renderOrder = 2;
    this.sparkleMesh.visible = false;

    for (let i = 0; i < TRAIL_MAX_POINTS; i++) {
      this.trailPoints.push({ x: 0, y: 0, z: 0, age: 0 });
    }

    this.object3D.add(this.rig, this.ribbonMesh, this.sparkleMesh);
    this.setTrail(this.trail);
  }

  /** Advance steering + animation. Call once per frame (also on menu / game over). */
  update(dt: number, input: InputState, frame: PlayerFrame): void {
    const d = dt > 0 && Number.isFinite(dt) ? dt : 0;
    this.time += d;
    const speed = Number.isFinite(frame.speed) ? frame.speed : 0;
    const speedRatio = clamp01(frame.speedRatio);
    const boosting = frame.boosting === true;

    // Wing flap.
    this.flapPhase += d * flapRateFor(speedRatio, boosting);
    if (this.flapPhase > Math.PI * 2) this.flapPhase -= Math.PI * 2;

    // Steering: smooth target-based velocity.
    const steerX = clampSigned(input.steerX);
    const steerY = clampSigned(input.steerY);
    this.vx = approach(this.vx, steerX * PLAYER.steerSpeedX, PLAYER.steerAccel, d);
    this.vy = approach(this.vy, steerY * PLAYER.steerSpeedY, PLAYER.steerAccel, d);

    const rawX = this.position.x + this.vx * d;
    const clampedX = clampToBoundsX(rawX);
    if (clampedX !== rawX) this.vx = 0;
    this.position.x = clampedX;

    const rawY = this.position.y + this.vy * d;
    const clampedY = clampToBoundsY(rawY);
    if (clampedY !== rawY) this.vy = 0;
    this.position.y = clampedY;

    // Visual bank / pitch follow the steering velocity.
    const orientationLag = Math.max(1, PLAYER.steerAccel);
    this.bank = approach(this.bank, bankTarget(this.vx / PLAYER.steerSpeedX), orientationLag, d);
    this.pitch = approach(this.pitch, pitchTarget(this.vy / PLAYER.steerSpeedY), orientationLag, d);

    // Hit / pickup timers.
    this.flash = Math.max(0, this.flash - d * 2.5);
    this.hitTumble = Math.max(0, this.hitTumble - d);
    this.pickupTimer = Math.max(0, this.pickupTimer - d);

    // Squash and stretch.
    let squashY = 1;
    let squashXZ = 1;
    let tumbleX = 0;
    let tumbleZ = 0;
    if (this.hitTumble > 0) {
      const hp = 1 - this.hitTumble / HIT_TUMBLE_TIME;
      const env = Math.sin(hp * Math.PI);
      tumbleX = -env * 1.2;
      tumbleZ = Math.sin(hp * Math.PI * 2) * 0.85;
      const s = env * 0.22;
      squashY *= 1 - s;
      squashXZ *= 1 + s * 0.5;
    }
    if (this.pickupTimer > 0) {
      const pp = 1 - this.pickupTimer / PICKUP_PULSE_TIME;
      const s = Math.sin(pp * Math.PI) * 0.16;
      squashY *= 1 + s;
      squashXZ *= 1 - s * 0.6;
    }
    this.rig.scale.set(squashXZ, squashY, squashXZ);

    // Idle bob + orientation.
    const bob = Math.sin(this.time * PLAYER.bobSpeed) * PLAYER.bobAmplitude;
    this.rig.position.set(this.position.x, this.position.y + bob, this.position.z);
    this.rig.rotation.set(this.pitch + tumbleX, this.bank * 0.3, this.bank + tumbleZ);

    // Wing flap (mirrored left wing shares the same positive z rotation).
    const flap = Math.sin(this.flapPhase) * flapAmplitudeFor(boosting) + 0.16;
    this.wingR.rotation.z = flap;
    this.wingL.rotation.z = flap;

    // Hit flash.
    const flashE = this.flash * 2.4;
    this.bodyMat.emissiveIntensity = 0.35 + flashE;
    this.wingMat.emissiveIntensity = 0.28 + flashE;
    this.accentMat.emissiveIntensity = 0.45 + flashE;

    // Invincibility blink (skip during boost).
    const blink =
      frame.invincible === true &&
      !boosting &&
      Math.sin(this.time * PLAYER.blinkHz * Math.PI * 2) < -0.2;
    const opacity = blink ? 0.32 : 1;
    this.bodyMat.opacity = opacity;
    this.wingMat.opacity = opacity;
    this.accentMat.opacity = opacity;
    this.edgeMat.opacity = (0.55 + this.flash * 0.4) * opacity;
    this.coreMat.opacity = blink ? 0.4 : 0.95;
    this.haloMat.opacity = (0.14 + Math.sin(this.time * 3.2) * 0.03) * opacity;

    // Shield visual.
    const showShield = frame.hasShield === true || this.forceShield;
    this.shieldMesh.visible = showShield;
    if (showShield) {
      const pulse = 1 + Math.sin(this.time * 4.5) * 0.04;
      this.shieldMesh.scale.setScalar(pulse);
      this.shieldMesh.rotation.y += d * 0.8;
      this.shieldMat.opacity = 0.18 + Math.sin(this.time * 3.7) * 0.04;
    }

    // Magnet visual (toggled by other modules).
    this.magnetMesh.visible = this.magnetVisible;
    if (this.magnetVisible) {
      this.magnetMesh.rotation.y += d * 2.2;
      this.magnetMesh.rotation.x = Math.sin(this.time * 1.6) * 0.5;
    }

    this.updateTrail(d, speed, boosting);
  }

  /** Reset position and motion for a new run. */
  reset(): void {
    this.position.set(FLIGHT.startX, FLIGHT.bounds.centerY, FLIGHT.playerZ);
    this.vx = 0;
    this.vy = 0;
    this.bank = 0;
    this.pitch = 0;
    this.flash = 0;
    this.hitTumble = 0;
    this.pickupTimer = 0;
    this.forceShield = false;
    this.magnetVisible = false;
    this.shieldMesh.visible = false;
    this.magnetMesh.visible = false;
    this.rig.scale.set(1, 1, 1);
    this.rig.position.set(this.position.x, this.position.y, this.position.z);
    this.rig.rotation.set(0, 0, 0);
    this.bodyMat.emissiveIntensity = 0.35;
    this.wingMat.emissiveIntensity = 0.28;
    this.accentMat.emissiveIntensity = 0.45;
    this.bodyMat.opacity = 1;
    this.wingMat.opacity = 1;
    this.accentMat.opacity = 1;

    this.trailCount = 0;
    this.ribbonGeo.setDrawRange(0, 0);
    this.sparkleGeo.setDrawRange(0, 0);
    this.ribbonMesh.visible = false;
    this.sparkleMesh.visible = false;
  }

  setSkin(skin: SkinDef): void {
    const def = resolveSkin(skin);
    this.skin = def;
    this.bodyMat.emissive.set(def.colors.glow);
    this.wingMat.emissive.set(def.colors.glow);
    this.accentMat.color.set(def.colors.accent);
    this.accentMat.emissive.set(def.colors.accent);
    this.coreMat.color.set(def.colors.glow);
    this.edgeMat.color.set(def.colors.accent);
    this.haloMat.color.set(def.colors.glow);
    paintPart(this.bodyPart, def);
    paintPart(this.wingPart, def);
  }

  setTrail(trail: TrailDef): void {
    const def = resolveTrail(trail);
    this.trail = def;
    this.headColor.set(def.colors[0]);
    this.tailColor.set(def.colors[1]);
    const usePoints = def.style === 'sparkle' || def.style === 'embers';
    this.ribbonMesh.visible = !usePoints && this.trailCount >= 2;
    this.sparkleMesh.visible = usePoints && this.trailCount >= 1;
  }

  /** Current trail definition. */
  get activeTrail(): TrailDef {
    return this.trail;
  }

  /** Current skin definition. */
  get activeSkin(): SkinDef {
    return this.skin;
  }

  /** Visual feedback for a real hit: flash, squash and a short tumble. */
  onHit(): void {
    this.flash = 1;
    this.hitTumble = HIT_TUMBLE_TIME;
  }

  /** Short squash-and-stretch pulse when a pickup is collected. */
  pulsePickup(): void {
    this.pickupTimer = PICKUP_PULSE_TIME;
  }

  /** Force the shield visual on / off independently of `PlayerFrame.hasShield`. */
  setShieldVisible(visible: boolean): void {
    this.forceShield = visible === true;
  }

  /** Toggle the magnet aura visual (driven by the power-up state in Game). */
  setMagnetVisible(visible: boolean): void {
    this.magnetVisible = visible === true;
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.ribbonGeo.dispose();
    this.sparkleGeo.dispose();
    this.object3D.clear();
    this.object3D.removeFromParent();
  }

  // -------------------------------------------------------------------------
  // Trail internals (no per-frame allocations)
  // -------------------------------------------------------------------------

  private updateTrail(dt: number, speed: number, boosting: boolean): void {
    const style = this.trail.style;
    const maxAge = trailMaxAge(this.trail, boosting);
    let count = advanceTrailPoints(this.trailPoints, this.trailCount, dt, maxAge, speed, TRAIL_MAX_BEHIND);
    if (dt > 0) {
      const head = this.rig.position;
      count = pushTrailPoint(this.trailPoints, count, head.x, head.y + 0.12, head.z + 0.35);
    }
    this.trailCount = count;

    const usePoints = style === 'sparkle' || style === 'embers';
    this.ribbonMesh.visible = !usePoints && count >= 2;
    this.sparkleMesh.visible = usePoints && count >= 1;
    if (usePoints) {
      this.updateSparkles(count, boosting, style);
    } else {
      this.updateRibbon(count, boosting, style);
    }
  }

  private updateRibbon(count: number, boosting: boolean, style: TrailStyle): void {
    if (count < 2) {
      this.ribbonGeo.setDrawRange(0, 0);
      return;
    }
    const pos = this.ribbonPos;
    const col = this.ribbonCol;
    const pts = this.trailPoints;
    const widthBase = trailWidthFor(this.trail, boosting);
    const alphaMul = boosting ? 1.15 : 1;
    const h = this.headColor;
    const t = this.tailColor;
    for (let j = 0; j < count; j++) {
      const idx = count - 1 - j;
      const p = pts[idx];
      const f = j / (count - 1);
      const w = widthBase * trailTaper(style, f);
      const older = pts[idx > 0 ? idx - 1 : 0];
      const newer = pts[idx < count - 1 ? idx + 1 : count - 1];
      let tx = older.x - newer.x;
      let ty = older.y - newer.y;
      const len = Math.sqrt(tx * tx + ty * ty);
      let sx: number;
      let sy: number;
      if (len > 1e-4) {
        sx = -ty / len;
        sy = tx / len;
      } else {
        sx = 1;
        sy = 0;
      }
      const v = j * 2;
      pos[v * 3] = p.x + sx * w;
      pos[v * 3 + 1] = p.y + sy * w;
      pos[v * 3 + 2] = p.z;
      pos[(v + 1) * 3] = p.x - sx * w;
      pos[(v + 1) * 3 + 1] = p.y - sy * w;
      pos[(v + 1) * 3 + 2] = p.z;

      const r = h.r + (t.r - h.r) * f;
      const g = h.g + (t.g - h.g) * f;
      const b = h.b + (t.b - h.b) * f;
      const fade = (1 - f) * (1 - f);
      const a = Math.min(1, fade * 0.9 * alphaMul);

      col[v * 4] = r;
      col[v * 4 + 1] = g;
      col[v * 4 + 2] = b;
      col[v * 4 + 3] = a;
      col[(v + 1) * 4] = r;
      col[(v + 1) * 4 + 1] = g;
      col[(v + 1) * 4 + 2] = b;
      col[(v + 1) * 4 + 3] = a;
    }
    this.ribbonPosAttr.needsUpdate = true;
    this.ribbonColAttr.needsUpdate = true;
    this.ribbonGeo.setDrawRange(0, (count - 1) * 6);
  }

  private updateSparkles(count: number, boosting: boolean, style: TrailStyle): void {
    if (count < 1) {
      this.sparkleGeo.setDrawRange(0, 0);
      return;
    }
    const pos = this.sparklePos;
    const col = this.sparkleCol;
    const sizes = this.sparkleSize;
    const pts = this.trailPoints;
    const widthBase = trailWidthFor(this.trail, boosting);
    const h = this.headColor;
    const t = this.tailColor;
    const isEmbers = style === 'embers';
    const twinkleRate = isEmbers ? 14 : 8;
    const baseSize = isEmbers ? 0.26 : 0.32;
    const boostMul = boosting ? 1.25 : 1;
    let pIndex = 0;
    for (let j = 0; j < count && pIndex < TRAIL_MAX_PARTICLES; j++) {
      const idx = count - 1 - j;
      const p = pts[idx];
      const f = count > 1 ? j / (count - 1) : 0;
      const taper = trailTaper(style, f);
      const r = h.r + (t.r - h.r) * f;
      const g = h.g + (t.g - h.g) * f;
      const b = h.b + (t.b - h.b) * f;
      const fade = (1 - f) * (1 - f);
      for (let side = 0; side < 2 && pIndex < TRAIL_MAX_PARTICLES; side++) {
        const seed = j * 2 + side;
        const rnd1 = fract(Math.sin(seed * 12.9898 + 4.1414) * 43758.5453);
        const rnd2 = fract(Math.sin(seed * 78.233 + 1.7) * 24634.6345);
        const sign = side === 0 ? 1 : -1;
        let x = p.x + sign * widthBase * (0.35 + rnd1 * 0.65) * taper;
        let y = p.y + (rnd2 - 0.5) * widthBase * 0.6;
        if (isEmbers) {
          y += p.age * (0.6 + rnd1 * 0.8);
          x += Math.sin(this.time * 3 + seed) * 0.12 * p.age;
        } else {
          x += Math.sin(this.time * 2.5 + seed * 1.7) * 0.08;
          y += Math.cos(this.time * 2.1 + seed * 1.3) * 0.08;
        }
        const tw = 0.5 + 0.5 * Math.sin(this.time * twinkleRate + seed * 2.7);
        const alpha = Math.min(1, fade * (0.55 + 0.45 * tw) * boostMul);
        pos[pIndex * 3] = x;
        pos[pIndex * 3 + 1] = y;
        pos[pIndex * 3 + 2] = p.z;
        col[pIndex * 4] = r;
        col[pIndex * 4 + 1] = g;
        col[pIndex * 4 + 2] = b;
        col[pIndex * 4 + 3] = alpha;
        sizes[pIndex] = baseSize * (0.65 + 0.5 * tw) * (0.4 + 0.6 * taper) * boostMul;
        pIndex++;
      }
    }
    this.sparklePosAttr.needsUpdate = true;
    this.sparkleColAttr.needsUpdate = true;
    this.sparkleSizeAttr.needsUpdate = true;
    this.sparkleGeo.setDrawRange(0, pIndex);
  }
}
