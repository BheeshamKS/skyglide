import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { COMBO, FLIGHT, PICKUPS, PLAYER, SCORING } from '../src/config';
import { EventBus } from '../src/core/events';
import { AudioSystem } from '../src/systems/audio';
import { GameState } from '../src/systems/gameState';
import { PARTICLE_CAPACITY, ParticleSystem } from '../src/entities/particles';
import { PickupManager } from '../src/entities/pickups';
import type { Player } from '../src/entities/player';

const SETTINGS = { quality: 'high', sound: true, music: true, tilt: false } as const;

function makePlayer(x = 0, y = FLIGHT.bounds.centerY, z = FLIGHT.playerZ): Player {
  return { position: new THREE.Vector3(x, y, z) } as unknown as Player;
}

function makeWorld() {
  const events = new EventBus();
  const state = new GameState(events);
  const particles = new ParticleSystem();
  const audio = new AudioSystem({ ...SETTINGS });
  const pickups = new PickupManager(events, state, particles, audio);
  const player = makePlayer();
  return { events, state, particles, audio, pickups, player };
}

describe('PickupManager pooling', () => {
  it('reuses pool slots and never grows past capacity', () => {
    const { pickups } = makeWorld();
    const capacity = pickups.capacity;
    expect(capacity).toBeGreaterThan(0);
    expect(pickups.poolSize).toBe(capacity);

    // Ten spawn/reset cycles keep the same pool size.
    for (let cycle = 0; cycle < 10; cycle++) {
      const ids: number[] = [];
      for (let i = 0; i < 20; i++) {
        const id = pickups.spawn('orb', 0, 3, -10 - i);
        expect(id).toBeGreaterThan(0);
        ids.push(id);
      }
      expect(pickups.activeCount).toBe(20);
      expect(pickups.poolSize).toBe(capacity);
      pickups.reset();
      expect(pickups.activeCount).toBe(0);
      expect(pickups.poolSize).toBe(capacity);
      // Released ids are invalid after reset.
      expect(pickups.release(ids[0])).toBe(false);
    }

    // Overflow beyond capacity returns 0 and active stays at capacity.
    let spawned = 0;
    for (let i = 0; i < capacity + 30; i++) {
      if (pickups.spawn('orb', i, 3, -5) > 0) spawned += 1;
    }
    expect(pickups.activeCount).toBeLessThanOrEqual(capacity);
    expect(pickups.activeCount).toBe(spawned);
    expect(pickups.activeCount).toBeGreaterThan(0);
    pickups.reset();
    expect(pickups.activeCount).toBe(0);
    expect(pickups.poolSize).toBe(capacity);
    pickups.dispose();
  });

  it('acquire, release and pool update work without allocating new slots', () => {
    const { pickups, state, player } = makeWorld();
    const capacity = pickups.capacity;
    const id = pickups.acquire('orb', new THREE.Vector3(6, player.position.y, 0));
    expect(id).toBeGreaterThan(0);
    expect(pickups.activeCount).toBe(1);
    // Pool update path with magnet radius: orb curves in and is collected.
    pickups.update(player.position, 1, 11);
    expect(state.orbs).toBe(1);
    pickups.update(0.2, 0, player); // flush pop animation
    expect(pickups.activeCount).toBe(0);
    expect(pickups.poolSize).toBe(capacity);

    const id2 = pickups.acquire('shard', new THREE.Vector3(2, 3, -2));
    expect(pickups.release(id2)).toBe(true);
    expect(pickups.activeCount).toBe(0);
    expect(pickups.poolSize).toBe(capacity);
    pickups.dispose();
  });
});

