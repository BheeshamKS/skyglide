/**
 * Sky: gradient sky dome shader, sun/moon, stars, lights, time-of-day cycle.
 *
 * OWNER: t01.
 * Baseline stub by lead (static gradient + simple sun disc + lights).
 * Keep the public API stable. t01 replaces the shader, adds the full
 * sunset -> dusk -> night -> dawn loop, stars and fog/light syncing.
 */
import * as THREE from 'three';
import { SKY } from '../config';
import type { SkyPalette, SkyThemeDef } from '../types';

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
uniform float uSunSize;
uniform float uStarAlpha;
varying vec3 vDir;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float tUp = pow(clamp(h, 0.0, 1.0), 0.55);
  float tDown = pow(clamp(-h, 0.0, 1.0), 0.5);
  vec3 col = h >= 0.0 ? mix(uHorizon, uTop, tUp) : mix(uHorizon, uBottom, tDown);

  float sd = max(dot(d, normalize(uSunDir)), 0.0);
  float disc = smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.35, sd);
  float glow = pow(sd, 24.0) * 0.35;
  col += uSunColor * (disc + glow);

  // Simple cheap stars for the stub.
  vec2 starUv = vec2(atan(d.z, d.x) * 24.0, d.y * 24.0);
  float star = step(0.995, hash(floor(starUv))) * uStarAlpha * smoothstep(0.0, 0.25, h);
  col += vec3(star);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Sky {
  readonly object3D = new THREE.Group();

  private readonly dome: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private readonly sunDir = new THREE.Vector3(-0.25, 0.12, -1).normalize();
  private theme: SkyThemeDef;
  /** 0..1 position in the day cycle. */
  private cycle: number = SKY.startTime;

  constructor(theme: SkyThemeDef, private readonly scene?: THREE.Scene) {
    this.theme = theme;

    const geometry = new THREE.SphereGeometry(SKY.domeRadius, 24, 16);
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
        uSunDir: { value: this.sunDir.clone() },
        uSunSize: { value: SKY.sunSize },
        uStarAlpha: { value: 0 },
      },
    });
    this.dome = new THREE.Mesh(geometry, this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    this.object3D.add(this.dome);

    this.hemi = new THREE.HemisphereLight('#ffd6b0', '#5a3a7a', 1.0);
    this.sun = new THREE.DirectionalLight('#ffe2a8', 1.4);
    this.sun.position.copy(this.sunDir).multiplyScalar(100);
    this.object3D.add(this.hemi, this.sun);

    this.applyPalette(this.currentPalette());
  }

  /**
   * Advance the sky. Call every frame (all phases).
   * @param dt seconds
   * @param elapsed total loop time (seconds)
   */
  update(dt: number, _elapsed: number): void {
    this.cycle = (this.cycle + dt / SKY.cycleSeconds) % 1;
    const palette = this.currentPalette();
    this.applyPalette(palette);

    // Sun slowly travels across the sky over the cycle.
    const angle = this.cycle * Math.PI * 2;
    this.sunDir.set(-0.35 + Math.sin(angle) * 0.25, 0.08 + Math.sin(angle * 0.5) * 0.35, -1).normalize();
    (this.material.uniforms.uSunDir.value as THREE.Vector3).copy(this.sunDir);
    this.sun.position.copy(this.sunDir).multiplyScalar(100);

    if (this.scene && this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.set(palette.fog);
    }
  }

  /** Switch sky theme (shop). Blends in on the next frame. */
  setTheme(theme: SkyThemeDef): void {
    this.theme = theme;
    this.applyPalette(this.currentPalette());
  }

  /** Debug / menu: jump to a position in the day cycle (0..1). */
  setTimeOfDay(t: number): void {
    this.cycle = ((t % 1) + 1) % 1;
    this.applyPalette(this.currentPalette());
  }

  get timeOfDay(): number {
    return this.cycle;
  }

  dispose(): void {
    this.dome.geometry.dispose();
    this.material.dispose();
    this.object3D.removeFromParent();
  }

  /** Blend the four key palettes of the theme for the current cycle position. */
  private currentPalette(): SkyPalette {
    const keys = SKY.keyOrder;
    const pos = this.cycle * keys.length;
    const i0 = Math.floor(pos) % keys.length;
    const i1 = (i0 + 1) % keys.length;
    let t = pos - Math.floor(pos);
    t = t * t * (3 - 2 * t);
    const a = this.theme.palettes[keys[i0]];
    const b = this.theme.palettes[keys[i1]];
    return {
      top: mixColor(a.top, b.top, t),
      horizon: mixColor(a.horizon, b.horizon, t),
      bottom: mixColor(a.bottom, b.bottom, t),
      sun: mixColor(a.sun, b.sun, t),
      cloudLit: mixColor(a.cloudLit, b.cloudLit, t),
      cloudShadow: mixColor(a.cloudShadow, b.cloudShadow, t),
      fog: mixColor(a.fog, b.fog, t),
      starAlpha: a.starAlpha + (b.starAlpha - a.starAlpha) * t,
      light: a.light + (b.light - a.light) * t,
    };
  }

  private applyPalette(p: SkyPalette): void {
    const u = this.material.uniforms;
    (u.uTop.value as THREE.Color).set(p.top);
    (u.uHorizon.value as THREE.Color).set(p.horizon);
    (u.uBottom.value as THREE.Color).set(p.bottom);
    (u.uSunColor.value as THREE.Color).set(p.sun);
    u.uStarAlpha.value = p.starAlpha * SKY.starDensity;
    this.hemi.color.set(p.cloudLit);
    this.hemi.groundColor.set(p.cloudShadow);
    this.hemi.intensity = 0.5 + 0.9 * p.light;
    this.sun.color.set(p.sun);
    this.sun.intensity = 0.4 + 1.3 * p.light;
  }
}

/** Mix two CSS hex colors and return a CSS hex string. */
function mixColor(a: string, b: string, t: number): string {
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b);
  ca.lerp(cb, t);
  return `#${ca.getHexString()}`;
}
