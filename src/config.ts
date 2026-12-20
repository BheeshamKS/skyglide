/**
 * Skyglide tuning file. ALL tunable values live here.
 *
 * OWNER: lead. Workers must not edit this file: send config change requests
 * to the lead; they are applied in the merge pass.
 */
import type {
  AchievementDef,
  DailyRewardDef,
  MissionDef,
  QualityLevel,
  QualitySetting,
  ShopKind,
  ShopItem,
  SkinDef,
  SkyPalette,
  SkyThemeDef,
  TrailDef,
} from './types';

// ---------------------------------------------------------------------------
// General
// ---------------------------------------------------------------------------

export const GAME = {
  title: 'Skyglide',
  version: '0.1.0',
} as const;

// ---------------------------------------------------------------------------
// World coordinates & flight corridor
// Forward is -Z. The player flies near z = 0; the world scrolls toward +Z.
// ---------------------------------------------------------------------------

export const FLIGHT = {
  /** Player z position. The player never moves in z. */
  playerZ: 0,
  /** Player start x: the centre of the lane at offset -1 (lane spacing 3.7, four lanes). */
  startX: -1.85,
  /** World objects are spawned at this z (ahead of the player). */
  spawnZ: -230,
  /** World objects are recycled once z passes this value (behind the camera). */
  recycleZ: 16,
  /** Steering bounds: x in [-halfWidth, +halfWidth], y in [centerY - halfHeight, centerY + halfHeight]. */
  bounds: {
    halfWidth: 9,
    centerY: 3.2,
    halfHeight: 4.2,
  },
  /** 1 world unit equals 1 meter for distance / score. */
  metersPerUnit: 1,
} as const;

// ---------------------------------------------------------------------------
// Speed (units = meters per second)
// ---------------------------------------------------------------------------

export const SPEED = {
  /** Cruising speed at distance 0. */
  start: 46,
  /** Cruising speed reached at SPEED.rampDistance. */
  max: 96,
  /** Distance (m) over which speed ramps linearly from start to max. */
  rampDistance: 3600,
  /** Forward speed multiplier while boost is active. */
  boostMultiplier: 1.55,
  /** Speed multiplier while slowed by a storm cloud. */
  stormSlowFactor: 0.55,
  /** Seconds slow lasts after hitting a storm cloud. */
  stormSlowDuration: 1.5,
  /** World drift speed used on the menu / game-over background. */
  menuDrift: 16,
  /** World drift speed on the game-over screen. */
  gameOverDrift: 7,
} as const;

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

export const PLAYER = {
  hearts: 3,
  /** Collision sphere radius of the player. */
  collisionRadius: 0.85,
  /** Lateral (x) steering speed in units/s at full stick. */
  steerSpeedX: 27,
  /** Vertical (y) steering speed in units/s at full stick. */
  steerSpeedY: 19,
  /** How quickly velocity follows the stick input (1/s). Higher = snappier. */
  steerAccel: 10,
  /** Max visual bank (roll) angle in radians when steering sideways. */
  bankMax: 0.65,
  /** Max visual pitch angle in radians when steering up/down. */
  pitchMax: 0.32,
  /** Idle bob amplitude (units) and speed (rad/s). */
  bobAmplitude: 0.14,
  bobSpeed: 2.2,
  /** Wing flap frequency (flaps per second) at low / high speed. */
  flapRateMin: 2.6,
  flapRateMax: 4.2,
  /** Seconds of invincibility after a normal hit. */
  hitInvincible: 1.6,
  /** Seconds of grace after a shield absorbs a hit. */
  shieldGrace: 0.9,
  /** Flicker frequency (Hz) of the invincibility blink. */
  blinkHz: 12,
} as const;

// ---------------------------------------------------------------------------
// Chase camera
// ---------------------------------------------------------------------------

export const CAMERA = {
  near: 0.1,
  far: 900,
  /** Vertical field of view (degrees) at cruising speed. */
  fovBase: 62,
  /** Extra FOV (degrees) at max cruising speed. */
  fovSpeedBoost: 6,
  /** Extra FOV (degrees) while boost is active. */
  fovBoost: 7,
  /** FOV smoothing rate (1/s). */
  fovLerp: 3.5,
  /** Camera offset from the player when settled. */
  offset: { x: 0, y: 2.3, z: 8.6 },
  /** Fraction of the player's x/y offset the camera follows (adds depth). */
  followFactorX: 0.55,
  followFactorY: 0.45,
  /** Look-at point relative to the player. */
  lookAhead: -16,
  lookY: 1.2,
  /** Position/look smoothing rate (1/s). Higher = tighter follow. */
  followLag: 5.5,
  lookLag: 7,
  /** Screen shake: trauma added per hit (0..1) and decay per second. */
  shakeHit: 0.55,
  shakeDecay: 1.6,
  shakeMaxOffset: 0.35,
  shakeMaxRoll: 0.035,
} as const;

