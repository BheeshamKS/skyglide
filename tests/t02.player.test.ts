import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CAMERA, FLIGHT, PLAYER, SKINS, TRAILS, getSkin, getTrail } from '../src/config';
import {
  TRAIL_MAX_POINTS,
  advanceTrailPoints,
  approach,
  bankTarget,
  clampToBounds,
  clampToBoundsX,
  clampToBoundsY,
  flapRateFor,
  pitchTarget,
  pushTrailPoint,
  resolveSkin,
  resolveTrail,
  skinColorFor,
  trailMaxAge,
  trailTaper,
  trailWidthFor,
  type TrailPoint,
} from '../src/entities/player';
import {
  addTrauma,
  approachFov,
  bankRollFromLag,
  cameraLookTarget,
  cameraOffsetTarget,
  decayTrauma,
  desiredFov,
  shakeOffset,
} from '../src/core/camera';

function makeTrailPoints(n: number): TrailPoint[] {
  return Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0, age: 0 }));
}

describe('steering helpers', () => {
  it('clamps steering position inside the play field bounds', () => {
    const b = FLIGHT.bounds;
    expect(clampToBoundsX(-999)).toBe(-b.halfWidth);
    expect(clampToBoundsX(999)).toBe(b.halfWidth);
    expect(clampToBoundsX(2.5)).toBe(2.5);
    expect(clampToBoundsY(-999)).toBe(b.centerY - b.halfHeight);
    expect(clampToBoundsY(999)).toBe(b.centerY + b.halfHeight);
    expect(clampToBoundsY(b.centerY)).toBe(b.centerY);

    const out = { x: 0, y: 0 };
    const same = clampToBounds(50, -50, out);
    expect(same).toBe(out);
    expect(out.x).toBe(b.halfWidth);
    expect(out.y).toBe(b.centerY - b.halfHeight);
  });

  it('approaches a target smoothly and is frame-rate independent', () => {
    const once = approach(0, 10, 10, 0.1);
    expect(once).toBeGreaterThan(0);
    expect(once).toBeLessThan(10);

    const half = approach(0, 10, 10, 0.05);
    const twice = approach(half, 10, 10, 0.05);
    expect(twice).toBeCloseTo(once, 10);

    expect(approach(5, 10, 10, 0)).toBe(5);
    expect(approach(5, 10, 0, 0.1)).toBe(5);
    expect(approach(10, 10, 10, 0.2)).toBe(10);
  });

  it('bank target rolls right when steering right and pitches up when steering up', () => {
    expect(bankTarget(1)).toBe(-PLAYER.bankMax);
    expect(bankTarget(-1)).toBe(PLAYER.bankMax);
    expect(bankTarget(0)).toBe(0);
    expect(bankTarget(5)).toBe(-PLAYER.bankMax);
    expect(bankTarget(Number.NaN)).toBe(0);

    expect(pitchTarget(1)).toBe(PLAYER.pitchMax);
    expect(pitchTarget(-1)).toBe(-PLAYER.pitchMax);
    expect(pitchTarget(-5)).toBe(-PLAYER.pitchMax);
  });

  it('flaps faster with speed and boost', () => {
    expect(flapRateFor(0, false)).toBe(PLAYER.flapRateMin);
    expect(flapRateFor(1, false)).toBeCloseTo(PLAYER.flapRateMax, 10);
    expect(flapRateFor(0.5, false)).toBeCloseTo(
      (PLAYER.flapRateMin + PLAYER.flapRateMax) / 2,
      10,
    );
    expect(flapRateFor(1, true)).toBeGreaterThan(flapRateFor(1, false));
    expect(flapRateFor(99, false)).toBeCloseTo(PLAYER.flapRateMax, 10);
  });
});

