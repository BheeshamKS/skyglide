/**
 * RewardSystem: the single entry point for run-end rewards, daily streaks
 * and shop transactions. Composes `MissionSystem` and `AchievementSystem`
 * and mutates the live `SaveData` in place (the caller persists it).
 *
 * OWNER: t08.
 * All state transitions are guarded so invalid ids, duplicate buys,
 * insufficient orbs, repeated daily claims and already-paid missions never
 * mutate the save. The caller persists after each successful call.
 */
import {
  DAILY,
  DAILY_REWARDS,
  REWARDS,
  SCORING,
  findShopItem,
  getMission,
} from '../config';
import type { EventBus } from '../core/events';
import type {
  AchievementDef,
  BuyResult,
  DailyClaimResult,
  DailyRewardDef,
  DailyState,
  HighScoreEntry,
  MissionProgress,
  RunEndInput,
  RunResult,
  SaveData,
  ShopKind,
} from '../types';
import { AchievementSystem } from './achievements';
import { MissionSystem } from './missions';
import { countOwnedItems, isNextDay, localDateKey } from './save';

/** Run input with every value at zero (used for idle mission displays). */
export const EMPTY_RUN_INPUT: RunEndInput = {
  orbs: 0,
  rings: 0,
  shards: 0,
  distance: 0,
  bestCombo: 1,
  powerupsUsed: 0,
  boostsUsed: 0,
  noHitTime: 0,
  score: 0,
  bestRingStreak: 0,
  time: 0,
  hits: 0,
};

const SHOP_KINDS: readonly ShopKind[] = ['skin', 'trail', 'theme'];

