export type PauseReason = 'user' | 'focus' | 'ad' | 'system';
export type PauseListener = (paused: boolean, reasons: ReadonlySet<PauseReason>) => void;

/** Independent pause reasons compose safely: an ad never cancels a user or focus pause. */
export class PauseState {
  private readonly reasons = new Set<PauseReason>();
  private readonly listeners = new Set<PauseListener>();

  get isPaused(): boolean {
    return this.reasons.size > 0;
  }

  has(reason: PauseReason): boolean {
    return this.reasons.has(reason);
  }

  snapshot(): ReadonlySet<PauseReason> {
    return new Set(this.reasons);
  }

  set(reason: PauseReason, active: boolean): boolean {
    const had = this.reasons.has(reason);
    if (had === active) return false;
    if (active) this.reasons.add(reason);
    else this.reasons.delete(reason);
    this.emit();
    return true;
  }

  clear(): void {
    if (this.reasons.size === 0) return;
    this.reasons.clear();
    this.emit();
  }

  subscribe(listener: PauseListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(this.isPaused, snapshot);
  }
}