// ---------------------------------------------------------------------------
// Combo & scoring
// ---------------------------------------------------------------------------

export const COMBO = {
  maxMultiplier: 5,
  /** Combo progress (0..1) added per pickup. 1.0 = next multiplier level. */
  orbStep: 0.085,
  ringStep: 0.3,
  shardStep: 0.2,
  /** Multiplier levels lost on a hit (1 = drop one level). */
  hitDecay: 1,
} as const;

export const SCORING = {
  /** Points per meter of distance. */
  distancePointsPerMeter: 1,
  /** Base points per pickup, multiplied by the current combo multiplier. */
  orbPoints: 10,
  ringPoints: 30,
  shardPoints: 200,
  /** High-score table size. */
  highScoreCount: 5,
} as const;

// ---------------------------------------------------------------------------
// Power-ups
// ---------------------------------------------------------------------------

export const POWERUPS = {
  magnetRadius: 11,
  magnetDuration: 8,
  shieldDuration: 12,
  /** Seconds of boost added to the boost bank per Boost pickup. */
  boostPickupSeconds: 3.5,
  /** Max seconds that can be banked. */
  maxBank: 10.5,
  /** Minimum gap (seconds) between boost pickups spawned. */
  spawnCooldown: 9,
} as const;

// ---------------------------------------------------------------------------
// Pickups
// ---------------------------------------------------------------------------

export const PICKUPS = {
  orbRadius: 0.48,
  orbCollectZ: 1.4,
  ringRadius: 2.2,
  ringTube: 0.16,
  /** Player must pass within this 2D distance of the ring center to count as "through". */
  ringPassRadius: 2.05,
  shardRadius: 0.6,
  /** Fraction of spawned orbs that get pulled when Magnet is off: 0 (none). */
  orbMagnetPullSpeed: 34,
  orbSpinSpeed: 2.2,
  ringSpinSpeed: 0.7,
  /** Visual: how strongly orbs pulse (scale). */
  orbPulse: 0.12,
} as const;

// ---------------------------------------------------------------------------
// Obstacles
// ---------------------------------------------------------------------------

export const OBSTACLES = {
  pillarRadius: 1.15,
  pillarHeight: 7.5,
  windRingRadius: 3.0,
  windRingTube: 0.32,
  /** 2D distance from the wind ring center to its spinning blades. */
  windRingBladeCount: 4,
  windRingSpinSpeed: 1.6,
  stormCloudRadius: 2.7,
  stormCloudScale: 1.0,
} as const;

// ---------------------------------------------------------------------------
// Spawning / chunks
// ---------------------------------------------------------------------------

export const SPAWN = {
  /** Length of one chunk along z (units). */
  chunkLength: 46,
  /** Distance ahead of the player at which new chunk content is placed (must be >= far fog / camera view). */
  aheadZ: 230,
  /** Distance (m) over which difficulty goes from 0 to 1. */
  difficultyDistance: 3200,
  /** Chance that a chunk is a calm "breather" (no obstacles) once past the intro. */
  breatherChance: 0.16,
  /** No obstacles spawn before this distance. */
  introDistance: 180,
  /** Min gap between consecutive obstacles inside a pattern (units). */
  obstacleGap: 11,
  /** Chance per chunk to try spawning a star shard. */
  shardChance: 0.14,
  /** Chance per obstacle-free lane to place an orb trail. */
  orbTrailChance: 0.55,
  /** Number of orbs in a straight trail. */
  orbTrailLength: 7,
  /** Spacing between orbs in a trail. */
  orbTrailSpacing: 3.4,
  /** Chance per chunk to try spawning a ring. */
  ringChance: 0.42,
  /** Chance per chunk to try spawning a power-up (also limited by POWERUPS.spawnCooldown). */
  powerUpChance: 0.1,
  /** Inset from the flight bounds for spawning gameplay objects. */
  edgeMargin: 1.6,
} as const;

