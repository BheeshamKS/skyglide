/**
 * Run state machine: phase, hearts, combo, power-up timers, invincibility.
 *
 * OWNER: lead. Workers must not edit this file.
 *
 * Entities call the mutator methods (`collectOrb`, `applyHit`, `addPowerUp`,
 * `applySlow`, ...) and read the query methods (`isInvincible`, `isBoosting`,
 * `hasShield`). The HUD reads `snapshot()`.
 */
import { PLAYER, POWERUPS, SPEED } from '../config';
import type { EventBus } from '../core/events';
import type { ActivePowerUps, GamePhase, HitOutcome, PowerUpType, RunSnapshot } from '../types';
import { ComboMeter, ScoreKeeper } from './score';

export class GameState {
  phase: GamePhase = 'loading';

  // --- Run data ---
  readonly score = new ScoreKeeper();
  readonly combo = new ComboMeter();
  hearts: number = PLAYER.hearts;
  /** Seconds since the run started. */
  time = 0;
  hits = 0;
  orbs = 0;
  rings = 0;
  shards = 0;
  bestRingStreak = 0;
  ringStreak = 0;
  powerupsUsed = 0;
  boostsUsed = 0;
  /** Longest time without a hit in this run (seconds) and current timer. */
  bestNoHitTime = 0;
  noHitTimer = 0;

  // --- Timers (seconds remaining) ---
  invincible = 0;
  slowTimer = 0;
  magnet = 0;
  shield = 0;
  boost = 0;
  boostBank = 0;

  // --- Derived values written by Game every frame ---
  /** Current forward speed (units/s), including slow / boost modifiers. */
  speed = 0;
  /** 0..1 cruising speed ratio (without boost / slow). */
  speedRatio = 0;

  constructor(private readonly events: EventBus) {}

  get distance(): number {
    return this.score.distance;
  }

  setPhase(phase: GamePhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.events.emit('phase', { phase });
  }

  /** Reset all run data. Does not change the phase. */
  resetRun(): void {
    this.score.reset();
    this.combo.reset();
    this.hearts = PLAYER.hearts;
    this.time = 0;
    this.hits = 0;
    this.orbs = 0;
    this.rings = 0;
    this.shards = 0;
    this.bestRingStreak = 0;
    this.ringStreak = 0;
    this.powerupsUsed = 0;
    this.boostsUsed = 0;
    this.bestNoHitTime = 0;
    this.noHitTimer = 0;
    this.invincible = 0;
    this.slowTimer = 0;
    this.magnet = 0;
    this.shield = 0;
    this.boost = 0;
    this.boostBank = 0;
    this.speed = SPEED.start;
    this.speedRatio = 0;
  }

  /** Advance timers. Call once per frame while playing. */
  tick(dt: number): void {
    this.time += dt;
    this.noHitTimer += dt;
    if (this.noHitTimer > this.bestNoHitTime) this.bestNoHitTime = this.noHitTimer;

    if (this.invincible > 0) this.invincible = Math.max(0, this.invincible - dt);
    if (this.slowTimer > 0) this.slowTimer = Math.max(0, this.slowTimer - dt);
    if (this.magnet > 0) this.magnet = Math.max(0, this.magnet - dt);
    if (this.shield > 0) this.shield = Math.max(0, this.shield - dt);
    if (this.boost > 0) {
      this.boost -= dt;
      if (this.boost <= 0) {
        this.boost = 0;
        this.events.emit('boost-end', {});
      }
    }
  }

  addDistance(meters: number): void {
    this.score.addDistance(meters);
  }

  // --- Pickups ---

  /** Register an orb pickup. Returns points gained (already added to score). */
  collectOrb(): number {
    this.combo.onPickup('orb');
    this.orbs += 1;
    return this.score.collect('orb', this.combo.multiplier);
  }

  /** Register a ring fly-through. Returns points gained. */
  collectRing(): number {
    this.combo.onPickup('ring');
    this.rings += 1;
    this.ringStreak += 1;
    if (this.ringStreak > this.bestRingStreak) this.bestRingStreak = this.ringStreak;
    return this.score.collect('ring', this.combo.multiplier);
  }

  /** Register a ring that passed by without the player flying through it. */
  missRing(): void {
    this.ringStreak = 0;
  }

  /** Register a star shard pickup. Returns points gained. */
  collectShard(): number {
    this.combo.onPickup('shard');
    this.shards += 1;
    return this.score.collect('shard', this.combo.multiplier);
  }

  // --- Power-ups ---

  addPowerUp(type: PowerUpType): void {
    this.powerupsUsed += 1;
    switch (type) {
      case 'magnet':
        this.magnet = Math.max(this.magnet, POWERUPS.magnetDuration);
        break;
      case 'shield':
        this.shield = Math.max(this.shield, POWERUPS.shieldDuration);
        break;
      case 'boost':
        this.boostBank = Math.min(POWERUPS.maxBank, this.boostBank + POWERUPS.boostPickupSeconds);
        break;
    }
  }

  /** Activate stored boost (Space / boost button / two-finger tap). */
  tryActivateBoost(): boolean {
    if (this.boost > 0 || this.boostBank <= 0) return false;
    this.boost = this.boostBank;
    this.boostBank = 0;
    this.boostsUsed += 1;
    this.events.emit('boost-start', {});
    return true;
  }

  isBoosting(): boolean {
    return this.boost > 0;
  }

  isInvincible(): boolean {
    return this.invincible > 0 || this.boost > 0;
  }

  hasShield(): boolean {
    return this.shield > 0;
  }

  /** Slow the player (storm cloud). Does not stack; keeps the longest remaining time. */
  applySlow(duration: number): void {
    this.slowTimer = Math.max(this.slowTimer, duration);
  }

  /**
   * Apply one incoming hit.
   * - 'ignored': player is invincible (after a hit or during boost).
   * - 'shielded': shield absorbed the hit and is consumed.
   * - 'hit': lost one heart, combo decayed, invincibility started.
   * - 'dead': hearts reached 0.
   */
  applyHit(): HitOutcome {
    if (this.isInvincible()) return 'ignored';
    if (this.shield > 0) {
      this.shield = 0;
      this.invincible = Math.max(this.invincible, PLAYER.shieldGrace);
      return 'shielded';
    }
    this.hearts = Math.max(0, this.hearts - 1);
    this.hits += 1;
    this.noHitTimer = 0;
    this.combo.onHit();
    this.invincible = this.hearts > 0 ? PLAYER.hitInvincible : 0;
    return this.hearts <= 0 ? 'dead' : 'hit';
  }

  snapshot(bank: number): RunSnapshot {
    const powerups: ActivePowerUps = {
      magnet: this.magnet,
      shield: this.shield,
      boost: this.boost,
      boostBank: this.boostBank,
    };
    return {
      score: this.score.score,
      distance: this.score.distance,
      orbs: this.orbs,
      bank,
      hearts: this.hearts,
      maxHearts: PLAYER.hearts,
      combo: this.combo.multiplier,
      comboProgress: this.combo.progress,
      powerups,
      invincible: this.isInvincible(),
      speedRatio: this.speedRatio,
    };
  }
}
