import { describe, expect, it } from 'vitest';
import { DAILY_REWARDS } from '../src/config';
import { EventBus } from '../src/core/events';
import { RewardSystem, dailyDayForStreak, dailyRewardForDay, planDaily } from '../src/systems/rewards';
import { defaultSave, localDateKey } from '../src/systems/save';

function makeSystem() {
  const save = defaultSave();
  const events = new EventBus();
  const toasts: { message: string; kind: string }[] = [];
  events.on('toast', (payload) => toasts.push(payload));
  const rewards = new RewardSystem(save, events);
  return { save, events, toasts, rewards };
}

function day(year: number, month: number, date: number): Date {
  return new Date(year, month - 1, date, 12, 0, 0, 0);
}

describe('daily streak claim', () => {
  it('pays day 1 on the first claim and records the local date', () => {
    const { save, rewards, toasts } = makeSystem();
    const today = day(2026, 3, 10);
    const claim = rewards.claimDaily(today);
    expect(claim).toEqual({ streak: 1, day: 1, orbs: DAILY_REWARDS[0].orbs });
    expect(save.daily).toEqual({ lastClaimDate: '2026-03-10', streak: 1 });
    expect(save.orbs).toBe(20);
    expect(save.stats.dailyStreakBest).toBe(1);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].kind).toBe('daily');
    expect(toasts[0].message).toContain('20');
  });

  it('returns null on a second claim on the same day and pays nothing', () => {
    const { save, rewards, toasts } = makeSystem();
    const today = day(2026, 3, 10);
    rewards.claimDaily(today);
    const orbsAfterFirst = save.orbs;
    const toastsAfterFirst = toasts.length;

    expect(rewards.claimDaily(today)).toBeNull();
    expect(rewards.claimDaily(new Date(2026, 2, 10, 23, 59, 0))).toBeNull();
    expect(save.orbs).toBe(orbsAfterFirst);
    expect(save.daily.streak).toBe(1);
    expect(toasts).toHaveLength(toastsAfterFirst);
  });

  it('increments the streak on consecutive days across a month boundary', () => {
    const { save, rewards } = makeSystem();
    expect(rewards.claimDaily(day(2026, 1, 31))).toEqual({ streak: 1, day: 1, orbs: 20 });
    expect(rewards.claimDaily(day(2026, 2, 1))).toEqual({ streak: 2, day: 2, orbs: 30 });
    expect(rewards.claimDaily(day(2026, 2, 2))).toEqual({ streak: 3, day: 3, orbs: 40 });
    expect(save.daily).toEqual({ lastClaimDate: '2026-02-02', streak: 3 });
    expect(save.orbs).toBe(20 + 30 + 40);
    expect(save.stats.dailyStreakBest).toBe(3);
  });

  it('increments across a year boundary and leap day', () => {
    const { rewards } = makeSystem();
    expect(rewards.claimDaily(day(2026, 12, 31))?.streak).toBe(1);
    expect(rewards.claimDaily(day(2027, 1, 1))?.streak).toBe(2);
    expect(rewards.claimDaily(day(2028, 2, 28))?.streak).toBe(1);
    expect(rewards.claimDaily(day(2028, 2, 29))?.streak).toBe(2);
    expect(rewards.claimDaily(day(2028, 3, 1))?.streak).toBe(3);
  });

  it('breaks the streak and resets to day 1 after a missed day', () => {
    const { save, rewards } = makeSystem();
    rewards.claimDaily(day(2026, 4, 1));
    rewards.claimDaily(day(2026, 4, 2));
    rewards.claimDaily(day(2026, 4, 3));
    expect(save.daily.streak).toBe(3);
    expect(save.stats.dailyStreakBest).toBe(3);

    // Skip April 4.
    const afterGap = rewards.claimDaily(day(2026, 4, 5));
    expect(afterGap).toEqual({ streak: 1, day: 1, orbs: 20 });
    expect(save.daily).toEqual({ lastClaimDate: '2026-04-05', streak: 1 });
    // Best streak is kept.
    expect(save.stats.dailyStreakBest).toBe(3);
  });

  it('wraps the reward day every 7 days while the streak keeps counting', () => {
    const { save, rewards } = makeSystem();
    const expectedOrbs = [20, 30, 40, 60, 80, 100, 200, 20, 30];
    for (let i = 0; i < expectedOrbs.length; i += 1) {
      const claim = rewards.claimDaily(day(2026, 5, 1 + i));
      expect(claim).not.toBeNull();
      expect(claim?.streak).toBe(i + 1);
      expect(claim?.day).toBe((i % 7) + 1);
      expect(claim?.orbs).toBe(expectedOrbs[i]);
    }
    expect(save.orbs).toBe(expectedOrbs.reduce((sum, value) => sum + value, 0));
    expect(save.stats.dailyStreakBest).toBe(9);
    expect(save.daily.streak).toBe(9);
  });

  it('unlocks the 7-day streak achievement once', () => {
    const { save, rewards, toasts } = makeSystem();
    for (let i = 0; i < 7; i += 1) rewards.claimDaily(day(2026, 6, 1 + i));
    expect(save.achievements['daily-7']).toBeTypeOf('number');
    const achievementToasts = toasts.filter((t) => t.kind === 'achievement');
    expect(achievementToasts.filter((t) => t.message.includes('Week of Skies'))).toHaveLength(1);
    rewards.claimDaily(day(2026, 6, 8));
    expect(toasts.filter((t) => t.kind === 'achievement')).toHaveLength(achievementToasts.length);
  });

  it('returns null for an invalid date and does not mutate the save', () => {
    const { save, rewards } = makeSystem();
    expect(rewards.claimDaily(new Date(Number.NaN))).toBeNull();
    expect(save.daily).toEqual({ lastClaimDate: null, streak: 0 });
    expect(save.orbs).toBe(0);
  });
});

