/**
 * ScreenManager: start, pause and game-over screens, plus the shop, missions
 * and settings sub-screens. Owns screen transitions and fills game-over data.
 *
 * OWNER: t07.
 * Public API: `new ScreenManager(root, actions)`, `showScreen(name, result?)`,
 * `refresh()`, `refreshDaily(claim)`, `dispose()`. Pure helpers are exported
 * for unit tests.
 */
import { DAILY_REWARDS, GAME, UI, getMission } from '../config';
import { isNextDay, localDateKey } from '../systems/save';
import type {
  DailyClaimResult,
  DailyState,
  HighScoreEntry,
  MissionSession,
  RunResult,
  RunSnapshot,
  ScreenName,
  UIActions,
} from '../types';
import { formatDistance, formatScore, getComboView } from './hud';
import { SettingsPanel } from './settings';
import { ShopPanel } from './shop';
import { notifyToast } from './toast';

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Format seconds as "m:ss" (minutes are not capped). */
export function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Top high scores: score desc, then distance desc, then newest first. Never mutates input. */
export function topScores(entries: readonly HighScoreEntry[] | null | undefined, limit = 5): HighScoreEntry[] {
  if (!Array.isArray(entries)) return [];
  const max = Math.max(0, Math.floor(Number.isFinite(limit) ? limit : 5));
  const clean: HighScoreEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const score = Number.isFinite(entry.score) ? Math.max(0, Math.floor(entry.score)) : 0;
    const distance = Number.isFinite(entry.distance) ? Math.max(0, entry.distance) : 0;
    if (score <= 0 && distance <= 0) continue;
    clean.push({ score, distance, date: typeof entry.date === 'string' ? entry.date : '' });
  }
  clean.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.distance !== a.distance) return b.distance - a.distance;
    if (a.date === b.date) return 0;
    return a.date < b.date ? 1 : -1;
  });
  return clean.slice(0, max);
}

/** Eased count-up value (0..target) for the elapsed time. */
export function countUpAt(target: number, elapsedMs: number, durationMs: number): number {
  const safeTarget = Number.isFinite(target) ? Math.max(0, Math.floor(target)) : 0;
  if (!(durationMs > 0)) return safeTarget;
  if (!(elapsedMs > 0)) return 0;
  const t = Math.min(1, elapsedMs / durationMs);
  const eased = 1 - Math.pow(1 - t, 3);
  return Math.round(safeTarget * eased);
}

export interface DailyBadgeView {
  available: boolean;
  claimed: boolean;
  day: number;
  streak: number;
  orbs: number;
  title: string;
  detail: string;
}

function dailyOrbs(day: number): number {
  const found = DAILY_REWARDS.find((r) => r.day === day);
  return found ? found.orbs : DAILY_REWARDS[0]?.orbs ?? 0;
}

/** Start-screen daily reward badge with its claim state. */
export function dailyBadgeView(daily: DailyState | null | undefined, today: Date = new Date()): DailyBadgeView {
  const todayKey = localDateKey(today);
  const last = daily && typeof daily.lastClaimDate === 'string' ? daily.lastClaimDate : null;
  const streak = daily && Number.isFinite(daily.streak) ? Math.max(0, Math.floor(daily.streak)) : 0;
  const cycle = Math.max(1, DAILY_REWARDS.length);
  if (last === todayKey) {
    const safeStreak = Math.max(1, streak);
    const day = ((safeStreak - 1) % cycle) + 1;
    const orbs = dailyOrbs(day);
    return {
      available: false,
      claimed: true,
      day,
      streak: safeStreak,
      orbs,
      title: 'Daily reward',
      detail: `Day ${day} claimed · +${orbs} orbs`,
    };
  }
  const continues = last !== null && isNextDay(last, todayKey);
  const nextStreak = continues ? Math.max(1, streak) + 1 : 1;
  const day = ((nextStreak - 1) % cycle) + 1;
  const orbs = dailyOrbs(day);
  return {
    available: true,
    claimed: false,
    day,
    streak: nextStreak,
    orbs,
    title: `Daily reward · Day ${day}`,
    detail: `+${orbs} orbs ready`,
  };
}

