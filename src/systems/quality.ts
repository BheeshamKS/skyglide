/**
 * QualityManager: resolves the user quality setting ('auto' | low | medium | high)
 * to an effective level, computes the capped pixel ratio and adapts the level
 * automatically in 'auto' mode when frame times stay too high or stay low.
 *
 * OWNER: t10.
 * Auto mode measures frame times in blocks of `QUALITY_AUTO.sampleFrames`,
 * ignores samples during the warm-up window, waits `cooldownSeconds` between
 * changes and upgrades only after `upgradeWindows` consecutive good windows.
 * Explicit settings never change automatically.
 */
import { QUALITY_AUTO, QUALITY_PRESETS } from '../config';
import type { QualityLevel, QualitySetting } from '../types';

export type QualityChangeHandler = (level: QualityLevel) => void;

/** Ordered from cheapest to most expensive. */
export const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high'];

/** Device hints used by the startup heuristic (all optional). */
export interface QualityDeviceInfo {
  /** `navigator.hardwareConcurrency` (logical CPU cores). */
  cores?: number;
  /** `navigator.deviceMemory` (GB, approximate). */
  memoryGB?: number;
  /** `window.devicePixelRatio`. */
  devicePixelRatio?: number;
}

/** 0-based rank of a quality level (low = 0, high = 2). */
export function qualityRank(level: QualityLevel): number {
  return level === 'low' ? 0 : level === 'medium' ? 1 : 2;
}

/** Move one step up (+1) or down (-1), clamped to the valid range. */
export function stepQuality(level: QualityLevel, direction: number): QualityLevel {
  const rank = qualityRank(level) + (direction < 0 ? -1 : direction > 0 ? 1 : 0);
  const clamped = rank < 0 ? 0 : rank > QUALITY_LEVELS.length - 1 ? QUALITY_LEVELS.length - 1 : rank;
  return QUALITY_LEVELS[clamped];
}

/** Pure startup heuristic: low memory starts low, <= lowCoresThreshold cores start medium. */
export function pickInitialQuality(info: QualityDeviceInfo | null | undefined): QualityLevel {
  const mem = info?.memoryGB;
  if (typeof mem === 'number' && Number.isFinite(mem) && mem > 0 && mem <= QUALITY_AUTO.lowMemoryGB) {
    return 'low';
  }
  const cores = info?.cores;
  if (typeof cores === 'number' && Number.isFinite(cores) && cores > 0 && cores <= QUALITY_AUTO.lowCoresThreshold) {
    return 'medium';
  }
  return 'high';
}

/** Best guess for the starting level when the setting is 'auto'. Safe without a DOM. */
export function detectInitialQuality(): QualityLevel {
  if (typeof navigator === 'undefined') return 'high';
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined;
  const memoryGB = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined;
  const dpr = typeof globalThis !== 'undefined' && typeof globalThis.devicePixelRatio === 'number'
    ? globalThis.devicePixelRatio
    : undefined;
  return pickInitialQuality({ cores, memoryGB, devicePixelRatio: dpr });
}

/**
 * Rolling window of frame durations (ms). Fixed capacity, no allocations after
 * construction. Non-finite / non-positive samples are ignored.
 */
export class FrameTimeWindow {
  readonly capacity: number;
  private readonly samples: Float64Array;
  private cursor = 0;
  private filled = 0;
  private total = 0;

  constructor(capacity: number = QUALITY_AUTO.sampleFrames) {
    const cap = Math.floor(Number.isFinite(capacity) ? capacity : QUALITY_AUTO.sampleFrames);
    this.capacity = Math.max(1, cap);
    this.samples = new Float64Array(this.capacity);
  }

  /** Number of valid samples currently stored (0..capacity). */
  get count(): number {
    return this.filled;
  }

  /** True when the window holds `capacity` samples. */
  get isFull(): boolean {
    return this.filled === this.capacity;
  }

  /** Arithmetic mean of the stored samples (0 when empty). */
  get average(): number {
    return this.filled === 0 ? 0 : this.total / this.filled;
  }

  /** Add one frame duration in ms. Returns the current average. */
  push(frameMs: number): number {
    if (!Number.isFinite(frameMs) || frameMs <= 0) return this.average;
    const sample = Math.min(frameMs, 1000);
    if (this.filled < this.capacity) {
      this.samples[this.cursor] = sample;
      this.total += sample;
      this.filled += 1;
    } else {
      this.total -= this.samples[this.cursor];
      this.samples[this.cursor] = sample;
      this.total += sample;
    }
    this.cursor = (this.cursor + 1) % this.capacity;
    return this.average;
  }

