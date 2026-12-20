import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIO, COMBO } from '../src/config';
import {
  AudioSystem,
  PAD_CHORDS,
  comboFrequency,
  soundGains,
  windTargets,
  type SoundName,
} from '../src/systems/audio';
import type { Settings } from '../src/types';

// ---------------------------------------------------------------------------
// Small WebAudio stub (no real browser, no `any`)
// ---------------------------------------------------------------------------

class FakeParam {
  value = 0;
  setValueAtTime(value: number): void {
    this.value = value;
  }
  linearRampToValueAtTime(value: number): void {
    this.value = value;
  }
  exponentialRampToValueAtTime(value: number): void {
    this.value = value;
  }
  setTargetAtTime(value: number): void {
    this.value = value;
  }
  cancelScheduledValues(): void {
    // ignore
  }
}

class FakeNode {
  connections: FakeNode[] = [];
  connect(dest: FakeNode): void {
    this.connections.push(dest);
  }
  disconnect(): void {
    this.connections = [];
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type: OscillatorType = 'sine';
  frequency = new FakeParam();
  detune = new FakeParam();
  onended: (() => void) | null = null;
  connect(dest: FakeNode): void {
    super.connect(dest);
  }
  start(): void {
    // no-op
  }
  stop(): void {
    if (this.onended) this.onended();
  }
}

class FakeBufferSource extends FakeNode {
  buffer: unknown = null;
  loop = false;
  onended: (() => void) | null = null;
  start(): void {
    // no-op
  }
  stop(): void {
    if (this.onended) this.onended();
  }
}

class FakeFilter extends FakeNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
  gain = new FakeParam();
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
}

class FakeBuffer {
  private readonly channels: Float32Array[];
  constructor(channels: number, length: number) {
    this.channels = [];
    for (let i = 0; i < Math.max(1, channels); i++) this.channels.push(new Float32Array(length));
  }
  getChannelData(index: number): Float32Array {
    return this.channels[index] ?? this.channels[0];
  }
}

class StubAudioContext {
  static instances = 0;
  static oscillators = 0;
  static sources = 0;
  static buffers = 0;

  sampleRate = 44100;
  currentTime = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  destination = new FakeNode();
  resumeCalls = 0;
  closeCalls = 0;
  gains: FakeGain[] = [];

  constructor() {
    StubAudioContext.instances++;
  }

  createGain(): FakeGain {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  }

  createOscillator(): FakeOscillator {
    StubAudioContext.oscillators++;
    return new FakeOscillator();
  }

  createBufferSource(): FakeBufferSource {
    StubAudioContext.sources++;
    return new FakeBufferSource();
  }

  createBiquadFilter(): FakeFilter {
    return new FakeFilter();
  }

  createDynamicsCompressor(): FakeCompressor {
    return new FakeCompressor();
  }

  createBuffer(channels: number, length: number): FakeBuffer {
    StubAudioContext.buffers++;
    return new FakeBuffer(channels, length);
  }

  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closeCalls++;
    this.state = 'closed';
    return Promise.resolve();
  }
}

function makeSettings(patch: Partial<Settings> = {}): Settings {
  return { quality: 'auto', sound: true, music: true, tilt: false, ...patch };
}

const ALL_SOUNDS: SoundName[] = [
  'chime',
  'ring',
  'shard',
  'hit',
  'shield',
  'powerup',
  'boost',
  'click',
  'gameover',
  'achievement',
  'daily',
  'mission',
];

