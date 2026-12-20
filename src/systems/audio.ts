/**
 * AudioSystem: procedural WebAudio only. Ambient pad, collect chime, ring
 * chime, shard sparkle, hit, shield, power-up, boost whoosh, UI clicks,
 * game over sting and achievement / daily jingle. No audio files.
 *
 * OWNER: t09.
 * Rules: never create AudioContext before `unlock()` (first user gesture),
 * respect `settings.sound` (SFX) and `settings.music` (ambient pad + wind),
 * and allocate nothing per frame in `update()`.
 * Every WebAudio call is guarded so a missing or blocked API never throws.
 */
import { AUDIO, COMBO } from '../config';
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

/** Bus gain targets derived from the sound / music toggles. Pure. */
export interface GainTargets {
  sound: number;
  music: number;
}

/** Wind bed gain / filter cutoff derived from the speed ratio. Pure. */
export interface WindTargets {
  gain: number;
  cutoff: number;
}

/** Slow ambient chord progression (Hz) for the pad. Warm sunset mood. */
export const PAD_CHORDS: readonly (readonly number[])[] = [
  [220, 261.63, 329.63],
  [174.61, 220, 261.63],
  [130.81, 196, 261.63],
  [196, 246.94, 293.66],
];

const MIN_FREQ = 20;
const MAX_FREQ = 12000;

function clampFinite(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Pitch a base frequency up with the combo multiplier.
 * Each extra combo level adds 2 semitones. Pure and bounded.
 */
export function comboFrequency(base: number, combo?: number): number {
  const safeBase = clampFinite(base, MIN_FREQ, MAX_FREQ, 440);
  const level = clampFinite(combo ?? 1, 1, COMBO.maxMultiplier, 1);
  const semitones = (level - 1) * 2;
  return safeBase * Math.pow(2, semitones / 12);
}

/** Gain targets for the SFX and music buses from the settings toggles. Pure. */
export function soundGains(settings: Pick<Settings, 'sound' | 'music'>): GainTargets {
  return {
    sound: settings.sound ? AUDIO.sfxVolume : 0,
    music: settings.music ? AUDIO.musicVolume : 0,
  };
}

/** Wind bed targets for a speed ratio (0..1). Pure and bounded. */
export function windTargets(speedRatio: number): WindTargets {
  const ratio = clampFinite(speedRatio, 0, 1, 0);
  return {
    gain: 0.035 + ratio * 0.075,
    cutoff: 320 + ratio * 1100,
  };
}

// ---------------------------------------------------------------------------
// WebAudio guards
// ---------------------------------------------------------------------------

type AudioContextCtor = new () => AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  const g = globalThis as typeof globalThis & { webkitAudioContext?: AudioContextCtor };
  try {
    if (typeof g.AudioContext === 'function') return g.AudioContext;
    if (typeof g.webkitAudioContext === 'function') return g.webkitAudioContext;
  } catch {
    // access can throw in locked-down environments
  }
  return null;
}

function setParam(param: AudioParam, value: number, when?: number): void {
  try {
    if (typeof param.setValueAtTime === 'function' && when !== undefined) {
      param.setValueAtTime(value, when);
    } else {
      param.value = value;
    }
  } catch {
    // ignore
  }
}

function rampParam(param: AudioParam, value: number, ctx: AudioContext, seconds: number): void {
  try {
    const now = ctx.currentTime;
    const end = now + Math.max(0.001, seconds);
    if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
    if (typeof param.setValueAtTime === 'function') param.setValueAtTime(param.value, now);
    if (typeof param.linearRampToValueAtTime === 'function') {
      param.linearRampToValueAtTime(value, end);
    } else {
      param.value = value;
    }
  } catch {
    setParam(param, value);
  }
}

function glideParam(param: AudioParam, value: number, ctx: AudioContext, timeConstant: number): void {
  try {
    if (typeof param.setTargetAtTime === 'function') {
      param.setTargetAtTime(value, ctx.currentTime, Math.max(0.001, timeConstant));
    } else {
      param.value = value;
    }
  } catch {
    setParam(param, value);
  }
}

function expRampParam(param: AudioParam, value: number, when: number): void {
  try {
    if (typeof param.exponentialRampToValueAtTime === 'function' && value > 0) {
      param.exponentialRampToValueAtTime(value, when);
    } else {
      param.value = value;
    }
  } catch {
    setParam(param, value);
  }
}

function safeConnect(from: AudioNode, to: AudioNode): void {
  try {
    from.connect(to);
  } catch {
    // ignore
  }
}

function safeConnectParam(from: AudioNode, to: AudioParam): void {
  try {
    from.connect(to);
  } catch {
    // ignore
  }
}