describe('trail point trimming', () => {
  it('ages points, drifts them back with speed and drops expired ones', () => {
    const points = makeTrailPoints(6);
    let count = 0;
    count = pushTrailPoint(points, count, 1, 2, 3);
    count = pushTrailPoint(points, count, 4, 5, 6);
    expect(count).toBe(2);

    count = advanceTrailPoints(points, count, 0.2, 0.5, 10);
    expect(count).toBe(2);
    expect(points[0].age).toBeCloseTo(0.2, 10);
    expect(points[0].z).toBeCloseTo(5, 10);
    expect(points[1].age).toBeCloseTo(0.2, 10);
    expect(points[1].z).toBeCloseTo(8, 10);

    count = advanceTrailPoints(points, count, 0.4, 0.5, 10);
    expect(count).toBe(0);
  });

  it('trims only the expired points and keeps order oldest to newest', () => {
    const points = makeTrailPoints(4);
    let count = 0;
    count = pushTrailPoint(points, count, 0, 0, 0);
    count = pushTrailPoint(points, count, 1, 0, 0);
    count = pushTrailPoint(points, count, 2, 0, 0);
    expect(count).toBe(3);

    // The oldest point expires earlier when we age it artificially.
    points[0].age = 0.45;
    count = advanceTrailPoints(points, count, 0.1, 0.5, 0);
    expect(count).toBe(2);
    expect(points[0].x).toBe(1);
    expect(points[1].x).toBe(2);
  });

  it('caps the number of points and drops the oldest when full', () => {
    const points = makeTrailPoints(3);
    let count = 0;
    for (let i = 0; i < 5; i++) count = pushTrailPoint(points, count, i, 0, 0);
    expect(count).toBe(3);
    expect(points[0].x).toBe(2);
    expect(points[1].x).toBe(3);
    expect(points[2].x).toBe(4);
    expect(points[2].age).toBe(0);
  });

  it('uses the configured trail styles for length, width and taper', () => {
    expect(TRAILS.length).toBeGreaterThanOrEqual(5);
    for (const trail of TRAILS) {
      const normal = trailMaxAge(trail, false);
      const boosted = trailMaxAge(trail, true);
      expect(normal).toBeGreaterThan(0);
      expect(boosted).toBeGreaterThan(normal);
      expect(trailWidthFor(trail, true)).toBeGreaterThan(trailWidthFor(trail, false));
      expect(trailTaper(trail.style, 0)).toBe(1);
      expect(trailTaper(trail.style, 1)).toBeCloseTo(0, 10);
      expect(trailTaper(trail.style, 2)).toBeCloseTo(0, 10);
    }
    expect(TRAIL_MAX_POINTS).toBeGreaterThanOrEqual(16);
  });
});

describe('skin and trail lookup', () => {
  it('resolves catalog items by id and falls back to the default item', () => {
    expect(resolveSkin('ivory-crane').id).toBe('ivory-crane');
    expect(resolveSkin('missing-skin').id).toBe(SKINS[0].id);
    expect(resolveSkin(getSkin('midnight-crow')).id).toBe('midnight-crow');

    expect(resolveTrail('teal-comet').id).toBe('teal-comet');
    expect(resolveTrail('missing-trail').id).toBe(TRAILS[0].id);
    expect(resolveTrail(getTrail('starlight')).id).toBe('starlight');
  });

  it('paints patterns from the skin colors', () => {
    const ivory = getSkin('ivory-crane'); // gradient
    const primary = new THREE.Color(ivory.colors.primary);
    const secondary = new THREE.Color(ivory.colors.secondary);
    expect(skinColorFor(ivory, 0.5, 0, 0).equals(primary)).toBe(true);
    expect(skinColorFor(ivory, 0.5, 1, 0).equals(secondary)).toBe(true);

    const stripes = getSkin('coral-finch'); // stripes
    expect(stripes.pattern).toBe('stripes');
    expect(
      skinColorFor(stripes, 0.1, 0, 0).equals(new THREE.Color(stripes.colors.primary)),
    ).toBe(true);
    expect(
      skinColorFor(stripes, 0.25, 0, 0).equals(new THREE.Color(stripes.colors.secondary)),
    ).toBe(true);

    const facet = getSkin('mint-heron'); // facet
    expect(facet.pattern).toBe('facet');
    expect(skinColorFor(facet, 0, 0, 0).equals(new THREE.Color(facet.colors.primary))).toBe(true);
    expect(skinColorFor(facet, 0, 0, 1).equals(new THREE.Color(facet.colors.secondary))).toBe(
      true,
    );
    expect(skinColorFor(facet, 0, 0, 2).equals(new THREE.Color(facet.colors.accent))).toBe(true);
    expect(skinColorFor(facet, 0, 0, 3).equals(new THREE.Color(facet.colors.primary))).toBe(true);
    expect(skinColorFor(facet, 0, 0, -1).equals(new THREE.Color(facet.colors.accent))).toBe(true);

    const solid = getSkin('violet-owl'); // solid
    expect(solid.pattern).toBe('solid');
    const p = new THREE.Color(solid.colors.primary);
    expect(skinColorFor(solid, 0.2, 0.2, 0).equals(p)).toBe(true);
    expect(skinColorFor(solid, 0.9, 0.9, 2).equals(p)).toBe(true);
  });
});

