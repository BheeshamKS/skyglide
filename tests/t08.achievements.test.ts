import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS } from '../src/config';
import { EventBus } from '../src/core/events';
import { AchievementSystem } from '../src/systems/achievements';
import { RewardSystem, EMPTY_RUN_INPUT } from '../src/systems/rewards';
import { defaultSave } from '../src/systems/save';

function makeAchievements() {
  const save = defaultSave();
  const events = new EventBus();
  const toasts: { message: string; kind: string }[] = [];
  events.on('toast', (payload) => toasts.push(payload));
  const achievements = new AchievementSystem(save, events);
  return { save, events, toasts, achievements };
}

describe('achievement definitions', () => {
  it('has the 16 catalog definitions with valid ids', () => {
    expect(ACHIEVEMENTS).toHaveLength(16);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(16);
    expect(ACHIEVEMENTS.every((a) => a.title.length > 0 && a.goal > 0)).toBe(true);
  });

  it('starts with every achievement locked', () => {
    const { achievements } = makeAchievements();
    expect(achievements.unlockedCount).toBe(0);
    expect(achievements.list()).toHaveLength(16);
    expect(achievements.list().every((entry) => !entry.unlocked)).toBe(true);
  });
});

describe('achievement unlocks', () => {
  it('unlocks when a lifetime stat reaches the threshold', () => {
    const { save, achievements, toasts } = makeAchievements();
    const now = 1_700_000_000_000;
    save.stats.totalDistance = 999;
    expect(achievements.checkAll(now)).toEqual([]);

    save.stats.totalDistance = 1000;
    const fresh = achievements.checkAll(now);
    expect(fresh.map((a) => a.id)).toEqual(['fly-1000']);
    expect(save.achievements['fly-1000']).toBe(now);
    expect(achievements.unlockedCount).toBe(1);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toEqual({ message: 'Achievement: Sky Wanderer', kind: 'achievement' });
  });

  it('unlocks every achievement that meets its goal in one check', () => {
    const { save, achievements, toasts } = makeAchievements();
    save.stats.runs = 10;
    save.stats.totalDistance = 25000;
    save.stats.totalOrbs = 100;
    save.stats.bestScore = 5000;
    save.stats.maxCombo = 5;
    save.stats.totalShards = 10;
    save.stats.dailyStreakBest = 7;
    save.stats.itemsOwned = 3;
    save.stats.perfectRingStreak = 10;
    save.stats.noHitLongestTime = 180;
    save.stats.powerupsUsed = 25;
    save.stats.totalRings = 100;

    const fresh = achievements.checkAll(1234);
    const ids = fresh.map((a) => a.id);
    for (const expected of [
      'first-flight',
      'fly-1000',
      'fly-10000',
      'fly-25000',
      'orbs-100',
      'rings-100',
      'perfect-streak-10',
      'combo-max',
      'no-hit-3min',
      'shards-10',
      'score-5000',
      'runs-10',
      'powerups-25',
      'daily-7',
      'styles-3',
    ]) {
      expect(ids).toContain(expected);
    }
    expect(achievements.unlockedCount).toBe(fresh.length);
    expect(toasts).toHaveLength(fresh.length);
    expect(toasts.every((t) => t.kind === 'achievement')).toBe(true);
  });

  it('never unlocks the same achievement twice and keeps the first timestamp', () => {
    const { save, achievements, toasts } = makeAchievements();
    save.stats.runs = 1;
    const first = achievements.checkAll(1000);
    expect(first.map((a) => a.id)).toEqual(['first-flight']);
    expect(save.achievements['first-flight']).toBe(1000);

    save.stats.runs = 5;
    const second = achievements.checkAll(2000);
    expect(second).toEqual([]);
    expect(save.achievements['first-flight']).toBe(1000);
    expect(achievements.unlockedCount).toBe(1);
    expect(toasts).toHaveLength(1);
  });

  it('falls back to a valid timestamp when given an invalid one', () => {
    const { save, achievements } = makeAchievements();
    save.stats.runs = 1;
    achievements.checkAll(Number.NaN);
    const stamp = save.achievements['first-flight'];
    expect(typeof stamp).toBe('number');
    expect(stamp).toBeGreaterThan(0);
  });

  it('ignores non-finite stats', () => {
    const { save, achievements } = makeAchievements();
    save.stats.totalDistance = Number.NaN;
    save.stats.totalOrbs = Number.POSITIVE_INFINITY;
    expect(achievements.checkAll(1000)).toEqual([]);
    expect(achievements.unlockedCount).toBe(0);
  });

  it('reports clamped progress in list()', () => {
    const { save, achievements } = makeAchievements();
    save.stats.totalDistance = 400;
    const entry = achievements.list().find((e) => e.def.id === 'fly-1000');
    expect(entry).toMatchObject({ current: 400, goal: 1000, unlocked: false });

    save.stats.totalDistance = 50_000;
    const capped = achievements.list().find((e) => e.def.id === 'fly-1000');
    expect(capped?.current).toBe(1000);
  });

  it('checkAll returns unlocked definitions so the caller has the toast text', () => {
    const { save, achievements } = makeAchievements();
    save.stats.runs = 1;
    const fresh = achievements.checkAll(5000);
    expect(fresh[0].title).toBe('First Flight');
    expect(fresh[0].description).toBe('Finish your first run.');
  });
});

describe('achievement triggers from reward flows', () => {
  it('unlocks First Flight on the first finished run only', () => {
    const save = defaultSave();
    const events = new EventBus();
    const rewards = new RewardSystem(save, events);
    const input = { ...EMPTY_RUN_INPUT, score: 100, distance: 100 };

    const first = rewards.finishRun(input);
    expect(first.newAchievements.map((a) => a.id)).toContain('first-flight');
    expect(save.achievements['first-flight']).toBeTypeOf('number');

    const second = rewards.finishRun(input);
    expect(second.newAchievements.map((a) => a.id)).not.toContain('first-flight');
  });

  it('unlocks daily-7 from the daily streak', () => {
    const save = defaultSave();
    const events = new EventBus();
    const rewards = new RewardSystem(save, events);
    for (let i = 0; i < 7; i += 1) {
      expect(rewards.claimDaily(new Date(2026, 6, 1 + i, 12))).not.toBeNull();
    }
    expect(save.stats.dailyStreakBest).toBe(7);
    expect(save.achievements['daily-7']).toBeTypeOf('number');
  });

  it('unlocks Fashion Flyer when buying raises the owned item count', () => {
    const save = defaultSave();
    const events = new EventBus();
    const toasts: { message: string; kind: string }[] = [];
    events.on('toast', (payload) => toasts.push(payload));
    const rewards = new RewardSystem(save, events);
    // The default save already owns 3 items (skin, trail, theme).
    save.stats.itemsOwned = 0;
    save.orbs = 100;
    expect(rewards.buy('skin', 'coral-finch').ok).toBe(true);
    expect(save.stats.itemsOwned).toBe(4);
    expect(save.achievements['styles-3']).toBeTypeOf('number');
    expect(toasts.some((t) => t.kind === 'achievement' && t.message.includes('Fashion Flyer'))).toBe(true);
  });
});
