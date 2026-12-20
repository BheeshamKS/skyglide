import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CAMERA, FLIGHT, OBSTACLES, PLAYER, POWERUPS, SPEED } from '../src/config';
import { EventBus } from '../src/core/events';
import { GameState } from '../src/systems/gameState';
import type { ChaseCamera } from '../src/core/camera';
import type { AudioSystem } from '../src/systems/audio';
import type { ParticleSystem, ParticleKind } from '../src/entities/particles';
import type { Player } from '../src/entities/player';
import type { HitOutcome, PowerUpType } from '../src/types';
import {
  ObstacleManager,
  OBSTACLE_POOL_CAPACITY,
  pillarCollides,
  stormCloudCollides,
  windRingCollides,
  windRingBladeSpan,
} from '../src/entities/obstacles';
import {
  POWERUP_COLORS,
  POWERUP_POOL_CAPACITY,
  PowerUpManager,
} from '../src/entities/powerups';

interface BurstRecord {
  kind: ParticleKind;
  position: THREE.Vector3;
  color?: string;
  count?: number;
}

interface HitRecord {
  obstacle: string;
  outcome: HitOutcome;
  position: THREE.Vector3;
}

interface PowerUpRecord {
  type: PowerUpType;
  position: THREE.Vector3;
}

interface Harness {
  events: EventBus;
  state: GameState;
  player: Player;
  obstacles: ObstacleManager;
  powerups: PowerUpManager;
  bursts: BurstRecord[];
  shakes: number[];
  sounds: string[];
  hits: HitRecord[];
  pickups: PowerUpRecord[];
  playerHits: number;
}

const START_Y = FLIGHT.bounds.centerY;
const START_Z = FLIGHT.playerZ;

function makeHarness(): Harness {
  const events = new EventBus();
  const state = new GameState(events);
  const bursts: BurstRecord[] = [];
  const shakes: number[] = [];
  const sounds: string[] = [];
  const hits: HitRecord[] = [];
  const pickups: PowerUpRecord[] = [];
  const harness = {
    events,
    state,
    bursts,
    shakes,
    sounds,
    hits,
    pickups,
    playerHits: 0,
  } as Harness;

  const particles = {
    burst(kind: ParticleKind, position: THREE.Vector3, color?: string, count?: number) {
      bursts.push({ kind, position, color, count });
    },
  } as unknown as ParticleSystem;
  const camera = {
    shake(amount: number) {
      shakes.push(amount);
    },
  } as unknown as ChaseCamera;
  const audio = {
    play(name: string) {
      sounds.push(name);
    },
  } as unknown as AudioSystem;
  const player = {
    position: new THREE.Vector3(0, START_Y, START_Z),
    onHit() {
      harness.playerHits += 1;
    },
  } as unknown as Player;

  events.on('hit', (p) => hits.push({ obstacle: p.obstacle, outcome: p.outcome, position: p.position }));
  events.on('powerup-collected', (p) => pickups.push({ type: p.type, position: p.position }));

  harness.player = player;
  harness.obstacles = new ObstacleManager(events, state, particles, camera, audio);
  harness.powerups = new PowerUpManager(events, state, particles, audio);
  return harness;
}