describe('PickupManager orbs and shards', () => {
  it('collects an orb inside the collection radius and emits once with the right points', () => {
    const { pickups, state, events, player } = makeWorld();
    const collected: { points: number; combo: number }[] = [];
    events.on('orb-collected', (payload) => collected.push({ points: payload.points, combo: payload.combo }));

    const reach = PICKUPS.orbRadius + PLAYER.collisionRadius * 0.9;
    const id = pickups.spawn('orb', player.position.x + reach - 0.1, player.position.y, player.position.z);
    expect(id).toBeGreaterThan(0);
    pickups.update(0.016, 0, player);
    pickups.update(0.016, 0, player);

    expect(collected).toHaveLength(1);
    expect(collected[0].points).toBe(SCORING.orbPoints);
    expect(collected[0].combo).toBe(1);
    expect(state.orbs).toBe(1);
    expect(state.combo.streak).toBe(1);
    expect(pickups.activeCount).toBe(0);
    pickups.dispose();
  });

  it('does not collect an orb outside the radius, laterally or in z', () => {
    const { pickups, state, events, player } = makeWorld();
    let collected = 0;
    events.on('orb-collected', () => {
      collected += 1;
    });

    const reach = PICKUPS.orbRadius + PLAYER.collisionRadius * 0.9;
    pickups.spawn('orb', player.position.x + reach + 0.6, player.position.y, player.position.z);
    pickups.update(0.016, 0, player);
    expect(collected).toBe(0);
    expect(state.orbs).toBe(0);

    pickups.spawn('orb', player.position.x, player.position.y, player.position.z - PICKUPS.orbCollectZ - 1.5);
    pickups.update(0.016, 0, player);
    expect(collected).toBe(0);
    expect(state.orbs).toBe(0);

    // Lateral miss scrolling behind the recycle line: slot freed, nothing collected.
    pickups.reset();
    pickups.spawn('orb', player.position.x + reach + 3, player.position.y, player.position.z);
    for (let i = 0; i < 20; i++) pickups.update(0.05, 60, player);
    expect(pickups.activeCount).toBe(0);
    expect(collected).toBe(0);
    pickups.dispose();
  });

  it('collects a star shard and emits a big score bump', () => {
    const { pickups, state, events, particles, player } = makeWorld();
    const collected: { points: number; combo: number }[] = [];
    events.on('shard-collected', (payload) => collected.push({ points: payload.points, combo: payload.combo }));

    pickups.spawn('shard', player.position.x, player.position.y, player.position.z);
    pickups.update(0.016, 0, player);

    expect(collected).toHaveLength(1);
    expect(state.shards).toBe(1);
    expect(collected[0].points).toBe(SCORING.shardPoints);
    expect(collected[0].combo).toBeGreaterThanOrEqual(1);
    // Shard burst + white flash burst produced particles.
    expect(particles.activeCount).toBeGreaterThan(0);
    pickups.dispose();
    particles.dispose();
  });
});

