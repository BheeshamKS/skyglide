/**
 * Pure scoring and combo logic.
 *
 * OWNER: lead. Workers must not edit this file.
 * Unit tested in tests/score.test.ts.
 */
import { COMBO, SCORING } from '../config';
import type { PickupType } from '../types';

const BASE_POINTS: Record<PickupType, number> = {
  orb: SCORING.orbPoints,
  ring: SCORING.ringPoints,
  shard: SCORING.shardPoints,
};

const COMBO_STEP: Record<PickupType, number> = {
  orb: COMBO.orbStep,
  ring: COMBO.ringStep,
  shard: COMBO.shardStep,
};

/** Tracks distance and pickup points. `score = floor(distance * ptsPerMeter + points)`. */
export class ScoreKeeper {
  distance = 0;
  points = 0;

  get score(): number {
    return Math.floor(this.distance * SCORING.distancePointsPerMeter + this.points);
  }

  reset(): void {
    this.distance = 0;
    this.points = 0;
  }

  addDistance(meters: number): void {
    if (meters > 0 && Number.isFinite(meters)) this.distance += meters;
  }

  /** Add points for a pickup at the given combo multiplier. Returns points gained. */
  collect(kind: PickupType, comboMultiplier: number): number {
    const mult = Math.max(1, comboMultiplier);
    const gained = Math.round(BASE_POINTS[kind] * mult);
    this.points += gained;
    return gained;
  }
}

/**
 * Combo meter: consecutive pickups raise the multiplier from x1 to x5.
 * Each pickup adds progress; a full bar raises the multiplier by one level.
 * A hit lowers the multiplier by `COMBO.hitDecay` and clears progress.
 */
export class ComboMeter {
  multiplier = 1;
  /** 0..1 progress toward the next multiplier level. */
  progress = 0;
  /** Consecutive pickups since the last hit. */
  streak = 0;
  bestStreak = 0;
  bestMultiplier = 1;

  reset(): void {
    this.multiplier = 1;
    this.progress = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.bestMultiplier = 1;
  }

  onPickup(kind: PickupType): void {
    this.streak += 1;
    if (this.streak > this.bestStreak) this.bestStreak = this.streak;

    this.progress += COMBO_STEP[kind];
    while (this.progress >= 1 && this.multiplier < COMBO.maxMultiplier) {
      this.progress -= 1;
      this.multiplier += 1;
    }
    if (this.multiplier >= COMBO.maxMultiplier) {
      this.multiplier = COMBO.maxMultiplier;
      this.progress = Math.min(1, this.progress);
    }
    if (this.multiplier > this.bestMultiplier) this.bestMultiplier = this.multiplier;
  }

  onHit(): void {
    this.multiplier = Math.max(1, this.multiplier - COMBO.hitDecay);
    this.progress = 0;
    this.streak = 0;
  }
}
