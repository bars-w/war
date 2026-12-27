export type WarMode = 'menu' | 'loading' | 'match';
export type WarResultCue = 'victory' | 'defeat' | 'check';

/** Simulation step fixed by the upstream game loop: exactly 180 Hz. */
export const FIXED_STEP_SECONDS = 1 / 180;
/** Largest frame delta accepted by the application loop (120 ms). */
export const MAX_FRAME_SECONDS = 0.12;

/**
 * Pure orchestration state: screen phase, shared async request generation and
 * preview readiness. A single generation counter invalidates stale match and
 * preview loads, mirroring the original module-scoped `request` token.
 */
export class WarAppState {
  private currentMode: WarMode = 'menu';
  private generation = 0;
  private previewKey = '';
  private ready = false;

  get mode(): WarMode {
    return this.currentMode;
  }

  get previewAssetKey(): string {
    return this.previewKey;
  }

  get isPreviewReady(): boolean {
    return this.ready;
  }

  enterMenu(): void {
    this.currentMode = 'menu';
  }

  enterMatch(): void {
    this.currentMode = 'match';
  }

  beginMatchLoad(): number {
    this.currentMode = 'loading';
    return this.nextGeneration();
  }

  beginPreviewLoad(): number {
    this.ready = false;
    return this.nextGeneration();
  }

  /** Invalidates every in-flight load (used when leaving or disposing the app). */
  invalidate(): void {
    this.nextGeneration();
  }

  isCurrent(token: number): boolean {
    return token === this.generation;
  }

  isPreviewCurrent(key: string): boolean {
    return this.ready && this.previewKey === key;
  }

  completePreview(token: number, key: string): boolean {
    if (!this.isCurrent(token)) return false;
    this.previewKey = key;
    this.ready = true;
    return true;
  }

  dispose(): void {
    this.nextGeneration();
    this.previewKey = '';
    this.ready = false;
  }

  private nextGeneration(): number {
    this.generation += 1;
    return this.generation;
  }
}

/** Fixed-step accumulator. `advance` returns how many 1/180 s steps fit. */
export class FixedStepAccumulator {
  private residual = 0;

  constructor(private readonly stepSeconds: number = FIXED_STEP_SECONDS) {}

  get remainder(): number {
    return this.residual;
  }

  reset(): void {
    this.residual = 0;
  }

  advance(elapsedSeconds: number): number {
    this.residual += elapsedSeconds;
    let steps = 0;
    while (this.residual >= this.stepSeconds) {
      this.residual -= this.stepSeconds;
      steps += 1;
    }
    return steps;
  }
}

/** Result sting for a finished non-trial match; score[0] is the player. */
export function resultCue(score: readonly number[]): WarResultCue {
  const rival = Math.max(...score.slice(1));
  const own = score[0];
  if (own === undefined) return 'check';
  if (own > rival) return 'victory';
  if (own < rival) return 'defeat';
  return 'check';
}

/** Backing-store HUD size: 16 px aligned, clamped to 1280..2560, 16:9 height. */
export function hudSize(
  clientWidth: number,
  devicePixelRatio: number,
): { readonly width: number; readonly height: number } {
  const width = Math.max(1280, Math.min(2560, Math.round((clientWidth * (devicePixelRatio || 1)) / 16) * 16));
  return { width, height: (width * 9) / 16 };
}
