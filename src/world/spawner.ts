/**
 * Spawner: data-driven pattern library and difficulty-weighted pattern
 * selection for Skyglide chunks.
 *
 * OWNER: t04.
 *
 * A pattern is plain data: a list of ops, each with a local offset (meters
 * from the near edge of the chunk), a lane offset from the chunk's safe lane
 * and an optional vertical row. The executor resolves lanes, keeps obstacles
 * out of the safe lane, gates ops by difficulty and rolls shards / power-ups.
 * It only requests objects from the entity managers; it never creates meshes.
 *
 * Public API kept from the lead stub: `ChunkDeps`, `PatternId`, `Rng`,
 * `ChunkBuildArgs`, `Bounds2D`, `playableBounds`, `randomPoint`, `buildChunk`.
 */
import { FLIGHT, PLAYER, POWERUPS, SPAWN } from '../config';
import type { ObstacleManager } from '../entities/obstacles';
import type { PickupManager } from '../entities/pickups';
import type { PowerUpManager } from '../entities/powerups';
import type { ObstacleType, PickupType, PowerUpType } from '../types';

export interface ChunkDeps {
  obstacles: ObstacleManager;
  pickups: PickupManager;
  powerups: PowerUpManager;
}

export type PatternId =
  | 'breather'
  | 'easyLine'
  | 'orbArc'
  | 'ringRun'
  | 'pillarSlalom'
  | 'gateWeave'
  | 'stormCorridor'
  | 'mixer';

export type Rng = () => number;

export interface SpawnerState {
  /** Run time (s) when the last power-up was requested. */
  lastPowerUpTime: number;
  /** Consecutive non-calm chunks since the last calm one. */
  hardStreak: number;
  /** Pattern of the previous chunk, or null before the first chunk. */
  lastPattern: PatternId | null;
  /** Number of chunks committed so far. */
  chunkIndex: number;
}

export function createSpawnerState(): SpawnerState {
  return {
    lastPowerUpTime: Number.NEGATIVE_INFINITY,
    hardStreak: 0,
    lastPattern: null,
    chunkIndex: 0,
  };
}

export interface ChunkSummary {
  pattern: PatternId;
  safeLane: number;
}

export interface ChunkBuildArgs {
  /** Near edge of the chunk (closer to the player, larger z). */
  zStart: number;
  /** Far edge of the chunk (farther from the player, smaller z). */
  zEnd: number;
  /** Meters flown when this chunk is created. */
  distance: number;
  /** 0..1 difficulty at spawn time. */
  difficulty: number;
  deps: ChunkDeps;
  rng: Rng;
  /** Optional pattern override (tests / debugging). */
  pattern?: PatternId;
  /** Elapsed run time in seconds (power-up cooldown). */
  time?: number;
  /** Mutable stream state owned by the caller (ChunkSystem). */
  state?: SpawnerState;
  /** Optional output: receives the chosen pattern and safe lane. */
  out?: ChunkSummary;
}

export interface Bounds2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Steering bounds inset by `margin`, used for fair gameplay placement. */
export function playableBounds(margin: number = SPAWN.edgeMargin): Bounds2D {
  const b = FLIGHT.bounds;
  return {
    minX: -b.halfWidth + margin,
    maxX: b.halfWidth - margin,
    minY: b.centerY - b.halfHeight + margin,
    maxY: b.centerY + b.halfHeight - margin,
  };
}

const BOUNDS: Bounds2D = playableBounds();

/** Random point inside the playable bounds. */
export function randomPoint(rng: Rng, margin: number = SPAWN.edgeMargin): { x: number; y: number } {
  const b = playableBounds(margin);
  return {
    x: b.minX + rng() * (b.maxX - b.minX),
    y: b.minY + rng() * (b.maxY - b.minY),
  };
}

// ---------------------------------------------------------------------------
// Seeded RNG + difficulty helpers
// ---------------------------------------------------------------------------