describe('dailyPreview and pure helpers', () => {
  it('shows day 1 available before any claim', () => {
    const { rewards } = makeSystem();
    expect(rewards.dailyPreview(day(2026, 7, 1))).toEqual({ day: 1, streak: 1, available: true, orbs: 20 });
  });

  it('shows today as unavailable after claiming and the next day as available', () => {
    const { rewards } = makeSystem();
    rewards.claimDaily(day(2026, 7, 1));
    expect(rewards.dailyPreview(day(2026, 7, 1))).toEqual({ day: 1, streak: 1, available: false, orbs: 20 });
    expect(rewards.dailyPreview(day(2026, 7, 2))).toEqual({ day: 2, streak: 2, available: true, orbs: 30 });
    expect(rewards.dailyPreview(day(2026, 7, 9))).toEqual({ day: 1, streak: 1, available: true, orbs: 20 });
  });

  it('previews the wrapped day after 7 consecutive claims', () => {
    const { rewards } = makeSystem();
    for (let i = 0; i < 7; i += 1) rewards.claimDaily(day(2026, 8, 1 + i));
    expect(rewards.dailyPreview(day(2026, 8, 7))).toEqual({ day: 7, streak: 7, available: false, orbs: 200 });
    expect(rewards.dailyPreview(day(2026, 8, 8))).toEqual({ day: 1, streak: 8, available: true, orbs: 20 });
  });

  it('previews a reset after a missed day', () => {
    const { rewards } = makeSystem();
    rewards.claimDaily(day(2026, 9, 1));
    rewards.claimDaily(day(2026, 9, 2));
    expect(rewards.dailyPreview(day(2026, 9, 4))).toEqual({ day: 1, streak: 1, available: true, orbs: 20 });
  });

  it('computes day and reward from a streak directly', () => {
    expect(dailyDayForStreak(1)).toBe(1);
    expect(dailyDayForStreak(7)).toBe(7);
    expect(dailyDayForStreak(8)).toBe(1);
    expect(dailyDayForStreak(14)).toBe(7);
    expect(dailyDayForStreak(15)).toBe(1);
    expect(dailyDayForStreak(0)).toBe(1);
    expect(dailyDayForStreak(Number.NaN)).toBe(1);
    expect(dailyRewardForDay(7).orbs).toBe(200);
    expect(dailyRewardForDay(99).day).toBe(1);
  });

  it('planDaily is pure and matches the local date key', () => {
    const today = day(2026, 10, 5);
    const state = { lastClaimDate: '2026-10-04', streak: 4 };
    const plan = planDaily(state, today);
    expect(plan).toEqual({ available: true, day: 5, streak: 5, orbs: 80, nextStreak: 5 });
    // The input state is untouched.
    expect(state).toEqual({ lastClaimDate: '2026-10-04', streak: 4 });
    expect(localDateKey(today)).toBe('2026-10-05');
  });
});