describe('t05 obstacle collisions (pure helpers)', () => {
  it('pillar hits inside the column and misses beside or above it', () => {
    const r = OBSTACLES.pillarRadius;
    const pr = PLAYER.collisionRadius;
    expect(pillarCollides(0, START_Y, 0, r, 0, START_Y, 0, pr)).toBe(true);
    expect(pillarCollides(0, START_Y, 0, r, r + pr - 0.1, START_Y, 0, pr)).toBe(true);
    expect(pillarCollides(0, START_Y, 0, r, r + pr + 0.5, START_Y, 0, pr)).toBe(false);
    expect(pillarCollides(0, START_Y, 0, r, 0, START_Y + OBSTACLES.pillarHeight, 0, pr)).toBe(false);
    expect(pillarCollides(0, START_Y, 0, r, 0, START_Y, r + pr + 0.5, pr)).toBe(false);
  });

  it('wind ring: center hole is safe, rim and blades hit, rotation sweeps the blades', () => {
    const radius = OBSTACLES.windRingRadius;
    const pr = PLAYER.collisionRadius;
    const span = windRingBladeSpan(radius);
    // Probe just inside the blade inner radius, outside the hole's safe core
    // and outside the rim's inflated reach. It hits a blade at angle 0 only.
    const probe = span.inner - 0.24;

    // Hole: center is always safe, even with blades.
    expect(windRingCollides(0, START_Y, 0, radius, 0, 0, START_Y, 0, pr)).toBe(false);
    expect(windRingCollides(0, START_Y, 0, radius, Math.PI / 3, 0, START_Y, 0, pr)).toBe(false);

    // Rim: on the torus centerline.
    expect(windRingCollides(0, START_Y, 0, radius, 0, radius, START_Y, 0, pr)).toBe(true);
    // Outside the rim and far in z: safe.
    expect(windRingCollides(0, START_Y, 0, radius, 0, radius + 3, START_Y, 0, pr)).toBe(false);
    expect(windRingCollides(0, START_Y, 0, radius, 0, radius, START_Y, 5, pr)).toBe(false);

    // Blade at angle 0 points along +x: a player on that radial line hits.
    expect(windRingCollides(0, START_Y, 0, radius, 0, probe, START_Y, 0, pr)).toBe(true);
    // Rotated by 45 degrees the same point sits between two blades: safe.
    expect(windRingCollides(0, START_Y, 0, radius, Math.PI / 4, probe, START_Y, 0, pr)).toBe(false);
  });

  it('storm cloud is a sphere around its center', () => {
    const r = OBSTACLES.stormCloudRadius;
    const pr = PLAYER.collisionRadius;
    expect(stormCloudCollides(0, START_Y, 0, r, 0, START_Y, 0, pr)).toBe(true);
    expect(stormCloudCollides(0, START_Y, 0, r, r, START_Y, 0, pr)).toBe(true);
    expect(stormCloudCollides(0, START_Y, 0, r, r + 3, START_Y, 0, pr)).toBe(false);
  });
});

describe('t05 obstacle pool', () => {
  it('reuses slots without creating new objects', () => {
    const h = makeHarness();
    h.obstacles.spawn('pillar', 0, START_Y, -50);
    h.obstacles.spawn('windRing', 2, START_Y, -60);
    expect(h.obstacles.activeCount).toBe(2);
    expect(h.obstacles.poolSize).toBe(2);

    h.obstacles.reset();
    expect(h.obstacles.activeCount).toBe(0);
    expect(h.obstacles.poolSize).toBe(2);

    h.obstacles.spawn('stormCloud', -3, START_Y, -70);
    h.obstacles.spawn('pillar', 4, START_Y, -80);
    expect(h.obstacles.activeCount).toBe(2);
    expect(h.obstacles.poolSize).toBe(2);
    h.obstacles.dispose();
  });

  it('acquire and release use the same bounded pool', () => {
    const h = makeHarness();
    const id = h.obstacles.acquire('pillar', { x: 0, y: START_Y, z: -40 });
    expect(h.obstacles.activeCount).toBe(1);
    expect(h.obstacles.release(id)).toBe(true);
    expect(h.obstacles.activeCount).toBe(0);
    expect(h.obstacles.release(id)).toBe(false);
    expect(h.obstacles.poolSize).toBe(1);

    for (let i = 0; i < 200; i++) {
      h.obstacles.spawn('pillar', (i % 5) - 2, START_Y, -60 - i);
    }
    expect(h.obstacles.poolSize).toBeLessThanOrEqual(OBSTACLE_POOL_CAPACITY);
    expect(h.obstacles.activeCount).toBeLessThanOrEqual(OBSTACLE_POOL_CAPACITY);
    const sizeBefore = h.obstacles.poolSize;
    h.obstacles.reset();
    h.obstacles.spawn('pillar', 0, START_Y, -50);
    expect(h.obstacles.poolSize).toBe(sizeBefore);
    h.obstacles.dispose();
  });

  it('recycles obstacles behind the player and animates the ring spin', () => {
    const h = makeHarness();
    h.obstacles.spawn('windRing', 0, START_Y, -20, { spin: 2 });
    h.obstacles.update(0.1, 0, h.player);
    expect(h.obstacles.activeCount).toBe(1);

    h.obstacles.spawn('pillar', 0, START_Y, FLIGHT.recycleZ - 1);
    h.obstacles.update(0.1, 100, h.player);
    expect(h.obstacles.activeCount).toBe(1);
    h.obstacles.dispose();
  });
});