/** Deterministic mulberry32 generator. Same seed => same sequence. */
export function createSeededRng(seed: number): Rng {
  let state = (Number.isFinite(seed) ? seed : 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Difficulty ramp: 0 at the start, 1 at `SPAWN.difficultyDistance`, clamped. */
export function difficultyForDistance(distance: number): number {
  if (!Number.isFinite(distance) || distance <= 0) return 0;
  return Math.min(1, distance / SPAWN.difficultyDistance);
}

// ---------------------------------------------------------------------------
// Lane grid (4 lanes, spacing = safe gap rule PLAYER.collisionRadius * 2 + 2)
// ---------------------------------------------------------------------------

export const LANE_COUNT = 4;
/** Lateral distance between lane centers. Equals the minimum safe gap rule. */
export const LANE_SPACING = PLAYER.collisionRadius * 2 + 2;
/** Consecutive hazard chunks before a breather is forced. */
export const MAX_HARD_STREAK = 3;

/** Vertical rows for gameplay objects (low, mid, high), all inside bounds. */
export const ROW_YS: readonly number[] = [
  FLIGHT.bounds.centerY - 1.3,
  FLIGHT.bounds.centerY,
  FLIGHT.bounds.centerY + 1.3,
];

/** Lateral world x of a lane index (0..LANE_COUNT-1), centered on x = 0. */
export function laneX(lane: number): number {
  return (lane - (LANE_COUNT - 1) / 2) * LANE_SPACING;
}

/** Resolve a lane offset relative to the safe lane, mirroring at the edges. */
export function resolveLane(safeLane: number, offset: number): number {
  let lane = safeLane + offset;
  if (lane < 0 || lane >= LANE_COUNT) lane = safeLane - offset;
  if (lane < 0) lane = 0;
  if (lane >= LANE_COUNT) lane = LANE_COUNT - 1;
  return lane;
}

/** Vertical world y for a row index (-1 low, 0 mid, +1 high). */
export function rowY(row: number = 0): number {
  const idx = clamp(Math.round(row) + 1, 0, ROW_YS.length - 1);
  return ROW_YS[idx];
}

/** Lane at least two lanes away from `safeLane` (used as a safe fallback). */
function farLane(safeLane: number): number {
  return safeLane < 2 ? LANE_COUNT - 1 : 0;
}

// ---------------------------------------------------------------------------
// Pattern data
// ---------------------------------------------------------------------------

export type OrbShape = 'straight' | 'sine' | 'arc';

export type PatternOpKind =
  | 'orbTrail'
  | 'ring'
  | 'shard'
  | 'pillar'
  | 'windRing'
  | 'stormCloud'
  | 'powerUp';

export interface PatternOp {
  kind: PatternOpKind;
  /** Meters into the chunk from zStart toward zEnd. */
  offset: number;
  /** Lateral lane offset from the chunk's safe lane (0 = safe lane). */
  lane: number;
  /** Vertical row (-1 low, 0 mid, +1 high). */
  row?: number;
  /** Orb trail shape (orbTrail only). */
  shape?: OrbShape;
  /** Orb trail orb count (orbTrail only); defaults to SPAWN.orbTrailLength. */
  count?: number;
  /** Op is skipped below this difficulty. */
  minDifficulty?: number;
  /** Op is skipped above this difficulty. */
  maxDifficulty?: number;
}

export interface PatternDef {
  id: PatternId;
  /** Calm patterns contain no obstacles and reset the hard streak. */
  calm: boolean;
  ops: readonly PatternOp[];
}

const TRAIL_LEN = SPAWN.orbTrailLength;
const TRAIL_SPACING = SPAWN.orbTrailSpacing;
const TRAIL_SPAN = (TRAIL_LEN - 1) * TRAIL_SPACING;
const TRAIL_MID = TRAIL_SPAN / 2;
const CHUNK_LEN = SPAWN.chunkLength;
const OB_GAP = SPAWN.obstacleGap;
/** Obstacle rows inside a chunk, spaced by at least SPAWN.obstacleGap. */
const OB1 = 5.5;
const OB2 = OB1 + OB_GAP;
const OB3 = OB1 + OB_GAP * 2;
const OB4 = OB1 + OB_GAP * 3;

export const PATTERN_IDS: readonly PatternId[] = [
  'breather',
  'easyLine',
  'orbArc',
  'ringRun',
  'pillarSlalom',
  'gateWeave',
  'stormCorridor',
  'mixer',
];

/**
 * The pattern library as data. Obstacle ops never target lane offset 0:
 * the chunk's safe lane stays open for its whole length.
 */
export const PATTERNS: Record<PatternId, PatternDef> = {
  breather: {
    id: 'breather',
    calm: true,
    ops: [
      { kind: 'orbTrail', shape: 'sine', offset: 6, lane: 0, row: 0, count: TRAIL_LEN },
      { kind: 'ring', offset: 34, lane: 0, row: 0 },
    ],
  },
  easyLine: {
    id: 'easyLine',
    calm: true,
    ops: [
      { kind: 'orbTrail', shape: 'straight', offset: 3, lane: 0, row: 0, count: TRAIL_LEN },
      { kind: 'ring', offset: 3 + TRAIL_MID, lane: 0, row: 0 },
    ],
  },
  orbArc: {
    id: 'orbArc',
    calm: true,
    ops: [
      { kind: 'orbTrail', shape: 'arc', offset: 3, lane: 0, row: -1, count: TRAIL_LEN },
      { kind: 'ring', offset: 32, lane: 0, row: 0 },
    ],
  },
  ringRun: {
    id: 'ringRun',
    calm: true,
    ops: [
      { kind: 'orbTrail', shape: 'straight', offset: 1, lane: 0, row: 0, count: TRAIL_LEN },
      { kind: 'ring', offset: 1 + TRAIL_MID, lane: 0, row: 0 },
      { kind: 'orbTrail', shape: 'straight', offset: 24, lane: 1, row: 0, count: TRAIL_LEN },
      { kind: 'ring', offset: 24 + TRAIL_MID, lane: 1, row: 0 },
    ],
  },
  pillarSlalom: {
    id: 'pillarSlalom',
    calm: false,
    ops: [
      { kind: 'orbTrail', shape: 'straight', offset: 2, lane: 0, row: 0, count: TRAIL_LEN },
      { kind: 'pillar', offset: OB1, lane: -1, row: 0 },
      { kind: 'pillar', offset: OB1, lane: 2, row: 0, minDifficulty: 0.35 },
      { kind: 'pillar', offset: OB2, lane: 1, row: 0, minDifficulty: 0.25 },
      { kind: 'pillar', offset: OB2, lane: -2, row: 0, minDifficulty: 0.5 },
      { kind: 'pillar', offset: OB3, lane: -1, row: 0, minDifficulty: 0.4 },
      { kind: 'pillar', offset: OB3, lane: 2, row: 0, minDifficulty: 0.6 },
      { kind: 'pillar', offset: OB4, lane: 1, row: 0, minDifficulty: 0.55 },
      { kind: 'pillar', offset: OB4, lane: -2, row: 0, minDifficulty: 0.75 },
    ],
  },
  gateWeave: {
    id: 'gateWeave',
    calm: false,
    ops: [
      { kind: 'orbTrail', shape: 'straight', offset: 1, lane: 2, row: -1, count: TRAIL_LEN },
      { kind: 'windRing', offset: 1 + TRAIL_MID, lane: 2, row: -1 },
      { kind: 'orbTrail', shape: 'straight', offset: 24, lane: -2, row: 1, count: TRAIL_LEN },
      { kind: 'windRing', offset: 24 + TRAIL_MID, lane: -2, row: 1, minDifficulty: 0.4 },
    ],
  },
  stormCorridor: {
    id: 'stormCorridor',
    calm: false,
    ops: [
      { kind: 'orbTrail', shape: 'straight', offset: 3, lane: 0, row: 0, count: TRAIL_LEN },
      { kind: 'stormCloud', offset: OB1, lane: 2, row: 0 },
      { kind: 'stormCloud', offset: OB2, lane: -2, row: 1, minDifficulty: 0.35 },
      { kind: 'stormCloud', offset: OB3, lane: 2, row: -1, minDifficulty: 0.55 },
      { kind: 'stormCloud', offset: OB4, lane: -2, row: 0, minDifficulty: 0.75 },
    ],
  },
  mixer: {
    id: 'mixer',
    calm: false,
    ops: [
      { kind: 'orbTrail', shape: 'straight', offset: 2, lane: 0, row: 0, count: TRAIL_LEN },
      { kind: 'ring', offset: 2 + TRAIL_MID, lane: 0, row: 0 },
      { kind: 'pillar', offset: OB1, lane: -1, row: 0 },
      { kind: 'pillar', offset: OB1, lane: 2, row: 0, minDifficulty: 0.5 },
      { kind: 'pillar', offset: OB2, lane: 1, row: 0, minDifficulty: 0.3 },
      { kind: 'orbTrail', shape: 'sine', offset: 17.3, lane: -2, row: 0, count: TRAIL_LEN },
      { kind: 'windRing', offset: 17.3 + TRAIL_MID, lane: -2, row: 0, minDifficulty: 0.45 },
      { kind: 'pillar', offset: OB4, lane: -1, row: 0, minDifficulty: 0.5 },
      { kind: 'pillar', offset: OB4, lane: 2, row: 0, minDifficulty: 0.7 },
    ],
  },
};

// ---------------------------------------------------------------------------
// Difficulty-weighted pattern selection
// ---------------------------------------------------------------------------

export interface PatternWeightDef {
  /** Weight at difficulty 0. */
  base: number;
  /** Weight added linearly at difficulty 1. */
  slope: number;
  /** Pattern is locked below this difficulty. */
  minDifficulty: number;
}

/**
 * Base weights per pattern. `breather` is derived from SPAWN.breatherChance
 * in `patternWeight()` so its normalized probability equals that chance.
 */
export const PATTERN_WEIGHTS: Record<PatternId, PatternWeightDef> = {
  breather: { base: 0, slope: 0, minDifficulty: 0 },
  easyLine: { base: 3.0, slope: -1.8, minDifficulty: 0 },
  orbArc: { base: 2.5, slope: -1.0, minDifficulty: 0 },
  ringRun: { base: 2.2, slope: 0, minDifficulty: 0 },
  pillarSlalom: { base: 0, slope: 2.8, minDifficulty: 0.1 },
  gateWeave: { base: 0, slope: 2.2, minDifficulty: 0.15 },
  stormCorridor: { base: 0, slope: 1.6, minDifficulty: 0.3 },
  mixer: { base: 0, slope: 2.2, minDifficulty: 0.45 },
};

const BREATHER_ODDS = Math.min(0.99, Math.max(0, SPAWN.breatherChance));

function hazardWeightSum(difficulty: number): number {
  let sum = 0;
  for (let i = 0; i < PATTERN_IDS.length; i++) {
    const id = PATTERN_IDS[i];
    if (id === 'breather') continue;
    const def = PATTERN_WEIGHTS[id];
    if (difficulty < def.minDifficulty) continue;
    const w = def.base + def.slope * difficulty;
    if (w > 0) sum += w;
  }
  return sum;
}

/** Weight of one pattern at `difficulty` (0 when locked). Pure. */
export function patternWeight(id: PatternId, difficulty: number): number {
  const d = clamp(difficulty, 0, 1);
  if (id === 'breather') {
    const hazards = hazardWeightSum(d);
    return hazards * (BREATHER_ODDS / (1 - BREATHER_ODDS));
  }
  const def = PATTERN_WEIGHTS[id];
  if (d < def.minDifficulty) return 0;
  return Math.max(0, def.base + def.slope * d);
}

/** Sum of all pattern weights (including the derived breather weight). */
export function weightSum(difficulty: number): number {
  const d = clamp(difficulty, 0, 1);
  return hazardWeightSum(d) + patternWeight('breather', d);
}

/** Normalized probability of one pattern at `difficulty` (sums to 1). */
export function patternProbability(id: PatternId, difficulty: number): number {
  const sum = weightSum(difficulty);
  return sum > 0 ? patternWeight(id, difficulty) / sum : 0;
}

const INTRO_PATTERNS: readonly PatternId[] = ['easyLine', 'orbArc', 'ringRun'];

function commitPattern(state: SpawnerState, pattern: PatternId): void {
  state.lastPattern = pattern;
  state.chunkIndex += 1;
  if (PATTERNS[pattern].calm) state.hardStreak = 0;
  else state.hardStreak += 1;
}

function pickWeighted(
  rng: Rng,
  difficulty: number,
  ids: readonly PatternId[],
  allowBreather: boolean,
): PatternId {
  let total = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (!allowBreather && id === 'breather') continue;
    total += patternWeight(id, difficulty);
  }
  let fallback: PatternId | null = null;
  if (total <= 0) {
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (!allowBreather && id === 'breather') continue;
      fallback = id;
      break;
    }
    return fallback ?? 'easyLine';
  }
  const roll = rng() * total;
  let acc = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (!allowBreather && id === 'breather') continue;
    const w = patternWeight(id, difficulty);
    if (w <= 0) continue;
    fallback = id;
    acc += w;
    if (roll < acc) return id;
  }
  return fallback ?? 'easyLine';
}