describe('PickupManager rings and combo', () => {
  it('passing through the ring raises the combo and emits ring-passed', () => {
    const { pickups, state, events, player } = makeWorld();
    let passed = 0;
    events.on('ring-passed', () => {
      passed += 1;
    });

    pickups.spawn('ring', player.position.x, player.position.y, player.position.z - 2);
    pickups.update(0.2, 15, player);

    expect(passed).toBe(1);
    expect(state.rings).toBe(1);
    expect(state.ringStreak).toBe(1);
    expect(state.combo.streak).toBe(1);
    expect(state.combo.progress).toBeCloseTo(COMBO.ringStep, 5);
    pickups.dispose();
  });

  it('missing a ring drops the combo and emits ring-missed only once', () => {
    const { pickups, state, events, player } = makeWorld();
    let missed = 0;
    events.on('ring-missed', () => {
      missed += 1;
    });

    // Build the combo to x3 with ring passes.
    for (let i = 0; i < 8; i++) {
      pickups.spawn('ring', player.position.x, player.position.y, player.position.z - 2);
      pickups.update(0.2, 15, player);
    }
    expect(state.combo.multiplier).toBe(3);

    // Cross the plane outside the ring opening.
    pickups.spawn(
      'ring',
      player.position.x + PICKUPS.ringPassRadius + 1,
      player.position.y,
      player.position.z - 2,
    );
    pickups.update(0.2, 15, player);
    expect(missed).toBe(1);
    expect(state.ringStreak).toBe(0);
    expect(state.combo.multiplier).toBe(2);
    expect(state.combo.progress).toBe(0);

    // Keep running until the ring is recycled: the miss must not fire again.
    for (let i = 0; i < 10; i++) pickups.update(0.2, 30, player);
    expect(missed).toBe(1);
    pickups.dispose();
  });

  it('a ring that passes by without crossing still misses once', () => {
    const { pickups, state, events, player } = makeWorld();
    let missed = 0;
    events.on('ring-missed', () => {
      missed += 1;
    });

    pickups.spawn('ring', player.position.x, player.position.y, player.position.z + 2);
    for (let i = 0; i < 10; i++) pickups.update(0.1, 20, player);
    expect(missed).toBe(1);
    expect(state.rings).toBe(0);
    expect(state.ringStreak).toBe(0);
    pickups.dispose();
  });

  it('clamps the combo multiplier between x1 and x5', () => {
    const { pickups, state, player } = makeWorld();
    expect(state.combo.multiplier).toBe(1);

    for (let i = 0; i < 40; i++) {
      pickups.spawn('ring', player.position.x, player.position.y, player.position.z - 2);
      pickups.update(0.2, 15, player);
    }
    expect(state.rings).toBe(40);
    expect(state.combo.multiplier).toBe(COMBO.maxMultiplier);
    expect(state.combo.multiplier).toBe(5);
    expect(state.combo.progress).toBeLessThanOrEqual(1);
    expect(state.combo.progress).toBeGreaterThanOrEqual(0);

    // A hit on the combo meter floors at x1.
    state.combo.onHit();
    state.combo.onHit();
    state.combo.onHit();
    state.combo.onHit();
    state.combo.onHit();
    state.combo.onHit();
    expect(state.combo.multiplier).toBe(1);
    pickups.dispose();
  });
});

describe('PickupManager magnet', () => {
  it('pulls orbs smoothly toward the player and never past them', () => {
    const { pickups, state, events, player } = makeWorld();
    const eventsSeen: THREE.Vector3[] = [];
    events.on('orb-collected', (payload) => eventsSeen.push(payload.position));

    const id = pickups.spawn('orb', player.position.x + 6, player.position.y, player.position.z);

    // Magnet off: the orb stays put.
    pickups.update(0.1, 0, player);
    const before = pickups.getPosition(id);
    expect(before).not.toBeNull();
    expect(before!.x).toBeCloseTo(player.position.x + 6, 5);

    // Magnet on: a small step moves it toward the player by pullSpeed * dt.
    state.magnet = 5;
    pickups.update(0.01, 0, player);
    const after = pickups.getPosition(id);
    expect(after).not.toBeNull();
    const expectedX = player.position.x + 6 - PICKUPS.orbMagnetPullSpeed * 0.01;
    expect(after!.x).toBeCloseTo(expectedX, 4);
    expect(after!.x).toBeLessThan(before!.x);

    // A huge step is capped to the remaining distance: the orb lands on the
    // player and is collected, never overshooting to the far side.
    pickups.update(1, 0, player);
    expect(eventsSeen).toHaveLength(1);
    expect(eventsSeen[0].x).toBeCloseTo(player.position.x, 5);
    expect(eventsSeen[0].y).toBeCloseTo(player.position.y, 5);
    expect(eventsSeen[0].z).toBeCloseTo(player.position.z, 5);
    expect(state.orbs).toBe(1);
    pickups.dispose();
  });

  it('ignores pickups outside the magnet radius and pulls shards too', () => {
    const { pickups, state, player } = makeWorld();
    state.magnet = 5;

    const farId = pickups.spawn('orb', player.position.x + 14, player.position.y, player.position.z);
    pickups.update(0.1, 0, player);
    const far = pickups.getPosition(farId);
    expect(far).not.toBeNull();
    expect(far!.x).toBeCloseTo(player.position.x + 14, 5);

    const shardId = pickups.spawn('shard', player.position.x + 4, player.position.y, player.position.z);
    expect(shardId).toBeGreaterThan(0);
    pickups.update(0.01, 0, player);
    const moved = pickups.getPosition(shardId);
    expect(moved).not.toBeNull();
    expect(moved!.x).toBeCloseTo(player.position.x + 4 - PICKUPS.orbMagnetPullSpeed * 0.01, 12);
    expect(moved!.x).toBeLessThan(player.position.x + 4);

    pickups.update(1, 0, player);
    expect(state.shards).toBe(1);
    pickups.dispose();
  });
});

