import { describe, expect, it } from 'vitest';
import { QUALITY_AUTO, QUALITY_PRESETS } from '../src/config';
import {
  FrameTimeWindow,
  QUALITY_LEVELS,
  QualityManager,
  detectInitialQuality,
  pickInitialQuality,
  qualityRank,
  stepQuality,
} from '../src/systems/quality';
import type { QualityLevel } from '../src/types';

const HIGH_DEVICE = { cores: 8, memoryGB: 8 };
const LOW_MEMORY_DEVICE = { cores: 8, memoryGB: 2 };
const LOW_CORES_DEVICE = { cores: 4, memoryGB: 8 };

function makeAuto(device = HIGH_DEVICE): { manager: QualityManager; changes: QualityLevel[] } {
  const changes: QualityLevel[] = [];
  const manager = new QualityManager('auto', (level) => changes.push(level), device);
  return { manager, changes };
}

/** Feed `frames` samples of `ms` and return how many times the level changed. */
function feed(manager: QualityManager, ms: number, frames: number): void {
  for (let i = 0; i < frames; i++) manager.sample(ms);
}

/** Feed samples until the first level change or until `maxFrames` is reached. */
function feedUntilChange(manager: QualityManager, ms: number, maxFrames: number): number {
  const start = manager.level;
  for (let i = 1; i <= maxFrames; i++) {
    manager.sample(ms);
    if (manager.level !== start) return i;
  }
  return -1;
}

describe('quality profiles', () => {
  it('defines low / medium / high presets with sane caps', () => {
    for (const level of QUALITY_LEVELS) {
      const preset = QUALITY_PRESETS[level];
      expect(preset).toBeDefined();
      expect(preset.maxPixelRatio).toBeGreaterThan(0);
      expect(preset.maxPixelRatio).toBeLessThanOrEqual(2);
      expect(preset.particleScale).toBeGreaterThan(0);
      expect(preset.particleScale).toBeLessThanOrEqual(1);
      expect(preset.decorDensity).toBeGreaterThan(0);
      expect(preset.decorDensity).toBeLessThanOrEqual(1);
      expect(preset.cloudCount).toBeGreaterThan(0);
    }
  });

  it('orders presets from cheap to rich', () => {
    const low = QUALITY_PRESETS.low;
    const medium = QUALITY_PRESETS.medium;
    const high = QUALITY_PRESETS.high;
    expect(low.maxPixelRatio).toBeLessThanOrEqual(medium.maxPixelRatio);
    expect(medium.maxPixelRatio).toBeLessThanOrEqual(high.maxPixelRatio);
    expect(low.particleScale).toBeLessThan(medium.particleScale);
    expect(medium.particleScale).toBeLessThan(high.particleScale);
    expect(low.decorDensity).toBeLessThan(medium.decorDensity);
    expect(medium.decorDensity).toBeLessThan(high.decorDensity);
    expect(low.cloudCount).toBeLessThan(medium.cloudCount);
    expect(medium.cloudCount).toBeLessThan(high.cloudCount);
    expect(low.bloom).toBe(false);
    expect(low.antialias).toBe(false);
    expect(medium.bloom).toBe(true);
    expect(high.bloom).toBe(true);
  });

  it('ranks and steps levels with clamping', () => {
    expect(qualityRank('low')).toBe(0);
    expect(qualityRank('medium')).toBe(1);
    expect(qualityRank('high')).toBe(2);
    expect(stepQuality('high', 1)).toBe('high');
    expect(stepQuality('low', -1)).toBe('low');
    expect(stepQuality('high', -1)).toBe('medium');
    expect(stepQuality('medium', -1)).toBe('low');
    expect(stepQuality('low', 1)).toBe('medium');
    expect(stepQuality('medium', 1)).toBe('high');
    expect(stepQuality('medium', 0)).toBe('medium');
  });

  it('caps the pixel ratio per level (max 2, min 1)', () => {
    const changes: QualityLevel[] = [];
    const manager = new QualityManager('low', (level) => changes.push(level), HIGH_DEVICE);
    expect(manager.pixelRatio(3)).toBe(QUALITY_PRESETS.low.maxPixelRatio);
    expect(manager.pixelRatio(3)).toBe(1);
    expect(manager.pixelRatio(0.5)).toBe(1);
    expect(manager.pixelRatio(Number.NaN)).toBe(1);

    manager.setSetting('medium');
    expect(manager.pixelRatio(3)).toBe(QUALITY_PRESETS.medium.maxPixelRatio);
    expect(manager.pixelRatio(1.25)).toBe(1.25);
    expect(manager.pixelRatio(3)).toBeLessThanOrEqual(2);

    manager.setSetting('high');
    expect(manager.pixelRatio(3)).toBe(2);
    expect(manager.pixelRatio(1.75)).toBe(1.75);
    expect(changes).toEqual(['medium', 'high']);
  });

  it('applies explicit settings and never auto-changes them', () => {
    const changes: QualityLevel[] = [];
    const manager = new QualityManager('high', (level) => changes.push(level), HIGH_DEVICE);
    feed(manager, 40, 4000);
    expect(manager.level).toBe('high');
    expect(changes).toEqual([]);

    manager.setSetting('low');
    expect(manager.setting).toBe('low');
    expect(manager.level).toBe('low');
    expect(changes).toEqual(['low']);

    feed(manager, 8, 4000);
    expect(manager.level).toBe('low');
    expect(changes).toEqual(['low']);

    // Setting the same value again is a no-op.
    manager.setSetting('low');
    expect(changes).toEqual(['low']);
  });
});

