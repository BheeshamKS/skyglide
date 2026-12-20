import { describe, expect, it } from 'vitest';
import { FLIGHT, OBSTACLES, PLAYER, POWERUPS, SPAWN, SPEED } from '../src/config';
import { ChunkSystem, MAX_LIVE_CHUNKS } from '../src/world/chunks';
import type {
  ChunkBuildArgs,
  ChunkDeps,
  PatternId,
  SpawnerState,
} from '../src/world/spawner';
import {
  buildChunk,
  choosePattern,
  createSeededRng,
  createSpawnerState,
  difficultyForDistance,
  laneX,
  LANE_COUNT,
  LANE_SPACING,
  MAX_HARD_STREAK,
  PATTERNS,
  PATTERN_IDS,
  PATTERN_WEIGHTS,
  patternProbability,
  patternWeight,
  planChunk,
  playableBounds,
  weightSum,
  type ChunkPlan,
} from '../src/world/spawner';

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

interface SpawnRecord {
  category: 'obstacle' | 'pickup' | 'powerup';
  type: string;
  x: number;
  y: number;
  z: number;
}

interface FakeDeps {
  deps: ChunkDeps;
  spawns: SpawnRecord[];
  setPowerUpActive(n: number): void;
}

function createFakeDeps(): FakeDeps {
  const spawns: SpawnRecord[] = [];
  let powerUpActive = 0;
  const makeSpawn =
    (category: SpawnRecord['category']) =>
    (type: string, x: number, y: number, z: number): number => {
      spawns.push({ category, type, x, y, z });
      return spawns.length;
    };
  const obstacles = {
    spawn: makeSpawn('obstacle'),
    get activeCount() {
      return spawns.filter((s) => s.category === 'obstacle').length;
    },
  };
  const pickups = {
    spawn: makeSpawn('pickup'),
    get activeCount() {
      return spawns.filter((s) => s.category === 'pickup').length;
    },
  };
  const powerups = {
    spawn: makeSpawn('powerup'),
    get activeCount() {
      return powerUpActive;
    },
  };
  const deps = { obstacles, pickups, powerups } as unknown as ChunkDeps;
  return {
    deps,
    spawns,
    setPowerUpActive: (n: number) => {
      powerUpActive = n;
    },
  };
}

function makeArgs(deps: ChunkDeps, overrides: Partial<ChunkBuildArgs> = {}): ChunkBuildArgs {
  return {
    zStart: -SPAWN.aheadZ,
    zEnd: -SPAWN.aheadZ - SPAWN.chunkLength,
    distance: 2000,
    difficulty: 1,
    deps,
    rng: createSeededRng(1),
    time: 1000,
    ...overrides,
  };
}

const MIN_SAFE_GAP = PLAYER.collisionRadius * 2 + 2;

/** Minimum horizontal clearance from a chunk's safe lane line per obstacle. */
const OBSTACLE_CLEARANCE: Record<string, number> = {
  pillar: OBSTACLES.pillarRadius + PLAYER.collisionRadius,
  windRing: OBSTACLES.windRingRadius + OBSTACLES.windRingTube + PLAYER.collisionRadius,
  stormCloud: OBSTACLES.stormCloudRadius * 0.85 + PLAYER.collisionRadius,
};

function planWith(
  pattern: PatternId,
  difficulty: number,
  seed: number,
  overrides: Partial<ChunkBuildArgs> = {},
): ChunkPlan {
  const fake = createFakeDeps();
  return planChunk(
    makeArgs(fake.deps, {
      pattern,
      difficulty,
      rng: createSeededRng(seed),
      distance: 2000,
      time: 1000,
      ...overrides,
    }),
  );
}

// ---------------------------------------------------------------------------
// Seed determinism
// ---------------------------------------------------------------------------

interface ChunkLogEntry {
  index: number;
  pattern: PatternId;
  safeLane: number;
  zStart: number;
  zEnd: number;
  distance: number;
  difficulty: number;
  time: number;
}

function drive(
  system: ChunkSystem,
  fake: FakeDeps,
  log: ChunkLogEntry[],
  frames: number,
): number {
  const dts = [1 / 60, 1 / 45, 0.05, 1 / 144, 1 / 30, 0.016, 0.04, 0.008];
  let distance = 0;
  for (let i = 0; i < frames; i++) {
    const dt = dts[i % dts.length];
    const phase = i % 180;
    const slow = phase >= 80 && phase < 95 ? 0.55 : 1;
    const boost = phase >= 120 && phase < 150 ? 1.55 : 1;
    const base =
      SPEED.start + (SPEED.max - SPEED.start) * Math.min(1, distance / SPEED.rampDistance);
    const speed = base * slow * boost;
    distance += speed * dt;
    system.update(dt, speed, distance);
  }
  return distance;
}