describe('ParticleSystem pooled particles', () => {
  it('reuses a fixed pool, caps active particles and resets cleanly', () => {
    const particles = new ParticleSystem();
    const pos = new THREE.Vector3(0, 3, -10);
    const capacity = particles.capacity;
    expect(capacity).toBe(480);

    particles.burst('collect', pos, '#ffd76a', 300);
    expect(particles.activeCount).toBe(300);
    expect(particles.poolSize).toBe(capacity);

    // Overflowing bursts wrap the fixed pool without growing it.
    particles.burst('hit', pos, '#ff5a3a', 500);
    expect(particles.activeCount).toBeLessThanOrEqual(capacity);
    expect(particles.poolSize).toBe(capacity);
    expect(particles.debugStats().capacity).toBe(capacity);

    const player = new THREE.Vector3(0, 3, 0);
    particles.update(0.016, 0, player, false);
    expect(particles.activeCount).toBeLessThanOrEqual(capacity);

    particles.reset();
    expect(particles.activeCount).toBe(0);

    // After reset the pool is reused: a new burst fits without growing.
    particles.burst('shard', pos, '#8ae8ff', 12, 0.9);
    expect(particles.activeCount).toBe(12);
    expect(particles.poolSize).toBe(capacity);

    // Quality scales particle counts.
    particles.setQuality('low');
    particles.burst('ring', pos, '#ffb03a', 20);
    expect(particles.activeCount).toBe(12 + Math.round(20 * 0.35));
    expect(particles.poolSize).toBe(capacity);

    // Ambient dust and wind never exceed the pool.
    particles.setQuality('high');
    for (let i = 0; i < 120; i++) particles.update(1 / 60, 90, player, true);
    expect(particles.activeCount).toBeLessThanOrEqual(capacity);

    particles.reset();
    expect(particles.activeCount).toBe(0);
    particles.dispose();
  });

  it('fades particles out over their lifetime', () => {
    const particles = new ParticleSystem();
    const pos = new THREE.Vector3(0, 3, 0);
    particles.burst('collect', pos, '#ffffff', 5);
    const player = new THREE.Vector3(0, 3, 0);
    // Advance past the longest burst life (0.7 s) with no ambient spawns.
    for (let i = 0; i < 20; i++) particles.update(0.05, 0, player, false);
    expect(particles.activeCount).toBe(0);
    particles.dispose();
  });

  it('accepts a color and size parameter without allocations growing the pool', () => {
    const particles = new ParticleSystem();
    const pos = new THREE.Vector3(1, 2, 3);
    const sizeAttr = particles.object3D.geometry.getAttribute('aSize') as THREE.BufferAttribute;
    const colorAttr = particles.object3D.geometry.getAttribute('aColor') as THREE.BufferAttribute;
    particles.burst('powerup', pos, '#ff5ac8', 3, 1.5);
    expect(particles.activeCount).toBe(3);
    // Custom size was written.
    expect(sizeAttr.getX(0)).toBeGreaterThan(1.5 * 0.79);
    // Custom color (pink) was written.
    expect(colorAttr.getX(0)).toBeGreaterThan(0.5);
    expect(colorAttr.getY(0)).toBeLessThan(colorAttr.getX(0));
    expect(particles.poolSize).toBe(PARTICLE_CAPACITY);
    particles.dispose();
  });
});
