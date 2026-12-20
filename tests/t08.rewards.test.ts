import { describe, expect, it } from 'vitest';
import { REWARDS, SCORING, SKINS, TRAILS, SKY_THEMES, getSkin } from '../src/config';
import { EventBus } from '../src/core/events';
import {
  EMPTY_RUN_INPUT,
  RewardSystem,
  isShopKind,
  sanitizeRunInput,
} from '../src/systems/rewards';
import { defaultSave, sanitizeSave } from '../src/systems/save';
import type { RunEndInput, ShopKind } from '../src/types';

function makeSystem() {
  const save = defaultSave();
  const events = new EventBus();
  const toasts: { message: string; kind: string }[] = [];
  events.on('toast', (payload) => toasts.push(payload));
  const rewards = new RewardSystem(save, events);
  return { save, events, toasts, rewards };
}

function runInput(overrides: Partial<RunEndInput> = {}): RunEndInput {
  return { ...EMPTY_RUN_INPUT, ...overrides };
}

describe('shop buy flow', () => {
  it('buys an item, deducts orbs, adds ownership and auto-equips it', () => {
    const { save, rewards, toasts } = makeSystem();
    save.orbs = 100;
    const result = rewards.buy('skin', 'coral-finch');
    expect(result.ok).toBe(true);
    expect(result.reason).toBeUndefined();
    expect(result.item?.id).toBe('coral-finch');
    expect(save.orbs).toBe(20);
    expect(save.owned.skins).toContain('coral-finch');
    expect(save.equipped.skin).toBe('coral-finch');
    expect(save.stats.itemsOwned).toBe(4);
    // Owning 3+ items unlocks Fashion Flyer through the buy flow.
    expect(toasts).toHaveLength(1);
    expect(toasts[0].kind).toBe('achievement');
  });

  it('supports buying a trail and a sky theme with exact orb balance', () => {
    const { save, rewards } = makeSystem();
    save.orbs = 90;
    const trail = rewards.buy('trail', 'teal-comet');
    expect(trail.ok).toBe(true);
    expect(save.orbs).toBe(0);
    expect(save.equipped.trail).toBe('teal-comet');

    save.orbs = 180;
    const theme = rewards.buy('theme', 'aurora-dream');
    expect(theme.ok).toBe(true);
    expect(save.orbs).toBe(0);
    expect(save.owned.themes).toContain('aurora-dream');
    expect(save.equipped.theme).toBe('aurora-dream');
  });

  it('rejects a second buy of the same item without taking orbs', () => {
    const { save, rewards } = makeSystem();
    save.orbs = 200;
    expect(rewards.buy('skin', 'coral-finch').ok).toBe(true);
    const orbsAfterFirst = save.orbs;
    const second = rewards.buy('skin', 'coral-finch');
    expect(second.ok).toBe(false);
    expect(second.reason).toBe('owned');
    expect(second.item?.id).toBe('coral-finch');
    expect(save.orbs).toBe(orbsAfterFirst);
    expect(save.owned.skins.filter((id) => id === 'coral-finch')).toHaveLength(1);
  });

  it('does not buy when orbs are too low and leaves the save untouched', () => {
    const { save, rewards } = makeSystem();
    save.orbs = 10;
    const result = rewards.buy('skin', 'golden-phoenix');
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('insufficient');
    expect(result.item?.id).toBe('golden-phoenix');
    expect(save.orbs).toBe(10);
    expect(save.owned.skins).not.toContain('golden-phoenix');
    expect(save.equipped.skin).toBe('ivory-crane');
  });

  it('rejects unknown ids and unknown kinds without mutating orbs', () => {
    const { save, rewards } = makeSystem();
    save.orbs = 500;
    const unknown = rewards.buy('skin', 'not-a-skin');
    expect(unknown).toEqual({ ok: false, reason: 'unknown' });
    const badKind = rewards.buy('hat' as ShopKind, 'coral-finch');
    expect(badKind).toEqual({ ok: false, reason: 'unknown' });
    expect(save.orbs).toBe(500);
    expect(save.owned.skins).toEqual(['ivory-crane']);
  });

  it('never leaves negative orbs, even from a corrupt balance', () => {
    const { save, rewards } = makeSystem();
    save.orbs = -50;
    const result = rewards.buy('skin', 'coral-finch');
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('insufficient');
    expect(save.orbs).toBeGreaterThanOrEqual(0);
    expect(save.orbs).toBe(0);

    save.orbs = 80;
    const bought = rewards.buy('skin', 'coral-finch');
    expect(bought.ok).toBe(true);
    expect(save.orbs).toBe(0);
  });

  it('is refund-safe: a rejected buy never loses orbs or grants the item', () => {
    const { save, rewards } = makeSystem();
    save.orbs = 79;
    expect(rewards.buy('skin', 'coral-finch').ok).toBe(false);
    expect(save.orbs).toBe(79);
    expect(save.owned.skins).toEqual(['ivory-crane']);
    // Rejected for unknown id, owned item and insufficient orbs in a row.
    rewards.buy('skin', 'coral-finch');
    rewards.buy('skin', 'bogus');
    rewards.buy('trail', 'starlight');
    expect(save.orbs).toBe(79);
    expect(save.equipped.skin).toBe('ivory-crane');
    expect(save.equipped.trail).toBe('sunset-ribbon');
  });

  it('persists bought and equipped items through sanitizeSave', () => {
    const { save, rewards } = makeSystem();
    save.orbs = 150;
    expect(rewards.buy('skin', 'coral-finch').ok).toBe(true);
    const roundTrip = sanitizeSave(JSON.parse(JSON.stringify(save)));
    expect(roundTrip.orbs).toBe(70);
    expect(roundTrip.owned.skins).toContain('coral-finch');
    expect(roundTrip.equipped.skin).toBe('coral-finch');
    expect(roundTrip.stats.itemsOwned).toBe(4);
  });

  it('validates shop kinds', () => {
    expect(isShopKind('skin')).toBe(true);
    expect(isShopKind('trail')).toBe(true);
    expect(isShopKind('theme')).toBe(true);
    expect(isShopKind('hat')).toBe(false);
    expect(isShopKind(undefined)).toBe(false);
  });
});