describe('t05 obstacle hits, shield, invincibility and death', () => {
  it('a pillar hit loses a life and emits one real hit', () => {
    const h = makeHarness();
    h.obstacles.spawn('pillar', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);

    expect(h.state.hearts).toBe(PLAYER.hearts - 1);
    expect(h.state.invincible).toBeCloseTo(PLAYER.hitInvincible, 5);
    expect(h.hits).toHaveLength(1);
    expect(h.hits[0].obstacle).toBe('pillar');
    expect(h.hits[0].outcome).toBe('hit');
    expect(h.hits[0].position).toBeInstanceOf(THREE.Vector3);
    expect(h.hits[0].position.x).toBe(0);
    expect(h.playerHits).toBe(1);
    expect(h.sounds).toContain('hit');
    expect(h.shakes).toContain(CAMERA.shakeHit);
    expect(h.bursts.some((b) => b.kind === 'hit' && b.color === '#ff6a6a')).toBe(true);
    expect(h.obstacles.hitsTaken).toBe(1);
    expect(h.obstacles.hitsAbsorbed).toBe(0);

    // The same obstacle cannot hit again.
    h.state.invincible = 0;
    h.obstacles.update(0.016, 0, h.player);
    expect(h.hits).toHaveLength(1);
    expect(h.state.hearts).toBe(PLAYER.hearts - 1);
    h.obstacles.dispose();
  });

  it('a pillar that misses the player does not hit', () => {
    const h = makeHarness();
    h.obstacles.spawn('pillar', 6, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.state.hearts).toBe(PLAYER.hearts);
    expect(h.hits).toHaveLength(0);
    expect(h.playerHits).toBe(0);
    h.obstacles.dispose();
  });

  it('a wind ring lets the player pass through the hole and hits the spinning blade', () => {
    const h = makeHarness();
    // Player at the ring center: safe.
    h.obstacles.spawn('windRing', 0, START_Y, START_Z, { variant: 0, spin: 0 });
    h.obstacles.update(0.016, 0, h.player);
    expect(h.state.hearts).toBe(PLAYER.hearts);
    expect(h.hits).toHaveLength(0);
    h.obstacles.reset();

    // Player on the blade line at angle 0: hit.
    const span = windRingBladeSpan(OBSTACLES.windRingRadius);
    const probe = span.inner - 0.24;
    h.player.position.x = probe;
    h.obstacles.spawn('windRing', 0, START_Y, START_Z, { variant: 0, spin: 0 });
    h.obstacles.update(0.016, 0, h.player);
    expect(h.state.hearts).toBe(PLAYER.hearts - 1);
    expect(h.hits).toHaveLength(1);
    expect(h.hits[0].obstacle).toBe('windRing');
    h.obstacles.dispose();
  });

  it('ring spin rotates the blades before collision resolves', () => {
    const h = makeHarness();
    const span = windRingBladeSpan(OBSTACLES.windRingRadius);
    const probe = span.inner - 0.24;
    h.player.position.x = probe;
    // Spin 45 degrees in one second: the gap opens at the player's spot.
    h.obstacles.spawn('windRing', 0, START_Y, START_Z, { variant: 0, spin: Math.PI / 4 });
    h.obstacles.update(1, 0, h.player);
    expect(h.state.hearts).toBe(PLAYER.hearts);
    expect(h.hits).toHaveLength(0);
    h.obstacles.dispose();
  });

  it('a shield absorbs exactly one hit and grants a short grace period', () => {
    const h = makeHarness();
    h.state.addPowerUp('shield');
    h.obstacles.spawn('pillar', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);

    expect(h.state.hearts).toBe(PLAYER.hearts);
    expect(h.state.hasShield()).toBe(false);
    expect(h.state.invincible).toBeCloseTo(PLAYER.shieldGrace, 5);
    expect(h.obstacles.hitsAbsorbed).toBe(1);
    expect(h.obstacles.hitsTaken).toBe(0);
    expect(h.hits).toHaveLength(1);
    expect(h.hits[0].outcome).toBe('shielded');
    expect(h.sounds).toContain('shield');
    expect(h.sounds).not.toContain('hit');
    expect(h.shakes[h.shakes.length - 1]).toBeCloseTo(CAMERA.shakeHit * 0.5, 5);
    expect(h.bursts.some((b) => b.kind === 'hit' && b.color === '#6ae0ff')).toBe(true);
    expect(h.playerHits).toBe(0);

    // After the grace period the next obstacle lands a real hit.
    h.state.tick(PLAYER.shieldGrace + 0.01);
    h.obstacles.spawn('pillar', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.state.hearts).toBe(PLAYER.hearts - 1);
    expect(h.hits).toHaveLength(2);
    expect(h.hits[1].outcome).toBe('hit');
    expect(h.obstacles.hitsAbsorbed).toBe(1);
    expect(h.obstacles.hitsTaken).toBe(1);
    expect(h.playerHits).toBe(1);
    h.obstacles.dispose();
  });

  it('invincibility blocks a second hit without an event or effect', () => {
    const h = makeHarness();
    h.obstacles.spawn('pillar', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.state.hearts).toBe(PLAYER.hearts - 1);
    expect(h.hits).toHaveLength(1);

    // Second obstacle while invincible: ignored.
    h.obstacles.spawn('pillar', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.state.hearts).toBe(PLAYER.hearts - 1);
    expect(h.hits).toHaveLength(1);
    expect(h.playerHits).toBe(1);
    expect(h.obstacles.hitsIgnored).toBe(1);

    // After invincibility ends the second pillar can still hit.
    h.state.tick(PLAYER.hitInvincible + 0.01);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.state.hearts).toBe(PLAYER.hearts - 2);
    expect(h.hits).toHaveLength(2);
    h.obstacles.dispose();
  });

  it('storm cloud applies slow on a real hit and never slows an ignored contact', () => {
    const h = makeHarness();
    h.state.invincible = 1;
    h.obstacles.spawn('stormCloud', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.state.slowTimer).toBe(0);
    expect(h.state.hearts).toBe(PLAYER.hearts);
    expect(h.hits).toHaveLength(0);
    expect(h.obstacles.hitsIgnored).toBe(1);

    // Let invincibility expire, then a fresh cloud slows.
    h.state.invincible = 0;
    h.obstacles.reset();
    h.obstacles.spawn('stormCloud', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.hits).toHaveLength(1);
    expect(h.hits[0].obstacle).toBe('stormCloud');
    expect(h.hits[0].outcome).toBe('hit');
    expect(h.state.slowTimer).toBeCloseTo(SPEED.stormSlowDuration, 5);
    h.obstacles.dispose();
  });

  it('storm cloud also slows when a shield absorbs it', () => {
    const h = makeHarness();
    h.state.addPowerUp('shield');
    h.obstacles.spawn('stormCloud', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.hits).toHaveLength(1);
    expect(h.hits[0].outcome).toBe('shielded');
    expect(h.state.slowTimer).toBeCloseTo(SPEED.stormSlowDuration, 5);
    expect(h.obstacles.hitsAbsorbed).toBe(1);
    h.obstacles.dispose();
  });

  it('reaching zero hearts emits a dead hit and fires the hit flash hook', () => {
    const h = makeHarness();
    h.state.hearts = 1;
    const flash: HitOutcome[] = [];
    h.obstacles.onHitFlash = (outcome) => flash.push(outcome);

    h.obstacles.spawn('pillar', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);

    expect(h.state.hearts).toBe(0);
    expect(h.hits).toHaveLength(1);
    expect(h.hits[0].outcome).toBe('dead');
    expect(h.hits[0].obstacle).toBe('pillar');
    expect(h.state.isInvincible()).toBe(false);
    expect(h.obstacles.hitsTaken).toBe(1);
    expect(h.playerHits).toBe(1);
    expect(h.sounds).toContain('hit');
    expect(flash).toEqual(['dead']);
    h.obstacles.dispose();
  });

  it('reset clears active obstacles and per-run hit stats', () => {
    const h = makeHarness();
    h.state.hearts = 3;
    h.obstacles.spawn('pillar', 0, START_Y, START_Z);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.obstacles.hitsTaken).toBe(1);
    h.obstacles.reset();
    expect(h.obstacles.activeCount).toBe(0);
    expect(h.obstacles.hitsTaken).toBe(0);
    expect(h.obstacles.hitsAbsorbed).toBe(0);
    expect(h.obstacles.hitsIgnored).toBe(0);
    h.obstacles.dispose();
  });

  it('setQuality keeps the manager working', () => {
    const h = makeHarness();
    h.obstacles.setQuality('low');
    expect(h.obstacles.qualityLevel).toBe('low');
    h.obstacles.spawn('pillar', 0, START_Y, -30);
    h.obstacles.spawn('windRing', 2, START_Y, -40);
    h.obstacles.spawn('stormCloud', -2, START_Y, -50);
    h.obstacles.update(0.016, 0, h.player);
    expect(h.obstacles.activeCount).toBe(3);
    h.obstacles.setQuality('high');
    expect(h.obstacles.qualityLevel).toBe('high');
    h.obstacles.dispose();
  });
});

