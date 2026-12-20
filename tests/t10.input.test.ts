import { describe, expect, it } from 'vitest';
import {
  MOUSE_DEADZONE,
  TILT_DEADZONE,
  TOUCH_DEADZONE,
  applyDeadzone,
  applyTouchDrag,
  keyboardSteer,
  mapMouseSteer,
  mapTiltToSteer,
  smoothSteer,
} from '../src/core/input';

describe('applyDeadzone', () => {
  it('zeros values inside the dead zone', () => {
    expect(applyDeadzone(0, 0.1)).toBe(0);
    expect(applyDeadzone(0.05, 0.1)).toBe(0);
    expect(applyDeadzone(-0.05, 0.1)).toBe(0);
    expect(applyDeadzone(0.1, 0.1)).toBe(0);
  });

  it('rescales values above the dead zone up to full deflection', () => {
    // (0.55 - 0.1) / (1 - 0.1) = 0.5
    expect(applyDeadzone(0.55, 0.1)).toBeCloseTo(0.5, 6);
    expect(applyDeadzone(-0.55, 0.1)).toBeCloseTo(-0.5, 6);
    expect(applyDeadzone(1, 0.1)).toBeCloseTo(1, 6);
    expect(applyDeadzone(-1, 0.1)).toBeCloseTo(-1, 6);
  });

  it('clamps out-of-range and invalid input', () => {
    expect(applyDeadzone(5, 0.1)).toBe(1);
    expect(applyDeadzone(-5, 0.1)).toBe(-1);
    expect(applyDeadzone(Number.NaN, 0.1)).toBe(0);
    expect(applyDeadzone(Number.POSITIVE_INFINITY, 0.1)).toBe(0);
    expect(applyDeadzone(0.5, 2)).toBe(0);
  });

  it('behaves as pure pass-through with a zero dead zone', () => {
    expect(applyDeadzone(0.42, 0)).toBeCloseTo(0.42, 6);
    expect(applyDeadzone(-0.42, 0)).toBeCloseTo(-0.42, 6);
  });
});