// ---------------------------------------------------------------------------
// Sky / time of day
// ---------------------------------------------------------------------------

export const SKY = {
  /** Seconds for one full sunset -> dusk -> night -> dawn -> sunset cycle. */
  cycleSeconds: 150,
  /** Start offset in the cycle (0 = sunset, 0.25 = dusk, 0.5 = night, 0.75 = dawn). */
  startTime: 0.06,
  /** Key palette order around the cycle. */
  keyOrder: ['sunset', 'dusk', 'night', 'dawn'] as const,
  /** Fog distance used in the world (near, far). */
  fogNear: 55,
  fogFar: 215,
  /** Sky dome radius. */
  domeRadius: 600,
  /** Sun / moon angular size in the sky shader (dot product threshold on view dir · sun dir). */
  sunSize: 0.03,
  sunGlow: 0.2,
  starDensity: 1,
  /** Cloud layer tuning. */
  clouds: {
    count: 34,
    minY: -6,
    maxY: 22,
    minZ: -220,
    maxZ: -20,
    spanX: 70,
    /** Parallax factor: clouds move slower than the world (0..1). */
    parallax: 0.45,
    /** Drift speeds (units/s) on x / y. */
    driftX: 0.6,
    driftY: 0.12,
  },
} as const;

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

export const AUDIO = {
  masterVolume: 0.8,
  sfxVolume: 0.75,
  musicVolume: 0.5,
  /** Ambient pad chord change interval (seconds). */
  padChordSeconds: 9,
  /** Fade time (seconds) for mute toggles. */
  fadeSeconds: 0.15,
} as const;

// ---------------------------------------------------------------------------
// Quality presets & auto-quality
// ---------------------------------------------------------------------------

