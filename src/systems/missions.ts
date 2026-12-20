/**
 * Missions: picks 3 rotating run missions per browser session and evaluates
 * them against a finished run. Completed missions pay orbs once per session.
 *
 * OWNER: t08.
 * The active set lives in `save.missionSession` so progress and paid-out
 * missions survive page reloads. When every active mission is claimed the
 * next `startSession()` rotates in a fresh set of distinct missions.
 */
import { MISSIONS, MISSIONS_PER_SESSION, getMission } from '../config';
import type { EventBus } from '../core/events';
import type { MissionDef, MissionProgress, RunEndInput, SaveData } from '../types';

export type Rng = () => number;

export interface MissionEvalResult {
  /** Progress for the active missions, in session order. */
  progress: MissionProgress[];
  /** Orbs paid out for missions completed for the first time this session. */
  awardedOrbs: number;
  /** Definitions completed for the first time this session. */
  newlyCompleted: MissionDef[];
}

/** Coerce a run metric to a finite, non-negative number. */
function metricValue(input: RunEndInput, metric: MissionDef['metric']): number {
  const raw = input ? input[metric] : 0;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, raw);
}

/** Clamp an rng value into [0, 1). */
function clampRng(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 0.999999999;
  return value;
}

/** Pure progress row for one mission definition. */
export function missionProgressFor(def: MissionDef, input: RunEndInput, paid: boolean): MissionProgress {
  const value = metricValue(input, def.metric);
  const progress = paid ? def.target : Math.min(def.target, Math.max(0, value));
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    progress,
    target: def.target,
    completed: paid || value >= def.target,
    rewardOrbs: def.rewardOrbs,
  };
}

export class MissionSystem {
  constructor(
    private readonly save: SaveData,
    private readonly events: EventBus,
  ) {}

  /** Valid, distinct, catalog-known ids from a raw list. */
  private validIds(raw: readonly string[] | undefined): string[] {
    const out: string[] = [];
    if (!raw) return out;
    for (const id of raw) {
      if (getMission(id) && !out.includes(id)) out.push(id);
    }
    return out.slice(0, MISSIONS_PER_SESSION);
  }

  /** True when the active session has missions and all of them are paid out. */
  allCompleted(): boolean {
    const session = this.save.missionSession;
    if (!session) return false;
    const ids = this.validIds(session.ids);
    return ids.length > 0 && ids.every((id) => session.completed.includes(id));
  }

  /**
   * Ensure `MISSIONS_PER_SESSION` distinct missions are active for this
   * session. An unfinished session is kept as-is so progress and paid-out
   * missions persist across runs and reloads. A finished (all claimed) or
   * missing session rotates in a fresh set that prefers unseen missions.
   */
  startSession(rng: Rng = Math.random, force = false): MissionDef[] {
    const current = this.save.missionSession;
    const validActive = current ? this.validIds(current.ids) : [];
    const currentCompleted = current ? this.validIds(current.completed) : [];
    const allDone =
      validActive.length > 0 && validActive.every((id) => currentCompleted.includes(id));

    if (!force && validActive.length === MISSIONS_PER_SESSION && !allDone) {
      this.save.missionSession = {
        ids: validActive,
        completed: currentCompleted.filter((id) => validActive.includes(id)),
      };
      return this.getActive();
    }

    const previousIds = new Set(validActive);
    const unseen = MISSIONS.filter((m) => !previousIds.has(m.id));
    const pool = unseen.length >= MISSIONS_PER_SESSION ? unseen : MISSIONS.slice();
    const remaining = pool.slice();
    const ids: string[] = [];
    while (ids.length < MISSIONS_PER_SESSION && remaining.length > 0) {
      const index = Math.floor(clampRng(rng()) * remaining.length);
      ids.push(remaining.splice(index, 1)[0].id);
    }
    this.save.missionSession = { ids, completed: [] };
    return this.getActive();
  }

  /** Force a fresh rotation of the active missions. */
  rotate(rng: Rng = Math.random): MissionDef[] {
    return this.startSession(rng, true);
  }

  /** Definitions of the active session missions. */
  getActive(): MissionDef[] {
    const ids = this.save.missionSession?.ids ?? [];
    const defs: MissionDef[] = [];
    for (const id of ids) {
      if (defs.some((d) => d.id === id)) continue;
      const def = getMission(id);
      if (def) defs.push(def);
    }
    return defs;
  }

  /** Progress of the active missions for the given run input (no side effects). */
  getProgress(input: RunEndInput): MissionProgress[] {
    const session = this.save.missionSession;
    if (!session) return [];
    const completedIds = session.completed ?? [];
    return this.getActive().map((def) => missionProgressFor(def, input, completedIds.includes(def.id)));
  }

  /** Evaluate a finished run: award orbs for newly completed missions once. */
  evaluate(input: RunEndInput): MissionEvalResult {
    const session = this.save.missionSession;
    if (!session) {
      return { progress: [], awardedOrbs: 0, newlyCompleted: [] };
    }
    if (!Array.isArray(session.completed)) session.completed = [];
    // Drop unknown/duplicate ids so the session stays clean.
    const completed: string[] = [];
    for (const id of session.completed) {
      if (this.validIds(session.ids).includes(id) && !completed.includes(id)) completed.push(id);
    }
    session.completed = completed;

    const newlyCompleted: MissionDef[] = [];
    let awardedOrbs = 0;

    for (const def of this.getActive()) {
      if (completed.includes(def.id)) continue;
      if (metricValue(input, def.metric) < def.target) continue;
      completed.push(def.id);
      newlyCompleted.push(def);
      awardedOrbs += def.rewardOrbs;
      const currentOrbs = Number.isFinite(this.save.orbs) ? Math.max(0, this.save.orbs) : 0;
      this.save.orbs = currentOrbs + def.rewardOrbs;
      this.events.emit('toast', {
        message: `Mission complete: ${def.title} (+${def.rewardOrbs} orbs)`,
        kind: 'mission',
      });
    }
    session.completed = completed;

    return { progress: this.getProgress(input), awardedOrbs, newlyCompleted };
  }
}
