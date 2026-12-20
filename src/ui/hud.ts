/**
 * Hud: in-run heads-up display (score, combo, hearts, orbs, distance,
 * power-up timers, active mission line, boost indicator, on-screen boost button).
 *
 * OWNER: t07.
 * Public API: `new Hud(root, actions)`, `update(snapshot)`, `setVisible(bool)`, `dispose()`.
 * Pure view-model helpers are exported for unit tests.
 */
import { COMBO, POWERUPS, PLAYER, getMission } from '../config';
import type { ActivePowerUps, PowerUpType, RunSnapshot, SaveData, UIActions } from '../types';
import { notifyToast } from './toast';

// ---------------------------------------------------------------------------
// Pure view-model helpers
// ---------------------------------------------------------------------------

/** Group digits with commas: 12345 -> "12,345". Non-finite / negative -> "0". */
function groupDigits(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return String(safe).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Format a score for display ("0", "1,250"). */
export function formatScore(value: number): string {
  return groupDigits(value);
}

/** Format a distance in meters ("0 m", "1,234 m"). */
export function formatDistance(meters: number): string {
  return `${groupDigits(meters)} m`;
}

export interface ComboView {
  level: number;
  label: string;
  fraction: number;
  max: boolean;
}

/** Combo multiplier label / progress bar model. */
export function getComboView(combo: number, comboProgress: number): ComboView {
  const level = Math.max(1, Number.isFinite(combo) ? Math.floor(combo) : 1);
  const fraction = Math.max(0, Math.min(1, Number.isFinite(comboProgress) ? comboProgress : 0));
  return { level, label: `x${level}`, fraction, max: level >= COMBO.maxMultiplier };
}

export interface HeartView {
  filled: boolean;
  lost: boolean;
}

/** One entry per heart slot; slots above the current heart count are lost. */
export function buildHearts(hearts: number, maxHearts: number): HeartView[] {
  const slots = Math.max(0, Number.isFinite(maxHearts) ? Math.floor(maxHearts) : 0);
  const current = Math.max(0, Math.min(slots, Number.isFinite(hearts) ? Math.floor(hearts) : 0));
  const out: HeartView[] = [];
  for (let i = 0; i < slots; i++) {
    const filled = i < current;
    out.push({ filled, lost: !filled });
  }
  return out;
}

export interface PowerUpView {
  type: PowerUpType;
  label: string;
  remaining: number;
  remainingText: string;
  fraction: number;
  active: boolean;
}

const POWER_SPECS: readonly { type: PowerUpType; label: string; duration: number }[] = [
  { type: 'magnet', label: 'Magnet', duration: POWERUPS.magnetDuration },
  { type: 'shield', label: 'Shield', duration: POWERUPS.shieldDuration },
  { type: 'boost', label: 'Boost', duration: POWERUPS.maxBank },
];

/** Timer view models for magnet / shield / boost, always in that order. */
export function buildPowerUpsView(powerups: ActivePowerUps | null | undefined): PowerUpView[] {
  return POWER_SPECS.map((spec) => {
    const raw = powerups ? powerups[spec.type] : 0;
    const remaining = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
    const duration = Math.max(0.001, spec.duration);
    return {
      type: spec.type,
      label: spec.label,
      remaining,
      remainingText: remaining > 0 ? `${Math.ceil(remaining)}s` : '',
      fraction: Math.max(0, Math.min(1, remaining / duration)),
      active: remaining > 0,
    };
  });
}

export interface BoostStatus {
  ready: boolean;
  active: boolean;
  label: string;
  charges: number;
}

/** Boost button / ready indicator model. */
export function getBoostStatus(powerups: ActivePowerUps | null | undefined): BoostStatus {
  const boost = powerups && Number.isFinite(powerups.boost) && powerups.boost > 0 ? powerups.boost : 0;
  const bank = powerups && Number.isFinite(powerups.boostBank) && powerups.boostBank > 0 ? powerups.boostBank : 0;
  if (boost > 0) return { ready: false, active: true, label: `${Math.ceil(boost)}s`, charges: 0 };
  if (bank > 0) {
    const charges = Math.max(1, Math.floor(bank / POWERUPS.boostPickupSeconds + 1e-6));
    return { ready: true, active: false, label: `Boost ready ×${charges}`, charges };
  }
  return { ready: false, active: false, label: '', charges: 0 };
}

export interface MissionLine {
  id: string;
  title: string;
  description: string;
  progress: number;
  target: number;
  fraction: number;
  known: boolean;
  completed: boolean;
  rewardOrbs: number;
  label: string;
}

type MissionSnapshot = Pick<RunSnapshot, 'orbs' | 'distance' | 'score' | 'combo'>;

/**
 * First unfinished mission of the current session with live progress.
 * Metrics that the snapshot cannot see yet show the goal only.
 */
export function buildMissionLine(
  save: Pick<SaveData, 'missionSession'> | null | undefined,
  snapshot: MissionSnapshot,
  maxCombo: number,
): MissionLine | null {
  const session = save?.missionSession;
  if (!session || !Array.isArray(session.ids) || session.ids.length === 0) return null;
  const done = Array.isArray(session.completed) ? session.completed : [];
  const activeId = session.ids.find((id) => !done.includes(id));
  if (!activeId) return null;
  const def = getMission(activeId);
  if (!def) return null;

  const target = Math.max(1, Math.floor(def.target));
  let value: number | null = null;
  switch (def.metric) {
    case 'orbs':
      value = snapshot.orbs;
      break;
    case 'distance':
      value = snapshot.distance;
      break;
    case 'score':
      value = snapshot.score;
      break;
    case 'bestCombo':
      value = Math.max(snapshot.combo, maxCombo);
      break;
    default:
      value = null;
  }
  const known = value !== null && Number.isFinite(value);
  const progress = known ? Math.max(0, Math.min(target, Math.floor(value as number))) : 0;
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    progress,
    target,
    fraction: known ? progress / target : 0,
    known,
    completed: known && progress >= target,
    rewardOrbs: def.rewardOrbs,
    label: known ? `${progress}/${target}` : `Goal ${target}`,
  };
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

type HudActions = Pick<UIActions, 'boost'> & Partial<Pick<UIActions, 'getSave'>>;

interface PowerItemEls {
  el: HTMLElement;
  timeEl: HTMLElement;
  barEl: HTMLElement;
}

export class Hud {
  private readonly el: HTMLDivElement;
  private readonly root: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly distanceEl: HTMLElement;
  private readonly orbsEl: HTMLElement;
  private readonly comboWrapEl: HTMLElement;
  private readonly comboEl: HTMLElement;
  private readonly comboBarEl: HTMLElement;
  private readonly heartsEl: HTMLElement;
  private readonly missionEl: HTMLElement;
  private readonly missionTitleEl: HTMLElement;
  private readonly missionProgressEl: HTMLElement;
  private readonly boostEl: HTMLElement;
  private readonly boostBtn: HTMLButtonElement;
  private readonly heartEls: HTMLElement[] = [];
  private readonly powerItems: PowerItemEls[] = [];

  // Change caches: write to the DOM only when a value really changes.
  private lastScore = '';
  private lastDistance = '';
  private lastOrbs = '';
  private lastComboLabel = '';
  private lastComboLevel = 1;
  private lastComboFraction = -1;
  private lastComboMax = false;
  private lastHearts = -1;
  private lastBoostLabel = '';
  private lastBoostAria = '';
  private lastBoostReady = false;
  private lastBoostActive = false;
  private lastMissionTitle = '';
  private lastMissionProgress = '';
  private lastMissionShow = false;
  private missionKey = '';
  private maxCombo = 1;
  private readonly powerActive = [false, false, false];
  private readonly powerText = ['', '', ''];
  private readonly powerFrac = [-1, -1, -1];
  private readonly prevPower: ActivePowerUps = { magnet: 0, shield: 0, boost: 0, boostBank: 0 };
  private primed = false;

  private visible = false;
  private disposed = false;
  private pulseTimer = 0;
  private pulseRaf = 0;

  constructor(root: HTMLElement, private readonly actions: HudActions) {
    this.root = root;
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML = `
      <div class="hud-tl">
        <div class="hud-score" data-hud="score">0</div>
        <div class="hud-distance" data-hud="distance">0 m</div>
        <div class="hud-mission" data-hud="mission">
          <span class="hud-mission-dot" aria-hidden="true"></span>
          <span class="hud-mission-title" data-hud="mission-title"></span>
          <span class="hud-mission-progress" data-hud="mission-progress"></span>
        </div>
      </div>
      <div class="hud-tr">
        <div class="hud-orbs"><span class="orb-dot" aria-hidden="true"></span><span data-hud="orbs">0</span></div>
        <div class="hud-hearts" data-hud="hearts"></div>
      </div>
      <div class="hud-combo" data-hud="combo-wrap">
        <span class="hud-combo-label" data-hud="combo">x1</span>
        <span class="hud-combo-track"><span class="hud-combo-fill" data-hud="combo-fill"></span></span>
      </div>
      <div class="hud-powerups" data-hud="powerups">
        <div class="hud-pw magnet" data-pw="magnet">
          <span class="hud-pw-dot" aria-hidden="true"></span>
          <span class="hud-pw-name">Magnet</span>
          <span class="hud-pw-time"></span>
          <span class="hud-pw-bar" aria-hidden="true"><i></i></span>
        </div>
        <div class="hud-pw shield" data-pw="shield">
          <span class="hud-pw-dot" aria-hidden="true"></span>
          <span class="hud-pw-name">Shield</span>
          <span class="hud-pw-time"></span>
          <span class="hud-pw-bar" aria-hidden="true"><i></i></span>
        </div>
        <div class="hud-pw boost" data-pw="boost">
          <span class="hud-pw-dot" aria-hidden="true"></span>
          <span class="hud-pw-name">Boost</span>
          <span class="hud-pw-time"></span>
          <span class="hud-pw-bar" aria-hidden="true"><i></i></span>
        </div>
      </div>
      <div class="hud-boost" data-hud="boost"></div>
      <button type="button" class="hud-boost-btn" data-hud="boost-btn" aria-label="Boost"><span>Boost</span></button>
    `;
    root.appendChild(this.el);

    this.scoreEl = this.query('score');
    this.distanceEl = this.query('distance');
    this.orbsEl = this.query('orbs');
    this.comboWrapEl = this.query('combo-wrap');
    this.comboEl = this.query('combo');
    this.comboBarEl = this.query('combo-fill');
    this.heartsEl = this.query('hearts');
    this.missionEl = this.query('mission');
    this.missionTitleEl = this.query('mission-title');
    this.missionProgressEl = this.query('mission-progress');
    this.boostEl = this.query('boost');
    this.boostBtn = this.query('boost-btn') as HTMLButtonElement;

    for (let i = 0; i < PLAYER.hearts; i++) {
      const heart = document.createElement('span');
      heart.className = 'hud-heart';
      heart.setAttribute('aria-hidden', 'true');
      heart.textContent = '♥';
      this.heartsEl.appendChild(heart);
      this.heartEls.push(heart);
    }

    for (const type of ['magnet', 'shield', 'boost'] as const) {
      const el = this.query(`pw-${type}`, `[data-pw="${type}"]`);
      const timeEl = el.querySelector<HTMLElement>('.hud-pw-time');
      const barEl = el.querySelector<HTMLElement>('.hud-pw-bar i');
      if (!timeEl || !barEl) throw new Error(`[hud] missing power-up parts: ${type}`);
      this.powerItems.push({ el, timeEl, barEl });
    }

    this.comboWrapEl.dataset.level = '1';
    this.boostBtn.addEventListener('click', this.onBoostClick);
  }

  private readonly onBoostClick = (e: MouseEvent): void => {
    e.preventDefault();
    this.boostBtn.blur();
    this.actions.boost();
  };

  /** Update the HUD from the current run snapshot (called every frame while playing). */
  update(s: RunSnapshot): void {
    if (this.disposed) return;

    const scoreText = formatScore(s.score);
    if (scoreText !== this.lastScore) {
      this.lastScore = scoreText;
      this.scoreEl.textContent = scoreText;
    }

    const distText = formatDistance(s.distance);
    if (distText !== this.lastDistance) {
      this.lastDistance = distText;
      this.distanceEl.textContent = distText;
    }

    const orbsText = formatScore(s.orbs);
    if (orbsText !== this.lastOrbs) {
      this.lastOrbs = orbsText;
      this.orbsEl.textContent = orbsText;
    }

    // Combo
    const combo = getComboView(s.combo, s.comboProgress);
    if (combo.max !== this.lastComboMax) {
      this.lastComboMax = combo.max;
      this.comboEl.classList.toggle('max', combo.max);
      this.comboWrapEl.classList.toggle('max', combo.max);
    }
    if (combo.label !== this.lastComboLabel) {
      this.lastComboLabel = combo.label;
      this.comboEl.textContent = combo.label;
      this.comboWrapEl.dataset.level = String(combo.level);
      if (combo.level > this.lastComboLevel) this.pulseCombo();
    }
    this.lastComboLevel = combo.level;
    const fraction = Math.round(combo.fraction * 1000) / 1000;
    if (fraction !== this.lastComboFraction) {
      this.lastComboFraction = fraction;
      this.comboBarEl.style.transform = `scaleX(${fraction.toFixed(3)})`;
    }

    // Hearts
    if (s.hearts !== this.lastHearts) {
      this.lastHearts = s.hearts;
      const views = buildHearts(s.hearts, this.heartEls.length);
      for (let i = 0; i < this.heartEls.length; i++) {
        this.heartEls[i].classList.toggle('lost', views[i] ? views[i].lost : true);
      }
    }

    // Power-up timers
    const views = buildPowerUpsView(s.powerups);
    for (let i = 0; i < views.length; i++) {
      const view = views[i];
      const item = this.powerItems[i];
      if (view.active !== this.powerActive[i]) {
        this.powerActive[i] = view.active;
        item.el.classList.toggle('active', view.active);
      }
      if (!view.active) continue;
      if (view.remainingText !== this.powerText[i]) {
        this.powerText[i] = view.remainingText;
        item.timeEl.textContent = view.remainingText;
      }
      const f = Math.round(view.fraction * 200) / 200;
      if (f !== this.powerFrac[i]) {
        this.powerFrac[i] = f;
        item.barEl.style.transform = `scaleX(${f.toFixed(3)})`;
      }
    }

    // Pickup toasts (compare timers with the previous frame, skip the first frame).
    const p = s.powerups;
    const prev = this.prevPower;
    if (this.primed) {
      if (p.magnet > 0 && prev.magnet <= 0) notifyToast(this.root, 'Magnet picked up — orbs pull in!', 'reward');
      if (p.shield > 0 && prev.shield <= 0) notifyToast(this.root, 'Shield picked up', 'reward');
      if (p.boostBank > prev.boostBank + 0.05) notifyToast(this.root, 'Boost pickup — tap Boost to fire!', 'reward');
    }
    prev.magnet = p.magnet;
    prev.shield = p.shield;
    prev.boost = p.boost;
    prev.boostBank = p.boostBank;
    this.primed = true;

    // Boost indicator + button
    const boost = getBoostStatus(p);
    if (boost.label !== this.lastBoostLabel) {
      this.lastBoostLabel = boost.label;
      this.boostEl.textContent = boost.label;
      this.boostEl.classList.toggle('ready', boost.ready);
    }
    if (boost.ready !== this.lastBoostReady) {
      this.lastBoostReady = boost.ready;
      this.boostBtn.classList.toggle('ready', boost.ready);
    }
    if (boost.active !== this.lastBoostActive) {
      this.lastBoostActive = boost.active;
      this.boostBtn.classList.toggle('active', boost.active);
    }
    const aria = boost.ready
      ? `Boost ready, ${boost.charges} charge${boost.charges === 1 ? '' : 's'}`
      : boost.active
        ? 'Boosting'
        : 'Boost';
    if (aria !== this.lastBoostAria) {
      this.lastBoostAria = aria;
      this.boostBtn.setAttribute('aria-label', aria);
    }

    // Active mission line
    if (s.combo > this.maxCombo) this.maxCombo = s.combo;
    const missionKey = `${s.orbs}|${Math.floor(s.distance)}|${s.score}|${this.maxCombo}`;
    if (missionKey !== this.missionKey) {
      this.missionKey = missionKey;
      const save = this.actions.getSave ? this.actions.getSave() : null;
      this.renderMission(buildMissionLine(save, s, this.maxCombo));
    }
  }

  /** Show / hide the HUD (hidden HUD is also hidden from screen readers and tab order). */
  setVisible(visible: boolean): void {
    if (this.disposed) return;
    this.visible = visible;
    this.el.classList.toggle('visible', visible);
    this.el.setAttribute('aria-hidden', visible ? 'false' : 'true');
    this.el.toggleAttribute('inert', !visible);
    this.boostBtn.tabIndex = visible ? 0 : -1;
    if (visible) {
      this.maxCombo = 1;
      this.missionKey = '';
      this.primed = false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.pulseTimer) window.clearTimeout(this.pulseTimer);
    if (this.pulseRaf) cancelAnimationFrame(this.pulseRaf);
    this.boostBtn.removeEventListener('click', this.onBoostClick);
    this.el.remove();
  }

  private renderMission(line: MissionLine | null): void {
    const show = line !== null;
    if (show !== this.lastMissionShow) {
      this.lastMissionShow = show;
      this.missionEl.classList.toggle('show', show);
    }
    if (!line) {
      if (this.lastMissionTitle !== '') {
        this.lastMissionTitle = '';
        this.missionTitleEl.textContent = '';
      }
      if (this.lastMissionProgress !== '') {
        this.lastMissionProgress = '';
        this.missionProgressEl.textContent = '';
      }
      return;
    }
    const title = line.title;
    if (title !== this.lastMissionTitle) {
      this.lastMissionTitle = title;
      this.missionTitleEl.textContent = title;
      this.missionEl.title = `${line.description} (+${line.rewardOrbs} orbs)`;
    }
    if (line.label !== this.lastMissionProgress) {
      this.lastMissionProgress = line.label;
      this.missionProgressEl.textContent = line.label;
    }
    this.missionEl.classList.toggle('done', line.completed);
  }

  private pulseCombo(): void {
    if (this.pulseTimer) window.clearTimeout(this.pulseTimer);
    if (this.pulseRaf) cancelAnimationFrame(this.pulseRaf);
    this.comboWrapEl.classList.remove('pulse');
    this.pulseRaf = requestAnimationFrame(() => {
      this.pulseRaf = 0;
      if (this.disposed || !this.visible) return;
      this.comboWrapEl.classList.add('pulse');
      this.pulseTimer = window.setTimeout(() => {
        this.pulseTimer = 0;
        this.comboWrapEl.classList.remove('pulse');
      }, 420);
    });
  }

  private query(name: string, selector?: string): HTMLElement {
    const target = selector ?? `[data-hud="${name}"]`;
    const el = this.el.querySelector<HTMLElement>(target);
    if (!el) throw new Error(`[hud] missing element: ${name}`);
    return el;
  }
}
