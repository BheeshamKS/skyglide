/**
 * Achievements: evaluates lifetime stats against the catalog in `config.ts`.
 *
 * OWNER: t08.
 * Unlock timestamps are stored in `save.achievements`. Each achievement can
 * unlock only once; every unlock emits a `toast` event with `kind: 'achievement'`.
 */
import { ACHIEVEMENTS } from '../config';
import type { EventBus } from '../core/events';
import type { AchievementDef, SaveData } from '../types';

export interface AchievementProgress {
  def: AchievementDef;
  current: number;
  goal: number;
  unlocked: boolean;
}

/** Finite, non-negative stat value from a save (defensive against bad data). */
function statValue(save: SaveData, def: AchievementDef): number {
  const raw = save.stats ? save.stats[def.stat] : 0;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, raw);
}

export class AchievementSystem {
  constructor(
    private readonly save: SaveData,
    private readonly events: EventBus,
  ) {}

  /** True when the achievement id has a stored unlock timestamp. */
  isUnlocked(id: string): boolean {
    const stamp = this.save.achievements[id];
    return typeof stamp === 'number' && Number.isFinite(stamp) && stamp > 0;
  }

  /** All achievements with current progress (for an achievements panel). */
  list(): AchievementProgress[] {
    return ACHIEVEMENTS.map((def) => {
      const current = Math.min(def.goal, statValue(this.save, def));
      return { def, current, goal: def.goal, unlocked: this.isUnlocked(def.id) };
    });
  }

  /** Number of unlocked achievements. */
  get unlockedCount(): number {
    let count = 0;
    for (const def of ACHIEVEMENTS) if (this.isUnlocked(def.id)) count += 1;
    return count;
  }

  /**
   * Check every locked achievement against lifetime stats.
   * Newly unlocked achievements are stored in the save and announced via toast.
   * Returns the newly unlocked definitions (so the caller can show the text).
   */
  checkAll(now: number = Date.now()): AchievementDef[] {
    const stamp = typeof now === 'number' && Number.isFinite(now) && now > 0 ? Math.floor(now) : Date.now();
    const fresh: AchievementDef[] = [];
    for (const def of ACHIEVEMENTS) {
      if (this.isUnlocked(def.id)) continue;
      if (statValue(this.save, def) >= def.goal) {
        this.save.achievements[def.id] = stamp;
        fresh.push(def);
        this.events.emit('toast', { message: `Achievement: ${def.title}`, kind: 'achievement' });
      }
    }
    return fresh;
  }
}