describe('detectInitialQuality', () => {
  it('picks a level from device hints', () => {
    expect(pickInitialQuality({ cores: 8, memoryGB: 8 })).toBe('high');
    expect(pickInitialQuality({ cores: 8, memoryGB: 2 })).toBe('low');
    expect(pickInitialQuality({ cores: 4, memoryGB: 8 })).toBe('medium');
    expect(pickInitialQuality({ cores: 2, memoryGB: 4 })).toBe('medium');
    expect(pickInitialQuality({})).toBe('high');
    expect(pickInitialQuality(null)).toBe('high');
  });

  it('returns a valid level in a plain Node environment', () => {
    expect(QUALITY_LEVELS).toContain(detectInitialQuality());
  });

  it('uses the device hints for auto startup', () => {
    expect(makeAuto(LOW_MEMORY_DEVICE).manager.level).toBe('low');
    expect(makeAuto(LOW_CORES_DEVICE).manager.level).toBe('medium');
    expect(makeAuto(HIGH_DEVICE).manager.level).toBe('high');
  });
});

describe('FrameTimeWindow (rolling average)', () => {
  it('averages samples and drops the oldest once full', () => {
    const win = new FrameTimeWindow(4);
    expect(win.count).toBe(0);
    expect(win.average).toBe(0);
    expect(win.isFull).toBe(false);

    expect(win.push(10)).toBeCloseTo(10, 6);
    win.push(20);
    win.push(30);
    win.push(40);
    expect(win.isFull).toBe(true);
    expect(win.count).toBe(4);
    expect(win.average).toBeCloseTo(25, 6);

    // Fifth sample evicts the 10 ms sample.
    win.push(50);
    expect(win.count).toBe(4);
    expect(win.average).toBeCloseTo((20 + 30 + 40 + 50) / 4, 6);
  });

  it('ignores invalid samples and clamps huge ones', () => {
    const win = new FrameTimeWindow(2);
    expect(win.push(Number.NaN)).toBe(0);
    win.push(-5);
    win.push(0);
    win.push(Number.POSITIVE_INFINITY);
    expect(win.count).toBe(0);

    win.push(5000);
    expect(win.count).toBe(1);
    expect(win.average).toBe(1000);

    win.clear();
    expect(win.count).toBe(0);
    expect(win.average).toBe(0);
  });

  it('never exceeds its capacity', () => {
    const win = new FrameTimeWindow(QUALITY_AUTO.sampleFrames);
    for (let i = 0; i < QUALITY_AUTO.sampleFrames * 5; i++) win.push(16.7);
    expect(win.count).toBe(QUALITY_AUTO.sampleFrames);
    expect(win.average).toBeCloseTo(16.7, 5);
  });
});

