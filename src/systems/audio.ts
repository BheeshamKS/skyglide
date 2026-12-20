/**
 * AudioSystem: procedural WebAudio only. Ambient pad, collect chime, ring
 * chime, shard sparkle, hit, shield, power-up, boost whoosh, UI clicks,
 * game over sting and achievement / daily jingle. No audio files.
 *
 * OWNER: t09.
 * Baseline stub by lead: silent no-ops. t09 implements the full synth engine.
 * Rules: never create AudioContext before `unlock()` (first user gesture),
 * respect `settings.sound` (SFX) and `settings.music` (ambient pad), and
 * allocate nothing per frame in `update()`.
 * Keep the public API stable.
 */
import type { Settings } from '../types';

export type SoundName =
  | 'chime'
  | 'ring'
  | 'shard'
  | 'hit'
  | 'shield'
  | 'powerup'
  | 'boost'
  | 'click'
  | 'gameover'
  | 'achievement'
  | 'daily'
  | 'mission';

export interface PlayOptions {
  /** Current combo multiplier (1..5); pitch can rise with combo. */
  combo?: number;
}

export class AudioSystem {
  private settings: Settings;
  private unlocked = false;

  constructor(settings: Settings) {
    this.settings = { ...settings };
  }

  /** Create / resume the AudioContext. Must be called from a user gesture handler. */
  unlock(): void {
    this.unlocked = true;
  }

  get isUnlocked(): boolean {
    return this.unlocked;
  }

  /** Play a one-shot sound effect. No-op before unlock or when muted. */
  play(name: SoundName, opts?: PlayOptions): void {
    void name;
    void opts;
  }

  /** Called every frame (also on menu): updates ambient pad and wind speed layers. */
  update(dt: number, speedRatio: number): void {
    void dt;
    void speedRatio;
  }

  /** Apply sound / music toggles (crossfades). */
  setSettings(settings: Settings): void {
    this.settings = { ...settings };
  }

  /** Pause / duck the ambient layer while the game is paused or the tab is hidden. */
  setPaused(paused: boolean): void {
    void paused;
  }

  get currentSettings(): Settings {
    return this.settings;
  }

  dispose(): void {
    this.unlocked = false;
  }
}
