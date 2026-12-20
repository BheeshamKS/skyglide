/**
 * RenderSystem: WebGL renderer, scene, post-processing (bloom / vignette), resize.
 *
 * OWNER: t01.
 * Low quality renders straight to screen (no composer, no bloom).
 * Medium / high use EffectComposer: RenderPass -> subtle UnrealBloomPass ->
 * vignette ShaderPass -> OutputPass (ACES tone mapping + sRGB).
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { QUALITY_PRESETS, SKY, SKY_THEMES } from '../config';
import type { QualityLevel } from '../types';

export interface RenderStats {
  fps: number;
  drawCalls: number;
  triangles: number;
}

const VIGNETTE_SHADER = {
  name: 'SkyglideVignette',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uStrength: { value: 0.4 },
    uRadius: { value: 0.38 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform float uRadius;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      float d = length(vUv - 0.5) * 1.35;
      float v = smoothstep(uRadius, 0.95, d);
      tex.rgb *= 1.0 - v * uStrength;
      gl_FragColor = tex;
    }
  `,
};

const BLOOM_STRENGTH = 0.24;
const BLOOM_RADIUS = 0.45;
const BLOOM_THRESHOLD = 0.82;

export class RenderSystem {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;

  private quality: QualityLevel;
  private width = 1;
  private height = 1;
  /** Pixel ratio requested by the caller (already capped by the quality manager). */
  private baseDpr = 1;

  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private vignettePass: ShaderPass | null = null;
  private outputPass: OutputPass | null = null;

  private fps = 0;
  private lastRenderMs = 0;
  private readonly initialCamera = new THREE.PerspectiveCamera();
  /** Screen-edge dim overlay shown while a storm cloud slows the player. */
  private stormOverlay: HTMLDivElement | null = null;
  private stormDim = false;

  constructor(canvas: HTMLCanvasElement, quality: QualityLevel) {
    this.quality = quality;
    const preset = QUALITY_PRESETS[quality];
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: preset.antialias,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = quality === 'low' ? 1.05 : 1.0;
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY_THEMES[0].palettes.sunset.top);
    this.scene.fog = new THREE.Fog(SKY_THEMES[0].palettes.sunset.fog, SKY.fogNear, SKY.fogFar);

    this.width = Math.max(1, canvas.clientWidth || 1);
    this.height = Math.max(1, canvas.clientHeight || 1);
    this.baseDpr = this.renderer.getPixelRatio();

    this.renderer.shadowMap.enabled = quality !== 'low';
    this.applyFogForQuality();
    if (preset.bloom) this.ensureComposer();
  }

  /** Resize the drawing buffer. `pixelRatio` is capped to 2 and to the quality preset. */
  resize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.baseDpr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
    this.renderer.setPixelRatio(this.effectiveDpr());
    this.renderer.setSize(this.width, this.height, false);
    this.syncComposer();
  }

  /** Render one frame. Uses the post-processing composer when bloom is enabled. */
  render(camera: THREE.Camera): void {
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (this.lastRenderMs > 0 && now > this.lastRenderMs) {
      const instant = Math.min(240, 1000 / (now - this.lastRenderMs));
      this.fps = this.fps > 0 ? this.fps + (instant - this.fps) * 0.1 : instant;
    }
    this.lastRenderMs = now;

    this.renderer.info.reset();
    if (this.composer && this.renderPass) {
      // Once the composer exists, always render through it. Bloom and vignette
      // are switched by pass flags. Direct-to-screen rendering uses different
      // scene shader variants, so mixing both paths would recompile shaders on
      // a mid-run switch to Low.
      this.renderPass.camera = camera;
      this.composer.render();
    } else {
      this.renderer.render(this.scene, camera);
    }
  }

  /**
   * Fade the screen edges toward dark violet-blue while the storm slow timer
   * is active (storm clouds). Works on every quality level via a DOM overlay.
   */
  setStormDim(active: boolean): void {
    const on = active === true;
    if (on === this.stormDim) return;
    this.stormDim = on;
    if (on && !this.stormOverlay && typeof document !== 'undefined') {
      const el = document.createElement('div');
      el.setAttribute('aria-hidden', 'true');
      el.style.cssText =
        'position:fixed;inset:0;pointer-events:none;z-index:1;' +
        'background:radial-gradient(ellipse at center,rgba(38,24,96,0) 42%,rgba(38,24,96,0.55) 100%);' +
        'opacity:0;transition:opacity 0.25s ease;';
      const host = this.renderer.domElement.parentElement ?? document.body;
      host.appendChild(el);
      this.stormOverlay = el;
    }
    if (this.stormOverlay) this.stormOverlay.style.opacity = on ? '1' : '0';
  }

  /**
   * Apply a quality level. Toggles bloom / vignette passes, shadow flag, fog
   * range and pixel ratio without rebuilding the composer, so no shaders
   * recompile mid-run. Low renders directly only when the app starts at Low
   * (no composer exists yet). Anti-aliasing is fixed at construction time.
   */
  setQuality(level: QualityLevel): void {
    if (level === this.quality) return;
    this.quality = level;
    const preset = QUALITY_PRESETS[level];
    this.renderer.toneMappingExposure = level === 'low' ? 1.05 : 1.0;
    this.renderer.shadowMap.enabled = level !== 'low';
    this.applyFogForQuality();
    this.renderer.setPixelRatio(this.effectiveDpr());

    if (preset.bloom) {
      // Build the composer once on the first bloom level, then keep it for
      // later switches (disposed only in dispose()).
      this.ensureComposer();
      this.syncComposer();
    } else if (this.composer) {
      // Dropped to Low mid-run: keep the composer alive (bloom / vignette are
      // disabled below), so the scene shaders stay compiled.
      this.syncComposer();
    }
    if (this.bloomPass) this.bloomPass.enabled = preset.bloom;
    if (this.vignettePass) this.vignettePass.enabled = preset.bloom;
  }

  get qualityLevel(): QualityLevel {
    return this.quality;
  }

  get stats(): RenderStats {
    const info = this.renderer.info;
    return {
      fps: Math.round(this.fps),
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
    };
  }

  dispose(): void {
    this.stormOverlay?.remove();
    this.stormOverlay = null;
    this.stormDim = false;
    this.disposeComposer();
    this.scene.fog = null;
    this.scene.background = null;
    this.renderer.dispose();
  }

  private effectiveDpr(): number {
    const max = Math.min(2, QUALITY_PRESETS[this.quality].maxPixelRatio);
    return Math.min(Math.max(this.baseDpr, 0.5), max);
  }

  /** Fog range per quality: Low fades distant decor a little earlier. */
  private applyFogForQuality(): void {
    const fog = this.scene.fog;
    if (!(fog instanceof THREE.Fog)) return;
    if (this.quality === 'low') {
      fog.near = SKY.fogNear * 0.85;
      fog.far = SKY.fogFar * 0.82;
    } else if (this.quality === 'medium') {
      fog.near = SKY.fogNear * 0.95;
      fog.far = SKY.fogFar * 0.94;
    } else {
      fog.near = SKY.fogNear;
      fog.far = SKY.fogFar;
    }
  }

  private ensureComposer(): void {
    if (this.composer) return;
    const composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.initialCamera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      BLOOM_STRENGTH,
      BLOOM_RADIUS,
      BLOOM_THRESHOLD,
    );
    const vignettePass = new ShaderPass(VIGNETTE_SHADER);
    const outputPass = new OutputPass();

    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(vignettePass);
    composer.addPass(outputPass);

    this.composer = composer;
    this.renderPass = renderPass;
    this.bloomPass = bloomPass;
    this.vignettePass = vignettePass;
    this.outputPass = outputPass;
    this.syncComposer();
  }

  private syncComposer(): void {
    if (!this.composer) return;
    this.composer.setPixelRatio(this.effectiveDpr());
    this.composer.setSize(this.width, this.height);
  }

  private disposeComposer(): void {
    if (!this.composer) return;
    this.renderPass?.dispose();
    this.bloomPass?.dispose();
    this.vignettePass?.dispose();
    this.outputPass?.dispose();
    this.composer.dispose();
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.vignettePass = null;
    this.outputPass = null;
  }
}
