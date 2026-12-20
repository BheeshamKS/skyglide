import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, DEFAULT_COSMETICS, SAVE, SKINS } from '../src/config';
import {
  defaultSave,
  isNextDay,
  localDateKey,
  parseSave,
  sanitizeSave,
  countOwnedItems,
} from '../src/systems/save';

describe('parseSave robustness', () => {
  it('returns defaults for empty, null and garbage input', () => {
    for (const raw of [null, undefined, '', '{not json', 'undefined', '"text"', '[]', '42']) {
      const save = parseSave(raw as string | null | undefined);
      expect(save.version).toBe(SAVE.version);
      expect(save.orbs).toBe(0);
      expect(save.bestScore).toBe(0);
      expect(save.highScores).toEqual([]);
      expect(save.owned.skins).toContain(DEFAULT_COSMETICS.skin);
      expect(save.equipped.skin).toBe(DEFAULT_COSMETICS.skin);
      expect(save.daily).toEqual({ lastClaimDate: null, streak: 0 });
      expect(save.missionSession).toBeNull();
    }
  });

  it('keeps valid fields from a partial save', () => {
    const raw = JSON.stringify({
      orbs: 120,
      bestScore: 900,
      settings: { sound: false, music: false },
      equipped: { skin: 'ivory-crane' },
    });
    const save = parseSave(raw);
    expect(save.orbs).toBe(120);
    expect(save.bestScore).toBe(900);
    expect(save.settings.sound).toBe(false);
    expect(save.settings.music).toBe(false);
    // Missing fields fall back to defaults.
    expect(save.settings.quality).toBe(defaultSave().settings.quality);
    expect(save.settings.tilt).toBe(false);
    expect(save.owned.skins).toEqual([DEFAULT_COSMETICS.skin]);
  });

  it('clamps negative / fractional orb counts to non-negative integers', () => {
    expect(parseSave(JSON.stringify({ orbs: -50 })).orbs).toBe(0);
    expect(parseSave(JSON.stringify({ orbs: 12.9 })).orbs).toBe(12);
    expect(parseSave(JSON.stringify({ orbs: 'lots' })).orbs).toBe(0);
  });

  it('drops unknown owned items and keeps the default item', () => {
    const save = parseSave(
      JSON.stringify({
        owned: { skins: ['not-a-skin', 'coral-finch', 'coral-finch'], trails: ['bogus'], themes: [] },
      }),
    );
    expect(save.owned.skins).toEqual([DEFAULT_COSMETICS.skin, 'coral-finch']);
    expect(save.owned.trails).toEqual([DEFAULT_COSMETICS.trail]);
    expect(save.owned.themes).toEqual([DEFAULT_COSMETICS.theme]);
  });

  it('falls back to the default equipped item when it is not owned or unknown', () => {
    const save = parseSave(JSON.stringify({ owned: { skins: ['ivory-crane'] }, equipped: { skin: 'golden-phoenix' } }));
    expect(save.equipped.skin).toBe(DEFAULT_COSMETICS.skin);
    expect(save.equipped.trail).toBe(DEFAULT_COSMETICS.trail);
    expect(save.equipped.theme).toBe(DEFAULT_COSMETICS.theme);

    const owned = parseSave(JSON.stringify({ equipped: { skin: 'coral-finch' } }));
    expect(owned.equipped.skin).toBe(DEFAULT_COSMETICS.skin);
  });

  it('keeps equipped items that are owned', () => {
    const save = parseSave(
      JSON.stringify({
        owned: { skins: ['ivory-crane', 'coral-finch'], trails: ['sunset-ribbon', 'teal-comet'] },
        equipped: { skin: 'coral-finch', trail: 'teal-comet' },
      }),
    );
    expect(save.equipped.skin).toBe('coral-finch');
    expect(save.equipped.trail).toBe('teal-comet');
  });

  it('sorts high scores, keeps the top 5 and derives bestScore', () => {
    const scores = [100, 500, 300, 900, 200, 700, 400].map((score) => ({ score, distance: score / 2, date: '2026-01-01' }));
    const save = parseSave(JSON.stringify({ highScores: scores }));
    expect(save.highScores.map((s) => s.score)).toEqual([900, 700, 500, 400, 300]);
    expect(save.bestScore).toBe(900);
  });

  it('ignores malformed high score entries', () => {
    const save = parseSave(
      JSON.stringify({ highScores: [{ score: 'abc' }, null, { score: 50, distance: 10, date: 'x' }, { distance: 0, score: 0 }] }),
    );
    expect(save.highScores).toEqual([{ score: 50, distance: 10, date: 'x' }]);
  });

  it('keeps only known achievements with positive numeric timestamps', () => {
    const known = ACHIEVEMENTS[0].id;
    const save = parseSave(
      JSON.stringify({
        achievements: { [known]: 1700000000000, 'fake-achievement': 123, [ACHIEVEMENTS[1].id]: 'yes', [ACHIEVEMENTS[2].id]: -5 },
      }),
    );
    expect(save.achievements).toEqual({ [known]: 1700000000000 });
  });

  it('sanitizes daily state', () => {
    expect(parseSave(JSON.stringify({ daily: { lastClaimDate: 'nope', streak: 5 } })).daily).toEqual({
      lastClaimDate: null,
      streak: 0,
    });
    expect(parseSave(JSON.stringify({ daily: { lastClaimDate: '2026-02-28', streak: 3 } })).daily).toEqual({
      lastClaimDate: '2026-02-28',
      streak: 3,
    });
    expect(parseSave(JSON.stringify({ daily: { lastClaimDate: '2026-02-31', streak: 3 } })).daily).toEqual({
      lastClaimDate: null,
      streak: 0,
    });
  });

  it('sanitizes mission sessions', () => {
    expect(parseSave(JSON.stringify({ missionSession: { ids: [], completed: [] } })).missionSession).toBeNull();
    const save = parseSave(
      JSON.stringify({ missionSession: { ids: ['orb-rush', 'bogus', 'orb-rush', 'ring-runner'], completed: ['ring-runner', 'bogus'] } }),
    );
    expect(save.missionSession).toEqual({ ids: ['orb-rush', 'ring-runner'], completed: ['ring-runner'] });
  });

  it('sanitizes settings', () => {
    const save = parseSave(JSON.stringify({ settings: { quality: 'ultra', sound: 'no', music: true, tilt: 1 } }));
    expect(save.settings).toEqual({ quality: 'auto', sound: true, music: true, tilt: false });
    const ok = parseSave(JSON.stringify({ settings: { quality: 'low', sound: false, music: false, tilt: true } }));
    expect(ok.settings).toEqual({ quality: 'low', sound: false, music: false, tilt: true });
  });

  it('derives itemsOwned from owned lists instead of trusting the stored value', () => {
    const save = parseSave(
      JSON.stringify({
        owned: { skins: ['ivory-crane', 'coral-finch'], trails: ['sunset-ribbon'], themes: ['golden-hour'] },
        stats: { itemsOwned: 99, runs: 7 },
      }),
    );
    expect(save.stats.itemsOwned).toBe(4);
    expect(save.stats.runs).toBe(7);
    expect(save.stats.totalDistance).toBe(0);
  });

  it('sanitizeSave accepts an already-sanitized save unchanged in meaning (idempotent)', () => {
    const once = sanitizeSave({ orbs: 42, bestScore: 100, stats: { runs: 2, totalDistance: 300.5 }, owned: { skins: ['coral-finch'] } });
    const twice = sanitizeSave(JSON.parse(JSON.stringify(once)));
    expect(twice).toEqual(once);
  });

  it('every default-owned item is a real catalog item', () => {
    const save = defaultSave();
    expect(save.owned.skins.every((id) => SKINS.some((s) => s.id === id))).toBe(true);
    expect(countOwnedItems(save.owned)).toBe(3);
  });
});

describe('date helpers', () => {
  it('formats local dates as YYYY-MM-DD with zero padding', () => {
    expect(localDateKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(localDateKey(new Date(2026, 11, 31))).toBe('2026-12-31');
  });

  it('detects consecutive days across month and year boundaries', () => {
    expect(isNextDay('2026-01-31', '2026-02-01')).toBe(true);
    expect(isNextDay('2026-12-31', '2027-01-01')).toBe(true);
    expect(isNextDay('2028-02-28', '2028-02-29')).toBe(true);
    expect(isNextDay('2028-02-29', '2028-03-01')).toBe(true);
  });

  it('rejects same-day, skipped and invalid dates', () => {
    expect(isNextDay('2026-03-01', '2026-03-01')).toBe(false);
    expect(isNextDay('2026-03-01', '2026-03-03')).toBe(false);
    expect(isNextDay('2026-03-01', 'not-a-date')).toBe(false);
    expect(isNextDay('2026-02-30', '2026-03-01')).toBe(false);
  });
});