function safeDisconnect(node: AudioNode | null | undefined): void {
  if (!node) return;
  try {
    node.disconnect();
  } catch {
    // ignore
  }
}

function safeStart(node: OscillatorNode | AudioBufferSourceNode, when?: number): void {
  try {
    if (when !== undefined) node.start(when);
    else node.start();
  } catch {
    // ignore
  }
}

function safeStop(node: OscillatorNode | AudioBufferSourceNode, when?: number): void {
  try {
    if (when !== undefined) node.stop(when);
    else node.stop();
  } catch {
    // ignore
  }
}

function safeClose(ctx: AudioContext): void {
  try {
    if (typeof ctx.close === 'function') {
      const result = ctx.close();
      if (result && typeof result.then === 'function') result.then(undefined, () => undefined);
    }
  } catch {
    // ignore
  }
}

interface ToneOptions {
  type: OscillatorType;
  freq: number;
  endFreq?: number;
  start: number;
  duration: number;
  gain: number;
  attack?: number;
  dest: AudioNode;
}

interface NoiseOptions {
  start: number;
  duration: number;
  gain: number;
  filterType: BiquadFilterType;
  filterFreq: number;
  filterEndFreq?: number;
  q?: number;
  dest: AudioNode;
}

const PEAK = 0.0001;

export class AudioSystem {
  private settings: Settings;
  private unlocked = false;
  private disposed = false;
  private paused = false;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;

  private padOscs: OscillatorNode[] = [];
  private padGain: GainNode | null = null;
  private padFilter: BiquadFilterNode | null = null;
  private padLfo: OscillatorNode | null = null;
  private padLfoGain: GainNode | null = null;
  private chordIndex = 0;
  private chordTimer = 0;

  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private smoothedSpeed = 0;

  constructor(settings: Settings) {
    this.settings = { ...settings };
  }