/**
 * Pick the pattern for the next chunk and commit it to `state`.
 * - During the intro (`SPAWN.introDistance`) only calm patterns are used.
 * - After at least `MAX_HARD_STREAK` hard chunks, a breather is forced.
 * - Otherwise a weighted roll picks among the eligible patterns; the derived
 *   breather weight makes its chance equal `SPAWN.breatherChance`.
 * - Two breathers never come back to back.
 */
export function choosePattern(
  distance: number,
  difficulty: number,
  rng: Rng,
  state: SpawnerState,
): PatternId {
  const d = clamp(difficulty, 0, 1);
  const safeDistance = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  let chosen: PatternId;
  if (safeDistance < SPAWN.introDistance) {
    chosen = pickWeighted(rng, d, INTRO_PATTERNS, false);
  } else {
    const allowBreather = state.lastPattern !== 'breather';
    if (allowBreather && state.hardStreak >= MAX_HARD_STREAK) {
      chosen = 'breather';
    } else {
      chosen = pickWeighted(rng, d, PATTERN_IDS, allowBreather);
    }
  }
  commitPattern(state, chosen);
  return chosen;
}

// ---------------------------------------------------------------------------
// Planning / execution
// ---------------------------------------------------------------------------

export type SpawnCategory = 'obstacle' | 'pickup' | 'powerup';