function collectRun(seed: number | undefined, frames: number) {
  const fake = createFakeDeps();
  const log: ChunkLogEntry[] = [];
  const options = seed === undefined ? {} : { seed };
  const system = new ChunkSystem(
    fake.deps,
    {
      ...options,
      onChunk: (info) => {
        log.push({ ...info });
      },
    },
  );
  drive(system, fake, log, frames);
  return {
    system,
    fake,
    log,
    spawns: fake.spawns.slice(),
    total: system.totalChunks,
    seed: system.seed,
  };
}

describe('seed determinism', () => {
  it('same seed reproduces the same RNG sequence', () => {
    const a = createSeededRng(12345);
    const b = createSeededRng(12345);
    const c = createSeededRng(12346);
    const seqA: number[] = [];
    const seqB: number[] = [];
    const seqC: number[] = [];
    for (let i = 0; i < 50; i++) {
      seqA.push(a());
      seqB.push(b());
      seqC.push(c());
    }
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });

  it('same seed reproduces chunks and spawns exactly', () => {
    const first = collectRun(424242, 900);
    const second = collectRun(424242, 900);

    expect(first.total).toBeGreaterThan(10);
    expect(first.spawns.length).toBeGreaterThan(50);
    expect(first.spawns).toEqual(second.spawns);
    expect(first.log).toEqual(second.log);
    expect(first.system.seed).toBe(424242);
    expect(second.system.seed).toBe(424242);
  });

  it('different seeds produce different runs', () => {
    const a = collectRun(1, 900);
    const b = collectRun(2, 900);
    expect(a.total).toBe(b.total);
    const samePatterns =
      a.log.length === b.log.length && a.log.every((entry, i) => entry.pattern === b.log[i].pattern && entry.safeLane === b.log[i].safeLane);
    const sameSpawns = JSON.stringify(a.spawns) === JSON.stringify(b.spawns);
    expect(samePatterns && sameSpawns).toBe(false);
  });

  it('reset replays a fixed-seed stream from the start', () => {
    const fake = createFakeDeps();
    const log: ChunkLogEntry[] = [];
    const system = new ChunkSystem(fake.deps, {
      seed: 98765,
      onChunk: (info) => log.push({ ...info }),
    });

    drive(system, fake, log, 700);
    const firstSpawns = fake.spawns.slice();
    const firstLog = log.slice();
    const firstTotal = system.totalChunks;

    system.reset();
    expect(system.totalChunks).toBe(0);
    expect(system.activeChunks).toBe(0);
    expect(system.recycledChunks).toBe(0);
    expect(system.seed).toBe(98765);

    fake.spawns.length = 0;
    log.length = 0;
    drive(system, fake, log, 700);

    expect(system.totalChunks).toBe(firstTotal);
    expect(fake.spawns).toEqual(firstSpawns);
    expect(log).toEqual(firstLog);
  });

  it('exposes a seed even when none is given and accepts an injected rng', () => {
    const fake = createFakeDeps();
    const system = new ChunkSystem(fake.deps);
    expect(Number.isInteger(system.seed)).toBe(true);
    expect(system.seed).toBeGreaterThanOrEqual(0);
    expect(system.seed).toBeLessThanOrEqual(0xffffffff);

    const rng = createSeededRng(7);
    const custom = new ChunkSystem(fake.deps, { seed: 7, rng });
    expect(custom.seed).toBe(7);
  });
});

// ---------------------------------------------------------------------------
// Fairness: safe lane, bounds, intro, obstacle spacing
// ---------------------------------------------------------------------------

