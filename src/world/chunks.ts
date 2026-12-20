/**
 * ChunkSystem: endless procedural chunk stream.
 *
 * OWNER: t04.
 *
 * Chunks are fixed-length slices of track placed ahead at z = -SPAWN.aheadZ
 * every SPAWN.chunkLength meters of travel. The stream is driven by travelled
 * distance, not by frame count, so variable dt, boost and slow never skip or
 * duplicate a chunk. ChunkSystem holds no meshes: content is requested from
 * the entity managers (t05 / t06 pools), and those managers recycle objects
 * behind the player at FLIGHT.recycleZ. ChunkSystem only tracks metadata for
 * the live chunks in a fixed ring buffer and retires a chunk once its far
 * edge has passed the recycle point.
 *
 * Deterministic: with a seed (or injected RNG) the same frame sequence
 * reproduces the same run. `seed` exposes the seed of the current stream.
 * No per-frame allocations: args, info and scratch lists are reused.
 */
import { FLIGHT, SPAWN } from '../config';
import type { ChunkBuildArgs, ChunkDeps, ChunkSummary, PatternId, Rng, SpawnerState } from './spawner';
import { buildChunk, createSeededRng, createSpawnerState, difficultyForDistance } from './spawner';

export interface ChunkInfo {
  index: number;
  pattern: PatternId;
  safeLane: number;
  zStart: number;
  zEnd: number;
  distance: number;
  difficulty: number;
  time: number;
}

export interface ChunkSystemOptions {
  /** Fixed seed. The same seed replays the same stream, also after reset(). */
  seed?: number;
  /** Injectable RNG; overrides the seeded generator. */
  rng?: Rng;
  /** Optional observer, called once per chunk with a reused info object. */
  onChunk?: (info: ChunkInfo) => void;
}

interface LiveChunk {
  index: number;
  pattern: PatternId;
  safeLane: number;
  /** Local z at spawn (near edge, larger z). */
  zStart: number;
  /** Local z at spawn (far edge, smaller z). */
  zEnd: number;
  /** Travelled distance when the chunk was spawned. */
  spawnTravel: number;
}

/** Cap on chunks built in one update (huge time steps only). */
const MAX_CHUNKS_PER_UPDATE = 32;

/**
 * Ring-buffer capacity for live chunk records: ahead window + recycle point
 * + one chunk length of overlap, plus slack.
 */
export const MAX_LIVE_CHUNKS =
  Math.ceil((SPAWN.aheadZ + FLIGHT.recycleZ) / SPAWN.chunkLength) + 3;

export class ChunkSystem {
  private rng: Rng = () => 0;
  private seedValue = 0;
  private readonly seedOption: number | undefined;
  private readonly fixedSeed: number | undefined;
  private readonly externalRng: Rng | undefined;
  private readonly onChunk: ((info: ChunkInfo) => void) | undefined;

  private travel = 0;
  private time = 0;
  /** Travelled distance of the next chunk boundary. */
  private nextBoundary = 0;
  private chunksSpawned = 0;
  private recycled = 0;
  private readonly state: SpawnerState = createSpawnerState();

  private readonly live: LiveChunk[] = [];
  private liveHead = 0;
  private liveCount = 0;

  private readonly info: ChunkInfo = {
    index: 0,
    pattern: 'easyLine',
    safeLane: 0,
    zStart: 0,
    zEnd: 0,
    distance: 0,
    difficulty: 0,
    time: 0,
  };
  private readonly summary: ChunkSummary = { pattern: 'easyLine', safeLane: 0 };
  private readonly args: ChunkBuildArgs;

  constructor(
    private readonly deps: ChunkDeps,
    options: ChunkSystemOptions = {},
  ) {
    this.seedOption = options.seed !== undefined ? options.seed >>> 0 : undefined;
    this.fixedSeed = options.rng === undefined ? this.seedOption : undefined;
    this.externalRng = options.rng;
    this.onChunk = options.onChunk;
    this.reseed();

    for (let i = 0; i < MAX_LIVE_CHUNKS; i++) {
      this.live.push({ index: 0, pattern: 'easyLine', safeLane: 0, zStart: 0, zEnd: 0, spawnTravel: 0 });
    }

    this.args = {
      zStart: 0,
      zEnd: 0,
      distance: 0,
      difficulty: 0,
      deps,
      rng: this.rng,
      state: this.state,
      time: 0,
      out: this.summary,
    };
  }

  /** Total chunks built since the last reset (debug / tests). */
  get totalChunks(): number {
    return this.chunksSpawned;
  }

