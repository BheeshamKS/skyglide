import { describe, expect, it } from 'vitest';
import { COMBO, SCORING } from '../src/config';
import { ComboMeter, ScoreKeeper } from '../src/systems/score';

describe('ScoreKeeper', () => {
  it('starts at zero', () => {
    const keeper = new ScoreKeeper();
    expect(keeper.score).toBe(0);
    expect(keeper.distance).toBe(0);
  });

  it('adds distance points and floors the total', () => {
    const keeper = new ScoreKeeper();
    keeper.addDistance(12.75);
    expect(keeper.score).toBe(Math.floor(12.75 * SCORING.distancePointsPerMeter));
  });

  it('ignores negative and non-finite distance', () => {
    const keeper = new ScoreKeeper();
    keeper.addDistance(-50);
    keeper.addDistance(Number.NaN);
    keeper.addDistance(Number.POSITIVE_INFINITY);
    expect(keeper.distance).toBe(0);
  });

  it('collects pickups multiplied by combo', () => {
    const keeper = new ScoreKeeper();
    expect(keeper.collect('orb', 1)).toBe(SCORING.orbPoints);
    expect(keeper.collect('ring', 3)).toBe(SCORING.ringPoints * 3);
    expect(keeper.collect('shard', 5)).toBe(SCORING.shardPoints * 5);
    expect(keeper.points).toBe(SCORING.orbPoints + SCORING.ringPoints * 3 + SCORING.shardPoints * 5);
  });

  it('treats multipliers below 1 as 1', () => {
    const keeper = new ScoreKeeper();
    expect(keeper.collect('orb', 0.2)).toBe(SCORING.orbPoints);
  });

  it('score = distance points + pickup points', () => {
    const keeper = new ScoreKeeper();
    keeper.addDistance(100);
    keeper.collect('orb', 2);
    expect(keeper.score).toBe(Math.floor(100 * SCORING.distancePointsPerMeter + SCORING.orbPoints * 2));
  });

  it('resets both distance and points', () => {
    const keeper = new ScoreKeeper();
    keeper.addDistance(100);
    keeper.collect('orb', 1);
    keeper.reset();
    expect(keeper.distance).toBe(0);
    expect(keeper.points).toBe(0);
    expect(keeper.score).toBe(0);
  });
});

describe('ComboMeter', () => {
  it('starts at x1 with no progress', () => {
    const combo = new ComboMeter();
    expect(combo.multiplier).toBe(1);
    expect(combo.progress).toBe(0);
    expect(combo.streak).toBe(0);
  });

  it('raises the multiplier after enough orb pickups', () => {
    const combo = new ComboMeter();
    const needed = Math.ceil(1 / COMBO.orbStep);
    for (let i = 0; i < needed - 1; i++) combo.onPickup('orb');
    expect(combo.multiplier).toBe(1);
    combo.onPickup('orb');
    expect(combo.multiplier).toBe(2);
    expect(combo.progress).toBeCloseTo(needed * COMBO.orbStep - 1, 5);
    expect(combo.streak).toBe(needed);
  });

  it('rings fill faster than orbs', () => {
    const a = new ComboMeter();
    const b = new ComboMeter();
    a.onPickup('ring');
    b.onPickup('orb');
    expect(a.progress).toBeGreaterThan(b.progress);
  });

  it('caps at the maximum multiplier and clamps progress to 1', () => {
    const combo = new ComboMeter();
    for (let i = 0; i < 200; i++) combo.onPickup('ring');
    expect(combo.multiplier).toBe(COMBO.maxMultiplier);
    expect(combo.progress).toBe(1);
    expect(combo.bestMultiplier).toBe(COMBO.maxMultiplier);
    expect(combo.bestStreak).toBe(200);
  });

  it('decays by one level on hit and clears progress and streak', () => {
    const combo = new ComboMeter();
    for (let i = 0; i < Math.ceil(1 / COMBO.orbStep) * 3; i++) combo.onPickup('orb');
    expect(combo.multiplier).toBeGreaterThanOrEqual(3);
    const before = combo.multiplier;
    combo.onHit();
    expect(combo.multiplier).toBe(Math.max(1, before - COMBO.hitDecay));
    expect(combo.progress).toBe(0);
    expect(combo.streak).toBe(0);
    expect(combo.bestMultiplier).toBe(before);
  });

  it('never drops below x1 on hit', () => {
    const combo = new ComboMeter();
    combo.onHit();
    combo.onHit();
    expect(combo.multiplier).toBe(1);
    expect(combo.progress).toBe(0);
  });

  it('reset clears everything including bests', () => {
    const combo = new ComboMeter();
    for (let i = 0; i < 40; i++) combo.onPickup('ring');
    combo.reset();
    expect(combo.multiplier).toBe(1);
    expect(combo.progress).toBe(0);
    expect(combo.streak).toBe(0);
    expect(combo.bestStreak).toBe(0);
    expect(combo.bestMultiplier).toBe(1);
  });
});
