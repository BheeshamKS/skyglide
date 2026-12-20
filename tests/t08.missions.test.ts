import { describe, expect, it } from 'vitest';
import { MISSIONS, MISSIONS_PER_SESSION, getMission } from '../src/config';
import { EventBus } from '../src/core/events';
import { RewardSystem, EMPTY_RUN_INPUT } from '../src/systems/rewards';
import { MissionSystem, missionProgressFor } from '../src/systems/missions';
import { defaultSave } from '../src/systems/save';
import type { RunEndInput } from '../src/types';

function makeMissions() {
  const save = defaultSave();
  const events = new EventBus();
  const toasts: { message: string; kind: string }[] = [];
  events.on('toast', (payload) => toasts.push(payload));
  const missions = new MissionSystem(save, events);
  return { save, events, toasts, missions };
}

function runInput(overrides: Partial<RunEndInput> = {}): RunEndInput {
  return { ...EMPTY_RUN_INPUT, ...overrides };
}

function sequenceRng(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length];
}

describe('mission session selection', () => {
  it('picks 3 distinct valid missions', () => {
    const { save, missions } = makeMissions();
    const active = missions.startSession(sequenceRng([0, 0, 0]));
    expect(active).toHaveLength(MISSIONS_PER_SESSION);
    expect(MISSIONS_PER_SESSION).toBe(3);
    const ids = active.map((m) => m.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => getMission(id) !== undefined)).toBe(true);
    expect(save.missionSession?.ids).toEqual(ids);
    expect(save.missionSession?.completed).toEqual([]);
  });

  it('is deterministic with a seeded rng and always picks distinct ids', () => {
    const first = makeMissions();
    const second = makeMissions();
    const a = first.missions.startSession(sequenceRng([0.99, 0.5, 0.25])).map((m) => m.id);
    const b = second.missions.startSession(sequenceRng([0.99, 0.5, 0.25])).map((m) => m.id);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(3);

    for (let seed = 0; seed < 20; seed += 1) {
      const { save, missions } = makeMissions();
      const ids = missions.startSession(sequenceRng([seed / 20, (seed * 7) / 20, (seed * 3) / 20])).map((m) => m.id);
      expect(new Set(ids).size).toBe(3);
      expect(save.missionSession?.ids).toHaveLength(3);
    }
  });

  it('keeps an unfinished session across boots and reloads', () => {
    const { save, missions } = makeMissions();
    const first = missions.startSession(sequenceRng([0.1, 0.2, 0.3])).map((m) => m.id);
    // Simulate a page reload: a fresh MissionSystem reads the same saved data.
    const reloaded = new MissionSystem(save, new EventBus());
    const afterReload = reloaded.startSession(sequenceRng([0.9, 0.8, 0.7])).map((m) => m.id);
    expect(afterReload).toEqual(first);
    expect(save.missionSession?.ids).toEqual(first);
  });

  it('keeps paid-out missions marked inside an active session', () => {
    const { save, missions } = makeMissions();
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: ['orb-rush'] };
    const active = missions.startSession(sequenceRng([0.5, 0.5, 0.5])).map((m) => m.id);
    expect(active).toEqual(['orb-rush', 'ring-runner', 'distance-800']);
    expect(save.missionSession?.completed).toEqual(['orb-rush']);
  });

  it('rotates to a fresh set when all active missions are claimed', () => {
    const { save, missions } = makeMissions();
    save.missionSession = {
      ids: ['orb-rush', 'ring-runner', 'distance-800'],
      completed: ['orb-rush', 'ring-runner', 'distance-800'],
    };
    expect(missions.allCompleted()).toBe(true);
    const next = missions.startSession(sequenceRng([0, 0, 0])).map((m) => m.id);
    expect(next).toHaveLength(3);
    expect(next.some((id) => ['orb-rush', 'ring-runner', 'distance-800'].includes(id))).toBe(false);
    expect(new Set(next).size).toBe(3);
    expect(save.missionSession).toEqual({ ids: next, completed: [] });
    expect(missions.allCompleted()).toBe(false);
  });

  it('rotates on demand and repairs an invalid session', () => {
    const { save, missions } = makeMissions();
    save.missionSession = { ids: ['bogus', 'orb-rush'], completed: [] };
    const ids = missions.startSession(sequenceRng([0.05, 0.05, 0.05])).map((m) => m.id);
    expect(ids).toHaveLength(3);
    expect(ids.every((id) => id !== 'bogus')).toBe(true);

    const rotated = missions.rotate(sequenceRng([0, 0, 0])).map((m) => m.id);
    expect(rotated).toHaveLength(3);
    expect(rotated.some((id) => ids.includes(id))).toBe(false);
    expect(save.missionSession?.completed).toEqual([]);
  });

  it('RewardSystem.startSession activates missions on first boot', () => {
    const save = defaultSave();
    const events = new EventBus();
    const rewards = new RewardSystem(save, events);
    rewards.startSession();
    expect(save.missionSession?.ids).toHaveLength(MISSIONS_PER_SESSION);
    expect(rewards.getMissions()).toHaveLength(3);
  });
});