function nonNeg(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function nonNegInt(value: unknown): number {
  return Math.floor(nonNeg(value));
}

/** True when `kind` is one of the shop catalog keys. */
export function isShopKind(kind: unknown): kind is ShopKind {
  return typeof kind === 'string' && (SHOP_KINDS as readonly string[]).includes(kind);
}

/** Coerce untrusted run input into finite, non-negative numbers. */
export function sanitizeRunInput(input: RunEndInput): RunEndInput {
  const src = input ?? EMPTY_RUN_INPUT;
  return {
    orbs: nonNegInt(src.orbs),
    rings: nonNegInt(src.rings),
    shards: nonNegInt(src.shards),
    distance: nonNeg(src.distance),
    bestCombo: Math.max(1, nonNegInt(src.bestCombo)),
    powerupsUsed: nonNegInt(src.powerupsUsed),
    boostsUsed: nonNegInt(src.boostsUsed),
    noHitTime: nonNeg(src.noHitTime),
    score: nonNeg(src.score),
    bestRingStreak: nonNegInt(src.bestRingStreak),
    time: nonNeg(src.time),
    hits: nonNegInt(src.hits),
  };
}

/** 1-based day inside the 7-day cycle for a continuous streak (wraps). */
export function dailyDayForStreak(streak: number): number {
  const safe = Number.isFinite(streak) ? Math.max(1, Math.floor(streak)) : 1;
  return ((safe - 1) % DAILY.cycleLength) + 1;
}

/** Reward definition for a day in the cycle (falls back to day 1). */
export function dailyRewardForDay(day: number): DailyRewardDef {
  return DAILY_REWARDS.find((r) => r.day === day) ?? DAILY_REWARDS[0];
}

export interface DailyPlan {
  /** True when today's reward can be claimed. */
  available: boolean;
  /** Day inside the 7-day cycle (1..7) for the next claim, or the current day when already claimed. */
  day: number;
  /** Streak that a claim today would produce (or the current streak when already claimed). */
  streak: number;
  /** Orbs a claim today would pay (or the orbs already claimed today). */
  orbs: number;
  /** Streak a claim today would store. */
  nextStreak: number;
}

/**
 * Pure daily streak resolver. One claim per local calendar day; a missed day
 * resets the streak to 1; the day index wraps every 7 days while the streak
 * counter keeps growing.
 */
export function planDaily(daily: DailyState | null | undefined, today: Date = new Date()): DailyPlan {
  if (!(today instanceof Date) || Number.isNaN(today.getTime())) {
    return { available: false, day: 1, streak: 0, orbs: 0, nextStreak: 0 };
  }
  const key = localDateKey(today);
  const state = daily ?? { lastClaimDate: null, streak: 0 };
  const last = state.lastClaimDate;
  const currentStreak = nonNegInt(state.streak);

  if (last === key) {
    const streak = Math.max(1, currentStreak);
    const day = dailyDayForStreak(streak);
    return { available: false, day, streak, orbs: dailyRewardForDay(day).orbs, nextStreak: streak };
  }

  const continues = last !== null && isNextDay(last, key);
  const nextStreak = continues ? currentStreak + 1 : 1;
  const day = dailyDayForStreak(nextStreak);
  return {
    available: true,
    day,
    streak: nextStreak,
    orbs: dailyRewardForDay(day).orbs,
    nextStreak,
  };
}

export class RewardSystem {
  private readonly missions: MissionSystem;
  private readonly achievements: AchievementSystem;

  constructor(
    private readonly save: SaveData,
    private readonly events: EventBus,
  ) {
    this.missions = new MissionSystem(save, events);
    this.achievements = new AchievementSystem(save, events);
  }

  // --- Session / missions -------------------------------------------------

  /**
   * Ensure the 3 session missions are active (call once at boot).
   * Keeps an unfinished session; rotates when every mission is claimed.
   */
  startSession(): void {
    this.missions.startSession();
  }

  /** Current session missions with zero progress (for menus). */
  getMissions(): MissionProgress[] {
    return this.missions.getProgress(EMPTY_RUN_INPUT).map((m) => ({
      ...m,
      progress: m.completed ? m.target : 0,
    }));
  }

  // --- Run end ------------------------------------------------------------

  /**
   * Apply a finished run: mission evaluation, lifetime stats, high scores,
   * orb payout, achievements. Returns the data shown on the game-over screen.
   * Call once per finished run. Invalid numbers are clamped, never stored.
   */
  finishRun(rawInput: RunEndInput): RunResult {
    const now = Date.now();
    const input = sanitizeRunInput(rawInput);
    const save = this.save;
    const stats = save.stats;

    const score = Math.floor(input.score);
    const distance = input.distance;
    const previousBest = Number.isFinite(save.bestScore) ? Math.max(0, save.bestScore) : 0;
    const isNewBest = score > previousBest && score > 0;

    // 1. Missions (pays mission orbs directly into save.orbs, once per session).
    const missionResult = this.missions.evaluate(input);

    // 2. Lifetime stats.
    stats.runs = nonNegInt(stats.runs) + 1;
    stats.totalDistance = nonNeg(stats.totalDistance) + distance;
    stats.bestDistance = Math.max(nonNeg(stats.bestDistance), distance);
    stats.totalOrbs = nonNegInt(stats.totalOrbs) + input.orbs;
    stats.totalRings = nonNegInt(stats.totalRings) + input.rings;
    stats.totalShards = nonNegInt(stats.totalShards) + input.shards;
    stats.maxCombo = Math.max(nonNegInt(stats.maxCombo), input.bestCombo);
    stats.bestScore = Math.max(nonNeg(stats.bestScore), score);
    stats.perfectRingStreak = Math.max(nonNegInt(stats.perfectRingStreak), input.bestRingStreak);
    stats.noHitLongestTime = Math.max(nonNeg(stats.noHitLongestTime), input.noHitTime);
    stats.powerupsUsed = nonNegInt(stats.powerupsUsed) + input.powerupsUsed;
    stats.boostsUsed = nonNegInt(stats.boostsUsed) + input.boostsUsed;
    stats.itemsOwned = countOwnedItems(save.owned);

    // 3. Best score & top-5 high-score table.
    save.bestScore = Math.max(previousBest, stats.bestScore, score);
    if (score > 0 || distance > 0) {
      const entry: HighScoreEntry = {
        score,
        distance: Math.floor(distance),
        date: new Date(now).toISOString(),
      };
      save.highScores = [...(save.highScores ?? []), entry]
        .sort((a, b) => b.score - a.score)
        .slice(0, SCORING.highScoreCount);
    }

    // 4. Orbs: collected orbs + new-best bonus. Mission orbs were paid in step 1.
    const orbsCollected = input.orbs;
    const newBestBonus = isNewBest ? REWARDS.newBestOrbBonus : 0;
    const bonusOrbs = newBestBonus + missionResult.awardedOrbs;
    const orbsEarned = orbsCollected + bonusOrbs;
    save.orbs = nonNeg(save.orbs) + orbsCollected + newBestBonus;

    // 5. Achievements (may emit toasts; stats were updated above).
    const newAchievements = this.achievements.checkAll(now);

    return {
      score,
      bestScore: save.bestScore,
      isNewBest,
      distance,
      time: input.time,
      hits: input.hits,
      orbsCollected,
      orbsEarned,
      bonusOrbs,
      rings: input.rings,
      shards: input.shards,
      bestCombo: input.bestCombo,
      missions: missionResult.progress,
      newAchievements,
    };
  }

  // --- Daily reward -------------------------------------------------------

  /**
   * Claim today's login reward if it has not been claimed yet.
   * Returns null when today's reward is already claimed.
   */
  claimDaily(today: Date = new Date()): DailyClaimResult | null {
    const plan = planDaily(this.save.daily, today);
    if (!plan.available || plan.nextStreak <= 0) return null;

    const key = localDateKey(today);
    const reward = dailyRewardForDay(plan.day);
    this.save.daily = { lastClaimDate: key, streak: plan.nextStreak };
    this.save.stats.dailyStreakBest = Math.max(nonNegInt(this.save.stats.dailyStreakBest), plan.nextStreak);
    this.save.orbs = nonNeg(this.save.orbs) + reward.orbs;
    this.events.emit('toast', {
      message: `Daily reward: +${reward.orbs} orbs (day ${plan.day} of ${DAILY.cycleLength}, streak ${plan.nextStreak})`,
      kind: 'daily',
    });
    this.achievements.checkAll();

    return { streak: plan.nextStreak, day: plan.day, orbs: reward.orbs };
  }

  /** Day (1..7) that the next daily claim would pay, and whether it is available today. */
  dailyPreview(today: Date = new Date()): { day: number; streak: number; available: boolean; orbs: number } {
    const plan = planDaily(this.save.daily, today);
    return { day: plan.day, streak: plan.streak, available: plan.available, orbs: plan.orbs };
  }

  // --- Shop ---------------------------------------------------------------

  private ownedList(kind: ShopKind): string[] {
    return kind === 'skin' ? this.save.owned.skins : kind === 'trail' ? this.save.owned.trails : this.save.owned.themes;
  }

  private setEquipped(kind: ShopKind, id: string): void {
    if (kind === 'skin') this.save.equipped.skin = id;
    else if (kind === 'trail') this.save.equipped.trail = id;
    else this.save.equipped.theme = id;
  }

  /**
   * Buy a catalog item with orbs. Auto-equips on success.
   * Invalid ids, already owned items and prices above the orb balance are
   * rejected without touching the save (no orb loss, no negative orbs).
   */
  buy(kind: ShopKind, id: string): BuyResult {
    if (!isShopKind(kind)) return { ok: false, reason: 'unknown' };
    const item = findShopItem(kind, id);
    if (!item) return { ok: false, reason: 'unknown' };
    const list = this.ownedList(kind);
    // Repair a corrupt negative/NaN balance before any check so it can never go below zero.
    if (!Number.isFinite(this.save.orbs) || this.save.orbs < 0) this.save.orbs = nonNeg(this.save.orbs);
    if (list.includes(id)) return { ok: false, reason: 'owned', item };
    const price = Number.isFinite(item.price) ? Math.max(0, Math.floor(item.price)) : 0;
    const orbs = nonNegInt(this.save.orbs);
    if (orbs < price) return { ok: false, reason: 'insufficient', item };

    this.save.orbs = Math.max(0, orbs - price);
    list.push(id);
    this.save.stats.itemsOwned = countOwnedItems(this.save.owned);
    this.setEquipped(kind, id);
    this.achievements.checkAll();
    return { ok: true, item };
  }

  /** Equip an owned item. Returns false when the item is unknown or not owned. */
  equip(kind: ShopKind, id: string): boolean {
    if (!isShopKind(kind)) return false;
    if (!findShopItem(kind, id)) return false;
    if (!this.ownedList(kind).includes(id)) return false;
    this.setEquipped(kind, id);
    return true;
  }
}

/** Run-end helper re-exports for UI modules. */
export type { AchievementDef };
/** Look up a mission definition (re-exported for UI modules). */
export { getMission };
