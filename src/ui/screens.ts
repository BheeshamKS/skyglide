/**
 * ScreenManager: start, pause and game-over screens, plus the shop and
 * settings sub-screens. Owns screen transitions and fills game-over data.
 *
 * OWNER: t07.
 * Baseline stub by lead: functional glass panels with working buttons.
 * t07 restyles and animates everything. Keep the public API stable:
 * `new ScreenManager(root, actions)`, `showScreen(name, result?)`, `refresh()`, `dispose()`.
 */
import { GAME } from '../config';
import type { DailyClaimResult, RunResult, ScreenName, UIActions } from '../types';
import { SettingsPanel } from './settings';
import { ShopPanel } from './shop';

type SubScreen = 'none' | 'shop' | 'settings';

export class ScreenManager {
  private readonly el: HTMLDivElement;
  private readonly startEl: HTMLElement;
  private readonly pauseEl: HTMLElement;
  private readonly gameoverEl: HTMLElement;
  private readonly shopWrapEl: HTMLElement;
  private readonly settingsWrapEl: HTMLElement;
  private readonly shop: ShopPanel;
  private readonly settingsPanel: SettingsPanel;

  private current: ScreenName = 'none';
  private sub: SubScreen = 'none';

  constructor(
    root: HTMLElement,
    private readonly actions: UIActions,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'screens';
    this.el.dataset.screen = 'none';
    this.el.innerHTML = `
      <section class="screen screen-start" aria-label="Start">
        <div class="panel glass start-main">
          <div class="kicker">ENDLESS SKY FLYER</div>
          <h1 class="title">${GAME.title}</h1>
          <p class="tagline">Glide through the golden hour. Collect orbs. Chase the horizon.</p>
          <div class="start-stats">
            <span class="stat-pill"><span class="hud-orb-dot"></span><span data-start="orbs">0</span> orbs</span>
            <span class="stat-pill">Best <span data-start="best">0</span></span>
            <span class="stat-pill" data-start="daily">Daily streak 0</span>
          </div>
          <div class="row">
            <button type="button" class="btn primary big" data-nav="play">Play</button>
          </div>
          <div class="row">
            <button type="button" class="btn" data-nav="shop">Shop</button>
            <button type="button" class="btn" data-nav="settings">Settings</button>
          </div>
          <p class="hint">Steer with mouse, WASD or arrow keys. Space boosts. P or Esc pauses.</p>
        </div>
      </section>

      <section class="screen screen-pause" aria-label="Paused">
        <div class="panel glass">
          <h2 class="heading">Paused</h2>
          <div class="row column">
            <button type="button" class="btn primary" data-nav="resume">Resume</button>
            <button type="button" class="btn" data-nav="restart">Restart run</button>
            <button type="button" class="btn" data-nav="quit">Quit to menu</button>
          </div>
        </div>
      </section>

      <section class="screen screen-gameover" aria-label="Game over">
        <div class="panel glass">
          <div class="kicker" data-go="badge">RUN COMPLETE</div>
          <h2 class="heading">Game Over</h2>
          <div class="go-score" data-go="score">0</div>
          <div class="go-sub">Best <span data-go="best">0</span></div>
          <div class="go-grid">
            <div><span class="go-label">Distance</span><span data-go="distance">0 m</span></div>
            <div><span class="go-label">Time</span><span data-go="time">0:00</span></div>
            <div><span class="go-label">Orbs earned</span><span data-go="orbs">+0</span></div>
            <div><span class="go-label">Best combo</span><span data-go="combo">x1</span></div>
          </div>
          <div class="go-missions" data-go="missions"></div>
          <div class="go-achievements" data-go="achievements"></div>
          <div class="go-highscores" data-go="highscores"></div>
          <div class="row">
            <button type="button" class="btn primary big" data-nav="restart">Play again</button>
            <button type="button" class="btn" data-nav="quit">Menu</button>
          </div>
        </div>
      </section>

      <section class="screen screen-shop" aria-label="Shop">
        <div class="panel glass sub-panel">
          <div class="sub-head">
            <button type="button" class="btn small" data-nav="back">Back</button>
            <h2 class="heading">Shop</h2>
          </div>
          <div class="shop-host"></div>
        </div>
      </section>

      <section class="screen screen-settings" aria-label="Settings">
        <div class="panel glass sub-panel">
          <div class="sub-head">
            <button type="button" class="btn small" data-nav="back">Back</button>
            <h2 class="heading">Settings</h2>
          </div>
          <div class="settings-host"></div>
        </div>
      </section>
    `;
    root.appendChild(this.el);

    this.startEl = this.query('.screen-start');
    this.pauseEl = this.query('.screen-pause');
    this.gameoverEl = this.query('.screen-gameover');
    this.shopWrapEl = this.query('.screen-shop');
    this.settingsWrapEl = this.query('.screen-settings');

    this.shop = new ShopPanel(this.query('.shop-host'), actions);
    this.settingsPanel = new SettingsPanel(this.query('.settings-host'), actions);

    this.el.addEventListener('click', this.onClick);
    this.sync();
  }