export interface PlannedSpawn {
  category: SpawnCategory;
  type: ObstacleType | PickupType | PowerUpType;
  x: number;
  y: number;
  z: number;
  /** Meters into the chunk (0 at zStart, chunkLength at zEnd). */
  offset: number;
}

export interface ChunkPlan {
  pattern: PatternId;
  safeLane: number;
  zStart: number;
  zEnd: number;
  difficulty: number;
  spawns: PlannedSpawn[];
}

const POWERUP_TYPES: readonly PowerUpType[] = ['magnet', 'shield', 'boost'];

// Reused scratch list: planning and building never allocate once warm.
const scratchSpawns: PlannedSpawn[] = [];
let scratchCount = 0;

function pushSpawn(
  category: SpawnCategory,
  type: ObstacleType | PickupType | PowerUpType,
  x: number,
  y: number,
  z: number,
  offset: number,
): void {
  let s = scratchSpawns[scratchCount];
  if (s === undefined) {
    s = { category, type, x, y, z, offset };
    scratchSpawns[scratchCount] = s;
  } else {
    s.category = category;
    s.type = type;
    s.x = x;
    s.y = y;
    s.z = z;
    s.offset = offset;
  }
  scratchCount += 1;
}

const scratchSummary: ChunkSummary = { pattern: 'easyLine', safeLane: 0 };

