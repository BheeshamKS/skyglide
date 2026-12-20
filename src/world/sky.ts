/**
 * Sky: gradient sky dome shader, sun/moon, stars, lights, time-of-day cycle.
 *
 * OWNER: t01.
 * Shader dome (one mesh), 4-key palette loop over SKY.keyOrder, smooth theme
 * blending, procedural stars, sun/moon directions and light/fog sync.
 * Pure helpers at the bottom (`sampleSkyPalette`, `timeOfDayPhase`, ...) are
 * exported for tests and for other modules that read theme colors.
 */
import * as THREE from 'three';
import { SKY, SKY_THEMES, getTheme } from '../config';
import type { SkyPalette, SkyThemeDef } from '../types';

/** A key phase name from SKY.keyOrder. */
export type SkyPhaseKey = (typeof SKY.keyOrder)[number];

/** sRGB color channels in 0..1. */
export type RGB = [number, number, number];

/** Seconds for a theme switch cross-fade. */
const THEME_BLEND_SECONDS = 1.6;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uBottom;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uSunSize;
uniform float uSunGlow;
uniform float uSunAlpha;
uniform float uMoonAlpha;
uniform float uStarAlpha;
uniform float uStarDensity;
uniform float uTime;
varying vec3 vDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float tUp = pow(clamp(h, 0.0, 1.0), 0.55);
  float tDown = pow(clamp(-h, 0.0, 1.0), 0.5);
  vec3 col = h >= 0.0 ? mix(uHorizon, uTop, tUp) : mix(uHorizon, uBottom, tDown);

  vec3 sunD = normalize(uSunDir);
  vec3 moonD = normalize(uMoonDir);
  float sd = max(dot(d, sunD), 0.0);
  float md = max(dot(d, moonD), 0.0);

  // Horizon glow tied to the sun azimuth.
  vec2 flatD = normalize(vec2(d.x, d.z) + vec2(1e-5));
  vec2 flatS = normalize(vec2(sunD.x, sunD.z) + vec2(1e-5));
  float az = pow(max(dot(flatD, flatS), 0.0), 3.0);
  float band = exp(-abs(h) * 8.0) * smoothstep(-0.08, 0.10, h);
  col += uSunColor * uSunAlpha * band * az * 0.22;

  // Sun disc + halo.
  float disc = smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.55, sd);
  float halo = pow(sd, 22.0) * uSunGlow + pow(sd, 5.0) * uSunGlow * 0.25;
  col += uSunColor * uSunAlpha * (disc * 1.15 + halo);

  // Moon disc.
  float moonDisc = smoothstep(1.0 - uSunSize * 0.8, 1.0 - uSunSize * 0.48, md);
  col += uSunColor * 0.9 * uMoonAlpha * (moonDisc + pow(md, 36.0) * 0.12);

  // Procedural stars: one hash per grid cell, fade in with uStarAlpha.
  vec2 sph = vec2(atan(d.z, d.x), asin(clamp(h, -1.0, 1.0)));
  vec2 grid = sph * vec2(42.0, 30.0) * max(uStarDensity, 0.001);
  vec2 cell = floor(grid);
  vec2 cf = fract(grid) - 0.5;
  float rnd = hash21(cell);
  vec2 off = (vec2(hash21(cell + 1.7), hash21(cell + 4.3)) - 0.5) * 0.62;
  float core = 1.0 - smoothstep(0.0, 0.12, length(cf - off));
  float big = step(0.90, rnd);
  float twinkle = 0.65 + 0.35 * sin(uTime * (1.2 + rnd * 2.6) + rnd * 37.0);
  float stars = core * big * twinkle * (0.35 + 0.65 * fract(rnd * 13.7));
  stars *= smoothstep(0.0, 0.2, h);
  col += vec3(0.86, 0.92, 1.0) * stars * uStarAlpha * 1.35;

  // Subtle dither to hide banding in the gradient.
  col += (hash21(gl_FragCoord.xy + uTime * 0.37) - 0.5) * (1.5 / 255.0);

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function smooth(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Wrap any cycle position into [0, 1). */
export function wrapTimeOfDay(t: number): number {
  if (!Number.isFinite(t)) return 0;
  const w = t % 1;
  return w < 0 ? w + 1 : w;
}

/** Parse `#rgb` or `#rrggbb` into sRGB channels 0..1. Unknown values return black. */
export function parseHexColor(hex: string): RGB {
  if (typeof hex !== 'string') return [0, 0, 0];
  let h = hex.trim();
  if (h.startsWith('#')) h = h.slice(1);
  if (h.length === 3) {
    h = `${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
  }
  if (h.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(h)) return [0, 0, 0];
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

/** Format sRGB channels 0..1 as a lowercase `#rrggbb` string. */
export function rgbToHex(r: number, g: number, b: number): string {
  const toByte = (v: number): string =>
    Math.round(clamp01(v) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

/** Linear interpolation of two palettes in sRGB hex space. `t` is clamped to 0..1. */
export function lerpPalette(a: SkyPalette, b: SkyPalette, t: number): SkyPalette {
  const k = clamp01(t);
  const mix = (ca: string, cb: string): string => {
    const ra = parseHexColor(ca);
    const rb = parseHexColor(cb);
    return rgbToHex(lerp(ra[0], rb[0], k), lerp(ra[1], rb[1], k), lerp(ra[2], rb[2], k));
  };
  return {
    top: mix(a.top, b.top),
    horizon: mix(a.horizon, b.horizon),
    bottom: mix(a.bottom, b.bottom),
    sun: mix(a.sun, b.sun),
    cloudLit: mix(a.cloudLit, b.cloudLit),
    cloudShadow: mix(a.cloudShadow, b.cloudShadow),
    fog: mix(a.fog, b.fog),
    starAlpha: clamp01(lerp(a.starAlpha, b.starAlpha, k)),
    light: clamp01(lerp(a.light, b.light, k)),
  };
}

/** Which key phase contains the cycle position (0 = sunset, .25 = dusk, ...). */
export function timeOfDayPhase(t: number): SkyPhaseKey {
  const wrapped = wrapTimeOfDay(t);
  const index = Math.min(SKY.keyOrder.length - 1, Math.floor(wrapped * SKY.keyOrder.length));
  return SKY.keyOrder[index];
}

/** Progress 0..1 inside the current key phase. */
export function phaseProgress(t: number): number {
  const pos = wrapTimeOfDay(t) * SKY.keyOrder.length;
  return pos - Math.floor(pos);
}

/** Sample one theme's palette at a cycle position with smooth interpolation. */
export function sampleSkyPalette(theme: SkyThemeDef, timeOfDay: number): SkyPalette {
  const keys = SKY.keyOrder;
  const pos = wrapTimeOfDay(timeOfDay) * keys.length;
  const base = Math.floor(pos);
  const i0 = base % keys.length;
  const i1 = (i0 + 1) % keys.length;
  const f = smooth(pos - base);
  return lerpPalette(theme.palettes[keys[i0]], theme.palettes[keys[i1]], f);
}

/** Sample a theme and blend it toward another theme (theme switch cross-fade). */
export function sampleBlendedSkyPalette(
  from: SkyThemeDef,
  to: SkyThemeDef,
  blend: number,
  timeOfDay: number,
): SkyPalette {
  const a = sampleSkyPalette(from, timeOfDay);
  const b = sampleSkyPalette(to, timeOfDay);
  return lerpPalette(a, b, smooth(blend));
}

/** Theme lookup: accept a theme id or a theme object, fall back to the default theme. */
export function resolveSkyTheme(themeOrId: string | SkyThemeDef): SkyThemeDef {
  if (typeof themeOrId === 'string') return getTheme(themeOrId);
  return themeOrId ?? SKY_THEMES[0];
}

// ---------------------------------------------------------------------------
// Parsed palette cache (allocation-free sampling in Sky.update)
// ---------------------------------------------------------------------------

interface NumericPalette {
  top: RGB;
  horizon: RGB;
  bottom: RGB;
  sun: RGB;
  cloudLit: RGB;
  cloudShadow: RGB;
  fog: RGB;
  starAlpha: number;
  light: number;
}

/** Four numeric palettes aligned with SKY.keyOrder. */
type ParsedTheme = NumericPalette[];

const parsedThemeCache = new WeakMap<SkyThemeDef, ParsedTheme>();

function parsePaletteNumeric(p: SkyPalette): NumericPalette {
  return {
    top: parseHexColor(p.top),
    horizon: parseHexColor(p.horizon),
    bottom: parseHexColor(p.bottom),
    sun: parseHexColor(p.sun),
    cloudLit: parseHexColor(p.cloudLit),
    cloudShadow: parseHexColor(p.cloudShadow),
    fog: parseHexColor(p.fog),
    starAlpha: clamp01(p.starAlpha),
    light: clamp01(p.light),
  };
}

function parseTheme(theme: SkyThemeDef): ParsedTheme {
  const cached = parsedThemeCache.get(theme);
  if (cached) return cached;
  const parsed = SKY.keyOrder.map((key) => parsePaletteNumeric(theme.palettes[key]));
  parsedThemeCache.set(theme, parsed);
  return parsed;
}

/** Sample one channel from two themes blended at a fixed time-of-day segment. */
function sampleChannel(
  a0: RGB,
  a1: RGB,
  b0: RGB,
  b1: RGB,
  f: number,
  bs: number,
  ch: 0 | 1 | 2,
): number {
  return lerp(lerp(a0[ch], a1[ch], f), lerp(b0[ch], b1[ch], f), bs);
}

// ---------------------------------------------------------------------------
// Sky
// ---------------------------------------------------------------------------

export class Sky {
  readonly object3D = new THREE.Group();

  private readonly dome: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly hemi: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly moonLight: THREE.DirectionalLight;

  private readonly sunDir = new THREE.Vector3(0, 0.35, -0.8).normalize();
  private readonly moonDir = new THREE.Vector3(0, -0.3, -0.8).normalize();

  /** Theme being blended away from and the target theme. */
  private fromParsed: ParsedTheme;
  private toParsed: ParsedTheme;
  private themeTargetId: string;
  /** 0..1 progress of the theme cross-fade (1 = fully on target). */
  private themeBlend = 1;

  /** 0..1 position in the day cycle. */
  private cycle: number = wrapTimeOfDay(SKY.startTime);

  /** Reused output colors (sRGB channels) so update allocates nothing. */
  private readonly sTop: RGB = [0, 0, 0];
  private readonly sHorizon: RGB = [0, 0, 0];
  private readonly sBottom: RGB = [0, 0, 0];
  private readonly sSun: RGB = [0, 0, 0];
  private readonly sCloudLit: RGB = [0, 0, 0];
  private readonly sCloudShadow: RGB = [0, 0, 0];
  private readonly sFog: RGB = [0, 0, 0];
  private sStarAlpha = 0;
  private sLight = 1;

  /** Reused palette object returned by `palette`. */
  private readonly outPalette: SkyPalette = {
    top: '#000000',
    horizon: '#000000',
    bottom: '#000000',
    sun: '#000000',
    cloudLit: '#000000',
    cloudShadow: '#000000',
    fog: '#000000',
    starAlpha: 0,
    light: 1,
  };

  constructor(theme: SkyThemeDef, private readonly scene?: THREE.Scene) {
    const resolved = resolveSkyTheme(theme);
    const parsed = parseTheme(resolved);
    this.fromParsed = parsed;
    this.toParsed = parsed;
    this.themeTargetId = resolved.id;

    const geometry = new THREE.SphereGeometry(SKY.domeRadius, 32, 16);
    this.material = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uBottom: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uSunDir: { value: this.sunDir },
        uMoonDir: { value: this.moonDir },
        uSunSize: { value: SKY.sunSize },
        uSunGlow: { value: SKY.sunGlow },
        uSunAlpha: { value: 1 },
        uMoonAlpha: { value: 0 },
        uStarAlpha: { value: 0 },
        uStarDensity: { value: SKY.starDensity },
        uTime: { value: 0 },
      },
    });
    this.dome = new THREE.Mesh(geometry, this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    this.object3D.add(this.dome);

    this.hemi = new THREE.HemisphereLight('#ffd6b0', '#5a3a7a', 1.0);
    this.sunLight = new THREE.DirectionalLight('#ffe2a8', 1.4);
    this.moonLight = new THREE.DirectionalLight('#cfe0ff', 0.2);
    this.object3D.add(this.hemi, this.sunLight, this.moonLight);

    this.updateOrbitalDirections();
    this.applyPalette(0);
  }

  /**
   * Advance the sky. Call every frame (all phases).
   * @param dt seconds
   * @param elapsed total loop time (seconds)
   */
  update(dt: number, elapsed: number): void {
    if (Number.isFinite(dt) && dt > 0) {
      this.cycle = wrapTimeOfDay(this.cycle + dt / SKY.cycleSeconds);
      if (this.themeBlend < 1) {
        this.themeBlend = Math.min(1, this.themeBlend + dt / THEME_BLEND_SECONDS);
      }
    }
    this.applyPalette(Number.isFinite(elapsed) ? elapsed : 0);
  }

  /** Switch sky theme (shop). Blends smoothly from the current palette. */
  setTheme(theme: SkyThemeDef): void {
    const resolved = resolveSkyTheme(theme);
    if (resolved.id === this.themeTargetId) return;

    // Snapshot the currently displayed palette as the blend source so the
    // switch never flashes, even when it interrupts an earlier blend.
    const snap = parsePaletteNumeric(this.palette);
    this.fromParsed = [snap, snap, snap, snap];
    this.toParsed = parseTheme(resolved);
    this.themeTargetId = resolved.id;
    this.themeBlend = 0;
  }

  /** Debug / menu: jump to a position in the day cycle (0..1). */
  setTimeOfDay(t: number): void {
    this.cycle = wrapTimeOfDay(t);
    this.applyPalette(0);
  }

  get timeOfDay(): number {
    return this.cycle;
  }

  /**
   * Copy the resolved cloud tint into two working-space colors (no allocation).
   * Returns the current light level (0..1). Used by `Clouds` to stay in sync
   * with the sky through theme cross-fades and day-cycle changes.
   */
  copyCloudTint(outLit: THREE.Color, outShadow: THREE.Color): number {
    outLit.setRGB(this.sCloudLit[0], this.sCloudLit[1], this.sCloudLit[2], THREE.SRGBColorSpace);
    outShadow.setRGB(this.sCloudShadow[0], this.sCloudShadow[1], this.sCloudShadow[2], THREE.SRGBColorSpace);
    return this.sLight;
  }

  /** Current resolved palette (mutated in place on each apply; do not store the reference). */
  get palette(): SkyPalette {
    const out = this.outPalette;
    out.top = rgbToHex(this.sTop[0], this.sTop[1], this.sTop[2]);
    out.horizon = rgbToHex(this.sHorizon[0], this.sHorizon[1], this.sHorizon[2]);
    out.bottom = rgbToHex(this.sBottom[0], this.sBottom[1], this.sBottom[2]);
    out.sun = rgbToHex(this.sSun[0], this.sSun[1], this.sSun[2]);
    out.cloudLit = rgbToHex(this.sCloudLit[0], this.sCloudLit[1], this.sCloudLit[2]);
    out.cloudShadow = rgbToHex(this.sCloudShadow[0], this.sCloudShadow[1], this.sCloudShadow[2]);
    out.fog = rgbToHex(this.sFog[0], this.sFog[1], this.sFog[2]);
    out.starAlpha = this.sStarAlpha;
    out.light = this.sLight;
    return out;
  }

  /** Normalized direction toward the sun. */
  get sunDirection(): THREE.Vector3 {
    return this.sunDir;
  }

  /** Normalized direction toward the moon. */
  get moonDirection(): THREE.Vector3 {
    return this.moonDir;
  }

  /** Id of the active (target) theme. */
  get themeId(): string {
    return this.themeTargetId;
  }

  dispose(): void {
    this.dome.geometry.dispose();
    this.material.dispose();
    this.object3D.clear();
    this.object3D.removeFromParent();
  }

  /** Sun and moon travel around the cycle; the moon sits opposite the sun. */
  private updateOrbitalDirections(): void {
    const a = this.cycle * Math.PI * 2;
    this.sunDir.set(Math.sin(a) * 0.55, Math.cos(a) * 0.34, -0.78).normalize();
    this.moonDir.set(-Math.sin(a) * 0.5, -Math.cos(a) * 0.3, -0.8).normalize();
  }

  /** Blend palettes, set uniforms, lights and fog. No per-frame allocations. */
  private applyPalette(elapsed: number): void {
    this.updateOrbitalDirections();

    const keys = SKY.keyOrder.length;
    const pos = this.cycle * keys;
    const base = Math.floor(pos);
    const i0 = base % keys;
    const i1 = (i0 + 1) % keys;
    const f = smooth(pos - base);

    const A = this.fromParsed;
    const B = this.toParsed;
    const bs = smooth(this.themeBlend);
    const a0 = A[i0];
    const a1 = A[i1];
    const b0 = B[i0];
    const b1 = B[i1];

    const setRgb = (out: RGB, field: 'top' | 'horizon' | 'bottom' | 'sun' | 'cloudLit' | 'cloudShadow' | 'fog'): void => {
      out[0] = sampleChannel(a0[field], a1[field], b0[field], b1[field], f, bs, 0);
      out[1] = sampleChannel(a0[field], a1[field], b0[field], b1[field], f, bs, 1);
      out[2] = sampleChannel(a0[field], a1[field], b0[field], b1[field], f, bs, 2);
    };

    setRgb(this.sTop, 'top');
    setRgb(this.sHorizon, 'horizon');
    setRgb(this.sBottom, 'bottom');
    setRgb(this.sSun, 'sun');
    setRgb(this.sCloudLit, 'cloudLit');
    setRgb(this.sCloudShadow, 'cloudShadow');
    setRgb(this.sFog, 'fog');
    this.sStarAlpha = clamp01(lerp(lerp(a0.starAlpha, a1.starAlpha, f), lerp(b0.starAlpha, b1.starAlpha, f), bs));
    this.sLight = clamp01(lerp(lerp(a0.light, a1.light, f), lerp(b0.light, b1.light, f), bs));

    const u = this.material.uniforms;
    const uTop = u.uTop.value as THREE.Color;
    const uHorizon = u.uHorizon.value as THREE.Color;
    const uBottom = u.uBottom.value as THREE.Color;
    const uSunColor = u.uSunColor.value as THREE.Color;
    uTop.setRGB(this.sTop[0], this.sTop[1], this.sTop[2], THREE.SRGBColorSpace);
    uHorizon.setRGB(this.sHorizon[0], this.sHorizon[1], this.sHorizon[2], THREE.SRGBColorSpace);
    uBottom.setRGB(this.sBottom[0], this.sBottom[1], this.sBottom[2], THREE.SRGBColorSpace);
    uSunColor.setRGB(this.sSun[0], this.sSun[1], this.sSun[2], THREE.SRGBColorSpace);
    u.uStarAlpha.value = this.sStarAlpha * SKY.starDensity;
    u.uTime.value = elapsed;

    const sunAlpha = smooth01(-0.07, 0.03, this.sunDir.y);
    const moonAlpha = smooth01(-0.07, 0.03, this.moonDir.y);
    u.uSunAlpha.value = sunAlpha;
    u.uMoonAlpha.value = moonAlpha;

    // Lights follow the palette.
    this.hemi.color.setRGB(this.sCloudLit[0], this.sCloudLit[1], this.sCloudLit[2], THREE.SRGBColorSpace);
    this.hemi.groundColor.setRGB(
      this.sCloudShadow[0],
      this.sCloudShadow[1],
      this.sCloudShadow[2],
      THREE.SRGBColorSpace,
    );
    this.hemi.intensity = 0.45 + 0.85 * this.sLight;

    this.sunLight.color.setRGB(this.sSun[0], this.sSun[1], this.sSun[2], THREE.SRGBColorSpace);
    this.sunLight.intensity = 0.12 + 1.5 * this.sLight * sunAlpha;
    this.sunLight.position.copy(this.sunDir).multiplyScalar(100);

    // Moon light: sun color pushed slightly toward cool white.
    this.moonLight.color.setRGB(
      lerp(this.sSun[0], 0.82, 0.45),
      lerp(this.sSun[1], 0.88, 0.45),
      lerp(this.sSun[2], 1.0, 0.45),
      THREE.SRGBColorSpace,
    );
    this.moonLight.intensity = 0.5 * this.sLight * moonAlpha;
    this.moonLight.position.copy(this.moonDir).multiplyScalar(100);

    // Fog matched to the sky.
    if (this.scene && this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setRGB(this.sFog[0], this.sFog[1], this.sFog[2], THREE.SRGBColorSpace);
    }
  }
}

/** Smoothstep with explicit edges (0 when x <= edge0, 1 when x >= edge1). */
function smooth01(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