describe('shop equip flow', () => {
  it('equips an owned item and keeps all other cosmetics', () => {
    const { save, rewards } = makeSystem();
    save.orbs = 80;
    rewards.buy('skin', 'coral-finch');
    expect(save.equipped.skin).toBe('coral-finch');

    expect(rewards.equip('skin', 'ivory-crane')).toBe(true);
    expect(save.equipped.skin).toBe('ivory-crane');
    expect(save.equipped.trail).toBe('sunset-ribbon');
    expect(save.equipped.theme).toBe('golden-hour');

    expect(rewards.equip('skin', 'coral-finch')).toBe(true);
    expect(save.equipped.skin).toBe('coral-finch');
  });

  it('refuses to equip unknown or unowned items', () => {
    const { save, rewards } = makeSystem();
    expect(rewards.equip('skin', 'golden-phoenix')).toBe(false);
    expect(rewards.equip('skin', 'bogus')).toBe(false);
    expect(rewards.equip('hat' as ShopKind, 'ivory-crane')).toBe(false);
    expect(save.equipped.skin).toBe('ivory-crane');
  });

  it('every catalog item can be bought and equipped with enough orbs', () => {
    const { save, rewards } = makeSystem();
    save.orbs = 100000;
    for (const item of SKINS) {
      if (save.owned.skins.includes(item.id)) continue;
      expect(rewards.buy('skin', item.id).ok).toBe(true);
      expect(save.equipped.skin).toBe(item.id);
      expect(rewards.equip('skin', 'ivory-crane')).toBe(true);
      expect(getSkin(save.equipped.skin).id).toBe('ivory-crane');
    }
    for (const item of TRAILS) {
      if (!save.owned.trails.includes(item.id)) expect(rewards.buy('trail', item.id).ok).toBe(true);
      expect(rewards.equip('trail', item.id)).toBe(true);
      expect(save.equipped.trail).toBe(item.id);
    }
    for (const item of SKY_THEMES) {
      if (!save.owned.themes.includes(item.id)) expect(rewards.buy('theme', item.id).ok).toBe(true);
      expect(rewards.equip('theme', item.id)).toBe(true);
      expect(save.equipped.theme).toBe(item.id);
    }
  });
});

