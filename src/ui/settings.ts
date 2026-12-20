/**
 * SettingsPanel: quality (Auto/Low/Medium/High), sound, music, tilt controls.
 *
 * OWNER: t07.
 * Baseline stub by lead: functional controls calling `actions.updateSettings`.
 * Keep the public API stable: `new SettingsPanel(container, actions)`, `refresh()`, `dispose()`.
 */
import type { QualitySetting, Settings, UIActions } from '../types';

const QUALITY_OPTIONS: { value: QualitySetting; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

export class SettingsPanel {
  private readonly el: HTMLDivElement;
  private readonly qualitySelect: HTMLSelectElement;
  private readonly soundInput: HTMLInputElement;
  private readonly musicInput: HTMLInputElement;
  private readonly tiltInput: HTMLInputElement;

  constructor(
    container: HTMLElement,
    private readonly actions: UIActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'settings-panel';
    this.el.innerHTML = `
      <label class="field">
        <span>Quality</span>
        <select data-setting="quality">
          ${QUALITY_OPTIONS.map((o) => `<option value="${o.value}">${o.label}</option>`).join('')}
        </select>
      </label>
      <label class="field field-toggle">
        <span>Sound effects</span>
        <input type="checkbox" data-setting="sound" />
      </label>
      <label class="field field-toggle">
        <span>Music</span>
        <input type="checkbox" data-setting="music" />
      </label>
      <label class="field field-toggle">
        <span>Tilt controls (gyro)</span>
        <input type="checkbox" data-setting="tilt" />
      </label>
      <p class="hint">Tilt controls need a device with a motion sensor. On iPhone, motion access is requested when you turn this on.</p>
    `;
    container.appendChild(this.el);

    this.qualitySelect = this.el.querySelector('select[data-setting="quality"]') as HTMLSelectElement;
    this.soundInput = this.el.querySelector('input[data-setting="sound"]') as HTMLInputElement;
    this.musicInput = this.el.querySelector('input[data-setting="music"]') as HTMLInputElement;
    this.tiltInput = this.el.querySelector('input[data-setting="tilt"]') as HTMLInputElement;

    this.qualitySelect.addEventListener('change', () => {
      this.actions.updateSettings({ quality: this.qualitySelect.value as QualitySetting });
    });
    this.soundInput.addEventListener('change', () => {
      this.actions.updateSettings({ sound: this.soundInput.checked });
    });
    this.musicInput.addEventListener('change', () => {
      this.actions.updateSettings({ music: this.musicInput.checked });
    });
    this.tiltInput.addEventListener('change', () => {
      this.actions.updateSettings({ tilt: this.tiltInput.checked });
    });

    this.refresh();
  }

  /** Re-read settings from the save. */
  refresh(): void {
    const settings: Settings = this.actions.getSave().settings;
    this.qualitySelect.value = settings.quality;
    this.soundInput.checked = settings.sound;
    this.musicInput.checked = settings.music;
    this.tiltInput.checked = settings.tilt;
  }

  dispose(): void {
    this.el.remove();
  }
}
