/**
 * RewardSystem: the single entry point for run-end rewards, daily streaks
 * and shop transactions. Composes `MissionSystem` and `AchievementSystem`
 * and mutates the live `SaveData` in place (the caller persists it).
 *
 * OWNER: t08.
 * Baseline stub by lead: working run-end flow, daily claim, buy / equip.
 * t08 extends and hardens this (tests, edge cases, UI helpers).
 * Keep the public API stable: `Game` calls startSession, claimDaily,
 * finishRun, buy, equip, getMissions.
 */
import {
  DAILY,
  DAILY_REWARDS,
  MISSIONS_PER_SESSION,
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

  /** Pick the 3 missions for this browser session (call once at boot). */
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
   */
  finishRun(input: RunEndInput): RunResult {
    const now = Date.now();
    const save = this.save;
    const stats = save.stats;

    const score = Math.max(0, Math.floor(input.score));
    const distance = Math.max(0, input.distance);
    const isNewBest = score > save.bestScore;

    // 1. Missions (pays mission orbs directly into save.orbs).
    const missionResult = MISSIONS_PER_SESSION > 0 ? this.missions.evaluate(input) : { progress: [], awardedOrbs: 0 };

    // 2. Lifetime stats.
    stats.runs += 1;
    stats.totalDistance += distance;
    stats.bestDistance = Math.max(stats.bestDistance, distance);
    stats.totalOrbs += Math.max(0, Math.floor(input.orbs));
    stats.totalRings += Math.max(0, Math.floor(input.rings));
    stats.totalShards += Math.max(0, Math.floor(input.shards));
    stats.maxCombo = Math.max(stats.maxCombo, Math.floor(input.bestCombo));
    stats.bestScore = Math.max(stats.bestScore, score);
    stats.perfectRingStreak = Math.max(stats.perfectRingStreak, Math.floor(input.bestRingStreak));
    stats.noHitLongestTime = Math.max(stats.noHitLongestTime, input.noHitTime);
    stats.powerupsUsed += Math.max(0, Math.floor(input.powerupsUsed));
    stats.boostsUsed += Math.max(0, Math.floor(input.boostsUsed));
    stats.itemsOwned = countOwnedItems(save.owned);

    // 3. Best score & high-score table.
    save.bestScore = stats.bestScore;
    const entry = {
      score,
      distance: Math.floor(distance),
      date: new Date(now).toISOString(),
    };
    save.highScores = [...save.highScores, entry]
      .sort((a, b) => b.score - a.score)
      .slice(0, SCORING.highScoreCount);

    // 4. Orbs: collected orbs + new-best bonus. Mission orbs were paid in step 1.
    const orbsCollected = Math.max(0, Math.floor(input.orbs));
    const newBestBonus = isNewBest && score > 0 ? REWARDS.newBestOrbBonus : 0;
    const bonusOrbs = newBestBonus + missionResult.awardedOrbs;
    const orbsEarned = orbsCollected + bonusOrbs;
    save.orbs += orbsCollected + newBestBonus;

    // 5. Achievements (may emit toasts).
    const newAchievements: AchievementDef[] = this.achievements.checkAll(now);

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
    const key = localDateKey(today);
    const daily = this.save.daily;
    if (daily.lastClaimDate === key) return null;

    const streak =
      daily.lastClaimDate !== null && isNextDay(daily.lastClaimDate, key) ? daily.streak + 1 : 1;
    const day = ((streak - 1) % DAILY.cycleLength) + 1;
    const reward = DAILY_REWARDS.find((r) => r.day === day) ?? DAILY_REWARDS[0];

    this.save.daily = { lastClaimDate: key, streak };
    this.save.stats.dailyStreakBest = Math.max(this.save.stats.dailyStreakBest, streak);
    this.save.orbs += reward.orbs;
    this.events.emit('toast', {
      message: `Daily reward: +${reward.orbs} orbs (day ${day} of ${DAILY.cycleLength}, streak ${streak})`,
      kind: 'daily',
    });
    this.achievements.checkAll();

    return { streak, day, orbs: reward.orbs };
  }

  /** Day (1..7) that the next daily claim would pay, and whether it is available today. */
  dailyPreview(today: Date = new Date()): { day: number; streak: number; available: boolean; orbs: number } {
    const key = localDateKey(today);
    const daily = this.save.daily;
    const available = daily.lastClaimDate !== key;
    const streak =
      daily.lastClaimDate !== null && isNextDay(daily.lastClaimDate, key) ? daily.streak + 1 : available ? 1 : daily.streak;
    const day = ((Math.max(1, streak) - 1) % DAILY.cycleLength) + 1;
    const reward = DAILY_REWARDS.find((r) => r.day === day) ?? DAILY_REWARDS[0];
    return { day, streak, available, orbs: reward.orbs };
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

  /** Buy a catalog item with orbs. Auto-equips on success. */
  buy(kind: ShopKind, id: string): BuyResult {
    const item = findShopItem(kind, id);
    if (!item) return { ok: false, reason: 'unknown' };
    const list = this.ownedList(kind);
    if (list.includes(id)) return { ok: false, reason: 'owned', item };
    if (this.save.orbs < item.price) return { ok: false, reason: 'insufficient', item };

    this.save.orbs -= item.price;
    list.push(id);
    this.save.stats.itemsOwned = countOwnedItems(this.save.owned);
    this.setEquipped(kind, id);
    this.achievements.checkAll();
    return { ok: true, item };
  }

  /** Equip an owned item. Returns false when the item is unknown or not owned. */
  equip(kind: ShopKind, id: string): boolean {
    if (!findShopItem(kind, id)) return false;
    if (!this.ownedList(kind).includes(id)) return false;
    this.setEquipped(kind, id);
    return true;
  }
}

/** Look up a mission definition (re-exported for UI modules). */
export { getMission };