describe('camera math', () => {
  it('computes FOV from speed ratio and boost with clamping', () => {
    expect(desiredFov(0, false)).toBe(CAMERA.fovBase);
    expect(desiredFov(1, false)).toBeCloseTo(CAMERA.fovBase + CAMERA.fovSpeedBoost, 10);
    expect(desiredFov(1, true)).toBeCloseTo(
      CAMERA.fovBase + CAMERA.fovSpeedBoost + CAMERA.fovBoost,
      10,
    );
    expect(desiredFov(0, true)).toBeCloseTo(CAMERA.fovBase + CAMERA.fovBoost, 10);
    // Out-of-range and invalid ratios clamp.
    expect(desiredFov(5, false)).toBeCloseTo(CAMERA.fovBase + CAMERA.fovSpeedBoost, 10);
    expect(desiredFov(-5, false)).toBe(CAMERA.fovBase);
    expect(desiredFov(Number.NaN, true)).toBeCloseTo(CAMERA.fovBase + CAMERA.fovBoost, 10);
  });

  it('smooths FOV toward the target', () => {
    const target = desiredFov(1, false);
    const mid = approachFov(CAMERA.fovBase, target, CAMERA.fovLerp, 0.1);
    expect(mid).toBeGreaterThan(CAMERA.fovBase);
    expect(mid).toBeLessThan(target);
    expect(approachFov(CAMERA.fovBase, target, CAMERA.fovLerp, 0)).toBe(CAMERA.fovBase);
    expect(approachFov(target, target, CAMERA.fovLerp, 1)).toBeCloseTo(target, 10);
  });

  it('computes camera offset and look-ahead targets', () => {
    const target = { x: 4, y: FLIGHT.bounds.centerY, z: FLIGHT.playerZ };
    const pos = cameraOffsetTarget(target, 'play');
    expect(pos.x).toBeCloseTo(4 * CAMERA.followFactorX + CAMERA.offset.x, 10);
    expect(pos.y).toBeCloseTo(FLIGHT.bounds.centerY * CAMERA.followFactorY + CAMERA.offset.y, 10);
    expect(pos.z).toBeCloseTo(FLIGHT.playerZ + CAMERA.offset.z, 10);

    const look = cameraLookTarget(target, 'play');
    expect(look.z).toBeCloseTo(FLIGHT.playerZ + CAMERA.lookAhead, 10);
    expect(look.x).toBeGreaterThan(0);
    expect(look.y).toBeGreaterThan(target.y * 0.3);

    // The other modes keep the player ahead of the camera and give different framing.
    const menu = cameraOffsetTarget(target, 'menu');
    const over = cameraOffsetTarget(target, 'gameover');
    expect(menu.z).not.toBe(pos.z);
    expect(over.x).not.toBe(pos.x);
    const menuLook = cameraLookTarget(target, 'menu');
    expect(menuLook.z).toBeLessThan(target.z);
  });

  it('applies trauma decay and bounded shake offsets', () => {
    expect(addTrauma(0, 0.5)).toBeCloseTo(0.5, 10);
    expect(addTrauma(0.8, 0.5)).toBe(1);
    expect(addTrauma(0.2, -1)).toBeCloseTo(0.2, 10);
    expect(addTrauma(Number.NaN, 0.3)).toBeCloseTo(0.3, 10);

    expect(decayTrauma(1, 0)).toBe(1);
    expect(decayTrauma(1, 0.25)).toBeCloseTo(1 - CAMERA.shakeDecay * 0.25, 10);
    expect(decayTrauma(0.1, 10)).toBe(0);
    expect(decayTrauma(Number.NaN, 1)).toBe(0);

    const zero = shakeOffset(0, 1.23);
    expect(zero.x).toBe(0);
    expect(zero.y).toBe(0);
    expect(zero.roll).toBe(0);

    for (let i = 0; i < 50; i++) {
      const s = shakeOffset(1, i * 0.37);
      expect(Math.abs(s.x)).toBeLessThanOrEqual(CAMERA.shakeMaxOffset + 1e-9);
      expect(Math.abs(s.y)).toBeLessThanOrEqual(CAMERA.shakeMaxOffset + 1e-9);
      expect(Math.abs(s.roll)).toBeLessThanOrEqual(CAMERA.shakeMaxRoll + 1e-9);
    }
  });

  it('rolls the camera slightly into the steering direction', () => {
    expect(bankRollFromLag(0)).toBe(0);
    expect(bankRollFromLag(1)).toBeLessThan(0);
    expect(bankRollFromLag(-1)).toBeGreaterThan(0);
    expect(Math.abs(bankRollFromLag(1000))).toBeLessThanOrEqual(0.05);
    expect(bankRollFromLag(Number.NaN)).toBe(0);
  });
});