describe('safe lane guarantee', () => {
  const DIFFICULTIES = [0, 0.3, 0.65, 1];

  it('every pattern leaves one safe lane open at every difficulty', () => {
    const bounds = playableBounds();
    for (const pattern of PATTERN_IDS) {
      for (const difficulty of DIFFICULTIES) {
        for (let seed = 1; seed <= 6; seed++) {
          const plan = planWith(pattern, difficulty, seed, {
            rng: createSeededRng(seed),
          });
          expect(plan.pattern).toBe(pattern);
          expect(plan.safeLane).toBeGreaterThanOrEqual(0);
          expect(plan.safeLane).toBeLessThan(LANE_COUNT);
          expect(plan.spawns.length).toBeGreaterThan(0);

          const safeX = laneX(plan.safeLane);
          expect(safeX).toBeGreaterThanOrEqual(bounds.minX - 1e-9);
          expect(safeX).toBeLessThanOrEqual(bounds.maxX + 1e-9);

          for (const s of plan.spawns) {
            expect(s.x).toBeGreaterThanOrEqual(bounds.minX - 1e-9);
            expect(s.x).toBeLessThanOrEqual(bounds.maxX + 1e-9);
            expect(s.y).toBeGreaterThanOrEqual(bounds.minY - 1e-9);
            expect(s.y).toBeLessThanOrEqual(bounds.maxY + 1e-9);
            expect(s.z).toBeLessThanOrEqual(plan.zStart + 1e-9);
            expect(s.z).toBeGreaterThanOrEqual(plan.zEnd - 1e-9);
            expect(s.offset).toBeCloseTo(plan.zStart - s.z, 6);
          }

          const obstacles = plan.spawns.filter((s) => s.category === 'obstacle');
          const seen = new Set<string>();
          for (const o of obstacles) {
            const dx = Math.abs(o.x - safeX);
            expect(dx).toBeGreaterThanOrEqual(MIN_SAFE_GAP - 1e-6);
            expect(dx).toBeGreaterThanOrEqual((OBSTACLE_CLEARANCE[o.type] ?? 0) - 1e-6);
            const key = `${o.x.toFixed(4)}:${o.z.toFixed(4)}`;
            expect(seen.has(key)).toBe(false);
            seen.add(key);
          }

          if (PATTERNS[pattern].calm) {
            expect(obstacles.length).toBe(0);
          } else if (difficulty === 1) {
            expect(obstacles.length).toBeGreaterThan(0);
          }

          // Consecutive obstacle rows are at least SPAWN.obstacleGap apart.
          const zs = Array.from(new Set(obstacles.map((o) => o.z))).sort((a, b) => a - b);
          for (let i = 1; i < zs.length; i++) {
            expect(zs[i] - zs[i - 1]).toBeGreaterThanOrEqual(SPAWN.obstacleGap - 1e-6);
          }
        }
      }
    }
  });

  it('lane spacing matches the required minimum safe gap', () => {
    expect(LANE_SPACING).toBeCloseTo(MIN_SAFE_GAP, 9);
    expect(LANE_COUNT).toBe(4);
  });

  it('never spawns obstacles during the intro distance', () => {
    for (const pattern of PATTERN_IDS) {
      const plan = planWith(pattern, 1, 3, {
        distance: SPAWN.introDistance - 0.01,
        rng: createSeededRng(3),
      });
      const obstacles = plan.spawns.filter((s) => s.category === 'obstacle');
      expect(obstacles.length).toBe(0);
    }
    const afterIntro = planWith('pillarSlalom', 1, 3, {
      distance: SPAWN.introDistance,
      rng: createSeededRng(3),
    });
    expect(afterIntro.spawns.some((s) => s.category === 'obstacle')).toBe(true);
  });

  it('a chunk stream has no obstacles before the intro distance', () => {
    const fake = createFakeDeps();
    const system = new ChunkSystem(fake.deps, { seed: 11 });
    let distance = 0;
    const dt = 1 / 60;
    const speed = SPEED.start;
    while (distance < SPAWN.introDistance - 3) {
      distance += speed * dt;
      system.update(dt, speed, distance);
    }
    expect(system.totalChunks).toBeGreaterThan(0);
    expect(fake.spawns.some((s) => s.category === 'obstacle')).toBe(false);

    while (distance < 1400) {
      distance += speed * dt;
      system.update(dt, speed, distance);
    }
    expect(fake.spawns.some((s) => s.category === 'obstacle')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Breathers
// ---------------------------------------------------------------------------

describe('breathers', () => {
  it('contain no obstacles and at least one pickup', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const plan = planWith('breather', 1, seed, { rng: createSeededRng(seed) });
      expect(plan.spawns.some((s) => s.category === 'obstacle')).toBe(false);
      expect(plan.spawns.some((s) => s.category === 'pickup')).toBe(true);
    }
    expect(PATTERNS.breather.calm).toBe(true);
  });

  it('all calm patterns are obstacle free at max difficulty', () => {
    for (const id of PATTERN_IDS) {
      if (!PATTERNS[id].calm) continue;
      const plan = planWith(id, 1, 9, { rng: createSeededRng(9) });
      expect(plan.spawns.some((s) => s.category === 'obstacle')).toBe(false);
    }
  });

  it('normalized breather probability equals SPAWN.breatherChance', () => {
    for (const d of [0, 0.25, 0.5, 0.75, 1]) {
      expect(patternProbability('breather', d)).toBeCloseTo(SPAWN.breatherChance, 9);
    }
  });

  it('never chooses a breather during the intro', () => {
    const rng = createSeededRng(5);
    const state = createSpawnerState();
    for (let i = 0; i < 300; i++) {
      const stateReset: SpawnerState = createSpawnerState();
      const p = choosePattern(10, 0.5, rng, stateReset);
      expect(p).not.toBe('breather');
      expect(PATTERNS[p].calm).toBe(true);
      void state;
    }
  });

  it('chooses breathers at roughly SPAWN.breatherChance after the intro', () => {
    const rng = createSeededRng(2024);
    const state = createSpawnerState();
    let breathers = 0;
    const samples = 4000;
    for (let i = 0; i < samples; i++) {
      state.lastPattern = null;
      state.hardStreak = 0;
      const p = choosePattern(2000, 0.5, rng, state);
      if (p === 'breather') breathers += 1;
    }
    const ratio = breathers / samples;
    expect(ratio).toBeGreaterThan(SPAWN.breatherChance - 0.025);
    expect(ratio).toBeLessThan(SPAWN.breatherChance + 0.025);
  });

  it('forces a breather after MAX_HARD_STREAK hard chunks and never back to back', () => {
    const state = createSpawnerState();
    state.lastPattern = 'mixer';
    state.hardStreak = MAX_HARD_STREAK;
    expect(choosePattern(2000, 0.8, createSeededRng(1), state)).toBe('breather');
    expect(state.hardStreak).toBe(0);
    expect(state.lastPattern).toBe('breather');

    for (let seed = 1; seed <= 40; seed++) {
      state.lastPattern = 'breather';
      state.hardStreak = 0;
      const p = choosePattern(2000, 0.8, createSeededRng(seed), state);
      expect(p).not.toBe('breather');
    }
  });

  it('keeps hard runs bounded over a long sequence', () => {
    const rng = createSeededRng(99);
    const state = createSpawnerState();
    let hardStreak = 0;
    let maxStreak = 0;
    let breathers = 0;
    for (let i = 0; i < 500; i++) {
      const p = choosePattern(2500, 0.7, rng, state);
      if (PATTERNS[p].calm) {
        hardStreak = 0;
        if (p === 'breather') breathers += 1;
      } else {
        hardStreak += 1;
        maxStreak = Math.max(maxStreak, hardStreak);
      }
    }
    expect(maxStreak).toBeLessThanOrEqual(MAX_HARD_STREAK);
    expect(breathers).toBeGreaterThan(10);
  });
});

// ---------------------------------------------------------------------------
// Orb trails, rings, gate alignment
// ---------------------------------------------------------------------------

describe('orb trails and ring gates', () => {
  it('easyLine spawns SPAWN.orbTrailLength orbs at SPAWN.orbTrailSpacing', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const plan = planWith('easyLine', 0.5, seed, { rng: createSeededRng(seed) });
      const orbs = plan.spawns
        .filter((s) => s.type === 'orb')
        .sort((a, b) => b.z - a.z);
      expect(orbs.length).toBe(SPAWN.orbTrailLength);
      for (let i = 1; i < orbs.length; i++) {
        expect(orbs[i - 1].z - orbs[i].z).toBeCloseTo(SPAWN.orbTrailSpacing, 6);
      }
      const safeX = laneX(plan.safeLane);
      for (const orb of orbs) expect(orb.x).toBeCloseTo(safeX, 9);

      const rings = plan.spawns.filter((s) => s.type === 'ring');
      expect(rings.length).toBe(1);
      const midOffset =
        ((plan.zStart - orbs[0].z) + (plan.zStart - orbs[orbs.length - 1].z)) / 2;
      expect(plan.zStart - rings[0].z).toBeCloseTo(midOffset, 6);
    }
  });

  it('orbArc uses a wavy vertical arc with the same count and spacing', () => {
    const plan = planWith('orbArc', 0.5, 2, { rng: createSeededRng(2) });
    const orbs = plan.spawns
      .filter((s) => s.type === 'orb')
      .sort((a, b) => b.z - a.z);
    expect(orbs.length).toBe(SPAWN.orbTrailLength);
    for (let i = 1; i < orbs.length; i++) {
      expect(orbs[i - 1].z - orbs[i].z).toBeCloseTo(SPAWN.orbTrailSpacing, 6);
    }
    const ys = orbs.map((o) => o.y);
    expect(Math.max(...ys)).toBeGreaterThan(ys[0] + 0.5);
  });

  it('ringRun aligns rings with the middle of each orb trail', () => {
    const plan = planWith('ringRun', 0.5, 4, { rng: createSeededRng(4) });
    const orbs = plan.spawns
      .filter((s) => s.type === 'orb')
      .sort((a, b) => b.z - a.z);
    const rings = plan.spawns
      .filter((s) => s.type === 'ring')
      .sort((a, b) => b.z - a.z);
    expect(orbs.length).toBe(SPAWN.orbTrailLength * 2);
    expect(rings.length).toBe(2);

    for (let trail = 0; trail < 2; trail++) {
      const group = orbs.slice(trail * SPAWN.orbTrailLength, (trail + 1) * SPAWN.orbTrailLength);
      for (let i = 1; i < group.length; i++) {
        expect(group[i - 1].z - group[i].z).toBeCloseTo(SPAWN.orbTrailSpacing, 6);
      }
      expect(group.every((o) => o.x === group[0].x)).toBe(true);
      const midZ = (group[0].z + group[group.length - 1].z) / 2;
      expect(rings[trail].z).toBeCloseTo(midZ, 6);
      expect(rings[trail].x).toBeCloseTo(group[0].x, 9);
    }
  });

  it('gateWeave puts orb trails through the wind ring holes', () => {
    const one = planWith('gateWeave', 0.3, 6, { rng: createSeededRng(6) });
    const ringsOne = one.spawns.filter((s) => s.type === 'windRing');
    const orbsOne = one.spawns
      .filter((s) => s.type === 'orb')
      .sort((a, b) => b.z - a.z);
    expect(ringsOne.length).toBe(1);
    expect(orbsOne.length).toBe(SPAWN.orbTrailLength * 2);
    const firstTrail = orbsOne.slice(0, SPAWN.orbTrailLength);
    const midOne = (firstTrail[0].z + firstTrail[firstTrail.length - 1].z) / 2;
    expect(ringsOne[0].z).toBeCloseTo(midOne, 6);
    expect(ringsOne[0].x).toBeCloseTo(firstTrail[0].x, 9);

    const two = planWith('gateWeave', 0.6, 6, { rng: createSeededRng(6) });
    const ringsTwo = two.spawns
      .filter((s) => s.type === 'windRing')
      .sort((a, b) => b.z - a.z);
    const orbsTwo = two.spawns
      .filter((s) => s.type === 'orb')
      .sort((a, b) => b.z - a.z);
    expect(ringsTwo.length).toBe(2);
    expect(orbsTwo.length).toBe(SPAWN.orbTrailLength * 2);
    for (let trail = 0; trail < 2; trail++) {
      const group = orbsTwo.slice(trail * SPAWN.orbTrailLength, (trail + 1) * SPAWN.orbTrailLength);
      const midZ = (group[0].z + group[group.length - 1].z) / 2;
      expect(ringsTwo[trail].z).toBeCloseTo(midZ, 6);
      expect(ringsTwo[trail].x).toBeCloseTo(group[0].x, 9);
    }
  });
});

// ---------------------------------------------------------------------------
// Power-up cooldown and drops
// ---------------------------------------------------------------------------

describe('power-up drops', () => {
  it('honours POWERUPS.spawnCooldown and the single-active rule', () => {
    const fake = createFakeDeps();
    const state = createSpawnerState();
    const rng = () => 0;
    const build = (time: number) =>
      planChunk(
        makeArgs(fake.deps, {
          pattern: 'easyLine',
          difficulty: 0.5,
          distance: 500,
          time,
          state,
          rng,
        }),
      );
    const powerUpCount = (plan: ChunkPlan) =>
      plan.spawns.filter((s) => s.category === 'powerup').length;

    expect(powerUpCount(build(0))).toBe(1);
    expect(powerUpCount(build(1))).toBe(0);
    expect(powerUpCount(build(POWERUPS.spawnCooldown - 0.01))).toBe(0);
    expect(powerUpCount(build(POWERUPS.spawnCooldown))).toBe(1);

    fake.setPowerUpActive(1);
    expect(powerUpCount(build(POWERUPS.spawnCooldown * 5))).toBe(0);

    fake.setPowerUpActive(0);
    expect(powerUpCount(build(POWERUPS.spawnCooldown * 5))).toBe(1);
  });

  it('never requests more than one power-up per chunk', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const fake = createFakeDeps();
      const plan = planChunk(
        makeArgs(fake.deps, {
          difficulty: 1,
          distance: 1000,
          time: 500,
          state: createSpawnerState(),
          rng: createSeededRng(seed),
        }),
      );
      expect(plan.spawns.filter((s) => s.category === 'powerup').length).toBeLessThanOrEqual(1);
    }
  });

  it('spawns power-ups at roughly SPAWN.powerUpChance', () => {
    const fake = createFakeDeps();
    const rng = createSeededRng(777);
    const samples = 3000;
    let withPowerUp = 0;
    for (let i = 0; i < samples; i++) {
      const plan = planChunk(
        makeArgs(fake.deps, {
          difficulty: 0.5,
          distance: 800,
          time: 1000 + i * 100,
          state: createSpawnerState(),
          rng,
        }),
      );
      if (plan.spawns.some((s) => s.category === 'powerup')) withPowerUp += 1;
    }
    const ratio = withPowerUp / samples;
    expect(ratio).toBeGreaterThan(SPAWN.powerUpChance - 0.025);
    expect(ratio).toBeLessThan(SPAWN.powerUpChance + 0.025);
  });
});