function isObstacleKind(kind: PatternOpKind): boolean {
  return kind === 'pillar' || kind === 'windRing' || kind === 'stormCloud';
}

function generateInto(args: ChunkBuildArgs, state: SpawnerState, out: ChunkSummary): void {
  const rng = args.rng;
  const rawDistance = Number.isFinite(args.distance) ? Math.max(0, args.distance) : 0;
  const difficulty = clamp(
    Number.isFinite(args.difficulty) ? args.difficulty : difficultyForDistance(args.distance),
    0,
    1,
  );
  const intro = rawDistance < SPAWN.introDistance;

  const pattern = args.pattern ?? choosePattern(rawDistance, difficulty, rng, state);
  if (args.pattern !== undefined) commitPattern(state, pattern);

  let safeLane = Math.floor(rng() * LANE_COUNT);
  if (safeLane < 0) safeLane = 0;
  else if (safeLane >= LANE_COUNT) safeLane = LANE_COUNT - 1;

  out.pattern = pattern;
  out.safeLane = safeLane;

  const zStart = args.zStart;
  const zEnd = args.zEnd;
  const def = PATTERNS[pattern];
  const bounds = BOUNDS;
  const safeX = laneX(safeLane);

  scratchCount = 0;

  for (let i = 0; i < def.ops.length; i++) {
    const op = def.ops[i];
    if (op.minDifficulty !== undefined && difficulty < op.minDifficulty) continue;
    if (op.maxDifficulty !== undefined && difficulty > op.maxDifficulty) continue;

    const obstacle = isObstacleKind(op.kind);
    // Fairness: no obstacle before the intro distance is over.
    if (intro && obstacle) continue;

    let lane = resolveLane(safeLane, op.lane);
    if (obstacle && lane === safeLane) lane = farLane(safeLane);
    const x = clamp(laneX(lane), bounds.minX, bounds.maxX);
    const y = clamp(rowY(op.row ?? 0), bounds.minY, bounds.maxY);

    if (op.kind === 'orbTrail') {
      const count = Math.max(2, op.count ?? TRAIL_LEN);
      const shape = op.shape ?? 'straight';
      for (let n = 0; n < count; n++) {
        const offset = op.offset + n * TRAIL_SPACING;
        if (offset < 0 || offset > CHUNK_LEN) continue;
        const z = zStart - offset;
        if (z > zStart || z < zEnd) continue;
        let oy = y;
        if (shape === 'sine') {
          oy = clamp(y + Math.sin(n * 0.9) * 1.0, bounds.minY, bounds.maxY);
        } else if (shape === 'arc') {
          oy = clamp(y + Math.sin((n / (count - 1)) * Math.PI) * 1.5, bounds.minY, bounds.maxY);
        }
        pushSpawn('pickup', 'orb', x, oy, z, offset);
      }
      continue;
    }

    const offset = op.offset;
    if (offset < 0 || offset > CHUNK_LEN) continue;
    const z = zStart - offset;
    if (z > zStart || z < zEnd) continue;

    if (op.kind === 'pillar' || op.kind === 'windRing' || op.kind === 'stormCloud') {
      pushSpawn('obstacle', op.kind, x, y, z, offset);
    } else if (op.kind === 'ring' || op.kind === 'shard') {
      pushSpawn('pickup', op.kind, x, y, z, offset);
    } else {
      // powerUp op in pattern data.
      const type = POWERUP_TYPES[Math.floor(rng() * POWERUP_TYPES.length) % POWERUP_TYPES.length];
      pushSpawn('powerup', type, x, y, z, offset);
    }
  }

  if (!intro) {
    const time = Number.isFinite(args.time) ? (args.time as number) : 0;

    if (rng() < SPAWN.shardChance) {
      const offset = 8 + rng() * 30;
      const row = Math.floor(rng() * ROW_YS.length) - 1;
      const sy = clamp(rowY(row), bounds.minY, bounds.maxY);
      pushSpawn('pickup', 'shard', clamp(safeX, bounds.minX, bounds.maxX), sy, zStart - offset, offset);
    }

    if (rng() < SPAWN.powerUpChance) {
      const cooled = time - state.lastPowerUpTime >= POWERUPS.spawnCooldown;
      if (cooled && args.deps.powerups.activeCount === 0) {
        const offset = 20 + rng() * 8;
        const type = POWERUP_TYPES[Math.floor(rng() * POWERUP_TYPES.length) % POWERUP_TYPES.length];
        const cy = clamp(FLIGHT.bounds.centerY, bounds.minY, bounds.maxY);
        pushSpawn('powerup', type, clamp(safeX, bounds.minX, bounds.maxX), cy, zStart - offset, offset);
        state.lastPowerUpTime = time;
      }
    }
  }
}