describe('auto quality decisions with hysteresis', () => {
  it('ignores slow frames during warm-up', () => {
    const { manager, changes } = makeAuto();
    // 40 ms frames for the warm-up time only: no window has completed yet.
    const warmupFrames = Math.floor((QUALITY_AUTO.warmupSeconds * 1000) / 40) - 1;
    feed(manager, 40, warmupFrames);
    expect(changes).toEqual([]);
    expect(manager.level).toBe('high');
  });

  it('needs a full window of slow frames before downgrading', () => {
    const { manager, changes } = makeAuto();
    // 62 x 40 ms = 2.48 s, still inside the 2.5 s warm-up: no samples stored.
    const warmupFrames = Math.floor((QUALITY_AUTO.warmupSeconds * 1000) / 40);
    feed(manager, 40, warmupFrames);
    expect(manager.averageFrameMs).toBe(0);
    // Fewer than sampleFrames slow samples: still no change.
    feed(manager, 40, QUALITY_AUTO.sampleFrames - 1);
    expect(changes).toEqual([]);
    // One more completes the window (average 40 ms > 25 ms): downgrade one step.
    manager.sample(40);
    expect(manager.level).toBe('medium');
    expect(changes).toEqual(['medium']);
  });

  it('downgrades one level at a time with a cooldown between changes', () => {
    const { manager, changes } = makeAuto();
    const first = feedUntilChange(manager, 40, 5000);
    expect(first).toBeGreaterThan(0);
    expect(manager.level).toBe('medium');
    expect(changes).toEqual(['medium']);

    // Slow frames for less than the cooldown must not cause a second change.
    const cooldownFrames = Math.floor((QUALITY_AUTO.cooldownSeconds * 1000) / 40) - QUALITY_AUTO.sampleFrames - 2;
    feed(manager, 40, cooldownFrames);
    expect(manager.level).toBe('medium');
    expect(changes).toEqual(['medium']);

    // After the cooldown, sustained slow frames downgrade to low.
    const second = feedUntilChange(manager, 40, 5000);
    expect(second).toBeGreaterThan(0);
    expect(manager.level).toBe('low');
    expect(changes).toEqual(['medium', 'low']);

    // Low is the floor: more slow frames never go below it.
    feed(manager, 40, 4000);
    expect(manager.level).toBe('low');
    expect(changes).toEqual(['medium', 'low']);
  });

  it('does not oscillate on a single noisy window', () => {
    const { manager, changes } = makeAuto();
    const slowFrames = Math.ceil((QUALITY_AUTO.warmupSeconds * 1000) / 40);
    feed(manager, 40, slowFrames);
    // Exactly enough to downgrade once.
    feed(manager, 40, QUALITY_AUTO.sampleFrames);
    expect(manager.level).toBe('medium');
    // A single fast window during the cooldown does not upgrade back.
    feed(manager, 10, QUALITY_AUTO.sampleFrames);
    expect(manager.level).toBe('medium');
    expect(changes).toEqual(['medium']);
  });

  it('upgrades only after enough consecutive good windows', () => {
    const { manager, changes } = makeAuto(LOW_MEMORY_DEVICE);
    expect(manager.level).toBe('low');

    const first = feedUntilChange(manager, 8, 100000);
    expect(first).toBeGreaterThan(0);
    expect(manager.level).toBe('medium');
    expect(changes).toEqual(['medium']);

    // Cooldown blocks a second upgrade right away.
    feed(manager, 8, 1000); // 8 s < 10 s cooldown
    expect(manager.level).toBe('medium');

    const second = feedUntilChange(manager, 8, 100000);
    expect(second).toBeGreaterThan(0);
    expect(manager.level).toBe('high');
    expect(changes).toEqual(['medium', 'high']);

    // High is the ceiling.
    feed(manager, 8, 20000);
    expect(manager.level).toBe('high');
    expect(changes).toEqual(['medium', 'high']);
  });

  it('resets the good-window streak when one window is in the dead zone', () => {
    const { manager, changes } = makeAuto(LOW_MEMORY_DEVICE);
    const warmupFrames = Math.ceil((QUALITY_AUTO.warmupSeconds * 1000) / 8);
    feed(manager, 8, warmupFrames);

    // Three good windows (below upgradeFrameMs).
    const goodWindow = (): void => feed(manager, 8, QUALITY_AUTO.sampleFrames);
    for (let w = 0; w < QUALITY_AUTO.upgradeWindows - 1; w++) goodWindow();
    expect(manager.level).toBe('low');

    // One dead-zone window (between upgradeFrameMs and downgradeFrameMs).
    feed(manager, 18, QUALITY_AUTO.sampleFrames);
    expect(manager.level).toBe('low');

    // Three more good windows are not enough: the streak restarted.
    for (let w = 0; w < QUALITY_AUTO.upgradeWindows - 1; w++) goodWindow();
    expect(manager.level).toBe('low');
    expect(changes).toEqual([]);

    // The fourth consecutive good window upgrades exactly once.
    goodWindow();
    expect(manager.level).toBe('medium');
    expect(changes).toEqual(['medium']);
  });

  it('recalibrates when switching from explicit back to auto', () => {
    const changes: QualityLevel[] = [];
    const manager = new QualityManager('high', (level) => changes.push(level), LOW_CORES_DEVICE);
    expect(manager.level).toBe('high');

    manager.setSetting('auto');
    expect(manager.level).toBe('medium');
    expect(changes).toEqual(['medium']);

    // Auto hysteresis starts fresh after the switch: slow frames downgrade.
    const changed = feedUntilChange(manager, 40, 5000);
    expect(changed).toBeGreaterThan(0);
    expect(manager.level).toBe('low');
  });

  it('stops sampling after dispose', () => {
    const { manager, changes } = makeAuto();
    manager.dispose();
    feed(manager, 40, 5000);
    expect(changes).toEqual([]);
    expect(manager.level).toBe('high');
  });
});