// ---------------------------------------------------------------------------
// Chunk cadence and recycling
// ---------------------------------------------------------------------------

describe('chunk cadence', () => {
  it('builds exactly one chunk per chunkLength of travel with variable dt and speed', () => {
    const fake = createFakeDeps();
    const log: ChunkLogEntry[] = [];
    const system = new ChunkSystem(fake.deps, {
      seed: 31415,
      onChunk: (info) => log.push({ ...info }),
    });
    const travel = drive(system, fake, log, 2600);
    const expected = Math.floor(travel / SPAWN.chunkLength) + 1;
    expect(system.totalChunks).toBe(expected);
    expect(log.length).toBe(expected);

    // No gaps or doubles: every chunk is chunkLength long and continues
    // exactly where the previous far edge was at the new spawn time.
    for (let i = 0; i < log.length; i++) {
      expect(log[i].index).toBe(i);
      expect(log[i].zStart - log[i].zEnd).toBeCloseTo(SPAWN.chunkLength, 9);
      if (i > 0) {
        const elapsed = log[i].distance - log[i - 1].distance;
        expect(log[i].zStart).toBeCloseTo(log[i - 1].zEnd + elapsed, 6);
      }
    }
  });

  it('does not skip or double chunks when speed jumps abruptly', () => {
    const fake = createFakeDeps();
    const log: ChunkLogEntry[] = [];
    const system = new ChunkSystem(fake.deps, {
      seed: 2718,
      onChunk: (info) => log.push({ ...info }),
    });
    const speeds = [46, 46 * 1.55, 46 * 0.55, 96, 96 * 1.55, 20, 130];
    const dts = [0.05, 0.016, 0.033, 0.02, 0.001, 0.05];
    let travel = 0;
    for (let i = 0; i < 1500; i++) {
      const dt = dts[i % dts.length];
      const speed = speeds[i % speeds.length];
      travel += speed * dt;
      system.update(dt, speed, travel);
    }
    expect(system.totalChunks).toBe(Math.floor(travel / SPAWN.chunkLength) + 1);
  });

  it('ignores zero travel and invalid frame deltas', () => {
    const fake = createFakeDeps();
    const system = new ChunkSystem(fake.deps, { seed: 5 });
    system.update(1 / 60, 50, 0.8);
    const before = system.totalChunks;
    expect(before).toBe(1);
    for (let i = 0; i < 30; i++) system.update(1 / 60, 0, 100);
    system.update(0, 90, 200);
    system.update(Number.NaN, 90, 200);
    system.update(-1, 90, 200);
    system.update(1 / 60, Number.NaN, 200);
    expect(system.totalChunks).toBe(before);
  });

  it('planChunk matches the spawns buildChunk requests', () => {
    const fake = createFakeDeps();
    const planState = createSpawnerState();
    const plan = planChunk(
      makeArgs(fake.deps, {
        difficulty: 0.7,
        distance: 1500,
        time: 42,
        state: planState,
        rng: createSeededRng(808),
      }),
    );

    const buildFake = createFakeDeps();
    const summary = { pattern: 'easyLine' as PatternId, safeLane: 0 };
    buildChunk(
      makeArgs(buildFake.deps, {
        difficulty: 0.7,
        distance: 1500,
        time: 42,
        state: createSpawnerState(),
        rng: createSeededRng(808),
        out: summary,
      }),
    );

    expect(summary.pattern).toBe(plan.pattern);
    expect(summary.safeLane).toBe(plan.safeLane);
    expect(buildFake.spawns.length).toBe(plan.spawns.length);
    for (let i = 0; i < plan.spawns.length; i++) {
      expect(buildFake.spawns[i]).toEqual({
        category: plan.spawns[i].category,
        type: plan.spawns[i].type,
        x: plan.spawns[i].x,
        y: plan.spawns[i].y,
        z: plan.spawns[i].z,
      });
    }
  });
});

