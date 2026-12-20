/**
 * Save data: defaults, safe parsing, localStorage persistence, date helpers.
 *
 * OWNER: t09 (persistence hardening). Baseline written by the lead and
 * covered by tests/save.test.ts. Public API is a stable contract.
 *
 * `sanitizeSave` / `parseSave` are pure and never throw: bad or missing
 * fields fall back to defaults, so corrupted localStorage cannot break boot.
 */
import {
  ACHIEVEMENTS,
  DEFAULT_COSMETICS,
  DEFAULT_SETTINGS,
  MISSIONS,
  SAVE,
  isValidItem,
  findShopItem,
  defaultItemId,
} from '../config';
import type {
  DailyState,
  EquippedCosmetics,
  HighScoreEntry,
  LifetimeStats,
  MissionSession,
  OwnedCosmetics,
  QualitySetting,
  SaveData,
  Settings,
  ShopKind,
} from '../types';

// ---------------------------------------------------------------------------
// Date helpers (pure)
// ---------------------------------------------------------------------------

/** Local date key `YYYY-MM-DD` for the given date. */
export function localDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Parse a `YYYY-MM-DD` key into a local Date at midnight, or null when invalid. */
export function parseDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return date;
}

/** Whole-day number of a local date key, or null when invalid. Stable across DST. */
export function dayNumber(key: string): number | null {
  const date = parseDateKey(key);
  if (!date) return null;
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

/** True when `nextKey` is exactly the calendar day after `prevKey`. */
export function isNextDay(prevKey: string, nextKey: string): boolean {
  const a = dayNumber(prevKey);
  const b = dayNumber(nextKey);
  return a !== null && b !== null && b - a === 1;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const STAT_KEYS: (keyof LifetimeStats)[] = [
  'runs',
  'totalDistance',
  'bestDistance',
  'totalOrbs',
  'totalRings',
  'totalShards',
  'maxCombo',
  'bestScore',
  'perfectRingStreak',
  'noHitLongestTime',
  'powerupsUsed',
  'boostsUsed',
  'dailyStreakBest',
  'itemsOwned',
];

const QUALITY_VALUES: QualitySetting[] = ['auto', 'low', 'medium', 'high'];

export function defaultStats(): LifetimeStats {
  const stats = {} as LifetimeStats;
  for (const key of STAT_KEYS) stats[key] = 0;
  return stats;
}

export function defaultOwned(): OwnedCosmetics {
  return {
    skins: [DEFAULT_COSMETICS.skin],
    trails: [DEFAULT_COSMETICS.trail],
    themes: [DEFAULT_COSMETICS.theme],
  };
}

export function defaultEquipped(): EquippedCosmetics {
  return {
    skin: DEFAULT_COSMETICS.skin,
    trail: DEFAULT_COSMETICS.trail,
    theme: DEFAULT_COSMETICS.theme,
  };
}

export function defaultSettings(): Settings {
  return { ...DEFAULT_SETTINGS };
}

export function defaultSave(): SaveData {
  const now = Date.now();
  return {
    version: SAVE.version,
    orbs: 0,
    bestScore: 0,
    highScores: [],
    stats: defaultStats(),
    owned: defaultOwned(),
    equipped: defaultEquipped(),
    settings: defaultSettings(),
    achievements: {},
    daily: { lastClaimDate: null, streak: 0 },
    missionSession: null,
    createdAt: now,
    updatedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Sanitizing
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown, fallback: number, min = 0, max = 1e12): number {
  const n = typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function toCount(value: unknown, fallback = 0): number {
  return Math.floor(toNumber(value, fallback, 0, 1e12));
}

function toBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function toIdList(value: unknown, kind: ShopKind): string[] {
  const fallbackId = defaultItemId(kind);
  const out: string[] = [fallbackId];
  if (!Array.isArray(value)) return out;
  for (const entry of value) {
    if (typeof entry === 'string' && isValidItem(kind, entry) && !out.includes(entry)) {
      out.push(entry);
    }
  }
  return out;
}

function sanitizeHighScores(value: unknown): HighScoreEntry[] {
  if (!Array.isArray(value)) return [];
  const out: HighScoreEntry[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const score = toCount(entry.score);
    const distance = toNumber(entry.distance, 0);
    const date = typeof entry.date === 'string' ? entry.date : '';
    if (score <= 0 && distance <= 0) continue;
    out.push({ score, distance, date });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 5);
}

function sanitizeAchievements(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(value)) return out;
  for (const def of ACHIEVEMENTS) {
    const stamp = value[def.id];
    if (typeof stamp === 'number' && Number.isFinite(stamp) && stamp > 0) {
      out[def.id] = Math.floor(stamp);
    }
  }
  return out;
}

function sanitizeDaily(value: unknown): DailyState {
  if (!isRecord(value)) return { lastClaimDate: null, streak: 0 };
  const rawDate = value.lastClaimDate;
  const lastClaimDate = typeof rawDate === 'string' && parseDateKey(rawDate) !== null ? rawDate : null;
  const streak = lastClaimDate ? Math.min(100000, toCount(value.streak)) : 0;
  return { lastClaimDate, streak };
}

function sanitizeMissionSession(value: unknown): MissionSession | null {
  if (!isRecord(value) || !Array.isArray(value.ids)) return null;
  const ids: string[] = [];
  for (const id of value.ids) {
    if (typeof id === 'string' && MISSIONS.some((m) => m.id === id) && !ids.includes(id)) ids.push(id);
  }
  if (ids.length === 0) return null;
  const completed: string[] = [];
  if (Array.isArray(value.completed)) {
    for (const id of value.completed) {
      if (typeof id === 'string' && ids.includes(id) && !completed.includes(id)) completed.push(id);
    }
  }
  return { ids: ids.slice(0, 3), completed };
}

function sanitizeSettings(value: unknown): Settings {
  const defaults = defaultSettings();
  if (!isRecord(value)) return defaults;
  const quality = QUALITY_VALUES.includes(value.quality as QualitySetting)
    ? (value.quality as QualitySetting)
    : defaults.quality;
  return {
    quality,
    sound: toBool(value.sound, defaults.sound),
    music: toBool(value.music, defaults.music),
    tilt: toBool(value.tilt, defaults.tilt),
  };
}

/** Total number of owned items across all categories. */
export function countOwnedItems(owned: OwnedCosmetics): number {
  return owned.skins.length + owned.trails.length + owned.themes.length;
}

/**
 * Coerce any unknown value into a valid `SaveData`. Never throws.
 * Missing or invalid fields are replaced by defaults; valid fields survive.
 */
export function sanitizeSave(input: unknown): SaveData {
  const base = defaultSave();
  if (!isRecord(input)) return base;

  const owned: OwnedCosmetics = {
    skins: toIdList(input.owned && isRecord(input.owned) ? input.owned.skins : undefined, 'skin'),
    trails: toIdList(input.owned && isRecord(input.owned) ? input.owned.trails : undefined, 'trail'),
    themes: toIdList(input.owned && isRecord(input.owned) ? input.owned.themes : undefined, 'theme'),
  };

  const eq = isRecord(input.equipped) ? input.equipped : {};
  const equipped: EquippedCosmetics = {
    skin: typeof eq.skin === 'string' && owned.skins.includes(eq.skin) ? eq.skin : DEFAULT_COSMETICS.skin,
    trail: typeof eq.trail === 'string' && owned.trails.includes(eq.trail) ? eq.trail : DEFAULT_COSMETICS.trail,
    theme: typeof eq.theme === 'string' && owned.themes.includes(eq.theme) ? eq.theme : DEFAULT_COSMETICS.theme,
  };

  const stats = defaultStats();
  if (isRecord(input.stats)) {
    for (const key of STAT_KEYS) {
      const fallback = 0;
      stats[key] = key === 'runs' || key === 'totalOrbs' || key === 'totalRings' || key === 'totalShards' || key === 'powerupsUsed' || key === 'boostsUsed' || key === 'itemsOwned'
        ? toCount(input.stats[key], fallback)
        : key === 'maxCombo' || key === 'perfectRingStreak' || key === 'dailyStreakBest'
          ? Math.floor(toNumber(input.stats[key], fallback, 0, 100000))
          : toNumber(input.stats[key], fallback);
    }
  }
  // itemsOwned is always derived from the owned lists so it cannot drift.
  stats.itemsOwned = countOwnedItems(owned);

  const highScores = sanitizeHighScores(input.highScores);
  const bestScore = Math.max(toCount(input.bestScore), highScores.length > 0 ? highScores[0].score : 0);

  const now = Date.now();
  const createdAt = toNumber(input.createdAt, now, 1, Number.MAX_SAFE_INTEGER);

  return {
    version: SAVE.version,
    orbs: toCount(input.orbs),
    bestScore,
    highScores,
    stats,
    owned,
    equipped,
    settings: sanitizeSettings(input.settings),
    achievements: sanitizeAchievements(input.achievements),
    daily: sanitizeDaily(input.daily),
    missionSession: sanitizeMissionSession(input.missionSession),
    createdAt,
    updatedAt: toNumber(input.updatedAt, createdAt, 1, Number.MAX_SAFE_INTEGER),
  };
}

/**
 * Parse a raw JSON string from storage. Pure and safe:
 * null, empty, invalid JSON, arrays or garbage all return `defaultSave()`.
 */
export function parseSave(raw: string | null | undefined): SaveData {
  if (typeof raw !== 'string' || raw.length === 0) return defaultSave();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return defaultSave();
  }
  return sanitizeSave(parsed);
}

// ---------------------------------------------------------------------------
// Persistence (localStorage; safely no-ops when unavailable, e.g. in tests)
// ---------------------------------------------------------------------------

function getStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** Load the save from localStorage. Never throws. */
export function loadSave(): SaveData {
  const storage = getStorage();
  if (!storage) return defaultSave();
  try {
    return parseSave(storage.getItem(SAVE.storageKey));
  } catch {
    return defaultSave();
  }
}

/** Write the save to localStorage. Returns false when storage is unavailable or full. */
export function persistSave(data: SaveData): boolean {
  const storage = getStorage();
  if (!storage) return false;
  data.updatedAt = Date.now();
  try {
    storage.setItem(SAVE.storageKey, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** Remove the save from localStorage (used by tests / reset). */
export function clearSave(): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(SAVE.storageKey);
  } catch {
    // ignore
  }
}

/** True when the equipped item exists and is owned (helper for UI/shop). */
export function isEquippedValid(save: SaveData, kind: ShopKind, id: string): boolean {
  const list = kind === 'skin' ? save.owned.skins : kind === 'trail' ? save.owned.trails : save.owned.themes;
  return findShopItem(kind, id) !== undefined && list.includes(id);
}