export interface QualityPreset {
  /** devicePixelRatio cap. */
  maxPixelRatio: number;
  /** Enable post-processing bloom. */
  bloom: boolean;
  /** Multiplier on particle counts (0..1). */
  particleScale: number;
  /** Multiplier on decor density (islands, ruins, clouds) (0..1). */
  decorDensity: number;
  /** Number of decorative cloud clusters to use. */
  cloudCount: number;
  /** MSAA on the WebGL context (only applied at construction time). */
  antialias: boolean;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualityPreset> = {
  low: { maxPixelRatio: 1, bloom: false, particleScale: 0.35, decorDensity: 0.45, cloudCount: 14, antialias: false },
  medium: { maxPixelRatio: 1.5, bloom: true, particleScale: 0.7, decorDensity: 0.75, cloudCount: 24, antialias: true },
  high: { maxPixelRatio: 2, bloom: true, particleScale: 1, decorDensity: 1, cloudCount: 34, antialias: true },
};

export const QUALITY_AUTO = {
  /** Rolling window (frames) used to compute average frame time. */
  sampleFrames: 90,
  /** Downgrade when the averaged frame time exceeds this (ms). ~40 fps. */
  downgradeFrameMs: 25,
  /** Upgrade back when averaged frame time is below this (ms) for `upgradeWindows` windows. ~80 fps. */
  upgradeFrameMs: 12.5,
  /** Consecutive good windows needed before upgrading one level. */
  upgradeWindows: 4,
  /** Minimum seconds between automatic quality changes. */
  cooldownSeconds: 10,
  /** Ignore samples in the first seconds of a run (warm-up / shader compile). */
  warmupSeconds: 2.5,
  /** Startup heuristic: cap 'auto' to 'low' on devices with low memory or many cores? cores <= 4 => medium. */
  lowCoresThreshold: 4,
  /** Navigator.deviceMemory (GB) at or below this => start 'auto' at low. */
  lowMemoryGB: 2,
} as const;

// ---------------------------------------------------------------------------
// Menu & misc
// ---------------------------------------------------------------------------

export const UI = {
  /** Duration (ms) of the loading screen fade-out. */
  loadingFadeMs: 450,
  /** Toast lifetime (ms). */
  toastMs: 3200,
  /** Count-up duration (ms) for the game-over numbers. */
  countUpMs: 900,
} as const;

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

export const SAVE = {
  version: 2,
  storageKey: 'skyglide.save',
} as const;

// ---------------------------------------------------------------------------
// Shop catalog
// ---------------------------------------------------------------------------

export const SKINS: SkinDef[] = [
  {
    kind: 'skin',
    id: 'ivory-crane',
    name: 'Ivory Crane',
    description: 'Classic folded paper crane with a warm sunset glow.',
    price: 0,
    colors: { primary: '#f7f1e3', secondary: '#ffffff', accent: '#ff8a5c', glow: '#ffd28a' },
    pattern: 'gradient',
  },
  {
    kind: 'skin',
    id: 'coral-finch',
    name: 'Coral Finch',
    description: 'Bright coral stripes with a golden crest.',
    price: 80,
    colors: { primary: '#ff7a6b', secondary: '#ffd6c9', accent: '#fff1a8', glow: '#ffb48a' },
    pattern: 'stripes',
  },
  {
    kind: 'skin',
    id: 'mint-heron',
    name: 'Mint Heron',
    description: 'Cool teal facets that shimmer in dusk light.',
    price: 120,
    colors: { primary: '#5fe0c8', secondary: '#e8fff8', accent: '#ffd76a', glow: '#8ff0e0' },
    pattern: 'facet',
  },
  {
    kind: 'skin',
    id: 'violet-owl',
    name: 'Violet Owl',
    description: 'Deep violet feathers with golden eyes.',
    price: 160,
    colors: { primary: '#8a6ae8', secondary: '#d8c8ff', accent: '#ffd76a', glow: '#b89aff' },
    pattern: 'solid',
  },
  {
    kind: 'skin',
    id: 'midnight-crow',
    name: 'Midnight Crow',
    description: 'Dark indigo folds with an electric cyan edge.',
    price: 220,
    colors: { primary: '#2a2f5a', secondary: '#5a6aa8', accent: '#6ae0ff', glow: '#7ab8ff' },
    pattern: 'gradient',
  },
  {
    kind: 'skin',
    id: 'golden-phoenix',
    name: 'Golden Phoenix',
    description: 'Blazing gold and ember stripes. A rare sight.',
    price: 260,
    colors: { primary: '#ffc24a', secondary: '#fff0b8', accent: '#ff6a3a', glow: '#ffe08a' },
    pattern: 'stripes',
  },
];

export const TRAILS: TrailDef[] = [
  {
    kind: 'trail',
    id: 'sunset-ribbon',
    name: 'Sunset Ribbon',
    description: 'A soft ribbon fading from gold to rose.',
    price: 0,
    colors: ['#ffe08a', '#ff6a8a'],
    style: 'ribbon',
    width: 0.55,
  },
  {
    kind: 'trail',
    id: 'teal-comet',
    name: 'Teal Comet',
    description: 'A sleek comet tail in sea-green and teal.',
    price: 90,
    colors: ['#b8fff4', '#2aa8c8'],
    style: 'comet',
    width: 0.5,
  },
  {
    kind: 'trail',
    id: 'gold-dust',
    name: 'Gold Dust',
    description: 'Warm sparkles trailing behind the wings.',
    price: 130,
    colors: ['#fff0b8', '#ffb03a'],
    style: 'sparkle',
    width: 0.45,
  },
  {
    kind: 'trail',
    id: 'ember-sparks',
    name: 'Ember Sparks',
    description: 'Glowing embers that crackle in the wind.',
    price: 170,
    colors: ['#ffd06a', '#ff4a2a'],
    style: 'embers',
    width: 0.5,
  },
  {
    kind: 'trail',
    id: 'starlight',
    name: 'Starlight',
    description: 'A silver-white stream with violet stardust.',
    price: 240,
    colors: ['#ffffff', '#8a7aff'],
    style: 'sparkle',
    width: 0.48,
  },
];

/** Compact palette builder: keeps theme tables readable. */
function pal(
  top: string,
  horizon: string,
  bottom: string,
  sun: string,
  cloudLit: string,
  cloudShadow: string,
  fog: string,
  starAlpha: number,
  light: number,
): SkyPalette {
  return { top, horizon, bottom, sun, cloudLit, cloudShadow, fog, starAlpha, light };
}

export const SKY_THEMES: SkyThemeDef[] = [
  {
    kind: 'theme',
    id: 'golden-hour',
    name: 'Golden Hour',
    description: 'Warm peach, magenta and deep violet. The original Skyglide sky.',
    price: 0,
    accent: '#ff8a5c',
    palettes: {
      sunset: pal('#3a2a78', '#ff8a5c', '#5b2a6b', '#ffe2a8', '#ffb48a', '#7c4a8f', '#e98a86', 0.05, 1),
      dusk: pal('#1f1b52', '#b0468a', '#3d1f5c', '#ffc0a0', '#e07aa8', '#4a2a6e', '#8a3f82', 0.35, 0.7),
      night: pal('#070b24', '#2a2a6a', '#120c2e', '#dfe8ff', '#5a6aa8', '#1a1a44', '#1c1c4a', 1, 0.4),
      dawn: pal('#3b3f8f', '#ffb0a0', '#7a4a8f', '#fff0c8', '#ffd0c0', '#6a5a9a', '#e0a0b0', 0.2, 0.85),
    },
  },
  {
    kind: 'theme',
    id: 'aurora-dream',
    name: 'Aurora Dream',
    description: 'Sea-green, teal and violet lights over a quiet sky.',
    price: 180,
    accent: '#5fe0c8',
    palettes: {
      sunset: pal('#1f2f6e', '#5fe0c8', '#2a4a8a', '#d8fff4', '#8ff0e0', '#3a4a9a', '#5ab8c8', 0.1, 0.95),
      dusk: pal('#141c52', '#7a6ae0', '#1f2a6a', '#d0d0ff', '#a090f0', '#2a2a7a', '#5a5ac0', 0.4, 0.7),
      night: pal('#040a20', '#123a5a', '#08122e', '#c8fff4', '#3a8a9a', '#0e2244', '#0e2a48', 1, 0.4),
      dawn: pal('#2a4a8a', '#b0f0e0', '#4a6ab0', '#f0fff8', '#c0f8f0', '#4a6aa8', '#90d8d8', 0.15, 0.85),
    },
  },
  {
    kind: 'theme',
    id: 'ember-dusk',
    name: 'Ember Dusk',
    description: 'Crimson, burnt orange and gold, like a sky on fire.',
    price: 220,
    accent: '#ff6a3a',
    palettes: {
      sunset: pal('#5a1a3a', '#ff6a3a', '#7a2a2a', '#ffe08a', '#ff9a6a', '#8a3a4a', '#d85a4a', 0.05, 1),
      dusk: pal('#3a1030', '#c03a5a', '#4a1a3a', '#ffb07a', '#e05a6a', '#5a1f44', '#9a2f4a', 0.3, 0.72),
      night: pal('#10061a', '#3a1a4a', '#1a0a22', '#ffe0d0', '#6a3a6a', '#24102e', '#2a1238', 1, 0.42),
      dawn: pal('#4a2050', '#ff9a7a', '#7a3a5a', '#fff0c0', '#ffc0a0', '#6a3a6a', '#d88a7a', 0.18, 0.85),
    },
  },
  {
    kind: 'theme',
    id: 'midnight-veil',
    name: 'Midnight Veil',
    description: 'Indigo and silver with bright cyan accents.',
    price: 260,
    accent: '#6a9aff',
    palettes: {
      sunset: pal('#141a4a', '#6a9aff', '#2a2a7a', '#e0f0ff', '#9ac0ff', '#3a3a8a', '#5a7ad0', 0.25, 0.85),
      dusk: pal('#0c1040', '#7a5ad0', '#1a1a5a', '#d8d0ff', '#a080f0', '#2a2a7a', '#5a4ab0', 0.5, 0.68),
      night: pal('#02061a', '#1a2a5a', '#060a24', '#e8f4ff', '#4a6aa0', '#101a3e', '#14204a', 1, 0.4),
      dawn: pal('#1a2a6a', '#a0c8ff', '#3a4a9a', '#f0f8ff', '#c0d8ff', '#4a5a9a', '#80a0e0', 0.2, 0.8),
    },
  },
  {
    kind: 'theme',
    id: 'sakura-dawn',
    name: 'Sakura Dawn',
    description: 'Soft pink petals, cream and lavender haze.',
    price: 220,
    accent: '#ffb0c8',
    palettes: {
      sunset: pal('#5a3a8a', '#ffb0c8', '#8a5a9a', '#fff0d8', '#ffc8d8', '#8a6aa8', '#e8a0c0', 0.05, 1),
      dusk: pal('#3a2a72', '#e88ac0', '#5a3a8a', '#ffe0e0', '#f0a0d0', '#6a4a9a', '#b87ab8', 0.3, 0.74),
      night: pal('#0a0a2e', '#3a2a70', '#161040', '#f0e8ff', '#6a5aa8', '#1e1850', '#282060', 1, 0.42),
      dawn: pal('#5a4aa0', '#ffd0d8', '#9a6ab0', '#fff8e8', '#ffe0e8', '#7a6ab0', '#e8b8d8', 0.18, 0.88),
    },
  },
];

export const SHOP_CATALOG: Record<ShopKind, ShopItem[]> = {
  skin: SKINS,
  trail: TRAILS,
  theme: SKY_THEMES,
};

export const DEFAULT_COSMETICS = {
  skin: 'ivory-crane',
  trail: 'sunset-ribbon',
  theme: 'golden-hour',
} as const;

export const SHOP_LABELS: Record<ShopKind, string> = {
  skin: 'Skins',
  trail: 'Trails',
  theme: 'Sky Themes',
};

/** Fallback item used when a save references an unknown id. */
const FALLBACK_ITEM: ShopItem = SKINS[0];

/** Find any catalog item by kind and id. Pure. */
export function findShopItem(kind: ShopKind, id: string): ShopItem | undefined {
  return SHOP_CATALOG[kind].find((item) => item.id === id);
}

export function getSkin(id: string): SkinDef {
  const item = findShopItem('skin', id);
  return item && item.kind === 'skin' ? item : SKINS[0];
}

export function getTrail(id: string): TrailDef {
  const item = findShopItem('trail', id);
  return item && item.kind === 'trail' ? item : TRAILS[0];
}

export function getTheme(id: string): SkyThemeDef {
  const item = findShopItem('theme', id);
  return item && item.kind === 'theme' ? item : SKY_THEMES[0];
}

/** Default cosmetic ids for a kind. */
export function defaultItemId(kind: ShopKind): string {
  return DEFAULT_COSMETICS[kind === 'skin' ? 'skin' : kind === 'trail' ? 'trail' : 'theme'];
}

/** True when `id` exists in the catalog for `kind`. */
export function isValidItem(kind: ShopKind, id: string): boolean {
  return findShopItem(kind, id) !== undefined;
}

/** Re-exported for modules that only need the fallback shape (keeps lint quiet). */
export const FALLBACK_SHOP_ITEM = FALLBACK_ITEM;

// ---------------------------------------------------------------------------
// Achievements (all read lifetime stats: save.stats[stat] >= goal)
// ---------------------------------------------------------------------------

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-flight', title: 'First Flight', description: 'Finish your first run.', stat: 'runs', goal: 1 },
  { id: 'fly-1000', title: 'Sky Wanderer', description: 'Fly 1,000 m in total.', stat: 'totalDistance', goal: 1000 },
  { id: 'fly-10000', title: 'Cloud Runner', description: 'Fly 10,000 m in total.', stat: 'totalDistance', goal: 10000 },
  { id: 'fly-25000', title: 'Sky Legend', description: 'Fly 25,000 m in total.', stat: 'totalDistance', goal: 25000 },
  { id: 'orbs-100', title: 'Orb Collector', description: 'Collect 100 orbs in total.', stat: 'totalOrbs', goal: 100 },
  { id: 'orbs-1000', title: 'Orb Hoarder', description: 'Collect 1,000 orbs in total.', stat: 'totalOrbs', goal: 1000 },
  { id: 'rings-100', title: 'Ring Dancer', description: 'Fly through 100 rings in total.', stat: 'totalRings', goal: 100 },
  { id: 'perfect-streak-10', title: 'Perfect Streak', description: 'Fly through 10 rings in a row without a miss.', stat: 'perfectRingStreak', goal: 10 },
  { id: 'combo-max', title: 'Maximum Glide', description: 'Reach combo x5 in one run.', stat: 'maxCombo', goal: 5 },
  { id: 'no-hit-3min', title: 'Untouchable', description: 'Survive 3 minutes without a hit in one run.', stat: 'noHitLongestTime', goal: 180 },
  { id: 'shards-10', title: 'Star Seeker', description: 'Collect 10 star shards in total.', stat: 'totalShards', goal: 10 },
  { id: 'score-5000', title: 'High Flyer', description: 'Score 5,000 points in one run.', stat: 'bestScore', goal: 5000 },
  { id: 'runs-10', title: 'Sky Regular', description: 'Finish 10 runs.', stat: 'runs', goal: 10 },
  { id: 'powerups-25', title: 'Power Player', description: 'Collect 25 power-ups in total.', stat: 'powerupsUsed', goal: 25 },
  { id: 'daily-7', title: 'Week of Skies', description: 'Reach a 7-day daily login streak.', stat: 'dailyStreakBest', goal: 7 },
  { id: 'styles-3', title: 'Fashion Flyer', description: 'Own 3 or more cosmetic items.', stat: 'itemsOwned', goal: 3 },
];

