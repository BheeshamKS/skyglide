import { describe, expect, it } from 'vitest';
import { PLAYER, POWERUPS, UI } from '../src/config';
import type { HighScoreEntry, RunSnapshot, Settings } from '../src/types';
import { defaultSave } from '../src/systems/save';
import {
  buildHearts,
  buildMissionLine,
  buildPowerUpsView,
  formatDistance,
  formatScore,
  getBoostStatus,
  getComboView,
} from '../src/ui/hud';
import {
  INITIAL_SCREEN_STATE,
  buildMissionList,
  countUpAt,
  dailyBadgeView,
  formatTime,
  screenReducer,
  topScores,
} from '../src/ui/screens';
import {
  QUALITY_OPTIONS,
  buildSettingsView,
  isValidQuality,
  resetConfirmLabel,
  setQualitySetting,
  toggleSetting,
} from '../src/ui/settings';
import { MAX_VISIBLE_TOASTS, ToastQueue } from '../src/ui/toast';

function snapshot(overrides: Partial<RunSnapshot> = {}): RunSnapshot {
  return {
    score: 0,
    distance: 0,
    orbs: 0,
    bank: 0,
    hearts: PLAYER.hearts,
    maxHearts: PLAYER.hearts,
    combo: 1,
    comboProgress: 0,
    powerups: { magnet: 0, shield: 0, boost: 0, boostBank: 0 },
    invincible: false,
    speedRatio: 0,
    ...overrides,
  };
}

describe('t07 hud formatting', () => {
  it('formats scores with thousands separators', () => {
    expect(formatScore(0)).toBe('0');
    expect(formatScore(950)).toBe('950');
    expect(formatScore(12345)).toBe('12,345');
    expect(formatScore(1234567.9)).toBe('1,234,567');
  });

  it('clamps bad score input to zero', () => {
    expect(formatScore(-50)).toBe('0');
    expect(formatScore(Number.NaN)).toBe('0');
    expect(formatScore(Number.POSITIVE_INFINITY)).toBe('0');
  });

  it('formats distances in meters', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(999.9)).toBe('999 m');
    expect(formatDistance(1234.5)).toBe('1,234 m');
    expect(formatDistance(-10)).toBe('0 m');
  });

  it('formats run time as m:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65.9)).toBe('1:05');
    expect(formatTime(600)).toBe('10:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
  });
});

describe('t07 combo, hearts and power-up view models', () => {
  it('builds the combo view with clamped progress and max flag', () => {
    const v = getComboView(3, 0.5);
    expect(v.label).toBe('x3');
    expect(v.fraction).toBeCloseTo(0.5);
    expect(v.max).toBe(false);

    expect(getComboView(5, 1.4).max).toBe(true);
    expect(getComboView(5, 1.4).fraction).toBe(1);
    expect(getComboView(0, -0.5).label).toBe('x1');
    expect(getComboView(Number.NaN, Number.NaN).fraction).toBe(0);
  });

  it('builds hearts with lost slots dimmed', () => {
    const full = buildHearts(3, 3);
    expect(full).toHaveLength(3);
    expect(full.every((h) => h.filled && !h.lost)).toBe(true);

    const hurt = buildHearts(1, 3);
    expect(hurt.map((h) => h.lost)).toEqual([false, true, true]);

    expect(buildHearts(9, 3).every((h) => h.filled)).toBe(true);
    expect(buildHearts(-2, 3).every((h) => h.lost)).toBe(true);
    expect(buildHearts(1, 0)).toEqual([]);
  });

  it('builds power-up views in fixed order with timer fractions', () => {
    const idle = buildPowerUpsView({ magnet: 0, shield: 0, boost: 0, boostBank: 0 });
    expect(idle.map((v) => v.type)).toEqual(['magnet', 'shield', 'boost']);
    expect(idle.every((v) => !v.active && v.fraction === 0 && v.remainingText === '')).toBe(true);

    const view = buildPowerUpsView({
      magnet: POWERUPS.magnetDuration / 2,
      shield: POWERUPS.shieldDuration,
      boost: POWERUPS.maxBank / 2,
      boostBank: 0,
    });
    expect(view[0].active).toBe(true);
    expect(view[0].fraction).toBeCloseTo(0.5);
    expect(view[0].remainingText).toBe(`${Math.ceil(POWERUPS.magnetDuration / 2)}s`);
    expect(view[1].fraction).toBe(1);
    expect(view[2].fraction).toBeCloseTo(0.5);
  });

  it('clamps power-up fractions and ignores bad values', () => {
    const view = buildPowerUpsView({ magnet: -4, shield: Number.NaN, boost: POWERUPS.maxBank * 5, boostBank: 0 });
    expect(view[0].active).toBe(false);
    expect(view[1].active).toBe(false);
    expect(view[2].fraction).toBe(1);
    expect(buildPowerUpsView(null).every((v) => !v.active)).toBe(true);
  });

  it('builds boost status for idle, banked and active states', () => {
    expect(getBoostStatus({ magnet: 0, shield: 0, boost: 0, boostBank: 0 })).toMatchObject({
      ready: false,
      active: false,
      label: '',
      charges: 0,
    });

    const ready = getBoostStatus({ magnet: 0, shield: 0, boost: 0, boostBank: POWERUPS.boostPickupSeconds * 2 });
    expect(ready.ready).toBe(true);
    expect(ready.charges).toBe(2);
    expect(ready.label).toContain('×2');

    const active = getBoostStatus({ magnet: 0, shield: 0, boost: 2.2, boostBank: 3.5 });
    expect(active.active).toBe(true);
    expect(active.ready).toBe(false);
    expect(active.label).toBe('3s');
  });
});

