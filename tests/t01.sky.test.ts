import { describe, expect, it } from 'vitest';
import { SKY, SKY_THEMES, getTheme } from '../src/config';
import {
  lerpPalette,
  parseHexColor,
  phaseProgress,
  resolveSkyTheme,
  rgbToHex,
  sampleBlendedSkyPalette,
  sampleSkyPalette,
  timeOfDayPhase,
  wrapTimeOfDay,
} from '../src/world/sky';
import type { SkyPalette, SkyThemeDef } from '../src/types';

const theme = SKY_THEMES[0];
const keys = SKY.keyOrder;

function hexAt(palette: SkyPalette): string[] {
  return [
    palette.top,
    palette.horizon,
    palette.bottom,
    palette.sun,
    palette.cloudLit,
    palette.cloudShadow,
    palette.fog,
  ];
}

describe('palette interpolation', () => {
  it('returns the exact key palette at 0, 0.25, 0.5 and 0.75', () => {
    for (let i = 0; i < keys.length; i++) {
      const t = i / keys.length;
      const sampled = sampleSkyPalette(theme, t);
      const key = theme.palettes[keys[i]];
      expect(sampled).toEqual(key);
      expect(sampled.starAlpha).toBe(key.starAlpha);
      expect(sampled.light).toBe(key.light);
    }
  });

  it('wraps at 1.0 back to the 0 key', () => {
    expect(sampleSkyPalette(theme, 1.0)).toEqual(sampleSkyPalette(theme, 0));
    expect(sampleSkyPalette(theme, 1.25)).toEqual(sampleSkyPalette(theme, 0.25));
    expect(sampleSkyPalette(theme, 0)).toEqual(theme.palettes.sunset);
  });

  it('interpolates halfway between keys with smoothstep(0.5) = 0.5', () => {
    const between = sampleSkyPalette(theme, 0.125);
    const expected = lerpPalette(theme.palettes.sunset, theme.palettes.dusk, 0.5);
    expect(between).toEqual(expected);
  });

  it('interpolates each channel linearly in hex space', () => {
    const a: SkyPalette = {
      top: '#000000',
      horizon: '#204060',
      bottom: '#102030',
      sun: '#ffffff',
      cloudLit: '#ff0000',
      cloudShadow: '#00ff00',
      fog: '#0000ff',
      starAlpha: 0,
      light: 0,
    };
    const b: SkyPalette = {
      top: '#ffffff',
      horizon: '#4080c0',
      bottom: '#204060',
      sun: '#000000',
      cloudLit: '#ff8080',
      cloudShadow: '#80ff80',
      fog: '#8080ff',
      starAlpha: 1,
      light: 1,
    };
    const mid = lerpPalette(a, b, 0.25);
    expect(mid.top).toBe('#404040');
    expect(mid.horizon).toBe('#285078');
    expect(mid.starAlpha).toBeCloseTo(0.25, 5);
    expect(mid.light).toBeCloseTo(0.25, 5);
    expect(lerpPalette(a, b, -1)).toEqual(a);
    expect(lerpPalette(a, b, 2)).toEqual(b);
  });

  it('parse / format helpers round-trip and clamp', () => {
    expect(parseHexColor('#ff8000')).toEqual([1, 128 / 255, 0]);
    expect(parseHexColor('#f80')).toEqual(parseHexColor('#ff8800'));
    expect(parseHexColor('not-a-color')).toEqual([0, 0, 0]);
    expect(rgbToHex(1, 0.5, 0)).toBe('#ff8000');
    expect(rgbToHex(2, -1, 0.5)).toBe('#ff0080');
  });

  it('starAlpha stays in 0..1 for all themes and cycle positions', () => {
    for (const t of SKY_THEMES) {
      for (let i = 0; i <= 100; i++) {
        const p = sampleSkyPalette(t, i / 100);
        expect(p.starAlpha).toBeGreaterThanOrEqual(0);
        expect(p.starAlpha).toBeLessThanOrEqual(1);
        expect(p.light).toBeGreaterThanOrEqual(0);
        expect(p.light).toBeLessThanOrEqual(1);
      }
      expect(sampleSkyPalette(t, 0.5).starAlpha).toBe(1);
      expect(sampleSkyPalette(t, 0).starAlpha).toBeLessThan(0.5);
    }
  });
});