// ---------------------------------------------------------------------------
// Missions (3 rotating run missions per session)
// ---------------------------------------------------------------------------

export const MISSIONS_PER_SESSION = 3;

export const MISSIONS: MissionDef[] = [
  { id: 'orb-rush', title: 'Orb Rush', description: 'Collect 30 orbs in one run.', metric: 'orbs', target: 30, rewardOrbs: 15 },
  { id: 'orb-storm', title: 'Orb Storm', description: 'Collect 60 orbs in one run.', metric: 'orbs', target: 60, rewardOrbs: 30 },
  { id: 'ring-runner', title: 'Ring Runner', description: 'Fly through 8 rings in one run.', metric: 'rings', target: 8, rewardOrbs: 20 },
  { id: 'ring-master', title: 'Ring Master', description: 'Fly through 15 rings in one run.', metric: 'rings', target: 15, rewardOrbs: 40 },
  { id: 'distance-800', title: 'Long Glide', description: 'Fly 800 m in one run.', metric: 'distance', target: 800, rewardOrbs: 15 },
  { id: 'distance-1500', title: 'Horizon Chaser', description: 'Fly 1,500 m in one run.', metric: 'distance', target: 1500, rewardOrbs: 30 },
  { id: 'combo-3', title: 'Warm Streak', description: 'Reach combo x3 in one run.', metric: 'bestCombo', target: 3, rewardOrbs: 15 },
  { id: 'combo-5', title: 'Blazing Streak', description: 'Reach combo x5 in one run.', metric: 'bestCombo', target: 5, rewardOrbs: 35 },
  { id: 'shard-hunter', title: 'Shard Hunter', description: 'Collect 3 star shards in one run.', metric: 'shards', target: 3, rewardOrbs: 25 },
  { id: 'power-player', title: 'Power Player', description: 'Collect 3 power-ups in one run.', metric: 'powerupsUsed', target: 3, rewardOrbs: 15 },
  { id: 'boost-3', title: 'Afterburner', description: 'Trigger boost 3 times in one run.', metric: 'boostsUsed', target: 3, rewardOrbs: 20 },
  { id: 'untouchable', title: 'Untouchable', description: 'Fly 30 seconds without a hit in one run.', metric: 'noHitTime', target: 30, rewardOrbs: 25 },
  { id: 'score-2000', title: 'Point Maker', description: 'Score 2,000 points in one run.', metric: 'score', target: 2000, rewardOrbs: 20 },
];