describe('chunk recycle window', () => {
  it('keeps a fixed live window and retires chunks after the recycle point', () => {
    const fake = createFakeDeps();
    const log: ChunkLogEntry[] = [];
    const system = new ChunkSystem(fake.deps, {
      seed: 606,
      onChunk: (info) => log.push({ ...info }),
    });

    let travel = 0;
    const dt = 1 / 60;
    let maxActive = 0;
    for (let frame = 0; frame < 9000; frame++) {
      const speed = 120 + Math.sin(frame * 0.01) * 30;
      travel += speed * dt;
      system.update(dt, speed, travel);

      maxActive = Math.max(maxActive, system.activeChunks);
      expect(system.activeChunks).toBeLessThanOrEqual(MAX_LIVE_CHUNKS);
      expect(system.activeChunks + system.recycledChunks).toBe(system.totalChunks);

      if (frame % 30 === 0) {
        let expectedLive = 0;
        for (const c of log) {
          const farEdgeZ = c.zEnd + (travel - c.distance);
          if (farEdgeZ <= FLIGHT.recycleZ) expectedLive += 1;
        }
        expect(system.activeChunks).toBe(expectedLive);
        expect(system.recycledChunks).toBe(system.totalChunks - expectedLive);
      }
    }

    expect(travel).toBeGreaterThan(12000);
    expect(system.totalChunks).toBeGreaterThan(260);
    expect(maxActive).toBeLessThanOrEqual(7);
    expect(system.activeChunks).toBeGreaterThanOrEqual(6);
    expect(system.activeChunks).toBeLessThanOrEqual(7);
    expect(system.recycledChunks).toBeGreaterThan(250);
    expect(system.recycledChunks).toBe(system.totalChunks - system.activeChunks);
  });

  it('bounds the live window when a stream runs with a boost for a long time', () => {
    const fake = createFakeDeps();
    const system = new ChunkSystem(fake.deps, { seed: 77 });
    let travel = 0;
    for (let frame = 0; frame < 4000; frame++) {
      const speed = (SPEED.max + 30) * SPEED.boostMultiplier;
      const dt = 0.02;
      travel += speed * dt;
      system.update(dt, speed, travel);
      expect(system.activeChunks).toBeLessThanOrEqual(MAX_LIVE_CHUNKS);
    }
    expect(system.totalChunks).toBe(Math.floor(travel / SPAWN.chunkLength) + 1);
    expect(system.recycledChunks).toBe(system.totalChunks - system.activeChunks);
    expect(system.activeChunks).toBeLessThanOrEqual(7);
  });
});

