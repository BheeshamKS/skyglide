/**
 * InputSystem: keyboard, desktop mouse steering, touch drag, two-finger boost,
 * gyro tilt and on-screen actions.
 *
 * OWNER: t10.
 * - Keyboard: WASD / arrows steer, Space boosts, P / Esc pauses.
 * - Mouse: pointer position relative to the viewport center, with a dead zone.
 * - Touch: relative drag on the canvas (never on UI buttons), smoothed.
 *   Two-finger tap emits `boost`. Pointer capture keeps drags alive.
 * - Tilt: gyro steering through `deviceorientation`. iOS 13+ permission is
 *   requested through `DeviceOrientationEvent.requestPermission()` from a user
 *   gesture. Unsupported platforms (desktop) are a silent no-op.
 *
 * Pure mapping helpers are exported for tests. No DOM access at module load.
 */
import type { InputAction, InputState } from '../types';

/** Fraction of the half-viewport used as full-steer range for mouse steering. */
export const MOUSE_RANGE_X = 0.32;
export const MOUSE_RANGE_Y = 0.3;
export const MOUSE_DEADZONE = 0.04;

/** Touch drag: full steer after dragging this fraction of the short screen side. */
export const TOUCH_RANGE_FRAC = 0.2;
export const TOUCH_MIN_RANGE_PX = 44;
export const TOUCH_DEADZONE = 0.06;

/** Tilt: degrees of tilt for full steer and the neutral dead zone. */
export const TILT_RANGE_X = 22;
export const TILT_RANGE_Y = 20;
export const TILT_DEADZONE = 0.08;

/** Exponential smoothing rates (1/s). */
export const POINTER_SMOOTH_RATE = 18;
export const TILT_SMOOTH_RATE = 10;

/** Movement (px) above which a touch no longer counts as a tap. */
const TAP_MOVE_PX = 22;
/** Maximum duration (ms) of a two-finger tap. */
const TWO_FINGER_TAP_MS = 320;

const MOVE_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'KeyA',
  'KeyD',
  'KeyW',
  'KeyS',
]);

export interface Steer2 {
  x: number;
  y: number;
}

type SteeringSource = 'none' | 'keys' | 'touch' | 'mouse' | 'tilt';

interface TouchPoint {
  startX: number;
  startY: number;
  x: number;
  y: number;
}

function clampSigned(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

/**
 * Dead zone with re-scaling: values inside `deadzone` become 0, values above
 * ramp back up from 0 to +/-1. Output is always clamped to [-1, 1].
 */
export function applyDeadzone(value: number, deadzone = 0): number {
  if (!Number.isFinite(value)) return 0;
  const dz = Number.isFinite(deadzone) ? Math.max(0, Math.min(0.99, deadzone)) : 0;
  const abs = Math.abs(value);
  if (abs <= dz) return 0;
  const scaled = (abs - dz) / (1 - dz);
  const clamped = scaled > 1 ? 1 : scaled;
  return value < 0 ? -clamped : clamped;
}

/** Frame-rate independent exponential approach for the smoothed steer value. */
export function smoothSteer(current: number, target: number, rate: number, dt: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(target)) return 0;
  if (!(dt > 0) || !(rate > 0)) return current;
  const k = 1 - Math.exp(-rate * dt);
  return current + (target - current) * k;
}

/** Keyboard combination mapping. Writes into `out` (reused between calls). */
export function keyboardSteer(keys: ReadonlySet<string>, out: Steer2 = { x: 0, y: 0 }): Steer2 {
  let x = 0;
  let y = 0;
  if (keys.has('ArrowLeft') || keys.has('KeyA')) x -= 1;
  if (keys.has('ArrowRight') || keys.has('KeyD')) x += 1;
  if (keys.has('ArrowUp') || keys.has('KeyW')) y += 1;
  if (keys.has('ArrowDown') || keys.has('KeyS')) y -= 1;
  out.x = clampSigned(x);
  out.y = clampSigned(y);
  return out;
}