export function getMission(id: string): MissionDef | undefined {
  return MISSIONS.find((m) => m.id === id);
}

// ---------------------------------------------------------------------------
// Daily login rewards (7-day cycle, local date)
// ---------------------------------------------------------------------------

export const DAILY_REWARDS: DailyRewardDef[] = [
  { day: 1, orbs: 20, label: '20 orbs' },
  { day: 2, orbs: 30, label: '30 orbs' },
  { day: 3, orbs: 40, label: '40 orbs' },
  { day: 4, orbs: 60, label: '60 orbs' },
  { day: 5, orbs: 80, label: '80 orbs' },
  { day: 6, orbs: 100, label: '100 orbs' },
  { day: 7, orbs: 200, label: '200 orbs' },
];

export const DAILY = {
  cycleLength: 7,
} as const;

// ---------------------------------------------------------------------------
// Run rewards
// ---------------------------------------------------------------------------

export const REWARDS = {
  /** Extra orbs awarded when a run sets a new best score. */
  newBestOrbBonus: 25,
} as const;

/** Default quality setting for brand new saves. */
export const DEFAULT_QUALITY_SETTING: QualitySetting = 'auto';

/** Default settings for brand new saves. */
export const DEFAULT_SETTINGS = {
  quality: DEFAULT_QUALITY_SETTING,
  sound: true,
  music: true,
  tilt: false,
} as const;