describe('mission progress and payout', () => {
  it('clamps progress between 0 and the target', () => {
    const orbRush = getMission('orb-rush');
    const ringRunner = getMission('ring-runner');
    expect(orbRush && ringRunner).toBeTruthy();
    if (!orbRush || !ringRunner) return;

    expect(missionProgressFor(orbRush, runInput({ orbs: 12 }), false).progress).toBe(12);
    expect(missionProgressFor(orbRush, runInput({ orbs: 999 }), false).progress).toBe(orbRush.target);
    expect(missionProgressFor(orbRush, runInput({ orbs: -50 }), false).progress).toBe(0);
    expect(missionProgressFor(orbRush, runInput({ orbs: Number.NaN }), false).progress).toBe(0);
    expect(missionProgressFor(orbRush, runInput({ orbs: 30 }), false).completed).toBe(true);
    expect(missionProgressFor(orbRush, runInput({ orbs: 29 }), false).completed).toBe(false);
    expect(missionProgressFor(ringRunner, runInput({ rings: 3 }), false).progress).toBe(3);
    expect(missionProgressFor(ringRunner, runInput({ rings: 3 }), true).progress).toBe(ringRunner.target);
    expect(missionProgressFor(ringRunner, runInput({ rings: 3 }), true).completed).toBe(true);
  });

  it('getProgress reflects the run input without side effects', () => {
    const { save, missions } = makeMissions();
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: [] };
    const progress = missions.getProgress(runInput({ orbs: 12, rings: 99, distance: 400 }));
    expect(progress.map((p) => p.id)).toEqual(['orb-rush', 'ring-runner', 'distance-800']);
    expect(progress[0].progress).toBe(12);
    expect(progress[0].completed).toBe(false);
    expect(progress[1].progress).toBe(8);
    expect(progress[1].completed).toBe(true);
    expect(progress[2].progress).toBe(400);
    expect(progress[2].completed).toBe(false);
    expect(save.orbs).toBe(0);
    expect(save.missionSession?.completed).toEqual([]);
  });

  it('pays a completed mission exactly once and emits one toast', () => {
    const { save, missions, toasts } = makeMissions();
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: [] };

    const first = missions.evaluate(runInput({ orbs: 40 }));
    expect(first.newlyCompleted.map((m) => m.id)).toEqual(['orb-rush']);
    expect(first.awardedOrbs).toBe(15);
    expect(save.orbs).toBe(15);
    expect(save.missionSession?.completed).toEqual(['orb-rush']);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].kind).toBe('mission');
    expect(toasts[0].message).toContain('Orb Rush');

    const second = missions.evaluate(runInput({ orbs: 40 }));
    expect(second.newlyCompleted).toEqual([]);
    expect(second.awardedOrbs).toBe(0);
    expect(save.orbs).toBe(15);
    expect(toasts).toHaveLength(1);
    // Still shows completed progress for the paid mission.
    expect(second.progress.find((p) => p.id === 'orb-rush')?.completed).toBe(true);
  });

  it('pays several newly completed missions in one run', () => {
    const { save, missions, toasts } = makeMissions();
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: [] };
    const result = missions.evaluate(runInput({ orbs: 60, rings: 10, distance: 1000 }));
    expect(result.newlyCompleted).toHaveLength(3);
    expect(result.awardedOrbs).toBe(15 + 20 + 15);
    expect(save.orbs).toBe(50);
    expect(toasts).toHaveLength(3);
    expect(save.missionSession?.completed).toEqual(['orb-rush', 'ring-runner', 'distance-800']);
  });

  it('does not pay again across RewardSystem runs or reloads', () => {
    const save = defaultSave();
    const events = new EventBus();
    const toasts: { message: string; kind: string }[] = [];
    events.on('toast', (payload) => toasts.push(payload));
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: [] };

    const rewards = new RewardSystem(save, events);
    const first = rewards.finishRun(runInput({ score: 0, orbs: 35, rings: 9, distance: 900 }));
    const missionOrbs = 15 + 20 + 15;
    expect(first.bonusOrbs).toBe(missionOrbs);
    expect(save.orbs).toBe(35 + missionOrbs);
    expect(toasts.filter((t) => t.kind === 'mission')).toHaveLength(3);

    // Simulate a page reload with a fresh RewardSystem on the same saved data.
    const reloaded = new RewardSystem(save, new EventBus());
    reloaded.startSession();
    // The finished session rotated in a fresh set that the same input cannot claim.
    expect(save.missionSession?.ids).toHaveLength(3);
    expect(save.missionSession?.ids).not.toEqual(['orb-rush', 'ring-runner', 'distance-800']);
    expect(save.missionSession?.completed).toEqual([]);
    const second = reloaded.finishRun(runInput({ score: 0, orbs: 35, rings: 9, distance: 900 }));
    expect(second.bonusOrbs).toBe(0);
    expect(save.orbs).toBe(35 + missionOrbs + 35);
  });

  it('does nothing when there is no active session', () => {
    const { save, missions } = makeMissions();
    expect(save.missionSession).toBeNull();
    const result = missions.evaluate(runInput({ orbs: 100, rings: 100 }));
    expect(result).toEqual({ progress: [], awardedOrbs: 0, newlyCompleted: [] });
    expect(save.orbs).toBe(0);
    expect(save.missionSession).toBeNull();
  });

  it('drops unknown completed ids stored in the save', () => {
    const { save, missions } = makeMissions();
    save.missionSession = { ids: ['orb-rush', 'ring-runner', 'distance-800'], completed: ['bogus', 'orb-rush'] };
    const result = missions.evaluate(runInput({ orbs: 40 }));
    expect(save.missionSession?.completed).toEqual(['orb-rush']);
    expect(result.awardedOrbs).toBe(0);
    expect(save.orbs).toBe(0);
  });

  it('uses the mission catalog definitions', () => {
    expect(MISSIONS).toHaveLength(13);
    const { save, missions } = makeMissions();
    save.missionSession = { ids: ['combo-5', 'power-player', 'boost-3'], completed: [] };
    const result = missions.evaluate(runInput({ bestCombo: 5, powerupsUsed: 3, boostsUsed: 3 }));
    expect(result.newlyCompleted.map((m) => m.id)).toEqual(['combo-5', 'power-player', 'boost-3']);
    expect(result.awardedOrbs).toBe(35 + 15 + 20);
  });
});