// ---------------------------------------------------------------------------
// Difficulty ramp and pattern weights
// ---------------------------------------------------------------------------

describe('difficulty ramp bounds', () => {
  it('difficultyForDistance is clamped and monotonic', () => {
    expect(difficultyForDistance(0)).toBe(0);
    expect(difficultyForDistance(-100)).toBe(0);
    expect(difficultyForDistance(Number.NaN)).toBe(0);
    expect(difficultyForDistance(SPAWN.difficultyDistance / 2)).toBeCloseTo(0.5, 9);
    expect(difficultyForDistance(SPAWN.difficultyDistance)).toBe(1);
    expect(difficultyForDistance(SPAWN.difficultyDistance * 100)).toBe(1);

    let prev = 0;
    for (let d = 0; d <= SPAWN.difficultyDistance * 1.2; d += SPAWN.difficultyDistance / 40) {
      const value = difficultyForDistance(d);
      expect(value).toBeGreaterThanOrEqual(prev);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
      prev = value;
    }
  });

  it('weights stay finite, bounded and normalized at every difficulty', () => {
    for (let step = 0; step <= 20; step++) {
      const d = step / 20;
      let sum = 0;
      let probSum = 0;
      for (const id of PATTERN_IDS) {
        const w = patternWeight(id, d);
        expect(Number.isFinite(w)).toBe(true);
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(5);
        const p = patternProbability(id, d);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1);
        sum += w;
        probSum += p;
      }
      expect(weightSum(d)).toBeCloseTo(sum, 9);
      expect(weightSum(d)).toBeGreaterThan(0);
      expect(probSum).toBeCloseTo(1, 9);
      expect(patternProbability('breather', d)).toBeCloseTo(SPAWN.breatherChance, 9);
    }
  });

  it('locks hard patterns at zero difficulty and unlocks them at max', () => {
    const hard: PatternId[] = ['pillarSlalom', 'gateWeave', 'stormCorridor', 'mixer'];
    for (const id of hard) {
      expect(patternWeight(id, 0)).toBe(0);
      expect(patternWeight(id, 1)).toBeGreaterThan(0);
    }
    expect(patternWeight('easyLine', 0)).toBeGreaterThan(patternWeight('easyLine', 1));

    // Total hazard weight only grows with difficulty.
    let prev = 0;
    for (let step = 0; step <= 40; step++) {
      const d = step / 40;
      let hazard = 0;
      for (const id of PATTERN_IDS) {
        if (!PATTERNS[id].calm) hazard += patternWeight(id, d);
      }
      expect(hazard).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = hazard;
    }
  });

  it('pattern op density only grows with difficulty', () => {
    const steps = [0, 0.25, 0.5, 0.75, 1];
    for (const id of PATTERN_IDS) {
      let prev = 0;
      for (const d of steps) {
        const active = PATTERNS[id].ops.filter(
          (op) =>
            (op.minDifficulty === undefined || d >= op.minDifficulty) &&
            (op.maxDifficulty === undefined || d <= op.maxDifficulty),
        );
        expect(active.length).toBeGreaterThanOrEqual(prev);
        prev = active.length;

        for (const op of active) {
          expect(op.offset).toBeGreaterThanOrEqual(0);
          expect(op.offset).toBeLessThanOrEqual(SPAWN.chunkLength);
          if (op.kind === 'pillar' || op.kind === 'windRing' || op.kind === 'stormCloud') {
            expect(op.lane).not.toBe(0);
            expect(Math.abs(op.lane)).toBeGreaterThanOrEqual(1);
          }
        }
      }
    }
  });

  it('choosePattern respects minDifficulty and reaches every pattern at max difficulty', () => {
    const seenAtZero = new Set<PatternId>();
    const rng0 = createSeededRng(31);
    for (let i = 0; i < 700; i++) {
      const state = createSpawnerState();
      seenAtZero.add(choosePattern(2000, 0, rng0, state));
    }
    for (const hard of ['pillarSlalom', 'gateWeave', 'stormCorridor', 'mixer'] as PatternId[]) {
      expect(seenAtZero.has(hard)).toBe(false);
    }

    const seenAtOne = new Set<PatternId>();
    const rng1 = createSeededRng(31);
    for (let i = 0; i < 900; i++) {
      const state = createSpawnerState();
      seenAtOne.add(choosePattern(2000, 1, rng1, state));
    }
    for (const id of PATTERN_IDS) expect(seenAtOne.has(id)).toBe(true);
  });
});

