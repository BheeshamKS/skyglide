/**
 * ToastHost: stacked toast notifications (achievements, missions, daily, new best,
 * power-ups, warnings). Toasts are queued, shown up to four at a time in FIFO
 * order, never overlap and auto-dismiss after their lifetime.
 *
 * OWNER: t07.
 * Public API: `new ToastHost(root)`, `show(message, kind?, durationMs?)`, `dispose()`.
 */
import { UI } from '../config';
import type { ToastKind } from '../types';

export const MAX_VISIBLE_TOASTS = 4;

const EXIT_MS = 280;

// ---------------------------------------------------------------------------
// Pure queue model (unit-testable, no DOM, caller supplies `now` in ms)
// ---------------------------------------------------------------------------

export interface ToastInput {
  message: string;
  kind: ToastKind;
  durationMs: number;
}

export interface VisibleToast extends ToastInput {
  id: number;
  shownAt: number;
  expiresAt: number;
}

export interface ToastPumpResult {
  shown: VisibleToast[];
  expired: VisibleToast[];
}

/**
 * FIFO toast queue with a fixed number of visible slots.
 * Items stay visible until `now >= expiresAt`; pending items fill free slots
 * on the next pump. Pure and deterministic.
 */
export class ToastQueue {
  private nextId = 1;
  private pending: ToastInput[] = [];
  private visible: VisibleToast[] = [];

  constructor(
    private readonly maxVisible: number = MAX_VISIBLE_TOASTS,
    private readonly defaultDurationMs: number = UI.toastMs,
  ) {}

  /** Add a toast to the pending queue. Duration is clamped to a safe minimum. */
  enqueue(message: string, kind: ToastKind = 'info', durationMs?: number): void {
    const text = typeof message === 'string' ? message : String(message ?? '');
    const duration =
      typeof durationMs === 'number' && Number.isFinite(durationMs)
        ? Math.max(0, durationMs)
        : Math.max(0, this.defaultDurationMs);
    this.pending.push({ message: text, kind, durationMs: duration });
  }

  /**
   * Expire visible toasts whose lifetime ended at `now`, then move pending
   * toasts into free slots in FIFO order. Newly shown toasts expire after
   * their own duration from `now`.
   */
  pump(now: number): ToastPumpResult {
    const time = Number.isFinite(now) ? now : 0;
    const expired: VisibleToast[] = [];
    const stillVisible: VisibleToast[] = [];
    for (const toast of this.visible) {
      if (toast.expiresAt <= time) expired.push(toast);
      else stillVisible.push(toast);
    }
    this.visible = stillVisible;

    const shown: VisibleToast[] = [];
    const limit = Math.max(0, Math.floor(this.maxVisible));
    while (this.visible.length < limit && this.pending.length > 0) {
      const next = this.pending.shift() as ToastInput;
      const toast: VisibleToast = {
        id: this.nextId++,
        message: next.message,
        kind: next.kind,
        durationMs: next.durationMs,
        shownAt: time,
        expiresAt: time + next.durationMs,
      };
      this.visible.push(toast);
      shown.push(toast);
    }
    return { shown, expired };
  }

  /** Next time (ms) at which `pump` has work to do, or null when idle. */
  nextExpiry(now: number): number | null {
    const time = Number.isFinite(now) ? now : 0;
    if (this.pending.length > 0 && this.visible.length < Math.max(0, Math.floor(this.maxVisible))) {
      return time;
    }
    let earliest: number | null = null;
    for (const toast of this.visible) {
      if (earliest === null || toast.expiresAt < earliest) earliest = toast.expiresAt;
    }
    if (earliest === null) return null;
    return earliest <= time ? time : earliest;
  }

  get visibleCount(): number {
    return this.visible.length;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  clear(): void {
    this.pending = [];
    this.visible = [];
  }
}

// ---------------------------------------------------------------------------
// DOM host
// ---------------------------------------------------------------------------

const hosts = new WeakMap<HTMLElement, ToastHost>();

/**
 * Show a toast through the ToastHost mounted on `root`, when one exists.
 * Lets HUD / ScreenManager report events that are not routed over the event bus.
 */
export function notifyToast(root: HTMLElement, message: string, kind: ToastKind = 'info', durationMs?: number): boolean {
  const host = hosts.get(root);
  if (!host) return false;
  host.show(message, kind, durationMs);
  return true;
}

export class ToastHost {
  private readonly container: HTMLDivElement;
  private readonly queue = new ToastQueue();
  private readonly els = new Map<number, HTMLElement>();
  private readonly removalTimers = new Set<number>();
  private readonly rafIds = new Set<number>();
  private readonly root: HTMLElement;
  private pumpTimer = 0;
  private disposed = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.container = document.createElement('div');
    this.container.className = 'toast-host';
    this.container.setAttribute('aria-live', 'polite');
    this.container.setAttribute('aria-atomic', 'false');
    root.appendChild(this.container);
    hosts.set(root, this);
  }

  show(message: string, kind: ToastKind = 'info', durationMs: number = UI.toastMs): void {
    if (this.disposed) return;
    this.queue.enqueue(message, kind, durationMs);
    this.pump();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.pumpTimer) window.clearTimeout(this.pumpTimer);
    for (const timer of this.removalTimers) window.clearTimeout(timer);
    for (const raf of this.rafIds) cancelAnimationFrame(raf);
    this.removalTimers.clear();
    this.rafIds.clear();
    this.els.clear();
    this.queue.clear();
    if (hosts.get(this.root) === this) hosts.delete(this.root);
    this.container.remove();
  }

  private pump(): void {
    if (this.disposed) return;
    if (this.pumpTimer) {
      window.clearTimeout(this.pumpTimer);
      this.pumpTimer = 0;
    }
    const { shown, expired } = this.queue.pump(Date.now());
    for (const toast of expired) this.removeEl(toast.id);
    for (const toast of shown) this.createEl(toast);
    this.schedule();
  }

  private schedule(): void {
    if (this.disposed) return;
    const next = this.queue.nextExpiry(Date.now());
    if (next === null) return;
    const delay = Math.max(16, next - Date.now());
    this.pumpTimer = window.setTimeout(() => {
      this.pumpTimer = 0;
      this.pump();
    }, delay);
  }

  private createEl(toast: VisibleToast): void {
    const el = document.createElement('div');
    el.className = `toast toast-${toast.kind}`;
    el.dataset.toastId = String(toast.id);
    el.textContent = toast.message;
    this.container.appendChild(el);
    this.els.set(toast.id, el);
    const raf = requestAnimationFrame(() => {
      this.rafIds.delete(raf);
      if (!this.disposed) el.classList.add('in');
    });
    this.rafIds.add(raf);
  }

  private removeEl(id: number): void {
    const el = this.els.get(id);
    this.els.delete(id);
    if (!el) return;
    el.classList.remove('in');
    el.classList.add('out');
    const timer = window.setTimeout(() => {
      this.removalTimers.delete(timer);
      el.remove();
    }, EXIT_MS);
    this.removalTimers.add(timer);
  }
}