describe('t07 active mission line', () => {
  it('returns null without a mission session', () => {
    expect(buildMissionLine({ missionSession: null }, snapshot(), 1)).toBeNull();
  });

  it('tracks the first unfinished mission from the snapshot', () => {
    const save = { missionSession: { ids: ['orb-rush', 'distance-800'], completed: [] } };
    const line = buildMissionLine(save, snapshot({ orbs: 12 }), 1);
    expect(line).not.toBeNull();
    expect(line?.id).toBe('orb-rush');
    expect(line?.progress).toBe(12);
    expect(line?.target).toBe(30);
    expect(line?.label).toBe('12/30');
    expect(line?.completed).toBe(false);
    expect(line?.fraction).toBeCloseTo(12 / 30);
  });

  it('skips completed missions and hides when all are done', () => {
    const save = { missionSession: { ids: ['orb-rush', 'distance-800'], completed: ['orb-rush'] } };
    const line = buildMissionLine(save, snapshot({ distance: 1200 }), 1);
    expect(line?.id).toBe('distance-800');
    expect(line?.progress).toBe(800);
    expect(line?.completed).toBe(true);

    const allDone = { missionSession: { ids: ['orb-rush'], completed: ['orb-rush'] } };
    expect(buildMissionLine(allDone, snapshot(), 1)).toBeNull();
  });

  it('uses the running max combo and falls back to goal text for unseen metrics', () => {
    const combo = buildMissionLine({ missionSession: { ids: ['combo-3'], completed: [] } }, snapshot({ combo: 2 }), 3);
    expect(combo?.progress).toBe(3);
    expect(combo?.completed).toBe(true);

    const rings = buildMissionLine({ missionSession: { ids: ['ring-runner'], completed: [] } }, snapshot(), 1);
    expect(rings?.known).toBe(false);
    expect(rings?.label).toBe('Goal 8');
  });
});

describe('t07 screen state machine', () => {
  it('shows screens and closes sub-screens on a new top-level screen', () => {
    let state = INITIAL_SCREEN_STATE;
    state = screenReducer(state, { type: 'show', screen: 'start' });
    expect(state).toEqual({ screen: 'start', sub: 'none' });

    state = screenReducer(state, { type: 'openSub', sub: 'shop' });
    expect(state).toEqual({ screen: 'start', sub: 'shop' });

    state = screenReducer(state, { type: 'show', screen: 'pause' });
    expect(state).toEqual({ screen: 'pause', sub: 'none' });

    state = screenReducer(state, { type: 'openSub', sub: 'settings' });
    expect(state).toEqual({ screen: 'pause', sub: 'settings' });

    state = screenReducer(state, { type: 'back' });
    expect(state).toEqual({ screen: 'pause', sub: 'none' });
  });

  it('ignores invalid transitions and returns the same object for no-ops', () => {
    const none = INITIAL_SCREEN_STATE;
    expect(screenReducer(none, { type: 'openSub', sub: 'shop' })).toBe(none);
    const start = { screen: 'start' as const, sub: 'none' as const };
    expect(screenReducer(start, { type: 'show', screen: 'start' })).toBe(start);
    expect(screenReducer(start, { type: 'back' })).toBe(start);
    const shop = screenReducer(start, { type: 'openSub', sub: 'shop' });
    expect(screenReducer(shop, { type: 'openSub', sub: 'shop' })).toBe(shop);
  });
});