describe('touch drag to steer mapping', () => {
  it('steers right/left and up/down from a relative drag', () => {
    const out = { x: 0, y: 0 };
    applyTouchDrag(100, 0, 100, out);
    expect(out.x).toBe(1);
    expect(out.y).toBe(0);

    applyTouchDrag(-100, 0, 100, out);
    expect(out.x).toBe(-1);
    expect(out.y).toBe(0);

    // Dragging up (negative dy) steers up (positive y).
    applyTouchDrag(0, -100, 100, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(1);

    applyTouchDrag(0, 100, 100, out);
    expect(out.y).toBe(-1);
  });

  it('applies a dead zone around the touch start point', () => {
    const out = { x: 1, y: 1 };
    applyTouchDrag(TOUCH_DEADZONE * 100, 0, 100, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);

    // Just above the dead zone gives a small, non-zero steer.
    applyTouchDrag(TOUCH_DEADZONE * 100 + 10, 0, 100, out);
    expect(out.x).toBeGreaterThan(0);
    expect(out.x).toBeLessThan(0.3);
  });

  it('clamps long drags to full steer and handles invalid values', () => {
    const out = { x: 0, y: 0 };
    applyTouchDrag(9999, -9999, 50, out);
    expect(out.x).toBe(1);
    expect(out.y).toBe(1);

    applyTouchDrag(Number.NaN, 10, 50, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);

    // Invalid range falls back to the minimum range instead of dividing by zero.
    applyTouchDrag(1000, 0, 0, out);
    expect(out.x).toBe(1);
  });

  it('writes into the reused output object', () => {
    const out = { x: 0, y: 0 };
    const result = applyTouchDrag(50, 0, 100, out);
    expect(result).toBe(out);
  });
});

describe('tilt mapping with neutral calibration', () => {
  it('returns zero at the neutral orientation', () => {
    const out = { x: 0.5, y: 0.5 };
    mapTiltToSteer(90, 0, 90, 0, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
  });

  it('maps gamma to x and beta to y, relative to neutral', () => {
    const out = { x: 0, y: 0 };
    // Tilt right by 22 degrees (full range).
    mapTiltToSteer(90, 22, 90, 0, out);
    expect(out.x).toBeCloseTo(1, 5);
    expect(out.y).toBe(0);

    mapTiltToSteer(90, -22, 90, 0, out);
    expect(out.x).toBeCloseTo(-1, 5);

    // Top tilted away: beta drops by 20 degrees -> steer up.
    mapTiltToSteer(70, 0, 90, 0, out);
    expect(out.y).toBeCloseTo(1, 5);
    expect(out.x).toBe(0);

    mapTiltToSteer(110, 0, 90, 0, out);
    expect(out.y).toBeCloseTo(-1, 5);
  });

  it('clamps large tilts and ignores small tilts inside the dead zone', () => {
    const out = { x: 0, y: 0 };
    mapTiltToSteer(90, 80, 90, 0, out);
    expect(out.x).toBe(1);
    mapTiltToSteer(180, -120, 90, 0, out);
    expect(out.x).toBe(-1);
    expect(out.y).toBe(-1);

    // 0.05 of full range is inside TILT_DEADZONE.
    mapTiltToSteer(90, 22 * TILT_DEADZONE * 0.5, 90, 0, out);
    expect(out.x).toBe(0);
  });

  it('handles invalid orientation values', () => {
    const out = { x: 1, y: 1 };
    mapTiltToSteer(Number.NaN, 10, 90, 0, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
    mapTiltToSteer(90, 10, undefined as unknown as number, 0, out);
    expect(out.x).toBe(0);
  });
});

describe('keyboard combination mapping', () => {
  const keys = (...codes: string[]): Set<string> => new Set(codes);

  it('maps single keys', () => {
    expect(keyboardSteer(keys('KeyA'))).toEqual({ x: -1, y: 0 });
    expect(keyboardSteer(keys('ArrowLeft'))).toEqual({ x: -1, y: 0 });
    expect(keyboardSteer(keys('KeyD'))).toEqual({ x: 1, y: 0 });
    expect(keyboardSteer(keys('ArrowRight'))).toEqual({ x: 1, y: 0 });
    expect(keyboardSteer(keys('KeyW'))).toEqual({ x: 0, y: 1 });
    expect(keyboardSteer(keys('ArrowUp'))).toEqual({ x: 0, y: 1 });
    expect(keyboardSteer(keys('KeyS'))).toEqual({ x: 0, y: -1 });
    expect(keyboardSteer(keys('ArrowDown'))).toEqual({ x: 0, y: -1 });
  });

  it('maps diagonals and cancels opposite keys', () => {
    expect(keyboardSteer(keys('KeyW', 'KeyD'))).toEqual({ x: 1, y: 1 });
    expect(keyboardSteer(keys('ArrowUp', 'ArrowLeft'))).toEqual({ x: -1, y: 1 });
    expect(keyboardSteer(keys('KeyA', 'KeyD', 'KeyW', 'KeyS'))).toEqual({ x: 0, y: 0 });
    expect(keyboardSteer(keys('Space'))).toEqual({ x: 0, y: 0 });
    expect(keyboardSteer(keys())).toEqual({ x: 0, y: 0 });
  });

  it('writes into the reused output object', () => {
    const out = { x: 0, y: 0 };
    const result = keyboardSteer(keys('KeyD', 'KeyW'), out);
    expect(result).toBe(out);
    expect(out).toEqual({ x: 1, y: 1 });
  });
});

describe('mouse steering and smoothing', () => {
  it('steers from the viewport center with a dead zone', () => {
    const out = { x: 0, y: 0 };
    mapMouseSteer(500, 500, 1000, 1000, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);

    mapMouseSteer(1000, 500, 1000, 1000, out);
    expect(out.x).toBeGreaterThan(0.9);
    expect(out.y).toBe(0);

    mapMouseSteer(0, 0, 1000, 1000, out);
    expect(out.x).toBeLessThan(-0.9);
    expect(out.y).toBeGreaterThan(0.9);

    // Near the center inside the dead zone.
    mapMouseSteer(500 + 4, 500, 1000, 1000, out);
    expect(out.x).toBe(0);
    expect(MOUSE_DEADZONE).toBeGreaterThan(0);
  });

  it('smooths toward the target frame-rate independently', () => {
    // One second at 60 fps should almost reach the target.
    let value = 0;
    for (let i = 0; i < 60; i++) value = smoothSteer(value, 1, 18, 1 / 60);
    expect(value).toBeGreaterThan(0.99);
    expect(value).toBeLessThanOrEqual(1);

    // Same total time in fewer steps gives (almost) the same result.
    let coarse = 0;
    for (let i = 0; i < 30; i++) coarse = smoothSteer(coarse, 1, 18, 1 / 30);
    expect(Math.abs(coarse - value)).toBeLessThan(0.01);

    // Zero dt keeps the current value; invalid input resets to 0.
    expect(smoothSteer(0.5, 1, 18, 0)).toBe(0.5);
    expect(smoothSteer(Number.NaN, 1, 18, 0.016)).toBe(0);
  });
});
