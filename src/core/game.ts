/**
 * Game: main orchestrator. Owns every subsystem, wires the event bus, runs
 * the phase machine (menu / playing / paused / gameover) and exposes the
 * `UIActions` used by the UI.
 *
 * OWNER: lead. Workers must not edit this file. It only calls the public
 * APIs of each module, so module internals can change freely.
 */
import {
  FLIGHT,
  SPEED,
  UI,
  getSkin,
  getTheme,
  getTrail,
} from '../config';
import type {
  BuyResult,
  InputAction,
  InputState,
  PlayerFrame,
  RunEndInput,
  SaveData,
  Settings,
  ShopKind,
  UIActions,
} from '../types';
import { ChaseCamera } from './camera';
import { EventBus } from './events';
import { InputSystem } from './input';
import { GameLoop } from './loop';
import { RenderSystem } from './renderer';
import { Clouds } from '../world/clouds';
import { ChunkSystem } from '../world/chunks';
import { Islands } from '../world/islands';
import { Sky } from '../world/sky';
import { ObstacleManager } from '../entities/obstacles';
import { ParticleSystem } from '../entities/particles';
import { PickupManager } from '../entities/pickups';
import { Player } from '../entities/player';
import { PowerUpManager } from '../entities/powerups';
import { AudioSystem } from '../systems/audio';
import { GameState } from '../systems/gameState';
import { QualityManager } from '../systems/quality';
import { RewardSystem } from '../systems/rewards';
import { loadSave, persistSave } from '../systems/save';
import { Hud } from '../ui/hud';
import { ScreenManager } from '../ui/screens';
import { ToastHost } from '../ui/toast';

/** Zero input used while the player is not steering (menu, game over). */
const IDLE_INPUT: InputState = { steerX: 0, steerY: 0, boostHeld: false, usingPointer: false };

export class Game {
  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;

  private save!: SaveData;
  private events!: EventBus;
  private state!: GameState;
  private render!: RenderSystem;
  private camera!: ChaseCamera;
  private loop!: GameLoop;
  private input!: InputSystem;
  private sky!: Sky;
  private islands!: Islands;
  private clouds!: Clouds;
  private player!: Player;
  private particles!: ParticleSystem;
  private obstacles!: ObstacleManager;
  private pickups!: PickupManager;
  private powerups!: PowerUpManager;
  private chunks!: ChunkSystem;
  private rewards!: RewardSystem;
  private audio!: AudioSystem;
  private quality!: QualityManager;
  private hud!: Hud;
  private toast!: ToastHost;
  private screens!: ScreenManager;

  /** Reused frame data for `Player.update` (no per-frame allocation). */
  private readonly playerFrame: PlayerFrame = {
    speed: 0,
    speedRatio: 0,
    boosting: false,
    invincible: false,
    hasShield: false,
  };

  private booted = false;
  private disposed = false;
  private loadTimer = 0;

