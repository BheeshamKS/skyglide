/**
 * SettingsPanel: quality (Auto/Low/Medium/High), sound, music, tilt controls
 * and reset progress with a confirm step.
 *
 * OWNER: t07.
 * Public API: `new SettingsPanel(container, actions)`, `refresh()`, `dispose()`.
 * Settings are read through `actions.getSave()` and written only through
 * `actions.updateSettings(patch)`. Reset clears the save module and reloads.
 */
import { clearSave } from '../systems/save';
import type { QualitySetting, Settings, UIActions } from '../types';

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

export interface QualityOption {
  value: QualitySetting;
  label: string;
  description: string;
}

export const QUALITY_OPTIONS: readonly QualityOption[] = [
  { value: 'auto', label: 'Auto', description: 'Picks the best quality for this device and adapts live.' },
  { value: 'low', label: 'Low', description: 'Fastest. Less detail, no bloom, fewer particles.' },
  { value: 'medium', label: 'Medium', description: 'Balanced detail, bloom and particles.' },
  { value: 'high', label: 'High', description: 'Full detail, bloom and rich particles.' },
];

const QUALITY_VALUES: readonly QualitySetting[] = ['auto', 'low', 'medium', 'high'];

export type ToggleKey = 'sound' | 'music' | 'tilt';

/** True when `value` is a valid quality setting. */
export function isValidQuality(value: unknown): value is QualitySetting {
  return typeof value === 'string' && (QUALITY_VALUES as readonly string[]).includes(value);
}

/** New settings object with one boolean toggle flipped. Does not mutate the input. */
export function toggleSetting(settings: Settings, key: ToggleKey): Settings {
  const next: Settings = { ...settings };
  next[key] = !settings[key];
  return next;
}

/** New settings object with the quality changed (invalid values are ignored). */
export function setQualitySetting(settings: Settings, quality: QualitySetting): Settings {
  if (!isValidQuality(quality)) return { ...settings };
  return { ...settings, quality };
}

/** Label for the reset-progress button in its idle / confirm state. */
export function resetConfirmLabel(confirming: boolean): string {
  return confirming ? 'Tap again to confirm' : 'Reset progress';
}

export interface SettingsView {
  quality: QualitySetting;
  sound: boolean;
  music: boolean;
  tilt: boolean;
  qualityOptions: readonly QualityOption[];
  qualityDescription: string;
}

/** Pure view model for the settings panel. */
export function buildSettingsView(settings: Settings | null | undefined): SettingsView {
  const quality: QualitySetting = settings && isValidQuality(settings.quality) ? settings.quality : 'auto';
  const sound = settings ? Boolean(settings.sound) : true;
  const music = settings ? Boolean(settings.music) : true;
  const tilt = settings ? Boolean(settings.tilt) : false;
  const option = QUALITY_OPTIONS.find((o) => o.value === quality) ?? QUALITY_OPTIONS[0];
  return {
    quality,
    sound,
    music,
    tilt,
    qualityOptions: QUALITY_OPTIONS,
    qualityDescription: option.description,
  };
}

