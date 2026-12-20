/**
 * ToastHost: stacked toast notifications (achievements, missions, daily, warnings).
 *
 * OWNER: t07.
 * Baseline stub by lead. Keep the public API stable: `show(message, kind, durationMs)`.
 */
import { UI } from '../config';
import type { ToastKind } from '../types';

const MAX_TOASTS = 4;

export class ToastHost {
  private readonly container: HTMLDivElement;
  private readonly timers = new Set<number>();

  constructor(root: HTMLElement) {
    this.container = document.createElement('div');
    this.container.className = 'toast-host';
    this.container.setAttribute('aria-live', 'polite');
    root.appendChild(this.container);
  }

  show(message: string, kind: ToastKind = 'info', durationMs: number = UI.toastMs): void {
    while (this.container.children.length >= MAX_TOASTS) {
      this.container.firstElementChild?.remove();
    }
    const toast = document.createElement('div');
    toast.className = `toast toast-${kind}`;
    toast.textContent = message;
    this.container.appendChild(toast);

    // Trigger the enter transition on the next frame.
    requestAnimationFrame(() => toast.classList.add('in'));

    const timer = window.setTimeout(() => {
      this.timers.delete(timer);
      toast.classList.remove('in');
      toast.classList.add('out');
      const removeTimer = window.setTimeout(() => {
        this.timers.delete(removeTimer);
        toast.remove();
      }, 320);
      this.timers.add(removeTimer);
    }, Math.max(800, durationMs));
    this.timers.add(timer);
  }

  dispose(): void {
    for (const timer of this.timers) window.clearTimeout(timer);
    this.timers.clear();
    this.container.remove();
  }
}
