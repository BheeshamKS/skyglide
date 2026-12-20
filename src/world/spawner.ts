/**
 * Spawner: pattern definitions and difficulty-weighted pattern selection.
 *
 * OWNER: t04.
 * Baseline stub by lead: one simple pattern builder (`buildChunk`).
 * t04 replaces this with the full pattern library (orb trails, ring gates,
 * pillar corridors, wind-ring tunnels, storm banks, shard arcs, power-ups,
 * breather chunks) driven by `distance` and `difficulty`. Keep the public API
 * (`ChunkDeps`, `buildChunk`) stable so `chunks.ts` and `game.ts` stay clean.
 */
import { FLIGHT, OBSTACLES, POWERUPS, SPAWN } from '../config';
import type { ObstacleManager } from '../entities/obstacles';
import type { PickupManager } from '../entities/pickups';
import type { PowerUpManager } from '../entities/powerups';
import type { PowerUpType } from '../types';

export interface ChunkDeps {
  obstacles: ObstacleManager;
  pickups: PickupManager;
  powerups: PowerUpManager;
}

export type PatternId =
  | 'breather'
  | 'orbTrail'
  | 'ringGate'
  | 'pillarWall'
  | 'windRing'
  | 'stormBank'
  | 'shardArc'
  | 'powerUp';

export type Rng = () => number;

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

/** Random point inside the playable bounds. */
export function randomPoint(rng: Rng, margin: number = SPAWN.edgeMargin): { x: number; y: number } {
  const b = playableBounds(margin);
  return {
    x: b.minX + rng() * (b.maxX - b.minX),
    y: b.minY + rng() * (b.maxY - b.minY),
  };
}

const POWERUP_TYPES: PowerUpType[] = ['magnet', 'shield', 'boost'];

/**
 * Populate one chunk. The baseline stub places a wavy orb trail, sometimes a
 * ring, a pillar, a wind ring, a storm cloud, a star shard and a power-up.
 */
export function buildChunk(args: ChunkBuildArgs): void {
  const { zStart, zEnd, distance, difficulty, deps, rng } = args;
  const length = zStart - zEnd;

  // Orb trail along part of the chunk.
  if (rng() < SPAWN.orbTrailChance + 0.2) {
    const p = randomPoint(rng);
    for (let i = 0; i < SPAWN.orbTrailLength; i++) {
      const z = zStart - 4 - i * SPAWN.orbTrailSpacing;
      if (z < zEnd) break;
      const y = clamp(p.y + Math.sin(i * 0.9) * 0.7, playableBounds().minY, playableBounds().maxY);
      deps.pickups.spawn('orb', p.x, y, z);
    }
  }

  // Intro: no hazards for the first meters.
  if (distance < SPAWN.introDistance) return;

  const midZ = zStart - length * 0.5;

  if (rng() < SPAWN.ringChance) {
    const p = randomPoint(rng, 1.2);
    deps.pickups.spawn('ring', p.x, p.y, midZ + length * 0.25);
  }

  const pillars = rng() < 0.45 + difficulty * 0.25 ? 1 : 2;
  for (let i = 0; i < pillars; i++) {
    const p = randomPoint(rng, OBSTACLES.pillarRadius + 0.6);
    deps.obstacles.spawn('pillar', p.x, p.y, zStart - length * (0.35 + 0.3 * i));
  }

  if (rng() < 0.12 + difficulty * 0.22) {
    const p = randomPoint(rng, OBSTACLES.windRingRadius + 0.8);
    deps.obstacles.spawn('windRing', p.x, p.y, zEnd + length * 0.2);
  }

  if (rng() < 0.08 + difficulty * 0.18) {
    const p = randomPoint(rng, OBSTACLES.stormCloudRadius * 0.6);
    deps.obstacles.spawn('stormCloud', p.x, p.y, midZ);
  }

  if (rng() < SPAWN.shardChance) {
    const p = randomPoint(rng, 1.0);
    deps.pickups.spawn('shard', p.x, p.y, zEnd + 6);
  }

  if (rng() < SPAWN.powerUpChance && deps.powerups.activeCount === 0) {
    const p = randomPoint(rng, 1.5);
    const type = POWERUP_TYPES[Math.floor(rng() * POWERUP_TYPES.length) % POWERUP_TYPES.length];
    deps.powerups.spawn(type, p.x, p.y, midZ - length * 0.2);
  }

  // Keep the power-ups config referenced for t04 (bank size is used by GameState).
  void POWERUPS.maxBank;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