const TILT_HINT =
  'Tilt steering uses your device motion sensor. On iPhone, iOS asks for motion access when you turn it on.';

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export class SettingsPanel {
  private readonly el: HTMLDivElement;
  private readonly qualityButtons: HTMLButtonElement[] = [];
  private readonly qualityHintEl: HTMLElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly musicBtn: HTMLButtonElement;
  private readonly tiltBtn: HTMLButtonElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly resetNoteEl: HTMLElement;
  private readonly tiltHintEl: HTMLElement;
  private confirmingReset = false;
  private confirmTimer = 0;
  private disposed = false;

  constructor(
    container: HTMLElement,
    private readonly actions: UIActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'settings-panel';
    this.el.innerHTML = `
      <section class="settings-group" aria-label="Graphics quality">
        <div class="settings-group-head">
          <span class="settings-name">Graphics quality</span>
          <span class="settings-desc" data-setting="quality-hint"></span>
        </div>
        <div class="quality-options" role="radiogroup" aria-label="Quality"></div>
      </section>

      <button type="button" class="settings-row" role="switch" aria-checked="false" data-setting="sound-row">
        <span class="settings-row-text">
          <span class="settings-name">Sound effects</span>
          <span class="settings-desc">Chimes, hits and power-ups</span>
        </span>
        <span class="switch" aria-hidden="true"><span class="switch-knob"></span></span>
      </button>

      <button type="button" class="settings-row" role="switch" aria-checked="false" data-setting="music-row">
        <span class="settings-row-text">
          <span class="settings-name">Music</span>
          <span class="settings-desc">Soft ambient sky pad</span>
        </span>
        <span class="switch" aria-hidden="true"><span class="switch-knob"></span></span>
      </button>

      <button type="button" class="settings-row" role="switch" aria-checked="false" data-setting="tilt-row">
        <span class="settings-row-text">
          <span class="settings-name">Tilt controls</span>
          <span class="settings-desc">Steer by tilting your phone</span>
        </span>
        <span class="switch" aria-hidden="true"><span class="switch-knob"></span></span>
      </button>
      <p class="hint settings-tilt-hint" data-setting="tilt-hint">${TILT_HINT}</p>

      <section class="settings-group reset-group" aria-label="Reset progress">
        <span class="settings-row-text">
          <span class="settings-name">Reset progress</span>
          <span class="settings-desc">Erase orbs, best scores, unlocks and settings on this device.</span>
        </span>
        <button type="button" class="btn danger small" data-setting="reset">${resetConfirmLabel(false)}</button>
        <p class="hint reset-note" data-setting="reset-note" role="status"></p>
      </section>
    `;
    container.appendChild(this.el);

    const qualityHost = this.query('.quality-options');
    for (const option of QUALITY_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quality-option';
      btn.dataset.quality = option.value;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.textContent = option.label;
      btn.addEventListener('click', () => this.chooseQuality(option.value));
      qualityHost.appendChild(btn);
      this.qualityButtons.push(btn);
    }

    this.qualityHintEl = this.query('[data-setting="quality-hint"]');
    this.soundBtn = this.query('[data-setting="sound-row"]') as HTMLButtonElement;
    this.musicBtn = this.query('[data-setting="music-row"]') as HTMLButtonElement;
    this.tiltBtn = this.query('[data-setting="tilt-row"]') as HTMLButtonElement;
    this.tiltHintEl = this.query('[data-setting="tilt-hint"]');
    this.resetBtn = this.query('[data-setting="reset"]') as HTMLButtonElement;
    this.resetNoteEl = this.query('[data-setting="reset-note"]');

    this.soundBtn.addEventListener('click', () => this.toggle('sound'));
    this.musicBtn.addEventListener('click', () => this.toggle('music'));
    this.tiltBtn.addEventListener('click', () => this.toggleTilt());
    this.resetBtn.addEventListener('click', this.onResetClick);

    this.refresh();
  }

  /** Re-read settings from the save. */
  refresh(): void {
    if (this.disposed) return;
    const view = buildSettingsView(this.actions.getSave().settings);
    for (const btn of this.qualityButtons) {
      const active = btn.dataset.quality === view.quality;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    }
    this.qualityHintEl.textContent = view.qualityDescription;
    this.soundBtn.setAttribute('aria-checked', view.sound ? 'true' : 'false');
    this.musicBtn.setAttribute('aria-checked', view.music ? 'true' : 'false');
    this.tiltBtn.setAttribute('aria-checked', view.tilt ? 'true' : 'false');
    this.tiltHintEl.textContent = TILT_HINT;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.confirmTimer) window.clearTimeout(this.confirmTimer);
    this.resetBtn.removeEventListener('click', this.onResetClick);
    this.el.remove();
  }

  private chooseQuality(quality: QualitySetting): void {
    if (this.disposed) return;
    const current = this.actions.getSave().settings;
    if (current.quality === quality) return;
    this.actions.updateSettings(setQualitySetting(current, quality));
    this.refresh();
  }

  private toggle(key: 'sound' | 'music'): void {
    if (this.disposed) return;
    const current = this.actions.getSave().settings;
    const next = toggleSetting(current, key);
    this.actions.updateSettings({ [key]: next[key] });
    this.refresh();
  }

  private toggleTilt(): void {
    if (this.disposed) return;
    const current = this.actions.getSave().settings;
    const next = toggleSetting(current, 'tilt');
    // Game.updateSettings -> InputSystem.setTiltEnabled(true) requests iOS motion
    // permission from this user gesture, so the prompt is allowed by Safari.
    this.actions.updateSettings({ tilt: next.tilt });
    this.refresh();
    if (next.tilt) {
      this.tiltHintEl.textContent = 'Allow motion access when your browser asks, then tilt your phone to steer.';
    }
  }

  private readonly onResetClick = (): void => {
    if (this.disposed) return;
    if (!this.confirmingReset) {
      this.confirmingReset = true;
      this.resetBtn.textContent = resetConfirmLabel(true);
      this.resetBtn.classList.add('confirm');
      this.resetNoteEl.textContent = 'This cannot be undone. Tap again within 5 seconds to erase all progress.';
      if (this.confirmTimer) window.clearTimeout(this.confirmTimer);
      this.confirmTimer = window.setTimeout(() => {
        this.confirmTimer = 0;
        this.cancelReset();
      }, 5000);
      return;
    }
    this.cancelReset();
    clearSave();
    this.resetNoteEl.textContent = 'Progress reset. Reloading…';
    if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
      window.location.reload();
    }
  };

  private cancelReset(): void {
    this.confirmingReset = false;
    if (this.confirmTimer) {
      window.clearTimeout(this.confirmTimer);
      this.confirmTimer = 0;
    }
    this.resetBtn.textContent = resetConfirmLabel(false);
    this.resetBtn.classList.remove('confirm');
    this.resetNoteEl.textContent = '';
  }

  private query(selector: string): HTMLElement {
    const el = this.el.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`[settings] missing element: ${selector}`);
    return el;
  }
}