describe('RewardSystem.finishRun', () => {
  it('applies missions, stats, high score, orb payout and achievements', () => {
    const { save, rewards, toasts } = makeSystem();
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: [] };

    const result = rewards.finishRun(
      runInput({
        score: 500,
        distance: 900,
        orbs: 35,
        rings: 9,
        shards: 2,
        bestCombo: 3,
        bestRingStreak: 5,
        powerupsUsed: 1,
        boostsUsed: 2,
        noHitTime: 30,
        time: 60,
        hits: 1,
      }),
    );

    expect(result.score).toBe(500);
    expect(result.bestScore).toBe(500);
    expect(result.isNewBest).toBe(true);
    expect(result.orbsCollected).toBe(35);
    expect(result.bonusOrbs).toBe(15 + 20 + 15 + REWARDS.newBestOrbBonus);
    expect(result.orbsEarned).toBe(35 + 50 + REWARDS.newBestOrbBonus);
    expect(save.orbs).toBe(result.orbsEarned);
    expect(result.rings).toBe(9);
    expect(result.shards).toBe(2);
    expect(result.bestCombo).toBe(3);
    expect(result.time).toBe(60);
    expect(result.hits).toBe(1);

    expect(result.missions.every((m) => m.completed)).toBe(true);
    expect(save.missionSession?.completed).toEqual(['orb-rush', 'ring-runner', 'distance-800']);

    const stats = save.stats;
    expect(stats.runs).toBe(1);
    expect(stats.totalDistance).toBe(900);
    expect(stats.bestDistance).toBe(900);
    expect(stats.totalOrbs).toBe(35);
    expect(stats.totalRings).toBe(9);
    expect(stats.totalShards).toBe(2);
    expect(stats.maxCombo).toBe(3);
    expect(stats.bestScore).toBe(500);
    expect(stats.perfectRingStreak).toBe(5);
    expect(stats.noHitLongestTime).toBe(30);
    expect(stats.powerupsUsed).toBe(1);
    expect(stats.boostsUsed).toBe(2);
    expect(stats.itemsOwned).toBe(3);

    expect(save.highScores).toHaveLength(1);
    expect(save.highScores[0].score).toBe(500);
    expect(save.highScores[0].distance).toBe(900);

    expect(result.newAchievements.map((a) => a.id)).toContain('first-flight');
    expect(save.achievements['first-flight']).toBeTypeOf('number');
    expect(toasts.filter((t) => t.kind === 'mission')).toHaveLength(3);
    expect(toasts.some((t) => t.kind === 'achievement')).toBe(true);
  });

  it('pays the new-best bonus only when the score beats the previous best', () => {
    const { save, rewards } = makeSystem();
    const first = rewards.finishRun(runInput({ score: 500, distance: 400, orbs: 10 }));
    expect(first.isNewBest).toBe(true);
    expect(first.bonusOrbs).toBe(REWARDS.newBestOrbBonus);
    expect(save.orbs).toBe(10 + REWARDS.newBestOrbBonus);

    const second = rewards.finishRun(runInput({ score: 300, distance: 250, orbs: 5 }));
    expect(second.isNewBest).toBe(false);
    expect(second.bestScore).toBe(500);
    expect(second.bonusOrbs).toBe(0);
    expect(second.orbsEarned).toBe(5);
    expect(save.orbs).toBe(10 + REWARDS.newBestOrbBonus + 5);
  });

  it('does not pay a mission reward again on a later run', () => {
    const { save, rewards, toasts } = makeSystem();
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: [] };
    const first = rewards.finishRun(runInput({ score: 100, distance: 900, orbs: 35, rings: 9 }));
    const orbsAfterFirst = save.orbs;
    const missionToastsFirst = toasts.filter((t) => t.kind === 'mission').length;
    expect(first.missions.every((m) => m.completed)).toBe(true);
    expect(missionToastsFirst).toBe(3);

    const second = rewards.finishRun(runInput({ score: 100, distance: 900, orbs: 35, rings: 9 }));
    expect(second.orbsCollected).toBe(35);
    expect(second.bonusOrbs).toBe(0);
    expect(second.orbsEarned).toBe(35);
    expect(save.orbs).toBe(orbsAfterFirst + 35);
    expect(toasts.filter((t) => t.kind === 'mission')).toHaveLength(missionToastsFirst);
  });

  it('keeps the top-5 high scores sorted by score descending', () => {
    const { save, rewards } = makeSystem();
    for (const score of [100, 700, 300, 900, 500, 800]) {
      rewards.finishRun(runInput({ score, distance: score / 2 }));
    }
    expect(save.highScores.map((entry) => entry.score)).toEqual([900, 800, 700, 500, 300]);
    expect(save.highScores).toHaveLength(SCORING.highScoreCount);
    expect(save.bestScore).toBe(900);
  });

  it('clamps negative and invalid input values', () => {
    const { save, rewards } = makeSystem();
    const result = rewards.finishRun({
      ...EMPTY_RUN_INPUT,
      score: -50,
      distance: -100,
      orbs: -20,
      rings: Number.NaN,
      shards: Number.POSITIVE_INFINITY,
      bestCombo: -3,
      powerupsUsed: -1,
      boostsUsed: Number.NaN,
      noHitTime: -5,
      bestRingStreak: -2,
      time: -10,
      hits: -1,
    });
    expect(result.score).toBe(0);
    expect(result.distance).toBe(0);
    expect(result.orbsCollected).toBe(0);
    expect(result.isNewBest).toBe(false);
    expect(result.bestCombo).toBe(1);
    expect(save.orbs).toBe(0);
    expect(save.highScores).toEqual([]);
    expect(save.stats.runs).toBe(1);
    expect(save.stats.totalDistance).toBe(0);
    expect(save.stats.totalOrbs).toBe(0);
    expect(save.stats.totalRings).toBe(0);
    expect(save.stats.totalShards).toBe(0);
    expect(save.stats.powerupsUsed).toBe(0);
    expect(save.stats.boostsUsed).toBe(0);
    expect(save.stats.noHitLongestTime).toBe(0);
    expect(save.stats.perfectRingStreak).toBe(0);
    expect(save.stats.bestDistance).toBe(0);
  });

  it('sanitizes raw run input', () => {
    const clean = sanitizeRunInput({
      ...EMPTY_RUN_INPUT,
      orbs: 3.9,
      distance: -4,
      bestCombo: 0,
      score: Number.NaN,
    });
    expect(clean.orbs).toBe(3);
    expect(clean.distance).toBe(0);
    expect(clean.bestCombo).toBe(1);
    expect(clean.score).toBe(0);
  });

  it('returns zero-progress idle missions before any run', () => {
    const { save, rewards } = makeSystem();
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: [] };
    const missions = rewards.getMissions();
    expect(missions).toHaveLength(3);
    expect(missions.every((m) => m.progress === 0 && !m.completed)).toBe(true);
  });
});