describe('pattern weight table', () => {
  it('defines all eight named patterns', () => {
    const required: PatternId[] = [
      'breather',
      'easyLine',
      'orbArc',
      'ringRun',
      'pillarSlalom',
      'gateWeave',
      'stormCorridor',
      'mixer',
    ];
    expect(PATTERN_IDS).toEqual(required);
    for (const id of required) {
      expect(PATTERN_WEIGHTS[id]).toBeDefined();
      expect(PATTERNS[id].id).toBe(id);
      expect(PATTERNS[id].ops.length).toBeGreaterThan(0);
    }
  });

  it('normalized weights sum to 1 and every pattern has positive weight at max difficulty', () => {
    for (const d of [0, 0.5, 1]) {
      let probSum = 0;
      for (const id of PATTERN_IDS) {
        const p = patternProbability(id, d);
        probSum += p;
      }
      expect(probSum).toBeCloseTo(1, 9);
    }
    for (const id of PATTERN_IDS) {
      expect(patternWeight(id, 1)).toBeGreaterThan(0);
    }
  });

  it('has consistent weights outside the clamp range', () => {
    expect(weightSum(-1)).toBeCloseTo(weightSum(0), 9);
    expect(weightSum(2)).toBeCloseTo(weightSum(1), 9);
    expect(patternWeight('mixer', -5)).toBe(patternWeight('mixer', 0));
    expect(patternWeight('mixer', 5)).toBeCloseTo(patternWeight('mixer', 1), 9);
  });
});