function installStub(): void {
  StubAudioContext.instances = 0;
  StubAudioContext.oscillators = 0;
  StubAudioContext.sources = 0;
  StubAudioContext.buffers = 0;
  vi.stubGlobal('AudioContext', StubAudioContext as unknown as typeof AudioContext);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('audio pure helpers', () => {
  it('raises pitch with combo and clamps it', () => {
    const base = 880;
    expect(comboFrequency(base, 1)).toBeCloseTo(base, 5);
    expect(comboFrequency(base)).toBeCloseTo(base, 5);
    expect(comboFrequency(base, 2)).toBeGreaterThan(base);
    expect(comboFrequency(base, COMBO.maxMultiplier)).toBeGreaterThan(comboFrequency(base, 2));
    expect(comboFrequency(base, 99)).toBeCloseTo(comboFrequency(base, COMBO.maxMultiplier), 5);
    expect(comboFrequency(base, -3)).toBeCloseTo(base, 5);
    expect(comboFrequency(Number.NaN, Number.NaN)).toBeGreaterThan(0);
  });

  it('maps settings to gain targets and respects mute', () => {
    expect(soundGains({ sound: true, music: true })).toEqual({
      sound: AUDIO.sfxVolume,
      music: AUDIO.musicVolume,
    });
    expect(soundGains({ sound: false, music: true })).toEqual({ sound: 0, music: AUDIO.musicVolume });
    expect(soundGains({ sound: true, music: false })).toEqual({ sound: AUDIO.sfxVolume, music: 0 });
    expect(soundGains({ sound: false, music: false })).toEqual({ sound: 0, music: 0 });
  });

  it('raises wind gain and cutoff with speed ratio within bounds', () => {
    const slow = windTargets(0);
    const fast = windTargets(1);
    expect(slow.gain).toBeGreaterThan(0);
    expect(fast.gain).toBeGreaterThan(slow.gain);
    expect(fast.cutoff).toBeGreaterThan(slow.cutoff);
    expect(windTargets(5)).toEqual(fast);
    expect(windTargets(-5)).toEqual(slow);
    expect(windTargets(Number.NaN)).toEqual(slow);
  });

  it('defines a multi-chord pad progression', () => {
    expect(PAD_CHORDS.length).toBeGreaterThanOrEqual(2);
    for (const chord of PAD_CHORDS) {
      expect(chord.length).toBeGreaterThanOrEqual(2);
      for (const freq of chord) expect(freq).toBeGreaterThan(20);
    }
  });
});

describe('AudioSystem without AudioContext', () => {
  it('does nothing and never throws', () => {
    const audio = new AudioSystem(makeSettings());
    expect(() => {
      expect(audio.isUnlocked).toBe(false);
      audio.unlock();
      audio.resume();
      for (const name of ALL_SOUNDS) audio.play(name, { combo: 3 });
      audio.update(0.016, 0.5);
      audio.setSettings(makeSettings({ sound: false, music: false }));
      audio.setPaused(true);
      audio.setPaused(false);
      audio.dispose();
    }).not.toThrow();
    expect(audio.isUnlocked).toBe(false);
  });
});

describe('AudioSystem with a stub AudioContext', () => {
  it('creates the context only on unlock and reuses one context', () => {
    installStub();
    const audio = new AudioSystem(makeSettings());
    expect(StubAudioContext.instances).toBe(0);
    expect(audio.isUnlocked).toBe(false);

    audio.unlock();
    expect(StubAudioContext.instances).toBe(1);
    expect(StubAudioContext.buffers).toBe(1);
    expect(audio.isUnlocked).toBe(true);

    audio.unlock();
    audio.resume();
    expect(StubAudioContext.instances).toBe(1);

    audio.dispose();
    expect(audio.isUnlocked).toBe(false);
    expect(audio.currentSettings.sound).toBe(true);
  });

  it('plays every sound without errors', () => {
    installStub();
    const audio = new AudioSystem(makeSettings());
    audio.unlock();
    for (const name of ALL_SOUNDS) {
      expect(() => audio.play(name, { combo: 2 })).not.toThrow();
    }
    expect(StubAudioContext.oscillators).toBeGreaterThan(4);
    audio.dispose();
  });

  it('respects mute for sound and music', () => {
    installStub();
    const audio = new AudioSystem(makeSettings({ sound: false, music: false }));
    audio.unlock();
    const afterGraphOscs = StubAudioContext.oscillators;
    const afterGraphSources = StubAudioContext.sources;

    for (const name of ALL_SOUNDS) audio.play(name);
    expect(StubAudioContext.oscillators).toBe(afterGraphOscs);
    expect(StubAudioContext.sources).toBe(afterGraphSources);

    // Unmute SFX -> play creates voices again.
    audio.setSettings(makeSettings({ sound: true, music: false }));
    audio.play('chime');
    expect(StubAudioContext.oscillators).toBeGreaterThan(afterGraphOscs);

    // Mute again -> no new voices.
    const beforeMute = StubAudioContext.oscillators;
    audio.setSettings(makeSettings({ sound: false, music: false }));
    audio.play('chime');
    expect(StubAudioContext.oscillators).toBe(beforeMute);

    // update() stays safe when muted or paused.
    expect(() => {
      audio.update(0.016, 0.8);
      audio.setPaused(true);
      audio.update(0.016, 0.9);
      audio.setPaused(false);
    }).not.toThrow();
    audio.dispose();
  });

  it('ducks sound effects while paused except UI click', () => {
    installStub();
    const audio = new AudioSystem(makeSettings());
    audio.unlock();
    audio.setPaused(true);
    const before = StubAudioContext.oscillators;
    audio.play('chime');
    expect(StubAudioContext.oscillators).toBe(before);
    audio.play('click');
    expect(StubAudioContext.oscillators).toBe(before + 1);
    audio.setPaused(false);
    audio.play('ring');
    expect(StubAudioContext.oscillators).toBeGreaterThan(before + 1);
    audio.dispose();
  });

  it('advances the chord timer and closes the context on dispose', () => {
    installStub();
    const audio = new AudioSystem(makeSettings());
    audio.unlock();
    expect(() => {
      for (let i = 0; i < 400; i++) audio.update(0.05, 0.7);
    }).not.toThrow();
    expect(StubAudioContext.instances).toBe(1);
    audio.dispose();
    const before = StubAudioContext.oscillators;
    audio.play('chime');
    audio.unlock();
    expect(StubAudioContext.oscillators).toBe(before);
    expect(StubAudioContext.instances).toBe(1);
  });
});