  /** Create / resume the AudioContext. Must be called from a user gesture handler. */
  unlock(): void {
    if (this.disposed) return;
    if (this.ctx) {
      this.unlocked = true;
      this.resumeContext();
      return;
    }
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      this.buildGraph(ctx);
      this.unlocked = true;
    } catch {
      this.ctx = null;
      this.unlocked = false;
      return;
    }
    this.resumeContext();
  }

  /** Alias for a tap / gesture: ensure the context exists and is running. */
  resume(): void {
    this.unlock();
    this.resumeContext();
  }

  get isUnlocked(): boolean {
    return this.unlocked && this.ctx !== null;
  }

  /** Play a one-shot sound effect. No-op before unlock or when muted. */
  play(name: SoundName, opts?: PlayOptions): void {
    if (this.disposed || !this.unlocked || !this.settings.sound) return;
    if (!this.ctx || !this.sfxBus) return;
    if (this.paused && name !== 'click') return;
    try {
      this.synth(name, opts);
    } catch {
      // never throw from sound playback
    }
  }

  /** Called every frame (also on menu): updates ambient pad and wind speed layers. */
  update(dt: number, speedRatio: number): void {
    const ctx = this.ctx;
    if (this.disposed || !ctx || !this.unlocked) return;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const target = clampFinite(speedRatio, 0, 1, 0);
    this.smoothedSpeed += (target - this.smoothedSpeed) * Math.min(1, step * 3);

    if (this.windFilter && this.windGain) {
      const wind = windTargets(this.smoothedSpeed);
      const audible = !this.paused && this.settings.music;
      glideParam(this.windFilter.frequency, wind.cutoff, ctx, 0.25);
      glideParam(this.windGain.gain, audible ? wind.gain : 0, ctx, 0.2);
    }

    if (!this.paused && this.settings.music) {
      this.chordTimer += step;
      const interval = Math.max(0.5, AUDIO.padChordSeconds);
      if (this.chordTimer >= interval) {
        this.chordTimer = 0;
        this.chordIndex = (this.chordIndex + 1) % PAD_CHORDS.length;
        this.applyPadChord();
      }
    }
  }

  /** Apply sound / music toggles (crossfades). */
  setSettings(settings: Settings): void {
    this.settings = { ...settings };
    const gains = soundGains(this.settings);
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.sfxBus) rampParam(this.sfxBus.gain, gains.sound, ctx, AUDIO.fadeSeconds);
    if (this.musicBus) {
      rampParam(this.musicBus.gain, this.paused ? 0 : gains.music, ctx, AUDIO.fadeSeconds);
    }
  }

  /** Pause / duck the ambient layer while the game is paused or the tab is hidden. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.musicBus) {
      const target = paused ? 0 : this.settings.music ? AUDIO.musicVolume : 0;
      rampParam(this.musicBus.gain, target, ctx, AUDIO.fadeSeconds);
    }
    if (paused) this.chordTimer = 0;
  }

  get currentSettings(): Settings {
    return this.settings;
  }

  dispose(): void {
    this.disposed = true;
    this.unlocked = false;
    const ctx = this.ctx;
    for (const osc of this.padOscs) {
      safeStop(osc);
      safeDisconnect(osc);
    }
    this.padOscs = [];
    if (this.padLfo) {
      safeStop(this.padLfo);
      safeDisconnect(this.padLfo);
    }
    if (this.windSource) {
      safeStop(this.windSource);
      safeDisconnect(this.windSource);
    }
    safeDisconnect(this.padLfoGain);
    safeDisconnect(this.padFilter);
    safeDisconnect(this.padGain);
    safeDisconnect(this.windFilter);
    safeDisconnect(this.windGain);
    safeDisconnect(this.sfxBus);
    safeDisconnect(this.musicBus);
    safeDisconnect(this.master);
    safeDisconnect(this.compressor);
    if (ctx) safeClose(ctx);
    this.ctx = null;
    this.master = null;
    this.compressor = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.noiseBuffer = null;
    this.padGain = null;
    this.padFilter = null;
    this.padLfo = null;
    this.padLfoGain = null;
    this.windSource = null;
    this.windFilter = null;
    this.windGain = null;
  }

  // -------------------------------------------------------------------------
  // Graph
  // -------------------------------------------------------------------------

  private resumeContext(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        const result = ctx.resume();
        if (result && typeof result.then === 'function') result.then(undefined, () => undefined);
      }
    } catch {
      // autoplay policy can reject; stay silent
    }
  }

  private buildGraph(ctx: AudioContext): void {
    const gains = soundGains(this.settings);

    const master = ctx.createGain();
    setParam(master.gain, 0.0001);
    rampParam(master.gain, AUDIO.masterVolume, ctx, 0.2);

    const compressor = ctx.createDynamicsCompressor();
    try {
      setParam(compressor.threshold, -12);
      setParam(compressor.knee, 18);
      setParam(compressor.ratio, 8);
      setParam(compressor.attack, 0.003);
      setParam(compressor.release, 0.25);
    } catch {
      // default compressor settings are acceptable
    }

    safeConnect(master, compressor);
    safeConnect(compressor, ctx.destination);

    const sfxBus = ctx.createGain();
    setParam(sfxBus.gain, gains.sound);
    const musicBus = ctx.createGain();
    setParam(musicBus.gain, this.paused ? 0 : gains.music);
    safeConnect(sfxBus, master);
    safeConnect(musicBus, master);

    this.master = master;
    this.compressor = compressor;
    this.sfxBus = sfxBus;
    this.musicBus = musicBus;
    this.noiseBuffer = this.createNoiseBuffer(ctx);

    try {
      this.startPad(ctx);
    } catch {
      // keep the system usable without the pad
    }
    try {
      this.startWind(ctx);
    } catch {
      // keep the system usable without the wind bed
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
    try {
      const rate = clampFinite(ctx.sampleRate, 8000, 96000, 44100);
      const length = Math.max(1, Math.floor(rate * 1.5));
      const buffer = ctx.createBuffer(1, length, rate);
      const data = buffer.getChannelData(0);
      let seed = 0x1234567;
      for (let i = 0; i < data.length; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        data[i] = (seed / 0xffffffff) * 2 - 1;
      }
      return buffer;
    } catch {
      return null;
    }
  }

  private startPad(ctx: AudioContext): void {
    const musicBus = this.musicBus;
    if (!musicBus) return;
    const chord = PAD_CHORDS[this.chordIndex % PAD_CHORDS.length];

    const padGain = ctx.createGain();
    setParam(padGain.gain, 0.16);
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    setParam(padFilter.frequency, 900);
    setParam(padFilter.Q, 0.7);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    setParam(lfo.frequency, 0.12);
    const lfoGain = ctx.createGain();
    setParam(lfoGain.gain, 140);

    safeConnect(lfo, lfoGain);
    safeConnectParam(lfoGain, padFilter.frequency);
    safeStart(lfo);

    const detunes = [-7, 0, 6];
    const types: OscillatorType[] = ['triangle', 'sine', 'sine'];
    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator();
      osc.type = types[i];
      setParam(osc.frequency, chord[i % chord.length]);
      setParam(osc.detune, detunes[i]);
      safeConnect(osc, padFilter);
      safeStart(osc);
      this.padOscs.push(osc);
    }

    safeConnect(padFilter, padGain);
    safeConnect(padGain, musicBus);

    this.padGain = padGain;
    this.padFilter = padFilter;
    this.padLfo = lfo;
    this.padLfoGain = lfoGain;
  }

  private startWind(ctx: AudioContext): void {
    const musicBus = this.musicBus;
    if (!musicBus) return;
    const wind = windTargets(0);

    const src = ctx.createBufferSource();
    if (this.noiseBuffer) src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    setParam(filter.frequency, wind.cutoff);
    setParam(filter.Q, 0.7);

    const gain = ctx.createGain();
    setParam(gain.gain, this.paused || !this.settings.music ? 0 : wind.gain);

    safeConnect(src, filter);
    safeConnect(filter, gain);
    safeConnect(gain, musicBus);
    safeStart(src);

    this.windSource = src;
    this.windFilter = filter;
    this.windGain = gain;
  }

  private applyPadChord(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const chord = PAD_CHORDS[this.chordIndex % PAD_CHORDS.length];
    const now = ctx.currentTime;
    const end = now + 1.4;
    for (let i = 0; i < this.padOscs.length && i < chord.length; i++) {
      const osc = this.padOscs[i];
      const freq = clampFinite(chord[i], MIN_FREQ, MAX_FREQ, 220);
      try {
        if (typeof osc.frequency.cancelScheduledValues === 'function') {
          osc.frequency.cancelScheduledValues(now);
        }
        setParam(osc.frequency, osc.frequency.value, now);
        expRampParam(osc.frequency, freq, end);
      } catch {
        setParam(osc.frequency, freq);
      }
    }
  }

  // -------------------------------------------------------------------------
  // One-shot synthesis
  // -------------------------------------------------------------------------

  private synth(name: SoundName, opts?: PlayOptions): void {
    const ctx = this.ctx;
    const dest = this.sfxBus;
    if (!ctx || !dest) return;
    const t = clampFinite(ctx.currentTime, 0, 1e9, 0) + 0.005;
    const combo = opts?.combo;

    switch (name) {
      case 'chime': {
        const f = comboFrequency(880, combo);
        this.tone(ctx, { type: 'sine', freq: f, start: t, duration: 0.42, gain: 0.16, dest });
        this.tone(ctx, { type: 'sine', freq: f * 2.01, start: t, duration: 0.28, gain: 0.05, dest });
        break;
      }
      case 'ring': {
        const f = comboFrequency(660, combo);
        this.tone(ctx, { type: 'triangle', freq: f, start: t, duration: 0.22, gain: 0.14, dest });
        this.tone(ctx, { type: 'triangle', freq: f * 1.5, start: t + 0.09, duration: 0.3, gain: 0.13, dest });
        break;
      }
      case 'shard': {
        const f = comboFrequency(1320, combo);
        for (let i = 0; i < 3; i++) {
          this.tone(ctx, {
            type: 'sine',
            freq: f * (1 + i * 0.34),
            start: t + i * 0.045,
            duration: 0.26,
            gain: 0.085,
            dest,
          });
        }
        break;
      }
      case 'hit': {
        this.noise(ctx, {
          start: t,
          duration: 0.32,
          gain: 0.22,
          filterType: 'lowpass',
          filterFreq: 900,
          filterEndFreq: 180,
          dest,
        });
        this.tone(ctx, { type: 'sine', freq: 160, endFreq: 45, start: t, duration: 0.35, gain: 0.28, dest });
        break;
      }
      case 'shield': {
        this.tone(ctx, { type: 'sine', freq: 420, endFreq: 1250, start: t, duration: 0.3, gain: 0.14, dest });
        this.tone(ctx, { type: 'triangle', freq: 880, start: t + 0.02, duration: 0.22, gain: 0.06, dest });
        break;
      }
      case 'powerup': {
        const notes = [440, 554.37, 659.25, 880];
        for (let i = 0; i < notes.length; i++) {
          this.tone(ctx, {
            type: 'triangle',
            freq: notes[i],
            start: t + i * 0.08,
            duration: 0.22,
            gain: 0.13,
            dest,
          });
        }
        break;
      }
      case 'boost': {
        this.noise(ctx, {
          start: t,
          duration: 0.55,
          gain: 0.2,
          filterType: 'bandpass',
          filterFreq: 500,
          filterEndFreq: 2400,
          q: 0.9,
          dest,
        });
        this.tone(ctx, { type: 'sawtooth', freq: 130, endFreq: 420, start: t, duration: 0.5, gain: 0.1, dest });
        break;
      }
      case 'click': {
        this.tone(ctx, { type: 'triangle', freq: 1200, endFreq: 900, start: t, duration: 0.06, gain: 0.07, dest });
        break;
      }
      case 'gameover': {
        const notes = [392, 329.63, 261.63, 196];
        for (let i = 0; i < notes.length; i++) {
          this.tone(ctx, {
            type: 'triangle',
            freq: notes[i],
            start: t + i * 0.16,
            duration: 0.5,
            gain: 0.15,
            dest,
          });
        }
        break;
      }
      case 'achievement': {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        for (let i = 0; i < notes.length; i++) {
          this.tone(ctx, {
            type: 'triangle',
            freq: notes[i],
            start: t + i * 0.11,
            duration: 0.35,
            gain: 0.14,
            dest,
          });
        }
        break;
      }
      case 'daily': {
        const notes = [587.33, 739.99, 880, 1174.66];
        for (let i = 0; i < notes.length; i++) {
          this.tone(ctx, {
            type: 'sine',
            freq: notes[i],
            start: t + i * 0.1,
            duration: 0.3,
            gain: 0.13,
            dest,
          });
        }
        break;
      }
      case 'mission': {
        const notes = [659.25, 783.99, 987.77];
        for (let i = 0; i < notes.length; i++) {
          this.tone(ctx, {
            type: 'triangle',
            freq: notes[i],
            start: t + i * 0.1,
            duration: 0.28,
            gain: 0.12,
            dest,
          });
        }
        break;
      }
      default:
        break;
    }
  }

  private tone(ctx: AudioContext, opts: ToneOptions): void {
    const { type, start, duration, dest } = opts;
    const freq = clampFinite(opts.freq, MIN_FREQ, MAX_FREQ, 440);
    const endFreq =
      opts.endFreq !== undefined ? clampFinite(opts.endFreq, MIN_FREQ, MAX_FREQ, freq) : undefined;
    const peak = clampFinite(opts.gain, PEAK, 1, PEAK);
    const attack = clampFinite(opts.attack ?? 0.008, 0.001, Math.max(0.001, duration), 0.008);
    const end = start + Math.max(0.01, duration);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    setParam(osc.frequency, freq, start);
    if (endFreq !== undefined && endFreq !== freq) expRampParam(osc.frequency, endFreq, end);

    setParam(gain.gain, PEAK, start);
    try {
      if (typeof gain.gain.linearRampToValueAtTime === 'function') {
        gain.gain.linearRampToValueAtTime(peak, start + attack);
      } else {
        gain.gain.value = peak;
      }
    } catch {
      setParam(gain.gain, peak);
    }
    try {
      if (typeof gain.gain.exponentialRampToValueAtTime === 'function') {
        gain.gain.exponentialRampToValueAtTime(PEAK, end);
      }
    } catch {
      // ignore
    }

    safeConnect(osc, gain);
    safeConnect(gain, dest);
    osc.onended = () => {
      safeDisconnect(osc);
      safeDisconnect(gain);
    };
    safeStart(osc, start);
    safeStop(osc, end + 0.02);
  }

  private noise(ctx: AudioContext, opts: NoiseOptions): void {
    const { start, duration, dest, filterType } = opts;
    const peak = clampFinite(opts.gain, PEAK, 1, PEAK);
    const end = start + Math.max(0.01, duration);
    const freq = clampFinite(opts.filterFreq, 40, 16000, 800);
    const endFreq =
      opts.filterEndFreq !== undefined
        ? clampFinite(opts.filterEndFreq, 40, 16000, freq)
        : undefined;

    const src = ctx.createBufferSource();
    if (this.noiseBuffer) src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    setParam(filter.frequency, freq, start);
    if (endFreq !== undefined && endFreq !== freq) expRampParam(filter.frequency, endFreq, end);
    setParam(filter.Q, clampFinite(opts.q ?? 1, 0.1, 20, 1));

    const gain = ctx.createGain();
    setParam(gain.gain, PEAK, start);
    try {
      if (typeof gain.gain.linearRampToValueAtTime === 'function') {
        gain.gain.linearRampToValueAtTime(peak, start + 0.015);
        if (typeof gain.gain.exponentialRampToValueAtTime === 'function') {
          gain.gain.exponentialRampToValueAtTime(PEAK, end);
        }
      } else {
        gain.gain.value = peak;
      }
    } catch {
      setParam(gain.gain, peak);
    }

    safeConnect(src, filter);
    safeConnect(filter, gain);
    safeConnect(gain, dest);
    src.onended = () => {
      safeDisconnect(src);
      safeDisconnect(filter);
      safeDisconnect(gain);
    };
    safeStart(src, start);
    safeStop(src, end + 0.02);
  }
}
