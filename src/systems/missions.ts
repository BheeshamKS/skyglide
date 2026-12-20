/**
 * Missions: picks 3 rotating run missions per session and evaluates them
 * against a finished run. Completed missions pay orbs once per session.
 *
 * OWNER: t08.
 * Baseline stub by lead: working selection + evaluation.
 * t08 extends with balancing, deterministic session rotation and tests.
 */
import { MISSIONS, MISSIONS_PER_SESSION, getMission } from '../config';
import type { EventBus } from '../core/events';
import type { MissionDef, MissionProgress, RunEndInput, SaveData } from '../types';

export type Rng = () => number;

export interface MissionEvalResult {
  /** Progress for the 3 active missions, in session order. */
  progress: MissionProgress[];
  /** Orbs paid out for missions completed for the first time this run. */
  awardedOrbs: number;
  /** Definitions completed for the first time this run. */
  newlyCompleted: MissionDef[];
}

export class MissionSystem {
  constructor(
    private readonly save: SaveData,
    private readonly events: EventBus,
  ) {}

  /** Pick `MISSIONS_PER_SESSION` distinct missions and store them for this session. */
  startSession(rng: Rng = Math.random): MissionDef[] {
    const pool = MISSIONS.slice();
    const ids: string[] = [];
    const previous = this.save.missionSession;
    const keepCompleted = previous ? previous.completed.slice() : [];
    while (ids.length < MISSIONS_PER_SESSION && pool.length > 0) {
      const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
      ids.push(pool.splice(index, 1)[0].id);
    }
    this.save.missionSession = {
      ids,
      completed: keepCompleted.filter((id) => ids.includes(id)),
    };
    return this.getActive();
  }

  /** Definitions of the active session missions. */
  getActive(): MissionDef[] {
    const ids = this.save.missionSession?.ids ?? [];
    const defs: MissionDef[] = [];
    for (const id of ids) {
      const def = getMission(id);
      if (def) defs.push(def);
    }
    return defs;
  }

  /** Progress of the active missions for the given run input (no side effects). */
  getProgress(input: RunEndInput): MissionProgress[] {
    const completedIds = this.save.missionSession?.completed ?? [];
    return this.getActive().map((def) => {
      const done = completedIds.includes(def.id);
      const value = input[def.metric] ?? 0;
      const progress = done ? def.target : Math.min(def.target, Math.max(0, value));
      return {
        id: def.id,
        title: def.title,
        description: def.description,
        progress,
        target: def.target,
        completed: done || value >= def.target,
        rewardOrbs: def.rewardOrbs,
      };
    });
  }

  /** Evaluate a finished run: award orbs for newly completed missions. */
  evaluate(input: RunEndInput): MissionEvalResult {
    const session = this.save.missionSession;
    const newlyCompleted: MissionDef[] = [];
    const completedIds = session?.completed ?? [];
    let awardedOrbs = 0;

    if (session) {
      for (const def of this.getActive()) {
        if (completedIds.includes(def.id)) continue;
        if ((input[def.metric] ?? 0) >= def.target) {
          completedIds.push(def.id);
          newlyCompleted.push(def);
          awardedOrbs += def.rewardOrbs;
          this.save.orbs += def.rewardOrbs;
          this.events.emit('toast', {
            message: `Mission complete: ${def.title} (+${def.rewardOrbs} orbs)`,
            kind: 'mission',
          });
        }
      }
      session.completed = completedIds;
    }

    return { progress: this.getProgress(input), awardedOrbs, newlyCompleted };
  }
}
