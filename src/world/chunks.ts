/**
 * ChunkSystem: procedural chunk stream. Spawns chunk content ahead of the
 * player, tracks difficulty, and relies on the entity managers to recycle
 * objects behind the player. No per-frame allocations.
 *
 * OWNER: t04.
 * Baseline stub by lead: fixed-length chunks calling `buildChunk()` from
 * `spawner.ts`. t04 replaces the pattern selection and adds section types
 * (calm breathers, pattern-based segments, difficulty curves).
 * Keep the public API stable.
 */
import { SPAWN } from '../config';
import type { ChunkDeps, Rng } from './spawner';
import { buildChunk } from './spawner';

export class ChunkSystem {
  private sinceLastChunk = SPAWN.chunkLength;
  private chunksSpawned = 0;
  private rng: Rng = Math.random;

  constructor(private readonly deps: ChunkDeps) {}

  /** Total chunks built since the last reset (debug / tests). */
  get totalChunks(): number {
    return this.chunksSpawned;
  }

  /**
   * Call every frame while playing.
   * @param dt frame time (s)
   * @param speed current forward speed (units/s), including boost / slow
   * @param distance meters flown in this run
   */
  update(dt: number, speed: number, distance: number): void {
    this.sinceLastChunk += speed * dt;
    while (this.sinceLastChunk >= SPAWN.chunkLength) {
      this.sinceLastChunk -= SPAWN.chunkLength;
      // The chunk starts slightly ahead so the cadence stays even regardless
      // of frame time, and spans `chunkLength` further into the distance.
      const zStart = -SPAWN.aheadZ - (SPAWN.chunkLength - this.sinceLastChunk);
      const zEnd = zStart - SPAWN.chunkLength;
      const difficulty = Math.min(1, distance / SPAWN.difficultyDistance);
      buildChunk({
        zStart,
        zEnd,
        distance,
        difficulty,
        deps: this.deps,
        rng: this.rng,
      });
      this.chunksSpawned += 1;
    }
  }

  /** Restart the chunk stream for a new run. */
  reset(): void {
    this.sinceLastChunk = SPAWN.chunkLength;
    this.chunksSpawned = 0;
  }

  dispose(): void {
    this.reset();
  }
}
