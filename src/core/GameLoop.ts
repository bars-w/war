import { guardDelta } from './math';

export interface GameLoopOptions {
  readonly onTick: (deltaSeconds: number, nowMs: number) => void;
  readonly onError?: (error: unknown) => void;
  readonly maxDeltaSeconds?: number;
}

/**
 * One RAF owner for the whole game. Time is clamped, invalid deltas are ignored,
 * stop() is idempotent, and start() always resets the timestamp to avoid catch-up spikes.
 */
export class GameLoop {
  private readonly options: GameLoopOptions;
  private readonly maxDelta: number;
  private frameHandle = 0;
  private running = false;
  private lastMs = 0;

  constructor(options: GameLoopOptions) {
    this.options = options;
    this.maxDelta = options.maxDeltaSeconds ?? 0.05;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastMs = performance.now();
    this.frameHandle = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    if (this.frameHandle !== 0) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = 0;
    }
  }

  private readonly frame = (nowMs: number): void => {
    if (!this.running) return;
    this.frameHandle = requestAnimationFrame(this.frame);
    const rawSeconds = (nowMs - this.lastMs) / 1000;
    this.lastMs = nowMs;
    const delta = guardDelta(rawSeconds, this.maxDelta);
    try {
      this.options.onTick(delta, nowMs);
    } catch (error: unknown) {
      this.stop();
      this.options.onError?.(error);
    }
  };
}
