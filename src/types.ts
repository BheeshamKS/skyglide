/**
 * Shared types and contracts for Skyglide.
 *
 * OWNER: lead. Workers must not edit this file.
 * If a contract is missing, ask the lead in the merge pass.
 */

// ---------------------------------------------------------------------------
// Enums / unions
// ---------------------------------------------------------------------------

/** Top-level game phases driven by `GameState`. */
export type GamePhase = 'loading' | 'menu' | 'playing' | 'paused' | 'gameover';

/** Effective render quality. */
export type QualityLevel = 'low' | 'medium' | 'high';
/** User-facing quality setting (`auto` picks a level and may downgrade it). */
export type QualitySetting = 'auto' | QualityLevel;

export type PickupType = 'orb' | 'ring' | 'shard';
export type ObstacleType = 'pillar' | 'windRing' | 'stormCloud';
export type PowerUpType = 'magnet' | 'shield' | 'boost';

export type ShopKind = 'skin' | 'trail' | 'theme';

export type ToastKind = 'info' | 'achievement' | 'mission' | 'daily' | 'warning' | 'reward';

/** Screens owned by `ui/screens.ts`. `none` hides every overlay (HUD only). */
export type ScreenName = 'none' | 'start' | 'pause' | 'gameover';

/** Discrete input actions delivered through the `InputSystem` callback. */
export type InputAction = 'pause' | 'boost';

/** Result of `GameState.applyHit()`. */
export type HitOutcome = 'ignored' | 'shielded' | 'hit' | 'dead';

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/** Live steering state, updated in place by `InputSystem` every frame. */
export interface InputState {
  /** -1 (left) .. 1 (right). */
  steerX: number;
  /** -1 (down) .. 1 (up). */
  steerY: number;
  boostHeld: boolean;
  /** True while the player steers with mouse/touch/tilt instead of keys. */
  usingPointer: boolean;
}

// ---------------------------------------------------------------------------
// Catalog definitions (data lives in `src/config.ts`)
// ---------------------------------------------------------------------------

export type SkinPattern = 'solid' | 'stripes' | 'gradient' | 'facet';

export interface SkinDef {
  kind: 'skin';
  id: string;
  name: string;
  description: string;
  /** Price in orbs. 0 = owned by default. */
  price: number;
  colors: {
    primary: string;
    secondary: string;
    accent: string;
    glow: string;
  };
  pattern: SkinPattern;
}

export type TrailStyle = 'ribbon' | 'sparkle' | 'comet' | 'embers';

export interface TrailDef {
  kind: 'trail';
  id: string;
  name: string;
  description: string;
  price: number;
  /** Gradient from head (near player) to tail. */
  colors: [string, string];
  style: TrailStyle;
  width: number;
}

/** One time-of-day palette of a sky theme. */
export interface SkyPalette {
  /** Zenith color. */
  top: string;
  /** Mid-sky / horizon color. */
  horizon: string;
  /** Color below the horizon (lower hemisphere). */
  bottom: string;
  /** Sun / moon disc color. */
  sun: string;
  cloudLit: string;
  cloudShadow: string;
  fog: string;
  /** 0..1 visibility of stars. */
  starAlpha: number;
  /** Overall light intensity hint 0..1 (lets lights dim at night). */
  light: number;
}

export interface SkyThemeDef {
  kind: 'theme';
  id: string;
  name: string;
  description: string;
  price: number;
  /** Accent color for UI highlights when this theme is equipped / previewed. */
  accent: string;
  /** The sky shader lerps through these four key palettes over the day cycle. */
  palettes: {
    sunset: SkyPalette;
    dusk: SkyPalette;
    night: SkyPalette;
    dawn: SkyPalette;
  };
}

export type ShopItem = SkinDef | TrailDef | SkyThemeDef;

export interface BuyResult {
  ok: boolean;
  reason?: 'unknown' | 'owned' | 'insufficient';
  item?: ShopItem;
}

// ---------------------------------------------------------------------------
// Achievements, missions, daily, shop
// ---------------------------------------------------------------------------

/** Numeric lifetime stats persisted in the save. Achievement goals read these. */
export interface LifetimeStats {
  runs: number;
  totalDistance: number;
  bestDistance: number;
  totalOrbs: number;
  totalRings: number;
  totalShards: number;
  maxCombo: number;
  bestScore: number;
  perfectRingStreak: number;
  noHitLongestTime: number;
  powerupsUsed: number;
  boostsUsed: number;
  dailyStreakBest: number;
  itemsOwned: number;
}

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
  /** Lifetime stat compared against `goal`. */
  stat: keyof LifetimeStats;
  goal: number;
}

/** Fields of `RunEndInput` a mission can read. */
export type MissionMetric =
  | 'orbs'
  | 'rings'
  | 'shards'
  | 'distance'
  | 'bestCombo'
  | 'powerupsUsed'
  | 'boostsUsed'
  | 'noHitTime'
  | 'score'
  | 'bestRingStreak';