  /** Drop all stored samples. */
  clear(): void {
    this.cursor = 0;
    this.filled = 0;
    this.total = 0;
  }
}

export class QualityManager {
  private currentSetting: QualitySetting;
  private effective: QualityLevel;
  private readonly onChange: QualityChangeHandler;
  private readonly deviceInfo: QualityDeviceInfo | undefined;

  private readonly window: FrameTimeWindow;
  private elapsed = 0;
  private lastChange = -Infinity;
  private goodWindows = 0;
  private disposed = false;

  constructor(setting: QualitySetting, onChange: QualityChangeHandler, deviceInfo?: QualityDeviceInfo) {
    this.currentSetting = setting;
    this.deviceInfo = deviceInfo;
    this.onChange = onChange;
    this.window = new FrameTimeWindow(QUALITY_AUTO.sampleFrames);
    this.effective = setting === 'auto' ? this.detect() : setting;
  }

  /** Effective render quality. */
  get level(): QualityLevel {
    return this.effective;
  }

  /** User setting. */
  get setting(): QualitySetting {
    return this.currentSetting;
  }

  /** Average frame time of the current window (ms). Debug / tests. */
  get averageFrameMs(): number {
    return this.window.average;
  }

  /** Consecutive good windows counted toward the next upgrade. Debug / tests. */
  get goodWindowCount(): number {
    return this.goodWindows;
  }

  /** Change the user setting. Calls `onChange` when the effective level changes. */
  setSetting(setting: QualitySetting): void {
    if (this.disposed) return;
    // Ignore no-op updates (e.g. changing sound while quality stays 'auto'):
    // they must not reset the auto-quality hysteresis state.
    if (setting === this.currentSetting) return;
    this.currentSetting = setting;
    this.resetAutoState();

    if (setting === 'auto') {
      const next = this.detect();
      if (next !== this.effective) {
        this.effective = next;
        this.onChange(next);
      }
      return;
    }
    if (setting !== this.effective) {
      this.effective = setting;
      this.onChange(setting);
    }
  }

  /**
   * Feed one frame's duration (ms). Called every frame while playing.
   * Ignores warm-up samples, averages over full blocks of `sampleFrames`,
   * downgrades one level when the average exceeds `downgradeFrameMs`, and
   * upgrades one level after `upgradeWindows` consecutive windows below
   * `upgradeFrameMs`. A cooldown separates automatic changes.
   */
  sample(frameMs: number): void {
    if (this.disposed || this.currentSetting !== 'auto') return;
    if (!Number.isFinite(frameMs) || frameMs <= 0) return;
    const ms = Math.min(frameMs, 1000);
    this.elapsed += ms / 1000;

    if (this.elapsed < QUALITY_AUTO.warmupSeconds) return;
    this.window.push(ms);
    if (!this.window.isFull) return;

    const average = this.window.average;
    this.window.clear();
    this.evaluate(average);
  }

  /** Capped device pixel ratio for the current level (max 2, min 1). */
  pixelRatio(devicePixelRatio: number): number {
    const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const cap = Math.min(2, QUALITY_PRESETS[this.effective].maxPixelRatio);
    return Math.min(cap, Math.max(1, dpr));
  }

  dispose(): void {
    this.disposed = true;
    this.window.clear();
    this.goodWindows = 0;
  }

  private detect(): QualityLevel {
    return this.deviceInfo ? pickInitialQuality(this.deviceInfo) : detectInitialQuality();
  }

  private resetAutoState(): void {
    this.window.clear();
    this.elapsed = 0;
    this.lastChange = -Infinity;
    this.goodWindows = 0;
  }

  private evaluate(average: number): void {
    const cooldown = QUALITY_AUTO.cooldownSeconds;
    const coolingDown = this.elapsed - this.lastChange < cooldown;

    if (average > QUALITY_AUTO.downgradeFrameMs) {
      this.goodWindows = 0;
      if (!coolingDown && this.effective !== 'low') {
        this.changeLevel(stepQuality(this.effective, -1));
      }
      return;
    }

    if (average < QUALITY_AUTO.upgradeFrameMs) {
      if (coolingDown) {
        this.goodWindows = 0;
        return;
      }
      this.goodWindows += 1;
      if (this.goodWindows >= QUALITY_AUTO.upgradeWindows && this.effective !== 'high') {
        this.changeLevel(stepQuality(this.effective, 1));
      }
      return;
    }

    // Between the thresholds: hysteresis dead zone resets the upgrade streak.
    this.goodWindows = 0;
  }

  private changeLevel(next: QualityLevel): void {
    if (next === this.effective) return;
    this.effective = next;
    this.lastChange = this.elapsed;
    this.goodWindows = 0;
    this.window.clear();
    this.onChange(next);
  }
}