  /** Show a top-level screen. `result` is required for 'gameover'. */
  showScreen(name: ScreenName, result?: RunResult): void {
    if (this.sub !== 'none') {
      this.shop.close();
      this.sub = 'none';
    }
    this.current = name;
    if (result) this.renderResult(result);
    if (name === 'start') this.refresh();
    this.sync();
  }

  /** Re-read save data (orbs, best score, daily streak, settings, shop). */
  refresh(): void {
    const save = this.actions.getSave();
    this.text('[data-start="orbs"]', String(save.orbs));
    this.text('[data-start="best"]', String(save.bestScore));
    this.text('[data-start="daily"]', `Daily streak ${save.daily.streak}`);
    this.settingsPanel.refresh();
    if (this.shop.isOpen) this.shop.refresh();
  }

  /** Convenience for the daily toast: refresh the start screen text. */
  refreshDaily(_claim: DailyClaimResult | null): void {
    this.refresh();
  }

  dispose(): void {
    this.el.removeEventListener('click', this.onClick);
    this.shop.dispose();
    this.settingsPanel.dispose();
    this.el.remove();
  }

  private sync(): void {
    const view = this.sub !== 'none' ? this.sub : this.current;
    this.el.dataset.screen = view;
    this.el.classList.toggle('sub-open', this.sub !== 'none');
    this.startEl.classList.toggle('active', view === 'start');
    this.pauseEl.classList.toggle('active', view === 'pause');
    this.gameoverEl.classList.toggle('active', view === 'gameover');
    this.shopWrapEl.classList.toggle('active', view === 'shop');
    this.settingsWrapEl.classList.toggle('active', view === 'settings');
  }

  private renderResult(result: RunResult): void {
    this.text('[data-go="score"]', String(result.score));
    this.text('[data-go="best"]', String(result.bestScore));
    this.text('[data-go="badge"]', result.isNewBest ? 'NEW BEST!' : 'RUN COMPLETE');
    this.text('[data-go="distance"]', `${Math.floor(result.distance)} m`);
    const secs = Math.floor(result.time);
    this.text('[data-go="time"]', `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
    this.text('[data-go="orbs"]', `+${result.orbsEarned}`);
    this.text('[data-go="combo"]', `x${result.bestCombo}`);

    const missionsEl = this.query('[data-go="missions"]');
    if (result.missions.length === 0) {
      missionsEl.innerHTML = '';
    } else {
      missionsEl.innerHTML =
        `<div class="go-section-title">Missions</div>` +
        result.missions
          .map(
            (m) =>
              `<div class="go-mission ${m.completed ? 'done' : ''}"><span>${m.title}</span><span>${Math.floor(m.progress)}/${m.target}${m.completed ? ' ✓' : ''}</span></div>`,
          )
          .join('');
    }

    const achEl = this.query('[data-go="achievements"]');
    achEl.innerHTML =
      result.newAchievements.length === 0
        ? ''
        : `<div class="go-section-title">Achievements unlocked</div>` +
          result.newAchievements.map((a) => `<div class="go-achievement">★ ${a.title}</div>`).join('');

    const scores = this.actions.getSave().highScores;
    const scoresEl = this.query('[data-go="highscores"]');
    scoresEl.innerHTML =
      `<div class="go-section-title">High scores</div>` +
      scores
        .slice(0, 5)
        .map((s, i) => `<div class="go-highscore"><span>#${i + 1}</span><span>${s.score}</span><span>${Math.floor(s.distance)} m</span></div>`)
        .join('');
  }

  private onClick = (e: MouseEvent): void => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]');
    if (!target) return;
    const nav = target.dataset.nav;
    switch (nav) {
      case 'play':
        this.actions.play();
        break;
      case 'shop':
        this.sub = 'shop';
        this.shop.open();
        this.sync();
        break;
      case 'settings':
        this.sub = 'settings';
        this.settingsPanel.refresh();
        this.sync();
        break;
      case 'back':
        this.sub = 'none';
        this.shop.close();
        this.refresh();
        this.sync();
        break;
      case 'resume':
        this.actions.resume();
        break;
      case 'restart':
        this.actions.restart();
        break;
      case 'quit':
        this.actions.quitToMenu();
        break;
    }
  };

  private query(selector: string): HTMLElement {
    const el = this.el.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`[screens] missing element: ${selector}`);
    return el;
  }

  private text(selector: string, value: string): void {
    const el = this.el.querySelector<HTMLElement>(selector);
    if (el) el.textContent = value;
  }
}