/** Mouse steering relative to the viewport center. */
export function mapMouseSteer(
  clientX: number,
  clientY: number,
  viewportWidth: number,
  viewportHeight: number,
  out: Steer2 = { x: 0, y: 0 },
): Steer2 {
  const w = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1;
  const h = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 1;
  const nx = (clientX / w - 0.5) * 2;
  const ny = (clientY / h - 0.5) * 2;
  const tx = clampSigned((nx * 0.5) / MOUSE_RANGE_X);
  const ty = clampSigned((-ny * 0.5) / MOUSE_RANGE_Y);
  out.x = applyDeadzone(tx, MOUSE_DEADZONE);
  out.y = applyDeadzone(ty, MOUSE_DEADZONE);
  return out;
}

/**
 * Relative touch drag mapping. `dx`/`dy` are pixels moved since touch start;
 * `rangePx` is the drag distance for full steer. Dragging up steers up.
 */
export function applyTouchDrag(
  dx: number,
  dy: number,
  rangePx: number,
  out: Steer2 = { x: 0, y: 0 },
  deadzone: number = TOUCH_DEADZONE,
): Steer2 {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const range = Number.isFinite(rangePx) && rangePx > 0 ? rangePx : TOUCH_MIN_RANGE_PX;
  out.x = applyDeadzone(dx / range, deadzone);
  out.y = applyDeadzone(-dy / range, deadzone);
  return out;
}

/**
 * Gyro tilt mapping. Deltas are measured from a calibrated neutral orientation.
 * Tilting right steers right; tilting the top away (beta decreases) steers up.
 */
export function mapTiltToSteer(
  beta: number,
  gamma: number,
  neutralBeta: number,
  neutralGamma: number,
  out: Steer2 = { x: 0, y: 0 },
): Steer2 {
  if (
    !Number.isFinite(beta) ||
    !Number.isFinite(gamma) ||
    !Number.isFinite(neutralBeta) ||
    !Number.isFinite(neutralGamma)
  ) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const dx = (gamma - neutralGamma) / TILT_RANGE_X;
  const dy = (neutralBeta - beta) / TILT_RANGE_Y;
  out.x = applyDeadzone(dx, TILT_DEADZONE);
  out.y = applyDeadzone(dy, TILT_DEADZONE);
  return out;
}

interface DeviceOrientationEventLike {
  requestPermission?: () => Promise<string>;
}

function orientationCtor(): DeviceOrientationEventLike | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { DeviceOrientationEvent?: DeviceOrientationEventLike };
  return w.DeviceOrientationEvent;
}

/** Screen rotation angle in degrees (0, 90, 180 or 270). Safe without a DOM. */
function screenAngle(): number {
  if (typeof window === 'undefined') return 0;
  let raw = 0;
  try {
    const so = typeof screen !== 'undefined' ? screen.orientation : undefined;
    if (so && typeof so.angle === 'number' && Number.isFinite(so.angle)) raw = so.angle;
    else {
      const legacy = (window as unknown as { orientation?: number }).orientation;
      if (typeof legacy === 'number' && Number.isFinite(legacy)) raw = legacy;
    }
  } catch {
    raw = 0;
  }
  const normalized = ((Math.round(raw / 90) * 90) % 360 + 360) % 360;
  return normalized === 90 || normalized === 180 || normalized === 270 ? normalized : 0;
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable === true;
}

export class InputSystem {
  /** Live state, mutated in place. Never replace the object reference. */
  readonly state: InputState = { steerX: 0, steerY: 0, boostHeld: false, usingPointer: false };

  private readonly canvas: HTMLElement;
  private readonly onAction: (action: InputAction) => void;

  private readonly keys = new Set<string>();
  private mouseX = 0;
  private mouseY = 0;
  private mouseActive = false;

  private readonly touches = new Map<number, TouchPoint>();
  private primaryTouchId: number | null = null;
  private touchStartX = 0;
  private touchStartY = 0;
  private touchX = 0;
  private touchY = 0;
  private touchDragging = false;
  private primaryMoved = false;
  private twoFingerArmed = false;
  private twoFingerStart = 0;

  private tiltEnabled = false;
  private tiltReady = false;
  private tiltListening = false;
  private tiltHasSample = false;
  private tiltCalibrating = true;
  private beta = 0;
  private gamma = 0;
  private neutralBeta = 0;
  private neutralGamma = 0;

  private smoothX = 0;
  private smoothY = 0;
  private lastSource: SteeringSource = 'none';
  private disposed = false;

