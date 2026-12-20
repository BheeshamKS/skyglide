import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACHIEVEMENTS, SAVE } from '../src/config';
import {
  SAVE_DEBOUNCE_MS,
  SAVE_SCHEMA_VERSION,
  clearSave,
  defaultSave,
  flushSave,
  loadSave,
  migrateSave,
  parseSave,
  persistSave,
  sanitizeSave,
  scheduleSave,
} from '../src/systems/save';
import type { SaveData } from '../src/types';

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  setCalls = 0;
  throwOnGet = false;
  throwOnSet = false;
  throwOnRemove = false;

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    if (this.throwOnGet) throw new Error('SecurityError');
    const value = this.map.get(key);
    return value === undefined ? null : value;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    if (this.throwOnRemove) throw new Error('SecurityError');
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    this.setCalls++;
    if (this.throwOnSet) throw new Error('QuotaExceededError');
    this.map.set(key, value);
  }
}

afterEach(() => {
  flushSave();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('save parsing and migration', () => {
  it('falls back to defaults for corrupt JSON', () => {
    for (const raw of ['{not json', '{"orbs":', 'undefined', '"text"', '[]', '42', 'null', '', null, undefined]) {
      const save = parseSave(raw);
      expect(save.version).toBe(SAVE_SCHEMA_VERSION);
      expect(save.orbs).toBe(0);
      expect(save.bestScore).toBe(0);
      expect(save.highScores).toEqual([]);
      expect(save.stats.runs).toBe(0);
      expect(save.daily).toEqual({ lastClaimDate: null, streak: 0 });
      expect(save.missionSession).toBeNull();
    }
  });

  it('migrates missing / version 0 / version 1 data and drops legacy root keys', () => {
    const rawV0 = JSON.stringify({
      orbs: 55,
      bestScore: 300,
      bestCombo: 4,
      soundOn: false,
      daily: { lastClaimDate: '2026-03-01', streak: 3 },
    });
    for (const raw of [rawV0, JSON.stringify({ ...JSON.parse(rawV0), version: 0 })]) {
      const save = parseSave(raw);
      expect(save.version).toBe(SAVE_SCHEMA_VERSION);
      expect(save.orbs).toBe(55);
      expect(save.bestScore).toBe(300);
      expect(save.daily).toEqual({ lastClaimDate: '2026-03-01', streak: 3 });
      expect(save.achievements).toEqual({});
      expect(save.missionSession).toBeNull();
      const text = JSON.stringify(save);
      expect(text).not.toContain('bestCombo');
      expect(text).not.toContain('soundOn');
    }

    const v1 = migrateSave({
      version: 1,
      orbs: 12,
      owned: { skins: ['ivory-crane', 'coral-finch'] },
      settings: { sound: false, music: true },
    });
    expect(v1.version).toBe(SAVE_SCHEMA_VERSION);
    expect(v1.orbs).toBe(12);
    expect(v1.owned.skins).toEqual(['ivory-crane', 'coral-finch']);
    expect(v1.daily).toEqual({ lastClaimDate: null, streak: 0 });
    expect(v1.achievements).toEqual({});
    expect(v1.missionSession).toBeNull();
    expect(v1.stats.itemsOwned).toBe(4);
  });

  it('parses unknown future versions best-effort', () => {
    const save = migrateSave({
      version: SAVE.version + 50,
      orbs: 77,
      bestScore: 900,
      futureField: 'drop me',
      settings: { quality: 'low', sound: false, music: false, tilt: true },
    });
    expect(save.version).toBe(SAVE_SCHEMA_VERSION);
    expect(save.orbs).toBe(77);
    expect(save.bestScore).toBe(900);
    expect(save.settings).toEqual({ quality: 'low', sound: false, music: false, tilt: true });
    expect(JSON.stringify(save)).not.toContain('futureField');
  });

  it('treats a non-numeric version as version 0 and migrates it', () => {
    const save = parseSave(JSON.stringify({ version: 'banana', orbs: 9 }));
    expect(save.version).toBe(SAVE_SCHEMA_VERSION);
    expect(save.orbs).toBe(9);
  });

  it('merges defaults so missing fields get default values', () => {
    const save = parseSave(JSON.stringify({ orbs: 40, settings: { sound: false } }));
    const defaults = defaultSave();
    expect(save.orbs).toBe(40);
    expect({ ...save.stats, itemsOwned: 0 }).toEqual(defaults.stats);
    expect(save.stats.itemsOwned).toBe(3);
    expect(save.owned).toEqual(defaults.owned);
    expect(save.equipped).toEqual(defaults.equipped);
    expect(save.settings).toEqual({ ...defaults.settings, sound: false });
    expect(save.achievements).toEqual({});
    expect(save.daily).toEqual(defaults.daily);
    expect(save.missionSession).toBeNull();
    expect(save.highScores).toEqual([]);
    expect(save.createdAt).toBeGreaterThan(0);
  });

  it('clamps huge, NaN and Infinity numbers and survives deep garbage', () => {
    const huge = sanitizeSave({
      orbs: 1e300,
      bestScore: Number.POSITIVE_INFINITY,
      stats: { runs: Number.NaN, totalDistance: Number.POSITIVE_INFINITY, maxCombo: -12 },
      createdAt: -5,
      updatedAt: Number.NaN,
    });
    expect(huge.orbs).toBe(1e12);
    expect(huge.bestScore).toBe(0);
    expect(huge.stats.runs).toBe(0);
    expect(huge.stats.totalDistance).toBe(0);
    expect(huge.stats.maxCombo).toBe(0);
    expect(huge.createdAt).toBeGreaterThan(0);
    expect(huge.updatedAt).toBe(huge.createdAt);

    const parsedHuge = parseSave(JSON.stringify({ orbs: 1e300 }));
    expect(parsedHuge.orbs).toBeLessThanOrEqual(1e12);

    const known = ACHIEVEMENTS[0].id;
    const garbage = sanitizeSave({
      owned: 'nope',
      equipped: [],
      stats: { runs: 'many', totalDistance: {}, maxCombo: [] },
      settings: [],
      daily: 'today',
      missionSession: { ids: 'nope', completed: {} },
      highScores: [1, null, 'x', { score: 'abc' }, { score: 5, distance: Number.NaN, date: [] }],
      achievements: { [known]: Number.POSITIVE_INFINITY, fake: 123 },
      orbs: {},
    });
    expect(garbage.owned.skins.length).toBe(1);
    expect(garbage.stats.runs).toBe(0);
    expect(garbage.stats.itemsOwned).toBe(3);
    expect(garbage.settings.quality).toBe(defaultSave().settings.quality);
    expect(garbage.daily).toEqual({ lastClaimDate: null, streak: 0 });
    expect(garbage.missionSession).toBeNull();
    expect(garbage.achievements).toEqual({});
    expect(garbage.orbs).toBe(0);
    expect(garbage.highScores).toEqual([{ score: 5, distance: 0, date: '' }]);
  });
});

describe('save persistence', () => {
  it('round-trips persistSave -> loadSave with an in-memory storage mock and updates updatedAt', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const save = defaultSave();
    save.orbs = 321;
    save.bestScore = 4200;
    save.updatedAt = 1;
    const before = Date.now();
    expect(persistSave(save)).toBe(true);
    expect(storage.setCalls).toBe(1);
    expect(save.updatedAt).toBeGreaterThanOrEqual(before);

    const loaded = loadSave();
    expect(loaded.orbs).toBe(321);
    expect(loaded.bestScore).toBe(4200);
    expect(loaded.version).toBe(SAVE_SCHEMA_VERSION);
    expect(loaded.updatedAt).toBe(save.updatedAt);

    clearSave();
    expect(loadSave().orbs).toBe(0);
  });

  it('returns defaults when stored data is corrupt', () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE.storageKey, '{broken json');
    vi.stubGlobal('localStorage', storage);
    const save = loadSave();
    expect(save.orbs).toBe(0);
    expect(save.version).toBe(SAVE_SCHEMA_VERSION);
  });

  it('catches quota errors without throwing', () => {
    const storage = new MemoryStorage();
    storage.throwOnSet = true;
    vi.stubGlobal('localStorage', storage);
    const save = defaultSave();
    save.orbs = 10;
    expect(() => persistSave(save)).not.toThrow();
    expect(persistSave(save)).toBe(false);
    expect(storage.setCalls).toBeGreaterThanOrEqual(1);
    expect(() => loadSave()).not.toThrow();
  });

  it('handles a throwing localStorage getter with the memory fallback', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      expect(() => loadSave()).not.toThrow();
      expect(loadSave().orbs).toBe(0);
      const save = defaultSave();
      save.orbs = 88;
      expect(persistSave(save)).toBe(true);
      expect(loadSave().orbs).toBe(88);
      expect(() => clearSave()).not.toThrow();
      expect(loadSave().orbs).toBe(0);
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  it('handles a throwing getItem / removeItem on storage', () => {
    const storage = new MemoryStorage();
    storage.throwOnGet = true;
    storage.throwOnRemove = true;
    vi.stubGlobal('localStorage', storage);
    expect(() => loadSave()).not.toThrow();
    expect(loadSave().orbs).toBe(0);
    expect(() => clearSave()).not.toThrow();
  });

  it('debounced write fires once with the latest data', () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const save = defaultSave();
    for (let i = 1; i <= 5; i++) {
      save.orbs = i;
      scheduleSave(save, SAVE_DEBOUNCE_MS);
    }
    expect(storage.setCalls).toBe(0);
    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS - 1);
    expect(storage.setCalls).toBe(0);
    vi.advanceTimersByTime(1);
    expect(storage.setCalls).toBe(1);
    expect(loadSave().orbs).toBe(5);

    vi.advanceTimersByTime(SAVE_DEBOUNCE_MS * 4);
    expect(storage.setCalls).toBe(1);
  });

  it('flushSave writes a pending debounced save immediately and cancels the timer', () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const save = defaultSave();
    save.orbs = 44;
    scheduleSave(save, 500);
    expect(flushSave()).toBe(true);
    expect(storage.setCalls).toBe(1);
    expect(loadSave().orbs).toBe(44);
    vi.advanceTimersByTime(1000);
    expect(storage.setCalls).toBe(1);
    expect(flushSave()).toBe(false);
  });

  it('clearSave cancels a pending debounced write', () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const save = defaultSave();
    scheduleSave(save, 200);
    clearSave();
    vi.advanceTimersByTime(500);
    expect(storage.setCalls).toBe(0);
  });

  it('does not throw when persistSave receives an untyped object from corrupt callers', () => {
    vi.useFakeTimers();
    const storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
    const save: SaveData = defaultSave();
    save.orbs = 7;
    scheduleSave(save);
    expect(() => vi.runAllTimers()).not.toThrow();
    expect(storage.setCalls).toBe(1);
  });
});