describe('t07 game over helpers', () => {
  const entries: HighScoreEntry[] = [
    { score: 500, distance: 400, date: '2026-01-01T00:00:00.000Z' },
    { score: 1200, distance: 900, date: '2026-01-02T00:00:00.000Z' },
    { score: 500, distance: 650, date: '2026-01-03T00:00:00.000Z' },
    { score: 0, distance: 0, date: '2026-01-04T00:00:00.000Z' },
    { score: 2500, distance: 2000, date: '2026-01-05T00:00:00.000Z' },
    { score: 800, distance: 700, date: '2026-01-06T00:00:00.000Z' },
    { score: 300, distance: 200, date: '2026-01-07T00:00:00.000Z' },
  ];

  it('sorts the top 5 by score, then distance, and drops empty rows', () => {
    const copy = entries.map((e) => ({ ...e }));
    const top = topScores(entries, 5);
    expect(top).toHaveLength(5);
    expect(top.map((e) => e.score)).toEqual([2500, 1200, 800, 500, 500]);
    expect(top[3].distance).toBe(650);
    expect(top[4].distance).toBe(400);
    expect(entries).toEqual(copy); // input not mutated
  });

  it('handles missing or bad tables', () => {
    expect(topScores(null)).toEqual([]);
    expect(topScores([])).toEqual([]);
    expect(topScores(entries, 0)).toEqual([]);
    expect(topScores([{ score: Number.NaN, distance: Number.NaN, date: '' }])).toEqual([]);
  });

  it('counts up with an ease-out curve and clamps at the ends', () => {
    expect(countUpAt(1000, 0, UI.countUpMs)).toBe(0);
    expect(countUpAt(1000, UI.countUpMs, UI.countUpMs)).toBe(1000);
    expect(countUpAt(1000, UI.countUpMs * 5, UI.countUpMs)).toBe(1000);
    const half = countUpAt(1000, UI.countUpMs / 2, UI.countUpMs);
    expect(half).toBeGreaterThan(500);
    expect(half).toBeLessThan(1000);
    expect(countUpAt(500, 100, 0)).toBe(500);
    expect(countUpAt(-5, 100, 500)).toBe(0);
  });

  it('renders the daily badge claim state for available and claimed days', () => {
    const today = new Date(2026, 5, 20, 12, 0, 0);
    const fresh = dailyBadgeView({ lastClaimDate: null, streak: 0 }, today);
    expect(fresh.available).toBe(true);
    expect(fresh.claimed).toBe(false);
    expect(fresh.day).toBe(1);
    expect(fresh.streak).toBe(1);
    expect(fresh.orbs).toBe(20);

    const claimed = dailyBadgeView({ lastClaimDate: '2026-06-20', streak: 3 }, today);
    expect(claimed.claimed).toBe(true);
    expect(claimed.available).toBe(false);
    expect(claimed.day).toBe(3);
    expect(claimed.streak).toBe(3);

    const nextDay = dailyBadgeView({ lastClaimDate: '2026-06-19', streak: 3 }, today);
    expect(nextDay.available).toBe(true);
    expect(nextDay.day).toBe(4);
    expect(nextDay.streak).toBe(4);

    const gap = dailyBadgeView({ lastClaimDate: '2026-06-10', streak: 5 }, today);
    expect(gap.day).toBe(1);
    expect(gap.streak).toBe(1);

    const wrapped = dailyBadgeView({ lastClaimDate: '2026-06-19', streak: 7 }, today);
    expect(wrapped.day).toBe(1);
    expect(wrapped.streak).toBe(8);
  });

  it('builds the missions list from the session', () => {
    expect(buildMissionList(null)).toEqual([]);
    const list = buildMissionList({ ids: ['orb-rush', 'unknown-id', 'distance-800'], completed: ['orb-rush'] });
    expect(list.map((m) => m.id)).toEqual(['orb-rush', 'distance-800']);
    expect(list[0].completed).toBe(true);
    expect(list[1].completed).toBe(false);
    expect(list[1].rewardOrbs).toBeGreaterThan(0);
  });
});

