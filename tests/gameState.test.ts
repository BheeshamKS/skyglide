import { describe, expect, it } from 'vitest';
import { PLAYER, POWERUPS } from '../src/config';
import { EventBus } from '../src/core/events';
import { GameState } from '../src/systems/gameState';

function makeState(): { state: GameState; events: EventBus } {
  const events = new EventBus();
  return { state: new GameState(events), events };
}

describe('GameState run lifecycle', () => {
  it('resetRun restores hearts, timers and counters', () => {
    const { state } = makeState();
    state.hearts = 1;
    state.orbs = 9;
    state.time = 42;
    state.magnet = 3;
    state.combo.onPickup('ring');
    state.resetRun();
    expect(state.hearts).toBe(PLAYER.hearts);
    expect(state.orbs).toBe(0);
    expect(state.time).toBe(0);
    expect(state.magnet).toBe(0);
    expect(state.combo.multiplier).toBe(1);
    expect(state.score.score).toBe(0);
  });

  it('setPhase emits phase events only on change', () => {
    const { state, events } = makeState();
    const seen: string[] = [];
    events.on('phase', (p) => seen.push(p.phase));
    state.setPhase('playing');
    state.setPhase('playing');
    state.setPhase('paused');
    expect(seen).toEqual(['playing', 'paused']);
  });
});

describe('GameState hits, shield and invincibility', () => {
  it('a hit removes one heart, starts invincibility and decays combo', () => {
    const { state } = makeState();
    state.combo.onPickup('ring');
    state.combo.onPickup('ring');
    state.combo.onPickup('ring');
    state.combo.onPickup('ring');
    const multBefore = state.combo.multiplier;
    expect(state.applyHit()).toBe('hit');
    expect(state.hearts).toBe(PLAYER.hearts - 1);
    expect(state.hits).toBe(1);
    expect(state.invincible).toBeCloseTo(PLAYER.hitInvincible, 5);
    expect(state.isInvincible()).toBe(true);
    expect(state.combo.multiplier).toBeLessThanOrEqual(multBefore);
    expect(state.combo.streak).toBe(0);
  });

  it('hits during invincibility are ignored', () => {
    const { state } = makeState();
    state.applyHit();
    expect(state.applyHit()).toBe('ignored');
    expect(state.hearts).toBe(PLAYER.hearts - 1);
  });

  it('a shield absorbs one hit without losing a heart', () => {
    const { state } = makeState();
    state.addPowerUp('shield');
    expect(state.hasShield()).toBe(true);
    expect(state.applyHit()).toBe('shielded');
    expect(state.hearts).toBe(PLAYER.hearts);
    expect(state.hasShield()).toBe(false);
    // Grace period, then the next hit lands.
    state.tick(PLAYER.shieldGrace + 0.01);
    expect(state.applyHit()).toBe('hit');
    expect(state.hearts).toBe(PLAYER.hearts - 1);
  });

  it('the last heart returns dead and leaves no invincibility', () => {
    const { state } = makeState();
    state.hearts = 1;
    expect(state.applyHit()).toBe('dead');
    expect(state.hearts).toBe(0);
    expect(state.isInvincible()).toBe(false);
  });

  it('tracks the longest no-hit stretch', () => {
    const { state } = makeState();
    state.tick(5);
    state.applyHit();
    state.tick(2);
    expect(state.bestNoHitTime).toBeCloseTo(5, 5);
    expect(state.noHitTimer).toBeCloseTo(2, 5);
  });
});

describe('GameState pickups', () => {
  it('collectOrb raises combo and adds distance/points to the score', () => {
    const { state } = makeState();
    state.addDistance(50);
    const first = state.collectOrb();
    expect(first).toBeGreaterThan(0);
    expect(state.orbs).toBe(1);
    expect(state.score.score).toBeGreaterThanOrEqual(50 * 1);
    expect(state.combo.streak).toBe(1);
  });

  it('rings track the current and best streak; missRing resets the current streak', () => {
    const { state } = makeState();
    state.collectRing();
    state.collectRing();
    state.collectRing();
    expect(state.ringStreak).toBe(3);
    expect(state.bestRingStreak).toBe(3);
    state.missRing();
    expect(state.ringStreak).toBe(0);
    expect(state.bestRingStreak).toBe(3);
  });

  it('shards add to the shard counter', () => {
    const { state } = makeState();
    state.collectShard();
    state.collectShard();
    expect(state.shards).toBe(2);
  });
});

describe('GameState power-ups', () => {
  it('magnet and shield timers count down', () => {
    const { state } = makeState();
    state.addPowerUp('magnet');
    expect(state.magnet).toBe(POWERUPS.magnetDuration);
    state.tick(1);
    expect(state.magnet).toBeCloseTo(POWERUPS.magnetDuration - 1, 5);
  });

  it('boost banks seconds and activates on demand, granting invincibility', () => {
    const { state, events } = makeState();
    const log: string[] = [];
    events.on('boost-start', () => log.push('start'));
    events.on('boost-end', () => log.push('end'));

    state.addPowerUp('boost');
    expect(state.boostBank).toBe(POWERUPS.boostPickupSeconds);
    expect(state.isBoosting()).toBe(false);

    expect(state.tryActivateBoost()).toBe(true);
    expect(state.isBoosting()).toBe(true);
    expect(state.isInvincible()).toBe(true);
    expect(state.applyHit()).toBe('ignored');
    expect(state.tryActivateBoost()).toBe(false);

    state.tick(POWERUPS.boostPickupSeconds + 0.01);
    expect(state.isBoosting()).toBe(false);
    expect(state.isInvincible()).toBe(false);
    expect(log).toEqual(['start', 'end']);
  });

  it('boost bank is capped at the configured maximum', () => {
    const { state } = makeState();
    for (let i = 0; i < 20; i++) state.addPowerUp('boost');
    expect(state.boostBank).toBe(POWERUPS.maxBank);
    expect(state.powerupsUsed).toBe(20);
  });

  it('storm slow keeps the longest remaining time and counts down', () => {
    const { state } = makeState();
    state.applySlow(2);
    state.applySlow(1);
    expect(state.slowTimer).toBe(2);
    state.tick(0.5);
    expect(state.slowTimer).toBeCloseTo(1.5, 5);
  });

  it('snapshot mirrors live state', () => {
    const { state } = makeState();
    state.addDistance(10);
    state.collectOrb();
    state.addPowerUp('shield');
    const snap = state.snapshot(123);
    expect(snap.bank).toBe(123);
    expect(snap.orbs).toBe(1);
    expect(snap.hearts).toBe(PLAYER.hearts);
    expect(snap.maxHearts).toBe(PLAYER.hearts);
    expect(snap.powerups.shield).toBe(POWERUPS.shieldDuration);
    expect(snap.score).toBe(state.score.score);
  });
});