export interface MissionDef {
  id: string;
  title: string;
  description: string;
  metric: MissionMetric;
  target: number;
  rewardOrbs: number;
}

export interface MissionProgress {
  id: string;
  title: string;
  description: string;
  progress: number;
  target: number;
  completed: boolean;
  rewardOrbs: number;
}

/** Raw inputs used to evaluate missions and lifetime stats when a run ends. */
export type RunEndInput = Record<MissionMetric, number> & {
  time: number;
  hits: number;
};

export interface DailyRewardDef {
  /** 1-based day inside the 7-day cycle. */
  day: number;
  orbs: number;
  label: string;
}

export interface DailyClaimResult {
  /** Current login streak (1, 2, ... continues past 7). */
  streak: number;
  /** Day inside the 7-day cycle, 1..7. */
  day: number;
  orbs: number;
}

export interface DailyState {
  /** Local date key `YYYY-MM-DD` of the last claimed reward, or null. */
  lastClaimDate: string | null;
  /** Consecutive-day streak. */
  streak: number;
}

// ---------------------------------------------------------------------------
// Save data & settings
// ---------------------------------------------------------------------------

export interface Settings {
  quality: QualitySetting;
  sound: boolean;
  music: boolean;
  /** Gyro tilt steering (mobile). */
  tilt: boolean;
}

export interface HighScoreEntry {
  score: number;
  distance: number;
  /** ISO date string. */
  date: string;
}

export interface OwnedCosmetics {
  skins: string[];
  trails: string[];
  themes: string[];
}

export interface EquippedCosmetics {
  skin: string;
  trail: string;
  theme: string;
}

export interface MissionSession {
  /** Mission ids active for this browser session. */
  ids: string[];
  /** Ids already completed (and paid out) during this session. */
  completed: string[];
}

export interface SaveData {
  version: number;
  orbs: number;
  bestScore: number;
  /** Top 5, sorted by score descending. */
  highScores: HighScoreEntry[];
  stats: LifetimeStats;
  owned: OwnedCosmetics;
  equipped: EquippedCosmetics;
  settings: Settings;
  /** Achievement id -> unlock timestamp (ms since epoch). */
  achievements: Record<string, number>;
  daily: DailyState;
  missionSession: MissionSession | null;
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Run state snapshots & results
// ---------------------------------------------------------------------------

/** Power-up timers, all in seconds. 0 = inactive. */
export interface ActivePowerUps {
  magnet: number;
  shield: number;
  /** Active boost time remaining (invincible + faster). */
  boost: number;
  /** Stored boost seconds waiting for the boost input (Space / button). */
  boostBank: number;
}

/** Per-frame data the HUD reads. See `GameState.snapshot()`. */
export interface RunSnapshot {
  score: number;
  distance: number;
  /** Orbs collected during this run. */
  orbs: number;
  /** Orbs owned in total (save bank). */
  bank: number;
  hearts: number;
  maxHearts: number;
  combo: number;
  comboProgress: number;
  powerups: ActivePowerUps;
  invincible: boolean;
  speedRatio: number;
}

/** Summary returned by `RewardSystem.finishRun()` and shown on the game-over screen. */
export interface RunResult {
  score: number;
  bestScore: number;
  isNewBest: boolean;
  distance: number;
  time: number;
  hits: number;
  orbsCollected: number;
  /** Total orbs added to the bank from this run (collected + bonuses + mission rewards). */
  orbsEarned: number;
  bonusOrbs: number;
  rings: number;
  shards: number;
  bestCombo: number;
  missions: MissionProgress[];
  newAchievements: AchievementDef[];
}

/** Frame data passed to `Player.update()`. */
export interface PlayerFrame {
  /** Current forward speed in world units (= meters) per second. */
  speed: number;
  /** 0..1, where 1 = max cruising speed. Drives FOV and animation intensity. */
  speedRatio: number;
  boosting: boolean;
  invincible: boolean;
  hasShield: boolean;
}

// ---------------------------------------------------------------------------
// UI contract
// ---------------------------------------------------------------------------

/** Callbacks the UI uses to talk to the game. Built by `Game`. */
export interface UIActions {
  play(): void;
  pause(): void;
  resume(): void;
  restart(): void;
  quitToMenu(): void;
  /** Triggered by the on-screen boost button (mobile). */
  boost(): void;
  updateSettings(patch: Partial<Settings>): void;
  buy(kind: ShopKind, id: string): BuyResult;
  equip(kind: ShopKind, id: string): boolean;
  /** Live save data (read-only usage: UI must not mutate it). */
  getSave(): SaveData;
}

export interface ToastMessage {
  message: string;
  kind: ToastKind;
}