describe('t07 toast queue', () => {
  it('shows at most four toasts in FIFO order and queues the rest', () => {
    const q = new ToastQueue();
    for (let i = 1; i <= 6; i++) q.enqueue(`msg ${i}`, 'info', 1000);

    const first = q.pump(0);
    expect(first.shown.map((t) => t.message)).toEqual(['msg 1', 'msg 2', 'msg 3', 'msg 4']);
    expect(first.expired).toEqual([]);
    expect(q.visibleCount).toBe(MAX_VISIBLE_TOASTS);
    expect(q.pendingCount).toBe(2);
  });

  it('expires toasts on time and promotes queued toasts in order', () => {
    const q = new ToastQueue();
    q.enqueue('a', 'info', 1000);
    q.enqueue('b', 'info', 2000);
    q.enqueue('c', 'mission', 3000);
    q.enqueue('d', 'daily', 2500);
    q.enqueue('e', 'achievement', 1200);
    q.pump(0);

    // Nothing expires early.
    const mid = q.pump(999);
    expect(mid.expired).toEqual([]);
    expect(mid.shown).toEqual([]);

    // At t=1000, "a" expires and "e" takes the free slot.
    const t1000 = q.pump(1000);
    expect(t1000.expired.map((t) => t.message)).toEqual(['a']);
    expect(t1000.shown.map((t) => t.message)).toEqual(['e']);
    expect(t1000.shown[0].expiresAt).toBe(2200);
    expect(q.pendingCount).toBe(0);

    // At t=2000, "b" and "e" both expired; nothing is queued.
    const t2000 = q.pump(2000);
    expect(t2000.expired.map((t) => t.message)).toEqual(['b']);

    const t2200 = q.pump(2200);
    expect(t2200.expired.map((t) => t.message)).toEqual(['e']);

    const t2500 = q.pump(2500);
    expect(t2500.expired.map((t) => t.message)).toEqual(['d']);

    const t3000 = q.pump(3000);
    expect(t3000.expired.map((t) => t.message)).toEqual(['c']);
    expect(q.visibleCount).toBe(0);
    expect(q.nextExpiry(3000)).toBeNull();
  });

  it('reports the next expiry and immediate work when slots are free', () => {
    const q = new ToastQueue(2);
    q.enqueue('a', 'info', 500);
    q.enqueue('b', 'info', 800);
    q.enqueue('c', 'info', 400);
    expect(q.nextExpiry(0)).toBe(0);
    q.pump(0);
    expect(q.nextExpiry(100)).toBe(500);
    expect(q.nextExpiry(600)).toBe(600);
    const at500 = q.pump(500);
    expect(at500.expired.map((t) => t.message)).toEqual(['a']);
    expect(at500.shown.map((t) => t.message)).toEqual(['c']);
    expect(q.nextExpiry(500)).toBe(800);
  });

  it('uses the default duration for invalid values and supports clear', () => {
    const q = new ToastQueue(1, UI.toastMs);
    q.enqueue('bad', 'info', Number.NaN);
    const shown = q.pump(100);
    expect(shown.shown[0].durationMs).toBe(UI.toastMs);
    expect(shown.shown[0].expiresAt).toBe(100 + UI.toastMs);
    q.clear();
    expect(q.visibleCount).toBe(0);
    expect(q.pendingCount).toBe(0);
  });
});

describe('t07 settings toggles', () => {
  const base: Settings = { quality: 'auto', sound: true, music: true, tilt: false };

  it('toggles booleans without mutating the input', () => {
    const next = toggleSetting(base, 'sound');
    expect(next.sound).toBe(false);
    expect(base.sound).toBe(true);
    expect(next).not.toBe(base);
    expect(toggleSetting(next, 'sound').sound).toBe(true);
    expect(toggleSetting(base, 'music').music).toBe(false);
    expect(toggleSetting(base, 'tilt').tilt).toBe(true);
  });

  it('changes quality and ignores invalid values', () => {
    expect(setQualitySetting(base, 'high').quality).toBe('high');
    expect(setQualitySetting(base, 'bogus' as never).quality).toBe('auto');
    expect(isValidQuality('auto')).toBe(true);
    expect(isValidQuality('low')).toBe(true);
    expect(isValidQuality('medium')).toBe(true);
    expect(isValidQuality('high')).toBe(true);
    expect(isValidQuality('ultra')).toBe(false);
    expect(isValidQuality(3)).toBe(false);
  });

  it('builds the settings view with all four quality options', () => {
    const view = buildSettingsView({ quality: 'medium', sound: false, music: true, tilt: true });
    expect(view.quality).toBe('medium');
    expect(view.sound).toBe(false);
    expect(view.music).toBe(true);
    expect(view.tilt).toBe(true);
    expect(view.qualityOptions.map((o) => o.label)).toEqual(['Auto', 'Low', 'Medium', 'High']);
    expect(view.qualityDescription).toBe(QUALITY_OPTIONS.find((o) => o.value === 'medium')?.description);

    const fallback = buildSettingsView(null);
    expect(fallback.quality).toBe('auto');
    expect(fallback.sound).toBe(true);
    expect(fallback.music).toBe(true);
    expect(fallback.tilt).toBe(false);
    expect(buildSettingsView({ ...base, quality: 'nope' as never }).quality).toBe('auto');
  });

  it('labels the reset button idle and confirm states', () => {
    expect(resetConfirmLabel(false)).toBe('Reset progress');
    expect(resetConfirmLabel(true)).toContain('confirm');
  });
});

describe('t07 save defaults sanity', () => {
  it('provides a session slot for missions and default settings', () => {
    const save = defaultSave();
    expect(save.settings.quality).toBe('auto');
    expect(buildSettingsView(save.settings).tilt).toBe(false);
    expect(buildMissionList(save.missionSession)).toEqual([]);
  });
});
