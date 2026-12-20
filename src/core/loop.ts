/**
 * requestAnimationFrame loop with clamped, frame-rate independent delta time.
 *
 * OWNER: lead. Workers must not edit this file.
 */

export type FrameCallback = (dt: number, elapsed: number) => void;

/** Largest delta handed to game code. Prevents huge jumps after tab switches / hitches. */
export const MAX_DELTA = 0.05;

export class GameLoop {
  private rafId = 0;
  private lastTime = 0;
  private running = false;
  private elapsed = 0;
  /** Smoothed frame duration in ms (exponential moving average). */
  private smoothFrameMs = 16.7;

  constructor(
    private readonly update: FrameCallback,
    private readonly render: FrameCallback,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  /** Seconds of simulated time accumulated since `start()`. */
  get time(): number {
    return this.elapsed;
  }

  /** Smoothed frame duration (ms). Pass to `QualityManager.sample()`. */
  get frameMs(): number {
    return this.smoothFrameMs;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);

    if (this.lastTime === 0) {
      this.lastTime = now;
      // Render the very first frame with dt = 0.
      this.render(0, this.elapsed);
      return;
    }

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    const rawMs = rawDt * 1000;
    if (rawMs > 0 && rawMs < 250) {
      this.smoothFrameMs += (rawMs - this.smoothFrameMs) * 0.08;
    }

    const dt = Math.min(Math.max(rawDt, 0), MAX_DELTA);
    this.elapsed += dt;

    this.update(dt, this.elapsed);
    this.render(dt, this.elapsed);
  };
}
