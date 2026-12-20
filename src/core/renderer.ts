/**
 * RenderSystem: WebGL renderer, scene, post-processing (bloom / vignette), resize.
 *
 * OWNER: t01.
 * Baseline stub by lead. Keep the public API stable.
 */
import * as THREE from 'three';
import { QUALITY_PRESETS } from '../config';
import type { QualityLevel } from '../types';

export interface RenderStats {
  fps: number;
  drawCalls: number;
  triangles: number;
}

export class RenderSystem {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;

  private quality: QualityLevel;

  constructor(canvas: HTMLCanvasElement, quality: QualityLevel) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: QUALITY_PRESETS[quality].antialias,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1f1b52');
    this.scene.fog = new THREE.Fog('#e98a86', 55, 215);
  }

  /** Resize the drawing buffer. `pixelRatio` is already capped by the quality manager. */
  resize(width: number, height: number, pixelRatio: number): void {
    this.renderer.setPixelRatio(Math.min(Math.max(pixelRatio, 0.5), 2));
    this.renderer.setSize(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)), false);
  }

  /** Render one frame. t01: route through EffectComposer when bloom is enabled. */
  render(camera: THREE.Camera): void {
    this.renderer.render(this.scene, camera);
  }

  /** Apply a quality level (bloom on/off, composer setup). Anti-aliasing needs a rebuild and is fixed at boot. */
  setQuality(level: QualityLevel): void {
    this.quality = level;
    this.renderer.toneMappingExposure = level === 'low' ? 1.05 : 1.0;
  }

  get qualityLevel(): QualityLevel {
    return this.quality;
  }

  get stats(): RenderStats {
    const info = this.renderer.info;
    return { fps: 0, drawCalls: info.render.calls, triangles: info.render.triangles };
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
