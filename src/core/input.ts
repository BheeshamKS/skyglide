/**
 * InputSystem: keyboard, mouse steering, touch drag, two-finger boost, gyro tilt.
 *
 * OWNER: t10.
 * Baseline stub by lead (keyboard + desktop mouse). Keep the public API stable.
 */
import type { InputAction, InputState } from '../types';

/** Fraction of half-viewport used as full-steer range for mouse steering. */
const MOUSE_RANGE_X = 0.32;
const MOUSE_RANGE_Y = 0.3;
const MOUSE_DEADZONE = 0.04;

export class InputSystem {
  /** Live state, mutated in place. Never replace the object reference. */
  readonly state: InputState = { steerX: 0, steerY: 0, boostHeld: false, usingPointer: false };

  private readonly keys = new Set<string>();
  private mouseX = 0;
  private mouseY = 0;
  private mouseActive = false;
  private tiltEnabled = false;
  private disposed = false;

  constructor(
    _canvas: HTMLElement,
    private readonly onAction: (action: InputAction) => void,
  ) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('blur', this.onBlur);
  }

  /** Call once per frame before reading `state`. */
  update(_dt: number): void {
    let x = 0;
    let y = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) x -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) x += 1;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) y += 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) y -= 1;

    if (x === 0 && y === 0 && this.mouseActive) {
      const nx = (this.mouseX / Math.max(1, window.innerWidth) - 0.5) * 2;
      const ny = (this.mouseY / Math.max(1, window.innerHeight) - 0.5) * 2;
      const tx = clamp((nx * 0.5) / MOUSE_RANGE_X, -1, 1);
      const ty = clamp((-ny * 0.5) / MOUSE_RANGE_Y, -1, 1);
      x = Math.abs(tx) < MOUSE_DEADZONE ? 0 : tx;
      y = Math.abs(ty) < MOUSE_DEADZONE ? 0 : ty;
    }

    this.state.steerX = clamp(x, -1, 1);
    this.state.steerY = clamp(y, -1, 1);
    this.state.usingPointer = x !== 0 || y !== 0 ? !this.hasMoveKeys() : false;
    this.state.boostHeld = this.keys.has('Space');
  }

  /** Enable / disable gyro tilt steering. Requests permission where required (iOS 13+). */
  setTiltEnabled(enabled: boolean): void {
    this.tiltEnabled = enabled;
    void this.requestTiltPermission();
  }

  get tilt(): boolean {
    return this.tiltEnabled;
  }

  /** Ask for gyro permission if the platform requires it. Resolves true when tilt is usable. */
  async requestTiltPermission(): Promise<boolean> {
    return false;
  }

  /** Clear held keys / pointer state (pause, focus loss, phase change). */
  reset(): void {
    this.keys.clear();
    this.mouseActive = false;
    this.state.steerX = 0;
    this.state.steerY = 0;
    this.state.boostHeld = false;
    this.state.usingPointer = false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('blur', this.onBlur);
  }

  private hasMoveKeys(): boolean {
    return (
      this.keys.has('ArrowLeft') ||
      this.keys.has('ArrowRight') ||
      this.keys.has('ArrowUp') ||
      this.keys.has('ArrowDown') ||
      this.keys.has('KeyA') ||
      this.keys.has('KeyD') ||
      this.keys.has('KeyW') ||
      this.keys.has('KeyS')
    );
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }
    if (e.code === 'KeyP' || e.code === 'Escape') {
      if (!e.repeat) this.onAction('pause');
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) this.onAction('boost');
      this.keys.add('Space');
      return;
    }
    if (e.code.startsWith('Arrow')) e.preventDefault();
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    this.mouseX = e.clientX;
    this.mouseY = e.clientY;
    this.mouseActive = true;
  };

  private onBlur = (): void => {
    this.keys.clear();
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