  private readonly actions: UIActions = {
    play: () => this.play(),
    pause: () => this.pause(),
    resume: () => this.resume(),
    restart: () => this.restart(),
    quitToMenu: () => this.quitToMenu(),
    boost: () => this.boost(),
    updateSettings: (patch) => this.updateSettings(patch),
    buy: (kind, id) => this.buy(kind, id),
    equip: (kind, id) => this.equip(kind, id),
    getSave: () => this.save,
  };

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
  }

  /** Build every subsystem, show the start screen and start the loop. */
  async boot(): Promise<void> {
    this.save = loadSave();
    this.events = new EventBus();
    this.state = new GameState(this.events);

    this.quality = new QualityManager(this.save.settings.quality, (level) => this.applyQuality(level));
    this.render = new RenderSystem(this.canvas, this.quality.level);
    this.audio = new AudioSystem(this.save.settings);
    this.camera = new ChaseCamera(this.aspect());
    this.sky = new Sky(getTheme(this.save.equipped.theme), this.render.scene);
    this.islands = new Islands();
    this.clouds = new Clouds();
    this.clouds.setTintSource(this.sky);
    this.player = new Player(getSkin(this.save.equipped.skin), getTrail(this.save.equipped.trail));
    this.particles = new ParticleSystem();
    this.obstacles = new ObstacleManager(this.events, this.state, this.particles, this.camera, this.audio);
    this.pickups = new PickupManager(this.events, this.state, this.particles, this.audio);
    this.powerups = new PowerUpManager(this.events, this.state, this.particles, this.audio);
    this.chunks = new ChunkSystem({
      obstacles: this.obstacles,
      pickups: this.pickups,
      powerups: this.powerups,
    });
    this.rewards = new RewardSystem(this.save, this.events);
    this.rewards.startSession();

    this.render.scene.add(
      this.sky.object3D,
      this.islands.object3D,
      this.clouds.object3D,
      this.player.object3D,
      this.obstacles.object3D,
      this.pickups.object3D,
      this.powerups.object3D,
      this.particles.object3D,
    );

    // UI
    this.toast = new ToastHost(this.uiRoot);
    this.hud = new Hud(this.uiRoot, this.actions);
    this.screens = new ScreenManager(this.uiRoot, this.actions);
    this.input = new InputSystem(this.canvas, (action) => this.onInputAction(action));

    this.events.on('toast', (payload) => this.toast.show(payload.message, payload.kind));

    // Apply saved settings and cosmetics.
    this.applyQuality(this.quality.level);
    this.applyCosmetics();
    this.audio.setSettings(this.save.settings);
    this.input.setTiltEnabled(this.save.settings.tilt);

    // Global listeners.
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pointerdown', this.unlockAudio);
    window.addEventListener('keydown', this.unlockAudio);

    this.onResize();
    this.loop = new GameLoop(
      (dt, elapsed) => this.update(dt, elapsed),
      () => this.draw(),
    );

    this.state.setPhase('menu');
    this.camera.setMode('menu');
    this.hud.setVisible(false);
    this.screens.showScreen('start');

    this.booted = true;
    this.loop.start();

    // Wait until the first frames are on screen, then fade out the boot loader.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    this.hideBootLoading();
    this.claimDaily();
  }

  // -------------------------------------------------------------------------
  // UIActions implementation
  // -------------------------------------------------------------------------

  play(): void {
    if (!this.booted || this.disposed) return;
    if (this.state.phase !== 'menu' && this.state.phase !== 'gameover') return;
    this.beginRun();
  }

  pause(): void {
    if (this.state.phase !== 'playing') return;
    this.state.setPhase('paused');
    this.input.reset();
    this.audio.setPaused(true);
    this.screens.showScreen('pause', this.state.snapshot(this.save.orbs));
  }

  resume(): void {
    if (this.state.phase !== 'paused') return;
    this.state.setPhase('playing');
    this.audio.setPaused(false);
    this.screens.showScreen('none');
  }

  restart(): void {
    if (!this.booted || this.disposed) return;
    if (this.state.phase === 'menu' || this.state.phase === 'loading') return;
    this.beginRun();
  }

  quitToMenu(): void {
    if (this.state.phase === 'menu' || this.state.phase === 'loading') return;
    this.camera.setMode('menu');
    this.clearWorld();
    this.state.resetRun();
    this.audio.setPaused(false);
    this.input.reset();
    this.hud.setVisible(false);
    this.state.setPhase('menu');
    this.screens.showScreen('start');
  }

  boost(): void {
    if (this.state.phase !== 'playing') return;
    if (this.state.tryActivateBoost()) {
      this.audio.play('boost');
    }
  }

  updateSettings(patch: Partial<Settings>): void {
    if (!this.booted) return;
    const settings: Settings = { ...this.save.settings, ...patch };
    this.save.settings = settings;
    this.quality.setSetting(settings.quality);
    this.audio.setSettings(settings);
    if (patch.tilt !== undefined) this.input.setTiltEnabled(settings.tilt);
    persistSave(this.save);
    this.events.emit('settings-changed', { settings });
    this.screens.refresh();
  }

  buy(kind: ShopKind, id: string): BuyResult {
    if (!this.booted) return { ok: false, reason: 'unknown' };
    const result = this.rewards.buy(kind, id);
    if (result.ok) {
      persistSave(this.save);
      this.applyCosmetics();
      this.audio.play('powerup');
      this.screens.refresh();
    }
    return result;
  }

  equip(kind: ShopKind, id: string): boolean {
    if (!this.booted) return false;
    const ok = this.rewards.equip(kind, id);
    if (ok) {
      persistSave(this.save);
      this.applyCosmetics();
      this.audio.play('click');
      this.screens.refresh();
    }
    return ok;
  }

  // -------------------------------------------------------------------------
  // Frame loop
  // -------------------------------------------------------------------------

  private update(dt: number, elapsed: number): void {
    this.input.update(dt);

    switch (this.state.phase) {
      case 'playing':
        this.updatePlaying(dt, elapsed);
        break;
      case 'menu':
        this.updateIdle(dt, elapsed, SPEED.menuDrift, true);
        break;
      case 'gameover':
        this.updateIdle(dt, elapsed, SPEED.gameOverDrift, false);
        break;
      default:
        // paused / loading: freeze the world, keep rendering the last frame.
        break;
    }
  }

  private updatePlaying(dt: number, elapsed: number): void {
    const s = this.state;
    s.tick(dt);

    const boosting = s.isBoosting();
    const base = SPEED.start + (SPEED.max - SPEED.start) * Math.min(1, s.distance / SPEED.rampDistance);
    let speed = base;
    if (s.slowTimer > 0) speed *= SPEED.stormSlowFactor;
    if (boosting) speed *= SPEED.boostMultiplier;
    s.speed = speed;
    s.speedRatio = Math.min(1, base / SPEED.max);
    s.addDistance(speed * FLIGHT.metersPerUnit * dt);

    const f = this.playerFrame;
    f.speed = speed;
    f.speedRatio = s.speedRatio;
    f.boosting = boosting;
    f.invincible = s.isInvincible();
    f.hasShield = s.hasShield();

    this.player.setMagnetVisible(s.magnet > 0);
    this.render.setStormDim(s.slowTimer > 0);
    this.player.update(dt, this.input.state, f);
    this.camera.update(dt, this.player.position, s.speedRatio, boosting);
    this.chunks.update(dt, speed, s.distance);
    this.obstacles.update(dt, speed, this.player);
    this.pickups.update(dt, speed, this.player);
    this.powerups.update(dt, speed, this.player);
    this.particles.update(dt, speed, this.player.position, boosting);
    this.islands.update(dt, speed);
    this.clouds.update(dt, speed);
    this.sky.update(dt, elapsed);
    this.audio.update(dt, s.speedRatio + (boosting ? 0.3 : 0));
    this.quality.sample(this.loop.frameMs);
    this.hud.update(s.snapshot(this.save.orbs));

    if (s.hearts <= 0) this.endRun();
  }

  /** Menu / game-over background: the world drifts, the crane keeps flapping. */
  private updateIdle(dt: number, elapsed: number, drift: number, menuCamera: boolean): void {
    const f = this.playerFrame;
    f.speed = drift;
    f.speedRatio = drift / SPEED.max;
    f.boosting = false;
    f.invincible = false;
    f.hasShield = false;

    this.player.setMagnetVisible(false);
    this.render.setStormDim(false);
    this.player.update(dt, IDLE_INPUT, f);
    if (menuCamera) this.camera.update(dt, this.player.position, 0.08, false);
    this.islands.update(dt, drift);
    this.clouds.update(dt, drift);
    this.particles.update(dt, drift, this.player.position, false);
    this.sky.update(dt, elapsed);
    this.audio.update(dt, 0.1);
  }

  private draw(): void {
    this.render.render(this.camera.camera);
  }

  // -------------------------------------------------------------------------
  // Run flow
  // -------------------------------------------------------------------------

  private beginRun(): void {
    this.audio.unlock();
    this.camera.setMode('play');
    this.clearWorld();
    this.state.resetRun();
    this.state.setPhase('playing');
    this.audio.setPaused(false);
    this.audio.play('click');
    this.events.emit('run-start', {});
    this.screens.showScreen('none');
    this.hud.setVisible(true);
    this.hud.update(this.state.snapshot(this.save.orbs));
  }

  private endRun(): void {
    const s = this.state;
    const input: RunEndInput = {
      score: s.score.score,
      distance: s.distance,
      orbs: s.orbs,
      rings: s.rings,
      shards: s.shards,
      bestCombo: s.combo.bestMultiplier,
      bestRingStreak: s.bestRingStreak,
      powerupsUsed: s.powerupsUsed,
      boostsUsed: s.boostsUsed,
      noHitTime: s.bestNoHitTime,
      time: s.time,
      hits: s.hits,
    };
    const result = this.rewards.finishRun(input);
    persistSave(this.save);

    s.setPhase('gameover');
    this.camera.setMode('gameover');
    this.render.setStormDim(false);
    this.hud.setVisible(false);
    this.audio.play('gameover');
    this.input.reset();
    this.screens.showScreen('gameover', result);
    this.events.emit('run-end', { result });
  }

  /** Reset every entity manager and the player/camera for a fresh run. */
  private clearWorld(): void {
    this.obstacles.reset();
    this.pickups.reset();
    this.powerups.reset();
    this.chunks.reset();
    this.particles.reset();
    this.player.reset();
    this.camera.reset();
  }

  // -------------------------------------------------------------------------
  // Settings / cosmetics / quality
  // -------------------------------------------------------------------------

  private applyQuality(level: 'low' | 'medium' | 'high'): void {
    if (!this.render) return;
    this.render.setQuality(level);
    this.islands.setQuality(level);
    this.clouds.setQuality(level);
    this.particles.setQuality(level);
    this.pickups.setQuality(level);
    this.obstacles.setQuality(level);
    this.powerups.setQuality(level);
    this.onResize();
  }

  private applyCosmetics(): void {
    const equipped = { ...this.save.equipped };
    this.player.setSkin(getSkin(equipped.skin));
    this.player.setTrail(getTrail(equipped.trail));
    const theme = getTheme(equipped.theme);
    this.sky.setTheme(theme);
    this.clouds.setTheme(theme);
    this.events.emit('cosmetics-changed', { equipped });
  }

  private claimDaily(): void {
    const claim = this.rewards.claimDaily();
    if (claim) {
      persistSave(this.save);
      this.screens.refreshDaily(claim);
    }
  }

  // -------------------------------------------------------------------------
  // Event handlers
  // -------------------------------------------------------------------------

  private onInputAction(action: InputAction): void {
    this.audio.unlock();
    if (action === 'pause') {
      if (this.state.phase === 'playing') this.pause();
      else if (this.state.phase === 'paused') this.resume();
    } else if (action === 'boost') {
      this.boost();
    }
  }

  private unlockAudio = (): void => {
    this.audio.unlock();
  };

  private onResize = (): void => {
    if (!this.render) return;
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.render.resize(w, h, this.quality.pixelRatio(window.devicePixelRatio || 1));
    this.camera.resize(this.aspect());
  };

  private onVisibility = (): void => {
    if (!this.booted) return;
    if (document.hidden) {
      if (this.state.phase === 'playing') this.pause();
      this.audio.setPaused(true);
    } else {
      this.audio.setPaused(this.state.phase === 'paused');
    }
  };

  private aspect(): number {
    return Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
  }

  private hideBootLoading(): void {
    const el = document.getElementById('boot-loading');
    if (!el) return;
    el.classList.add('hidden');
    this.loadTimer = window.setTimeout(() => el.remove(), UI.loadingFadeMs + 100);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.booted = false;
    if (this.loadTimer) window.clearTimeout(this.loadTimer);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pointerdown', this.unlockAudio);
    window.removeEventListener('keydown', this.unlockAudio);
    this.loop?.stop();
    this.input?.dispose();
    this.screens?.dispose();
    this.hud?.dispose();
    this.toast?.dispose();
    this.obstacles?.dispose();
    this.pickups?.dispose();
    this.powerups?.dispose();
    this.particles?.dispose();
    this.player?.dispose();
    this.islands?.dispose();
    this.clouds?.dispose();
    this.sky?.dispose();
    this.audio?.dispose();
    this.render?.dispose();
    this.events?.clear();
  }
}