  /** Seed of the current stream. Reuse it to reproduce the run. */
  get seed(): number {
    return this.seedValue;
  }

  /** Chunk records currently inside the live window. Bounded by MAX_LIVE_CHUNKS. */
  get activeChunks(): number {
    return this.liveCount;
  }

  /** Chunk records retired behind the player since the last reset. */
  get recycledChunks(): number {
    return this.recycled;
  }

  private reseed(): void {
    if (this.externalRng) {
      this.rng = this.externalRng;
      this.seedValue = this.seedOption ?? 0;
      return;
    }
    if (this.fixedSeed !== undefined) {
      this.seedValue = this.fixedSeed;
    } else {
      this.seedValue = (Math.random() * 0x100000000) >>> 0;
    }
    this.rng = createSeededRng(this.seedValue);
  }

  /**
   * Call every frame while playing.
   * @param dt frame time (s)
   * @param speed current forward speed (units/s), including boost / slow
   * @param distance meters flown in this run
   */
  update(dt: number, speed: number, distance: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;

    const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 0;
    this.time += dt;
    this.travel += safeSpeed * dt;

    const runDistance =
      Number.isFinite(distance) && distance >= 0 ? distance : this.travel;
    const difficulty = difficultyForDistance(runDistance);

    const args = this.args;
    args.rng = this.rng;
    args.deps = this.deps;
    args.state = this.state;
    args.distance = runDistance;
    args.difficulty = difficulty;
    args.time = this.time;
    args.out = this.summary;
    args.pattern = undefined;

    let built = 0;
    while (this.nextBoundary <= this.travel && built < MAX_CHUNKS_PER_UPDATE) {
      const overshoot = this.travel - this.nextBoundary;
      const zStart = -SPAWN.aheadZ + overshoot;
      const zEnd = zStart - SPAWN.chunkLength;
      this.nextBoundary += SPAWN.chunkLength;

      args.zStart = zStart;
      args.zEnd = zEnd;
      buildChunk(args);

      const index = this.chunksSpawned;
      this.chunksSpawned += 1;
      built += 1;

      if (this.liveCount >= MAX_LIVE_CHUNKS) this.retireOldest();
      const slot = (this.liveHead + this.liveCount) % MAX_LIVE_CHUNKS;
      const rec = this.live[slot];
      rec.index = index;
      rec.pattern = this.summary.pattern;
      rec.safeLane = this.summary.safeLane;
      rec.zStart = zStart;
      rec.zEnd = zEnd;
      rec.spawnTravel = this.travel;
      this.liveCount += 1;

      if (this.onChunk) {
        const info = this.info;
        info.index = index;
        info.pattern = this.summary.pattern;
        info.safeLane = this.summary.safeLane;
        info.zStart = zStart;
        info.zEnd = zEnd;
        info.distance = runDistance;
        info.difficulty = difficulty;
        info.time = this.time;
        this.onChunk(info);
      }
    }

    if (this.nextBoundary <= this.travel) {
      // Extreme time step hit the per-update cap: jump to the next boundary.
      const skip = Math.floor((this.travel - this.nextBoundary) / SPAWN.chunkLength) + 1;
      this.nextBoundary += skip * SPAWN.chunkLength;
    }

    // Retire chunks whose whole content has passed the recycle point behind.
    while (this.liveCount > 0) {
      const rec = this.live[this.liveHead];
      const farEdgeZ = rec.zEnd + (this.travel - rec.spawnTravel);
      if (farEdgeZ <= FLIGHT.recycleZ) break;
      this.liveHead = (this.liveHead + 1) % MAX_LIVE_CHUNKS;
      this.liveCount -= 1;
      this.recycled += 1;
    }
  }

  private retireOldest(): void {
    this.liveHead = (this.liveHead + 1) % MAX_LIVE_CHUNKS;
    this.liveCount -= 1;
    this.recycled += 1;
  }

  /** Restart the chunk stream for a new run. */
  reset(): void {
    this.reseed();
    this.args.rng = this.rng;
    this.travel = 0;
    this.time = 0;
    this.nextBoundary = 0;
    this.chunksSpawned = 0;
    this.recycled = 0;
    this.liveHead = 0;
    this.liveCount = 0;
    this.state.lastPowerUpTime = Number.NEGATIVE_INFINITY;
    this.state.hardStreak = 0;
    this.state.lastPattern = null;
    this.state.chunkIndex = 0;
  }

  dispose(): void {
    this.reset();
  }
}