/**
 * Populate one chunk: pick a pattern (unless overridden), fill the scratch
 * list, then request every object from the entity managers.
 */
export function buildChunk(args: ChunkBuildArgs): void {
  const state = args.state ?? createSpawnerState();
  const summary = args.out ?? scratchSummary;
  generateInto(args, state, summary);

  const deps = args.deps;
  for (let i = 0; i < scratchCount; i++) {
    const s = scratchSpawns[i];
    if (s.category === 'obstacle') {
      deps.obstacles.spawn(s.type as ObstacleType, s.x, s.y, s.z);
    } else if (s.category === 'pickup') {
      deps.pickups.spawn(s.type as PickupType, s.x, s.y, s.z);
    } else {
      deps.powerups.spawn(s.type as PowerUpType, s.x, s.y, s.z);
    }
  }
  scratchCount = 0;
}

/**
 * Pure planner: returns the objects `buildChunk` would request for `args`.
 * Does not call the entity managers. Useful for tests and debugging.
 */
export function planChunk(args: ChunkBuildArgs): ChunkPlan {
  const state = args.state ?? createSpawnerState();
  const summary: ChunkSummary = { pattern: 'easyLine', safeLane: 0 };
  generateInto(args, state, summary);
  const spawns: PlannedSpawn[] = [];
  for (let i = 0; i < scratchCount; i++) {
    const s = scratchSpawns[i];
    spawns.push({ category: s.category, type: s.type, x: s.x, y: s.y, z: s.z, offset: s.offset });
  }
  scratchCount = 0;
  return {
    pattern: summary.pattern,
    safeLane: summary.safeLane,
    zStart: args.zStart,
    zEnd: args.zEnd,
    difficulty: clamp(
      Number.isFinite(args.difficulty) ? args.difficulty : difficultyForDistance(args.distance),
      0,
      1,
    ),
    spawns,
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