describe('t05 power-ups', () => {
  it('magnet pickup applies the timer, plays effects and emits once', () => {
    const h = makeHarness();
    h.powerups.spawn('magnet', 0, START_Y, START_Z);
    expect(h.powerups.activeCount).toBe(1);
    h.powerups.update(0.016, 0, h.player);

    expect(h.powerups.activeCount).toBe(0);
    expect(h.state.magnet).toBeCloseTo(POWERUPS.magnetDuration, 5);
    expect(h.state.powerupsUsed).toBe(1);
    expect(h.pickups).toHaveLength(1);
    expect(h.pickups[0].type).toBe('magnet');
    expect(h.pickups[0].position).toBeInstanceOf(THREE.Vector3);
    expect(h.sounds).toContain('powerup');
    expect(h.bursts.some((b) => b.kind === 'powerup' && b.color === POWERUP_COLORS.magnet)).toBe(true);
    expect(h.powerups.collected).toBe(1);
    h.powerups.dispose();
  });

  it('shield and boost pickups apply their game state effects', () => {
    const h = makeHarness();
    h.powerups.spawn('shield', 0, START_Y, START_Z);
    h.powerups.update(0.016, 0, h.player);
    expect(h.state.shield).toBeCloseTo(POWERUPS.shieldDuration, 5);
    expect(h.pickups[0].type).toBe('shield');

    h.powerups.spawn('boost', 0, START_Y, START_Z);
    h.powerups.update(0.016, 0, h.player);
    expect(h.state.boostBank).toBeCloseTo(POWERUPS.boostPickupSeconds, 5);
    expect(h.pickups).toHaveLength(2);
    expect(h.pickups[1].type).toBe('boost');
    expect(h.state.powerupsUsed).toBe(2);
    h.powerups.dispose();
  });

  it('does not collect a power-up that is out of reach, and recycles it behind the player', () => {
    const h = makeHarness();
    h.powerups.spawn('magnet', 6, START_Y, START_Z);
    h.powerups.update(0.016, 0, h.player);
    expect(h.powerups.activeCount).toBe(1);
    expect(h.state.magnet).toBe(0);

    h.powerups.update(0.1, 300, h.player);
    expect(h.powerups.activeCount).toBe(0);
    expect(h.pickups).toHaveLength(0);
    h.powerups.dispose();
  });

  it('floats and spins active pickups', () => {
    const h = makeHarness();
    h.powerups.spawn('shield', 0, START_Y, -40);
    const root = h.powerups.object3D.children[0];
    expect(root.visible).toBe(true);
    h.powerups.update(0.1, 0, h.player);
    const y1 = root.position.y;
    const rot1 = root.rotation.y;
    h.powerups.update(0.1, 0, h.player);
    expect(root.position.y).not.toBe(y1);
    expect(root.rotation.y).toBeGreaterThan(rot1);
    expect(y1).not.toBe(START_Y);
    h.powerups.dispose();
  });

  it('reuses power-up pool slots and stays within the fixed bound', () => {
    const h = makeHarness();
    h.powerups.spawn('magnet', 0, START_Y, -50);
    h.powerups.spawn('shield', 1, START_Y, -60);
    expect(h.powerups.poolSize).toBe(2);
    h.powerups.reset();
    expect(h.powerups.activeCount).toBe(0);
    expect(h.powerups.poolSize).toBe(2);
    h.powerups.spawn('boost', 0, START_Y, -70);
    expect(h.powerups.poolSize).toBe(2);

    for (let i = 0; i < 100; i++) h.powerups.spawn('magnet', 0, START_Y, -40 - i);
    expect(h.powerups.poolSize).toBeLessThanOrEqual(POWERUP_POOL_CAPACITY);
    expect(h.powerups.activeCount).toBeLessThanOrEqual(POWERUP_POOL_CAPACITY);
    const sizeBefore = h.powerups.poolSize;
    h.powerups.reset();
    h.powerups.spawn('shield', 0, START_Y, -50);
    expect(h.powerups.poolSize).toBe(sizeBefore);
    h.powerups.dispose();
  });

  it('acquire and release work on the power-up pool', () => {
    const h = makeHarness();
    const id = h.powerups.acquire('boost', { x: 0, y: START_Y, z: -30 });
    expect(h.powerups.activeCount).toBe(1);
    expect(h.powerups.release(id)).toBe(true);
    expect(h.powerups.activeCount).toBe(0);
    expect(h.powerups.release(id)).toBe(false);
    expect(h.powerups.poolSize).toBe(1);
    h.powerups.dispose();
  });
});
