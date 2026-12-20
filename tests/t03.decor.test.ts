import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { QUALITY_PRESETS, SKY, SKY_THEMES } from '../src/config';
import {
  ISLAND_HIGH_MIN_Y,
  ISLAND_LOW_MAX_Y,
  ISLAND_MIN_SIDE_X,
  ISLAND_RECYCLE_Z,
  ISLAND_SPAWN_JITTER,
  ISLAND_SPAWN_Z,
  Islands,
  activeCountFor,
  computeIslandPlacement,
  createRng,
  isIslandOutsideCorridor,
  respawnIslandZ,
} from '../src/world/islands';
import {
  CLOUD_LAYERS,
  Clouds,
  createCloudRng,
  layerActiveCount,
  sampleCloudPalette,
  wrapAround,
  wrapCloudZ,
} from '../src/world/clouds';

describe('seeded random determinism', () => {
  it('same seed gives the same sequence', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('different seeds give different sequences', () => {
    const a = createRng(1);
    const b = createRng(2);
    const seqA = Array.from({ length: 8 }, () => a());
    const seqB = Array.from({ length: 8 }, () => b());
    expect(seqA).not.toEqual(seqB);
  });

  it('cloud rng is deterministic too', () => {
    const a = createCloudRng(777);
    const b = createCloudRng(777);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

describe('island placement math', () => {
  it('always keeps decor outside the flight corridor', () => {
    const rng = createRng(42);
    for (let i = 0; i < 500; i++) {
      const p = computeIslandPlacement(rng(), rng(), rng(), rng());
      const safe =
        Math.abs(p.x) >= ISLAND_MIN_SIDE_X ||
        p.y <= ISLAND_LOW_MAX_Y ||
        p.y >= ISLAND_HIGH_MIN_Y;
      expect(safe).toBe(true);
      expect(isIslandOutsideCorridor(p.x, p.y)).toBe(true);
    }
  });

  it('maps modes to side, low and high zones with bounds', () => {
    const side = computeIslandPlacement(0.1, 0.9, 0.5, 0.5);
    expect(side.zone).toBe('side');
    expect(side.x).toBeGreaterThanOrEqual(ISLAND_MIN_SIDE_X);

    const left = computeIslandPlacement(0.1, 0.1, 0, 0);
    expect(left.x).toBeLessThanOrEqual(-ISLAND_MIN_SIDE_X);

    const low = computeIslandPlacement(0.7, 0.5, 0.5, 1);
    expect(low.zone).toBe('low');
    expect(low.y).toBeLessThanOrEqual(ISLAND_LOW_MAX_Y);

    const high = computeIslandPlacement(0.95, 0.5, 0.5, 0);
    expect(high.zone).toBe('high');
    expect(high.y).toBeGreaterThanOrEqual(ISLAND_HIGH_MIN_Y);
  });

  it('is deterministic for the same random draws', () => {
    expect(computeIslandPlacement(0.3, 0.2, 0.6, 0.7)).toEqual(
      computeIslandPlacement(0.3, 0.2, 0.6, 0.7),
    );
  });

  it('respawn z is always ahead of the spawn line within jitter', () => {
    const rng = createRng(9);
    for (let i = 0; i < 100; i++) {
      const z = respawnIslandZ(rng, ISLAND_SPAWN_Z, ISLAND_SPAWN_JITTER);
      expect(z).toBeLessThanOrEqual(ISLAND_SPAWN_Z);
      expect(z).toBeGreaterThanOrEqual(ISLAND_SPAWN_Z - ISLAND_SPAWN_JITTER);
    }
    expect(ISLAND_RECYCLE_Z).toBeGreaterThan(ISLAND_SPAWN_Z);
  });

  it('density maps to active decor instance counts', () => {
    const low = activeCountFor(14, QUALITY_PRESETS.low.decorDensity, 4);
    const medium = activeCountFor(14, QUALITY_PRESETS.medium.decorDensity, 4);
    const high = activeCountFor(14, QUALITY_PRESETS.high.decorDensity, 4);
    expect(low).toBeLessThan(medium);
    expect(medium).toBeLessThan(high);
    expect(high).toBe(14);
    expect(activeCountFor(14, 0, 4)).toBe(4);
    expect(activeCountFor(3, 1, 4)).toBe(3);
  });
});

describe('cloud wrap and layer math', () => {
  it('wraps z inside [minZ, maxZ] when passing the rear', () => {
    const minZ = SKY.clouds.minZ;
    const maxZ = SKY.clouds.maxZ;
    const wrapped = wrapCloudZ(maxZ - 0.5, 1.0, minZ, maxZ);
    expect(wrapped).toBeGreaterThanOrEqual(minZ);
    expect(wrapped).toBeLessThanOrEqual(maxZ);
    expect(wrapped).toBeCloseTo(minZ + 0.5, 6);

    // Moving forward inside the range keeps position + dz.
    expect(wrapCloudZ(-100, 2.5, minZ, maxZ)).toBeCloseTo(-97.5, 6);

    // Backwards wrap just in case.
    const back = wrapCloudZ(minZ + 0.5, -1.0, minZ, maxZ);
    expect(back).toBeLessThanOrEqual(maxZ);
    expect(back).toBeGreaterThanOrEqual(minZ);
    expect(back).toBeCloseTo(maxZ - 0.5, 6);
  });

  it('clouds never enter the corridor: z stays <= maxZ (20 units ahead)', () => {
    const minZ = SKY.clouds.minZ;
    const maxZ = SKY.clouds.maxZ;
    expect(maxZ).toBeLessThanOrEqual(-20);
    const rng = createCloudRng(5);
    let z = minZ + rng() * (maxZ - minZ);
    for (let i = 0; i < 1000; i++) {
      z = wrapCloudZ(z, 5, minZ, maxZ);
      expect(z).toBeGreaterThanOrEqual(minZ);
      expect(z).toBeLessThanOrEqual(maxZ);
    }
  });

  it('wraps x inside the cloud span', () => {
    expect(wrapAround(75, 70)).toBe(75 - 140);
    expect(wrapAround(-75, 70)).toBe(-75 + 140);
    expect(wrapAround(12, 70)).toBe(12);
  });

  it('layer counts sum to the active cloud total', () => {
    for (const level of ['low', 'medium', 'high'] as const) {
      const active = Math.min(SKY.clouds.count, QUALITY_PRESETS[level].cloudCount);
      let sum = 0;
      for (let l = 0; l < CLOUD_LAYERS; l++) sum += layerActiveCount(active, l, CLOUD_LAYERS);
      expect(sum).toBe(active);
    }
    expect(layerActiveCount(0, 0, 3)).toBe(0);
    expect(layerActiveCount(14, 0, 3)).toBe(5);
    expect(layerActiveCount(14, 1, 3)).toBe(5);
    expect(layerActiveCount(14, 2, 3)).toBe(4);
  });

  it('samples cloud palette at the cycle keys and wraps at 1', () => {
    const theme = SKY_THEMES[0];
    const sunset = sampleCloudPalette(theme, 0);
    expect(sunset.lit).toBe(theme.palettes.sunset.cloudLit);
    expect(sunset.shadow).toBe(theme.palettes.sunset.cloudShadow);

    const dusk = sampleCloudPalette(theme, 0.25);
    expect(dusk.lit).toBe(theme.palettes.dusk.cloudLit);

    const night = sampleCloudPalette(theme, 0.5);
    expect(night.lit).toBe(theme.palettes.night.cloudLit);

    const dawn = sampleCloudPalette(theme, 0.75);
    expect(dawn.lit).toBe(theme.palettes.dawn.cloudLit);

    const wrapped = sampleCloudPalette(theme, 1);
    expect(wrapped.lit).toBe(sunset.lit);
    expect(wrapped.light).toBeCloseTo(sunset.light, 6);
    for (const t of [0, 0.1, 0.4, 0.65, 0.9]) {
      const s = sampleCloudPalette(theme, t);
      expect(s.light).toBeGreaterThanOrEqual(0.4);
      expect(s.light).toBeLessThanOrEqual(1);
    }
  });
});

describe('decor modules smoke', () => {
  it('islands and clouds construct, recycle, change quality, reset and dispose', () => {
    const islands = new Islands();
    const clouds = new Clouds();
    expect(islands.object3D.children.length).toBeGreaterThan(0);
    expect(clouds.object3D.children.length).toBe(CLOUD_LAYERS);

    islands.setQuality('low');
    clouds.setQuality('low');
    expect(clouds.activeCloudCount).toBe(QUALITY_PRESETS.low.cloudCount);

    for (let i = 0; i < 120; i++) {
      islands.update(1 / 60, 96);
      clouds.update(1 / 60, 96);
    }
    islands.placeCluster(new THREE.Vector3(20, 4, -60), 123);
    clouds.setTheme(SKY_THEMES[1]);
    islands.reset();
    clouds.reset();

    islands.setQuality('high');
    clouds.setQuality('high');
    expect(clouds.activeCloudCount).toBe(SKY.clouds.count);

    islands.dispose();
    clouds.dispose();
  });
});