export interface MissionListItem {
  id: string;
  title: string;
  description: string;
  target: number;
  rewardOrbs: number;
  completed: boolean;
}

/** Session missions in display order with their completed state. */
export function buildMissionList(session: MissionSession | null | undefined): MissionListItem[] {
  if (!session || !Array.isArray(session.ids)) return [];
  const done = Array.isArray(session.completed) ? session.completed : [];
  const items: MissionListItem[] = [];
  for (const id of session.ids) {
    const def = getMission(id);
    if (!def) continue;
    items.push({
      id: def.id,
      title: def.title,
      description: def.description,
      target: def.target,
      rewardOrbs: def.rewardOrbs,
      completed: done.includes(id),
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Screen state machine
// ---------------------------------------------------------------------------

export type SubScreen = 'none' | 'shop' | 'settings' | 'missions';

export interface ScreenState {
  screen: ScreenName;
  sub: SubScreen;
}

export const INITIAL_SCREEN_STATE: ScreenState = { screen: 'none', sub: 'none' };

export type ScreenAction =
  | { type: 'show'; screen: ScreenName }
  | { type: 'openSub'; sub: Exclude<SubScreen, 'none'> }
  | { type: 'back' };

/** Pure screen + sub-screen reducer. */
export function screenReducer(state: ScreenState, action: ScreenAction): ScreenState {
  switch (action.type) {
    case 'show':
      if (state.screen === action.screen && state.sub === 'none') return state;
      return { screen: action.screen, sub: 'none' };
    case 'openSub':
      if (state.screen === 'none') return state;
      if (state.sub === action.sub) return state;
      return { screen: state.screen, sub: action.sub };
    case 'back':
      if (state.sub === 'none') return state;
      return { screen: state.screen, sub: 'none' };
    default:
      return state;
  }
}

function isRunSnapshot(value: RunResult | RunSnapshot): value is RunSnapshot {
  return typeof value === 'object' && value !== null && 'powerups' in value && 'hearts' in value;
}

function isRunResult(value: RunResult | RunSnapshot): value is RunResult {
  return typeof value === 'object' && value !== null && 'isNewBest' in value && 'orbsEarned' in value;
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

type SectionName = 'start' | 'pause' | 'gameover' | 'shop' | 'settings' | 'missions';

// ---------------------------------------------------------------------------
// ScreenManager
// ---------------------------------------------------------------------------

export class ScreenManager {
  private readonly root: HTMLElement;
  private readonly el: HTMLDivElement;
  private readonly sections: Record<SectionName, HTMLElement>;
  private readonly shop: ShopPanel;
  private readonly settingsPanel: SettingsPanel;
  private readonly textCache = new Map<HTMLElement, string>();

  private state: ScreenState = INITIAL_SCREEN_STATE;
  private countUpRaf = 0;
  private disposed = false;

  constructor(
    root: HTMLElement,
    private readonly actions: UIActions,
  ) {
    this.root = root;
    this.el = document.createElement('div');
    this.el.className = 'screens';
    this.el.dataset.screen = 'none';
    this.el.innerHTML = `
      <section class="screen screen-start" aria-label="Start" aria-hidden="true">
        <div class="panel glass start-panel">
          <div class="start-crest" aria-hidden="true">
            <svg viewBox="0 0 64 64" width="52" height="52">
              <defs>
                <linearGradient id="crest-bg" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stop-color="#fff0c0" />
                  <stop offset="0.5" stop-color="#ffb48a" />
                  <stop offset="1" stop-color="#b07ae0" />
                </linearGradient>
              </defs>
              <path d="M32 5 L55 39 L37 33 L32 59 L27 33 L9 39 Z" fill="url(#crest-bg)" />
              <path d="M32 5 L37 33 L55 39 Z" fill="#ffffff" fill-opacity="0.32" />
            </svg>
          </div>
          <div class="kicker">ENDLESS SKY FLYER</div>
          <h1 class="title">${esc(GAME.title)}</h1>
          <p class="tagline">Glide through the golden hour. Collect orbs. Chase the horizon.</p>

          <div class="start-stats">
            <span class="stat-pill orbs-pill"><span class="orb-dot" aria-hidden="true"></span><strong data-start="orbs">0</strong><span class="stat-unit">orbs</span></span>
            <span class="stat-pill">Best <strong data-start="best">0</strong></span>
          </div>

          <div class="daily-badge" data-start="daily" role="status">
            <span class="daily-mark" aria-hidden="true">✦</span>
            <span class="daily-text">
              <span class="daily-title" data-start="daily-title">Daily reward</span>
              <span class="daily-sub" data-start="daily-sub">+20 orbs ready</span>
            </span>
          </div>

          <button type="button" class="btn primary big play-btn" data-nav="play">Play</button>
          <div class="start-menu">
            <button type="button" class="btn" data-nav="shop">Shop</button>
            <button type="button" class="btn" data-nav="missions">Missions</button>
            <button type="button" class="btn" data-nav="settings">Settings</button>
          </div>

          <p class="hint hint-desktop">Enter to start · WASD or arrows to steer · Space boosts · Esc pauses</p>
          <p class="hint hint-touch tap-hint">Tap to start · Drag to steer · Tap Boost</p>
        </div>
      </section>

      <section class="screen screen-pause" aria-label="Paused" aria-hidden="true">
        <div class="panel glass pause-panel">
          <div class="kicker">TAKE A BREATH</div>
          <h2 class="heading">Paused</h2>
          <div class="run-stats">
            <div class="run-stat"><span class="go-label">Score</span><span data-pause="score">—</span></div>
            <div class="run-stat"><span class="go-label">Distance</span><span data-pause="distance">—</span></div>
            <div class="run-stat"><span class="go-label">Orbs</span><span data-pause="orbs">—</span></div>
            <div class="run-stat"><span class="go-label">Combo</span><span data-pause="combo">—</span></div>
          </div>
          <div class="row column">
            <button type="button" class="btn primary" data-nav="resume">Resume</button>
            <div class="pause-row">
              <button type="button" class="btn" data-nav="restart">Restart</button>
              <button type="button" class="btn" data-nav="settings">Settings</button>
            </div>
            <button type="button" class="btn ghost" data-nav="quit">Quit to menu</button>
          </div>
          <p class="hint hint-desktop">Esc resumes · Restart starts a fresh run</p>
        </div>
      </section>

      <section class="screen screen-gameover" aria-label="Game over" aria-hidden="true">
        <div class="panel glass gameover-panel">
          <div class="kicker go-badge" data-go="badge">RUN COMPLETE</div>
          <h2 class="heading">Game Over</h2>
          <div class="go-score-wrap">
            <div class="go-score" data-go="score">0</div>
            <div class="go-sub">Best <strong data-go="best">0</strong></div>
          </div>
          <div class="go-grid">
            <div class="go-cell"><span class="go-label">Distance</span><span data-go="distance">0 m</span></div>
            <div class="go-cell"><span class="go-label">Time</span><span data-go="time">0:00</span></div>
            <div class="go-cell orbs-cell"><span class="go-label">Orbs earned</span><span data-go="orbs">+0</span></div>
            <div class="go-cell"><span class="go-label">Best combo</span><span data-go="combo">x1</span></div>
          </div>
          <div class="go-missions" data-go="missions"></div>
          <div class="go-achievements" data-go="achievements"></div>
          <div class="go-highscores" data-go="highscores"></div>
          <div class="row go-actions">
            <button type="button" class="btn primary big" data-nav="restart">Retry</button>
            <button type="button" class="btn" data-nav="shop">Shop</button>
            <button type="button" class="btn ghost" data-nav="quit">Menu</button>
          </div>
        </div>
      </section>

      <section class="screen screen-shop" aria-label="Shop" aria-hidden="true">
        <div class="panel glass sub-panel">
          <div class="sub-head">
            <button type="button" class="btn small ghost back-btn" data-nav="back">‹ Back</button>
            <h2 class="heading">Shop</h2>
          </div>
          <div class="shop-host"></div>
        </div>
      </section>

      <section class="screen screen-missions" aria-label="Missions" aria-hidden="true">
        <div class="panel glass sub-panel">
          <div class="sub-head">
            <button type="button" class="btn small ghost back-btn" data-nav="back">‹ Back</button>
            <h2 class="heading">Missions</h2>
          </div>
          <div class="missions-host"></div>
        </div>
      </section>

      <section class="screen screen-settings" aria-label="Settings" aria-hidden="true">
        <div class="panel glass sub-panel">
          <div class="sub-head">
            <button type="button" class="btn small ghost back-btn" data-nav="back">‹ Back</button>
            <h2 class="heading">Settings</h2>
          </div>
          <div class="settings-host"></div>
        </div>
      </section>
    `;
    root.appendChild(this.el);

    this.sections = {
      start: this.query('.screen-start'),
      pause: this.query('.screen-pause'),
      gameover: this.query('.screen-gameover'),
      shop: this.query('.screen-shop'),
      settings: this.query('.screen-settings'),
      missions: this.query('.screen-missions'),
    };

    this.shop = new ShopPanel(this.query('.shop-host'), actions);
    this.settingsPanel = new SettingsPanel(this.query('.settings-host'), actions);

    this.el.addEventListener('click', this.onClick);
    document.addEventListener('keydown', this.onKeyDown);
    this.sync();
  }

  /** Show a top-level screen. `result` is a RunResult for 'gameover' or a RunSnapshot for 'pause'. */
  showScreen(name: ScreenName, result?: RunResult | RunSnapshot): void {
    if (this.disposed) return;
    if (this.state.sub !== 'none') this.shop.close();
    this.state = screenReducer(this.state, { type: 'show', screen: name });

    if (name === 'gameover' && result && isRunResult(result)) {
      this.renderResult(result);
    } else if (name === 'pause') {
      if (result && isRunSnapshot(result)) this.renderPause(result);
      else this.resetPauseStats();
    }

    if (name === 'start') this.refresh();
    this.sync();
    if (name !== 'none') this.focusPrimary(name);
  }

  /** Re-read save data (orbs, best score, daily badge, settings, shop / missions). */
  refresh(): void {
    if (this.disposed) return;
    const save = this.actions.getSave();
    this.setText(this.query('[data-start="orbs"]'), formatScore(save.orbs));
    this.setText(this.query('[data-start="best"]'), formatScore(save.bestScore));

    const badge = dailyBadgeView(save.daily, new Date());
    this.setText(this.query('[data-start="daily-title"]'), badge.title);
    this.setText(this.query('[data-start="daily-sub"]'), badge.detail);
    const dailyEl = this.query('[data-start="daily"]');
    dailyEl.classList.toggle('claimed', badge.claimed);
    dailyEl.classList.toggle('available', badge.available);

    this.settingsPanel.refresh();
    if (this.shop.isOpen) this.shop.refresh();
    if (this.state.sub === 'missions') this.renderMissions();
  }

  /** Convenience for the daily toast: refresh the start screen text. */
  refreshDaily(_claim: DailyClaimResult | null): void {
    this.refresh();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.countUpRaf) cancelAnimationFrame(this.countUpRaf);
    this.el.removeEventListener('click', this.onClick);
    document.removeEventListener('keydown', this.onKeyDown);
    this.shop.dispose();
    this.settingsPanel.dispose();
    this.textCache.clear();
    this.el.remove();
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private sync(): void {
    const view = this.state.sub !== 'none' ? this.state.sub : this.state.screen;
    this.el.dataset.screen = view;
    this.el.classList.toggle('sub-open', this.state.sub !== 'none');
    for (const name of Object.keys(this.sections) as SectionName[]) {
      const section = this.sections[name];
      const active = view === name;
      section.classList.toggle('active', active);
      section.setAttribute('aria-hidden', active ? 'false' : 'true');
    }
  }

  private renderResult(result: RunResult): void {
    this.stopCountUp();

    const scoreEl = this.query('[data-go="score"]');
    const orbsEl = this.query('[data-go="orbs"]');
    const scoreTarget = Math.max(0, Math.floor(Number.isFinite(result.score) ? result.score : 0));
    const orbsTarget = Math.max(0, Math.floor(Number.isFinite(result.orbsEarned) ? result.orbsEarned : 0));
    scoreEl.textContent = formatScore(scoreTarget);
    orbsEl.textContent = `+${formatScore(orbsTarget)}`;

    this.setText(this.query('[data-go="best"]'), formatScore(result.bestScore));
    const badgeEl = this.query('[data-go="badge"]');
    badgeEl.classList.toggle('new-best', result.isNewBest);
    this.setText(badgeEl, result.isNewBest ? 'NEW BEST!' : 'RUN COMPLETE');
    this.setText(this.query('[data-go="distance"]'), formatDistance(result.distance));
    this.setText(this.query('[data-go="time"]'), formatTime(result.time));
    this.setText(this.query('[data-go="combo"]'), getComboView(result.bestCombo, 0).label);

    const missionsEl = this.query('[data-go="missions"]');
    if (!result.missions || result.missions.length === 0) {
      missionsEl.innerHTML = '';
    } else {
      missionsEl.innerHTML =
        `<div class="go-section-title">Missions</div>` +
        result.missions
          .map(
            (m) =>
              `<div class="go-mission ${m.completed ? 'done' : ''}"><span class="go-mission-name">${esc(m.title)}</span><span class="go-mission-value">${Math.floor(
                m.progress,
              )}/${m.target}${m.completed ? ' ✓' : ''}</span></div>`,
          )
          .join('');
    }

    const achEl = this.query('[data-go="achievements"]');
    if (!result.newAchievements || result.newAchievements.length === 0) {
      achEl.innerHTML = '';
    } else {
      achEl.innerHTML =
        `<div class="go-section-title">Achievements unlocked</div>` +
        result.newAchievements.map((a) => `<div class="go-achievement"><span aria-hidden="true">★</span> ${esc(a.title)}</div>`).join('');
    }

    const scores = topScores(this.actions.getSave().highScores, 5);
    const scoresEl = this.query('[data-go="highscores"]');
    if (scores.length === 0) {
      scoresEl.innerHTML = '';
    } else {
      scoresEl.innerHTML =
        `<div class="go-section-title">Top 5 scores</div>` +
        scores
          .map(
            (entry, i) =>
              `<div class="go-highscore${entry.score === scoreTarget ? ' current' : ''}"><span class="go-rank">#${i + 1}</span><span class="go-highscore-score">${formatScore(
                entry.score,
              )}</span><span class="go-highscore-dist">${formatDistance(entry.distance)}</span></div>`,
          )
          .join('');
    }

    if (result.isNewBest) {
      notifyToast(this.root, `New best score: ${formatScore(scoreTarget)}!`, 'reward');
    }

    // Count-up animation for score and orbs.
    if (prefersReducedMotion() || UI.countUpMs <= 0) return;
    const duration = UI.countUpMs;
    const startAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const step = (now: number): void => {
      if (this.disposed) return;
      const elapsed = now - startAt;
      scoreEl.textContent = formatScore(countUpAt(scoreTarget, elapsed, duration));
      orbsEl.textContent = `+${formatScore(countUpAt(orbsTarget, elapsed, duration))}`;
      if (elapsed < duration) {
        this.countUpRaf = requestAnimationFrame(step);
      } else {
        scoreEl.textContent = formatScore(scoreTarget);
        orbsEl.textContent = `+${formatScore(orbsTarget)}`;
        this.countUpRaf = 0;
      }
    };
    this.countUpRaf = requestAnimationFrame(step);
  }

  private renderPause(snapshot: RunSnapshot): void {
    this.setText(this.query('[data-pause="score"]'), formatScore(snapshot.score));
    this.setText(this.query('[data-pause="distance"]'), formatDistance(snapshot.distance));
    this.setText(this.query('[data-pause="orbs"]'), formatScore(snapshot.orbs));
    this.setText(this.query('[data-pause="combo"]'), getComboView(snapshot.combo, 0).label);
  }

  private resetPauseStats(): void {
    this.setText(this.query('[data-pause="score"]'), '—');
    this.setText(this.query('[data-pause="distance"]'), '—');
    this.setText(this.query('[data-pause="orbs"]'), '—');
    this.setText(this.query('[data-pause="combo"]'), '—');
  }

  private renderMissions(): void {
    const save = this.actions.getSave();
    const items = buildMissionList(save.missionSession);
    const host = this.query('.missions-host');
    if (items.length === 0) {
      host.innerHTML = `<p class="missions-empty">No active missions yet. Start a run to get your missions for this session.</p>`;
      return;
    }
    host.innerHTML =
      `<p class="missions-note">Complete missions during a run to earn bonus orbs. Missions refresh each session.</p>` +
      `<ul class="mission-list">` +
      items
        .map(
          (m) =>
            `<li class="mission-item${m.completed ? ' done' : ''}">
              <span class="mission-check" aria-hidden="true">${m.completed ? '✓' : ''}</span>
              <span class="mission-text">
                <span class="mission-title">${esc(m.title)}${m.completed ? ' <span class="mission-done-tag">Complete</span>' : ''}</span>
                <span class="mission-desc">${esc(m.description)}</span>
              </span>
              <span class="mission-reward"><span class="orb-dot small" aria-hidden="true"></span>+${m.rewardOrbs}</span>
            </li>`,
        )
        .join('') +
      `</ul>`;
  }

  private stopCountUp(): void {
    if (this.countUpRaf) {
      cancelAnimationFrame(this.countUpRaf);
      this.countUpRaf = 0;
    }
  }

  private focusPrimary(name: ScreenName): void {
    if (this.state.sub !== 'none' || name === 'none') return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && this.el.contains(active)) return;
    const section = this.sections[name as SectionName];
    if (!section) return;
    const target = section.querySelector<HTMLElement>('.btn.primary');
    if (!target) return;
    try {
      target.focus({ preventScroll: true });
    } catch {
      target.focus();
    }
  }

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------

  private openSub(sub: Exclude<SubScreen, 'none'>): void {
    if (this.state.screen === 'none') return;
    this.stopCountUp();
    this.state = screenReducer(this.state, { type: 'openSub', sub });
    if (sub === 'shop') this.shop.open();
    else this.shop.close();
    if (sub === 'settings') this.settingsPanel.refresh();
    if (sub === 'missions') this.renderMissions();
    this.sync();
    const section = this.sections[sub];
    const focusEl = section.querySelector<HTMLElement>('.shop-tab, .quality-option, [data-nav="back"]');
    if (focusEl) {
      try {
        focusEl.focus({ preventScroll: true });
      } catch {
        focusEl.focus();
      }
    }
  }

  private closeSub(): void {
    if (this.state.sub === 'none') return;
    this.shop.close();
    this.state = screenReducer(this.state, { type: 'back' });
    this.refresh();
    this.sync();
    this.focusPrimary(this.state.screen);
  }

  private readonly onClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const navEl = target.closest<HTMLElement>('[data-nav]');
    if (!navEl) {
      // Tapping anywhere on the start screen (not on a button) starts the game.
      if (this.state.screen === 'start' && this.state.sub === 'none' && !target.closest('button')) {
        this.actions.play();
      }
      return;
    }
    const nav = navEl.dataset.nav;
    switch (nav) {
      case 'play':
        this.actions.play();
        break;
      case 'shop':
      case 'missions':
      case 'settings':
        this.openSub(nav);
        break;
      case 'back':
        this.closeSub();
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

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.disposed || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') {
      if (this.state.sub !== 'none') {
        e.preventDefault();
        this.closeSub();
      }
      return;
    }
    if (e.key === 'Enter' && this.state.screen === 'start' && this.state.sub === 'none') {
      const active = document.activeElement as HTMLElement | null;
      if (active && active.tagName === 'BUTTON' && this.el.contains(active)) return;
      e.preventDefault();
      this.actions.play();
    }
  };

  private query(selector: string): HTMLElement {
    const el = this.el.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`[screens] missing element: ${selector}`);
    return el;
  }

  private setText(el: HTMLElement, value: string): void {
    if (this.textCache.get(el) === value) return;
    this.textCache.set(el, value);
    el.textContent = value;
  }
}
