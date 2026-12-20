/**
 * Hud: in-run heads-up display (score, combo, hearts, orbs, distance,
 * power-up timers, boost indicator, mobile boost button).
 *
 * OWNER: t07.
 * Baseline stub by lead: simple DOM updated from `RunSnapshot`.
 * t07 styles and animates it. Keep the public API stable:
 * `new Hud(root, actions)`, `update(snapshot)`, `setVisible(bool)`, `dispose()`.
 */
import { PLAYER } from '../config';
import type { RunSnapshot, UIActions } from '../types';

export class Hud {
  private readonly el: HTMLDivElement;
  private readonly scoreEl: HTMLElement;
  private readonly distanceEl: HTMLElement;
  private readonly orbsEl: HTMLElement;
  private readonly comboEl: HTMLElement;
  private readonly comboBarEl: HTMLElement;
  private readonly heartsEl: HTMLElement;
  private readonly powerEl: HTMLElement;
  private readonly boostEl: HTMLElement;
  private readonly boostBtn: HTMLButtonElement;
  private readonly heartEls: HTMLElement[] = [];

  constructor(
    root: HTMLElement,
    actions: Pick<UIActions, 'boost'>,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML = `
      <div class="hud-tl">
        <div class="hud-score" data-hud="score">0</div>
        <div class="hud-distance" data-hud="distance">0 m</div>
      </div>
      <div class="hud-tr">
        <div class="hud-orbs"><span class="hud-orb-dot"></span><span data-hud="orbs">0</span></div>
        <div class="hud-hearts" data-hud="hearts"></div>
      </div>
      <div class="hud-combo" data-hud="combo-wrap">
        <span class="hud-combo-label" data-hud="combo">x1</span>
        <span class="hud-combo-track"><span class="hud-combo-fill" data-hud="combo-fill"></span></span>
      </div>
      <div class="hud-powerups" data-hud="powerups"></div>
      <div class="hud-boost" data-hud="boost"></div>
      <button type="button" class="hud-boost-btn" data-hud="boost-btn" aria-label="Boost">Boost</button>
    `;
    root.appendChild(this.el);

    this.scoreEl = this.query('score');
    this.distanceEl = this.query('distance');
    this.orbsEl = this.query('orbs');
    this.comboEl = this.query('combo');
    this.comboBarEl = this.query('combo-fill');
    this.heartsEl = this.query('hearts');
    this.powerEl = this.query('powerups');
    this.boostEl = this.query('boost');
    this.boostBtn = this.query('boost-btn') as HTMLButtonElement;

    for (let i = 0; i < PLAYER.hearts; i++) {
      const heart = document.createElement('span');
      heart.className = 'hud-heart';
      heart.textContent = '♥';
      this.heartsEl.appendChild(heart);
      this.heartEls.push(heart);
    }

    this.boostBtn.addEventListener('click', (e) => {
      e.preventDefault();
      this.boostBtn.blur();
      actions.boost();
    });
  }

  /** Update the HUD from the current run snapshot (called every frame while playing). */
  update(s: RunSnapshot): void {
    this.scoreEl.textContent = String(s.score);
    this.distanceEl.textContent = `${Math.floor(s.distance)} m`;
    this.orbsEl.textContent = String(s.orbs);
    this.comboEl.textContent = `x${s.combo}`;
    this.comboEl.classList.toggle('max', s.combo >= 5);
    this.comboBarEl.style.transform = `scaleX(${Math.max(0, Math.min(1, s.comboProgress)).toFixed(3)})`;

    for (let i = 0; i < this.heartEls.length; i++) {
      this.heartEls[i].classList.toggle('lost', i >= s.hearts);
    }

    const p = s.powerups;
    const parts: string[] = [];
    if (p.magnet > 0) parts.push(`<span class="hud-pw magnet">Magnet ${p.magnet.toFixed(1)}s</span>`);
    if (p.shield > 0) parts.push(`<span class="hud-pw shield">Shield ${p.shield.toFixed(1)}s</span>`);
    if (p.boost > 0) parts.push(`<span class="hud-pw boost">Boost ${p.boost.toFixed(1)}s</span>`);
    const html = parts.join('');
    if (this.powerEl.dataset.html !== html) {
      this.powerEl.innerHTML = html;
      this.powerEl.dataset.html = html;
    }

    const boostText = p.boost > 0 ? '' : p.boostBank > 0 ? `Boost ready ×${Math.floor(p.boostBank / 3.5) || 1}` : '';
    if (this.boostEl.textContent !== boostText) this.boostEl.textContent = boostText;
    this.boostBtn.classList.toggle('ready', p.boostBank > 0 && p.boost <= 0);
  }

  /** Show / hide the HUD. */
  setVisible(visible: boolean): void {
    this.el.classList.toggle('visible', visible);
    this.el.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  dispose(): void {
    this.el.remove();
  }

  private query(name: string): HTMLElement {
    const el = this.el.querySelector<HTMLElement>(`[data-hud="${name}"]`);
    if (!el) throw new Error(`[hud] missing element: ${name}`);
    return el;
  }
}
