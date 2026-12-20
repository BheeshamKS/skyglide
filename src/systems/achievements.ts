/**
 * Achievements: evaluates lifetime stats against the catalog in `config.ts`.
 *
 * OWNER: t08.
 * Baseline stub by lead: working unlock check with toast events.
 * t08 extends with progress helpers for the UI and keeps the public API.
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

export class AchievementSystem {
  constructor(
    private readonly save: SaveData,
    private readonly events: EventBus,
  ) {}

  /** All achievements with current progress (for a future achievements panel). */
  list(): AchievementProgress[] {
    return ACHIEVEMENTS.map((def) => {
      const current = Math.min(def.goal, this.save.stats[def.stat]);
      return { def, current, goal: def.goal, unlocked: this.save.achievements[def.id] !== undefined };
    });
  }

  /** Number of unlocked achievements. */
  get unlockedCount(): number {
    let count = 0;
    for (const def of ACHIEVEMENTS) if (this.save.achievements[def.id] !== undefined) count += 1;
    return count;
  }

  /**
   * Check every locked achievement against lifetime stats.
   * Newly unlocked achievements are stored in the save and announced via toast.
   * Returns the newly unlocked definitions.
   */
  checkAll(now: number = Date.now()): AchievementDef[] {
    const fresh: AchievementDef[] = [];
    for (const def of ACHIEVEMENTS) {
      if (this.save.achievements[def.id] !== undefined) continue;
      if (this.save.stats[def.stat] >= def.goal) {
        this.save.achievements[def.id] = now;
        fresh.push(def);
        this.events.emit('toast', { message: `Achievement: ${def.title}`, kind: 'achievement' });
      }
    }
    return fresh;
  }
}