  // Reused output objects (no per-frame allocations).
  private readonly kbOut: Steer2 = { x: 0, y: 0 };
  private readonly touchOut: Steer2 = { x: 0, y: 0 };
  private readonly mouseOut: Steer2 = { x: 0, y: 0 };
  private readonly tiltOut: Steer2 = { x: 0, y: 0 };

  constructor(canvas: HTMLElement, onAction: (action: InputAction) => void) {
    this.canvas = canvas;
    this.onAction = onAction;

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('pointermove', this.onPointerMove, { passive: true });
      window.addEventListener('pointerup', this.onPointerUp);
      window.addEventListener('pointercancel', this.onPointerCancel);
      window.addEventListener('blur', this.onBlur);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this.onVisibilityChange);
      }
    }
    // Touch drag starts on the canvas only, so a touch on a HUD button never steers.
    if (this.canvas && typeof this.canvas.addEventListener === 'function') {
      this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    }
  }

  /** Call once per frame before reading `state`. */
  update(dt: number): void {
    if (this.disposed) return;
    const d = dt > 0 && Number.isFinite(dt) ? Math.min(dt, 0.05) : 0;

    const kb = keyboardSteer(this.keys, this.kbOut);
    const hasKeys = kb.x !== 0 || kb.y !== 0;

    let source: SteeringSource = 'none';
    let targetX = 0;
    let targetY = 0;

    if (hasKeys) {
      source = 'keys';
      targetX = kb.x;
      targetY = kb.y;
    } else if (this.touchDragging && this.primaryTouchId !== null && this.touches.has(this.primaryTouchId)) {
      source = 'touch';
      const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
      const range = Math.max(TOUCH_MIN_RANGE_PX, Math.min(vw, vh) * TOUCH_RANGE_FRAC);
      applyTouchDrag(this.touchX - this.touchStartX, this.touchY - this.touchStartY, range, this.touchOut);
      targetX = this.touchOut.x;
      targetY = this.touchOut.y;
    } else if (this.mouseActive && typeof window !== 'undefined') {
      source = 'mouse';
      mapMouseSteer(this.mouseX, this.mouseY, window.innerWidth, window.innerHeight, this.mouseOut);
      targetX = this.mouseOut.x;
      targetY = this.mouseOut.y;
    } else if (this.tiltEnabled && this.tiltHasSample) {
      source = 'tilt';
      mapTiltToSteer(this.beta, this.gamma, this.neutralBeta, this.neutralGamma, this.tiltOut);
      targetX = this.tiltOut.x;
      targetY = this.tiltOut.y;
    }

    if (source === 'keys') {
      this.smoothX = kb.x;
      this.smoothY = kb.y;
      this.state.steerX = kb.x;
      this.state.steerY = kb.y;
    } else {
      // When keys are released, stop immediately instead of drifting back.
      if (source === 'none' && this.lastSource === 'keys') {
        this.smoothX = 0;
        this.smoothY = 0;
      }
      const rate = source === 'tilt' ? TILT_SMOOTH_RATE : POINTER_SMOOTH_RATE;
      this.smoothX = smoothSteer(this.smoothX, targetX, rate, d);
      this.smoothY = smoothSteer(this.smoothY, targetY, rate, d);
      this.state.steerX = clampSigned(this.smoothX);
      this.state.steerY = clampSigned(this.smoothY);
    }

    this.lastSource = source;
    this.state.usingPointer =
      !hasKeys &&
      (source === 'touch' || source === 'mouse' || source === 'tilt') &&
      (source === 'touch' || this.state.steerX !== 0 || this.state.steerY !== 0);
    this.state.boostHeld = this.keys.has('Space') || this.touches.size >= 2;
  }

  /**
   * Enable / disable gyro tilt steering. When enabling, permission is requested
   * synchronously inside the current user gesture where the platform requires it.
   */
  setTiltEnabled(enabled: boolean): void {
    if (this.disposed) return;
    const next = enabled === true;
    if (!next) {
      this.tiltEnabled = false;
      this.detachTilt();
      this.tiltReady = false;
      this.clearTiltSample();
      return;
    }
    this.tiltEnabled = true;
    void this.requestTiltPermission();
  }

  get tilt(): boolean {
    return this.tiltEnabled;
  }

  /** True when a motion listener is attached and delivering usable tilt data. */
  get tiltActive(): boolean {
    return this.tiltReady && this.tiltListening;
  }

  /**
   * Ask for gyro permission if the platform requires it. Resolves true when
   * tilt is usable. Must be called from a user gesture on iOS 13+; call it
   * from a click handler (the settings toggle calls `Game.updateSettings`).
   */
  async requestTiltPermission(): Promise<boolean> {
    if (this.disposed) return false;
    if (typeof window === 'undefined') return false;
    if (this.tiltListening) return true;

    const ctor = orientationCtor();
    if (!ctor) return false;

    const request = ctor.requestPermission;
    if (typeof request === 'function') {
      let result: string;
      try {
        result = await request.call(ctor);
      } catch {
        // Thrown when there is no user gesture (or the platform refuses).
        // A later call from a real tap can still succeed.
        return false;
      }
      if (result !== 'granted') {
        this.tiltReady = false;
        return false;
      }
    }

    if (this.disposed || !this.tiltEnabled) return false;
    this.attachTilt();
    this.tiltReady = true;
    return true;
  }

  /** Clear held keys / pointer / tilt state (pause, focus loss, visibility change). */
  reset(): void {
    this.keys.clear();
    this.releaseActionPointerCapture();
    this.touches.clear();
    this.primaryTouchId = null;
    this.touchDragging = false;
    this.primaryMoved = false;
    this.twoFingerArmed = false;
    this.twoFingerStart = 0;
    this.touchStartX = 0;
    this.touchStartY = 0;
    this.touchX = 0;
    this.touchY = 0;
    this.mouseActive = false;
    this.smoothX = 0;
    this.smoothY = 0;
    this.lastSource = 'none';
    this.clearTiltSample();
    this.state.steerX = 0;
    this.state.steerY = 0;
    this.state.boostHeld = false;
    this.state.usingPointer = false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('pointerup', this.onPointerUp);
      window.removeEventListener('pointercancel', this.onPointerCancel);
      window.removeEventListener('blur', this.onBlur);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
      }
    }
    if (this.canvas && typeof this.canvas.removeEventListener === 'function') {
      this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    }
    this.detachTilt();
    this.releaseActionPointerCapture();
    this.touches.clear();
    this.keys.clear();
  }

  // -------------------------------------------------------------------------
  // Keyboard
  // -------------------------------------------------------------------------

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.disposed) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target)) return;

    const code = e.code;
    if (code === 'KeyP' || code === 'Escape') {
      if (!e.repeat) this.onAction('pause');
      return;
    }
    if (code === 'Space') {
      e.preventDefault();
      if (!e.repeat) this.onAction('boost');
      this.keys.add('Space');
      return;
    }
    if (!MOVE_KEYS.has(code)) return;
    if (code.startsWith('Arrow')) e.preventDefault();
    this.keys.add(code);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.reset();
  };

  private readonly onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) this.reset();
  };

  // -------------------------------------------------------------------------
  // Mouse / touch pointers
  // -------------------------------------------------------------------------

  private readonly onCanvasPointerDown = (e: PointerEvent): void => {
    if (this.disposed) return;
    if (e.pointerType === 'mouse') return; // Desktop mouse steering follows hover.
    e.preventDefault();

    const id = e.pointerId;
    const point: TouchPoint = { startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY };
    this.touches.set(id, point);
    try {
      this.canvas.setPointerCapture?.(id);
    } catch {
      // Pointer capture is best-effort.
    }
    this.mouseActive = false;

    if (this.primaryTouchId === null) {
      this.primaryTouchId = id;
      this.touchStartX = e.clientX;
      this.touchStartY = e.clientY;
      this.touchX = e.clientX;
      this.touchY = e.clientY;
      this.touchDragging = true;
      this.primaryMoved = false;
      this.twoFingerArmed = false;
    } else if (this.touches.size === 2 && !this.primaryMoved) {
      this.twoFingerArmed = true;
      this.twoFingerStart = nowMs();
    } else {
      this.twoFingerArmed = false;
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (this.disposed) return;
    if (e.pointerType === 'mouse') {
      if (this.touches.size > 0) return;
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
      this.mouseActive = true;
      return;
    }
    const point = this.touches.get(e.pointerId);
    if (!point) return;
    point.x = e.clientX;
    point.y = e.clientY;

    if (e.pointerId === this.primaryTouchId) {
      this.touchX = e.clientX;
      this.touchY = e.clientY;
      const dx = e.clientX - this.touchStartX;
      const dy = e.clientY - this.touchStartY;
      if (dx * dx + dy * dy > TAP_MOVE_PX * TAP_MOVE_PX) {
        this.primaryMoved = true;
        this.twoFingerArmed = false;
      }
    } else if (this.twoFingerArmed) {
      const dx = e.clientX - point.startX;
      const dy = e.clientY - point.startY;
      if (dx * dx + dy * dy > TAP_MOVE_PX * TAP_MOVE_PX) this.twoFingerArmed = false;
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    this.handleTouchEnd(e, false);
  };

  private readonly onPointerCancel = (e: PointerEvent): void => {
    this.handleTouchEnd(e, true);
  };

  private handleTouchEnd(e: PointerEvent, cancelled: boolean): void {
    if (this.disposed || e.pointerType === 'mouse') return;
    const id = e.pointerId;
    if (!this.touches.has(id)) return;

    this.touches.delete(id);
    try {
      this.canvas.releasePointerCapture?.(id);
    } catch {
      // Ignore: may already be released.
    }
    if (cancelled) this.twoFingerArmed = false;

    if (this.touches.size === 0) {
      const isTap =
        !cancelled && this.twoFingerArmed && nowMs() - this.twoFingerStart <= TWO_FINGER_TAP_MS;
      this.twoFingerArmed = false;
      this.twoFingerStart = 0;
      this.primaryTouchId = null;
      this.touchDragging = false;
      this.primaryMoved = false;
      if (isTap) this.onAction('boost');
      return;
    }

    if (id === this.primaryTouchId) {
      // Promote a remaining finger so a drag can continue.
      let nextId: number | null = null;
      for (const key of this.touches.keys()) {
        nextId = key;
        break;
      }
      if (nextId !== null) {
        const next = this.touches.get(nextId);
        if (next) {
          this.primaryTouchId = nextId;
          this.touchStartX = next.startX;
          this.touchStartY = next.startY;
          this.touchX = next.x;
          this.touchY = next.y;
          this.touchDragging = true;
        }
      }
    }
  }

  private releaseActionPointerCapture(): void {
    this.touches.forEach((_point, id) => {
      try {
        this.canvas.releasePointerCapture?.(id);
      } catch {
        // Ignore.
      }
    });
  }

  // -------------------------------------------------------------------------
  // Gyro tilt
  // -------------------------------------------------------------------------

  private attachTilt(): void {
    if (this.tiltListening || typeof window === 'undefined') return;
    window.addEventListener('deviceorientation', this.onDeviceOrientation);
    this.tiltListening = true;
    this.tiltCalibrating = true;
    this.tiltHasSample = false;
    this.beta = 0;
    this.gamma = 0;
    this.neutralBeta = 0;
    this.neutralGamma = 0;
  }

  private detachTilt(): void {
    if (!this.tiltListening) return;
    if (typeof window !== 'undefined') window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    this.tiltListening = false;
  }

  private clearTiltSample(): void {
    this.tiltHasSample = false;
    this.tiltCalibrating = true;
    this.beta = 0;
    this.gamma = 0;
    this.neutralBeta = 0;
    this.neutralGamma = 0;
  }

  private readonly onDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (this.disposed || !this.tiltEnabled) return;
    const rawBeta = e.beta;
    const rawGamma = e.gamma;
    if (
      typeof rawBeta !== 'number' ||
      typeof rawGamma !== 'number' ||
      !Number.isFinite(rawBeta) ||
      !Number.isFinite(rawGamma)
    ) {
      return;
    }

    let beta = rawBeta;
    let gamma = rawGamma;
    const angle = screenAngle();
    if (angle === 90) {
      const b = -rawGamma;
      const g = rawBeta;
      beta = b;
      gamma = g;
    } else if (angle === 270) {
      const b = rawGamma;
      const g = -rawBeta;
      beta = b;
      gamma = g;
    } else if (angle === 180) {
      beta = -rawBeta;
      gamma = -rawGamma;
    }

    if (this.tiltCalibrating) {
      this.neutralBeta = beta;
      this.neutralGamma = gamma;
      this.tiltCalibrating = false;
    }
    this.beta = beta;
    this.gamma = gamma;
    this.tiltHasSample = true;
  };
}
