/**
 * QualityManager: resolves the user quality setting ('auto' | low | medium | high)
 * to an effective level, computes the capped pixel ratio and (t10) downgrades
 * automatically when frame times stay too high.
 *
 * OWNER: t10.
 * Baseline stub by lead: explicit settings only, 'auto' starts at 'high'.
 * t10 adds device detection, rolling frame-time sampling, downgrade/upgrade
 * hysteresis and wires it to `Game.applyQuality`.
 */
import { QUALITY_PRESETS } from '../config';
import type { QualityLevel, QualitySetting } from '../types';

export type QualityChangeHandler = (level: QualityLevel) => void;

/** Best guess for the starting level when the setting is 'auto'. */
export function detectInitialQuality(): QualityLevel {
  return 'high';
}

export class QualityManager {
  private currentSetting: QualitySetting;
  private effective: QualityLevel;
  private readonly onChange: QualityChangeHandler;

  constructor(setting: QualitySetting, onChange: QualityChangeHandler) {
    this.currentSetting = setting;
    this.effective = setting === 'auto' ? detectInitialQuality() : setting;
    this.onChange = onChange;
  }

  /** Effective render quality. */
  get level(): QualityLevel {
    return this.effective;
  }

  /** User setting. */
  get setting(): QualitySetting {
    return this.currentSetting;
  }

  /** Change the user setting. Calls `onChange` when the effective level changes. */
  setSetting(setting: QualitySetting): void {
    this.currentSetting = setting;
    if (setting === 'auto') return;
    if (setting !== this.effective) {
      this.effective = setting;
      this.onChange(this.effective);
    }
  }

  /**
   * Feed one frame's duration (ms). Called every frame while playing.
   * t10: average over QUALITY_AUTO.sampleFrames and downgrade one level
   * (high -> medium -> low) when the average exceeds QUALITY_AUTO.downgradeFrameMs.
   */
  sample(_frameMs: number): void {}

  /** Capped device pixel ratio for the current level. */
  pixelRatio(devicePixelRatio: number): number {
    const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const cap = QUALITY_PRESETS[this.effective].maxPixelRatio;
    return Math.min(cap, Math.max(1, dpr));
  }

  dispose(): void {}
}