describe('cycle position to phase mapping', () => {
  it('maps each quarter to the key order sunset, dusk, night, dawn', () => {
    expect(timeOfDayPhase(0)).toBe('sunset');
    expect(timeOfDayPhase(0.1)).toBe('sunset');
    expect(timeOfDayPhase(0.25)).toBe('dusk');
    expect(timeOfDayPhase(0.4)).toBe('dusk');
    expect(timeOfDayPhase(0.5)).toBe('night');
    expect(timeOfDayPhase(0.6)).toBe('night');
    expect(timeOfDayPhase(0.75)).toBe('dawn');
    expect(timeOfDayPhase(0.99)).toBe('dawn');
  });

  it('wraps out-of-range and negative positions', () => {
    expect(timeOfDayPhase(1)).toBe('sunset');
    expect(timeOfDayPhase(1.25)).toBe('dusk');
    expect(timeOfDayPhase(-0.25)).toBe('dawn');
    expect(timeOfDayPhase(-1)).toBe('sunset');
    expect(wrapTimeOfDay(-0.1)).toBeCloseTo(0.9, 5);
    expect(wrapTimeOfDay(2.3)).toBeCloseTo(0.3, 5);
    expect(wrapTimeOfDay(Number.NaN)).toBe(0);
  });

  it('phaseProgress moves 0..1 inside each quarter', () => {
    expect(phaseProgress(0)).toBeCloseTo(0, 5);
    expect(phaseProgress(0.125)).toBeCloseTo(0.5, 5);
    expect(phaseProgress(0.25)).toBeCloseTo(0, 5);
    expect(phaseProgress(0.3125)).toBeCloseTo(0.25, 5);
    expect(phaseProgress(0.5)).toBeCloseTo(0, 5);
    expect(phaseProgress(0.75)).toBeCloseTo(0, 5);
    expect(phaseProgress(0.999)).toBeLessThan(1);
  });

  it('uses the configured key order and a positive cycle length', () => {
    expect(SKY.cycleSeconds).toBeGreaterThan(0);
    expect(SKY.keyOrder).toEqual(['sunset', 'dusk', 'night', 'dawn']);
  });
});

describe('theme lookup', () => {
  it('has all 5 themes with 4 valid palettes each', () => {
    expect(SKY_THEMES.length).toBe(5);
    for (const t of SKY_THEMES) {
      expect(t.kind).toBe('theme');
      for (const key of keys) {
        const p = t.palettes[key];
        for (const hex of hexAt(p)) {
          expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/);
        }
      }
    }
  });

  it('resolves known ids to the matching theme', () => {
    for (const t of SKY_THEMES) {
      expect(resolveSkyTheme(t.id)).toBe(t);
      expect(resolveSkyTheme(t.id)).toBe(getTheme(t.id));
    }
  });

  it('falls back to the default theme for unknown ids', () => {
    expect(resolveSkyTheme('does-not-exist')).toBe(SKY_THEMES[0]);
    expect(resolveSkyTheme('')).toBe(SKY_THEMES[0]);
  });

  it('returns theme objects unchanged', () => {
    const custom: SkyThemeDef = {
      ...theme,
      id: 'custom-test',
    };
    expect(resolveSkyTheme(custom)).toBe(custom);
    expect(sampleSkyPalette(custom, 0)).toEqual(custom.palettes.sunset);
  });
});

describe('theme switching blend', () => {
  const from = SKY_THEMES[0];
  const to = SKY_THEMES[1];

  it('blend 0 equals the source theme and blend 1 equals the target theme', () => {
    expect(sampleBlendedSkyPalette(from, to, 0, 0.1)).toEqual(sampleSkyPalette(from, 0.1));
    expect(sampleBlendedSkyPalette(from, to, 1, 0.1)).toEqual(sampleSkyPalette(to, 0.1));
  });

  it('blend 0.5 sits between the two themes', () => {
    const mixed = sampleBlendedSkyPalette(from, to, 0.5, 0.5);
    const expected = lerpPalette(sampleSkyPalette(from, 0.5), sampleSkyPalette(to, 0.5), 0.5);
    expect(mixed).toEqual(expected);
  });

  it('is continuous over time for a fixed blend (no jumps)', () => {
    let prev = sampleBlendedSkyPalette(from, to, 0.5, 0);
    for (let i = 1; i <= 200; i++) {
      const cur = sampleBlendedSkyPalette(from, to, 0.5, i / 200);
      const a = parseHexColor(prev.top);
      const b = parseHexColor(cur.top);
      expect(Math.abs(a[0] - b[0])).toBeLessThan(0.05);
      expect(Math.abs(a[1] - b[1])).toBeLessThan(0.05);
      expect(Math.abs(a[2] - b[2])).toBeLessThan(0.05);
      prev = cur;
    }
  });
});
