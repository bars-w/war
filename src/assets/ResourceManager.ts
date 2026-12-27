export interface ResourceProgress {
  readonly done: number;
  readonly total: number;
}
export type ProgressListener = (progress: ResourceProgress) => void;

/**
 * A group owns a set of resource ids. Concurrent consumers share the same
 * in-flight promise, stale group results are released, and only unreferenced
 * resources are disposed.
 */
export class ResourceManager<T> {
  readonly pending = new Map<string, Promise<T>>();
  readonly cache = new Map<string, T>();
  readonly groups = new Map<string, ReadonlySet<string>>();
  private closed = false;

  constructor(
    private readonly load: (id: string) => Promise<T>,
    private readonly dispose: (id: string, value: T) => void,
    private readonly retain: (id: string) => boolean = () => false,
  ) {}

  loadAsset(id: string): Promise<T> {
    if (this.closed) return Promise.reject(new Error('ResourceManager is disposed'));
    const cached = this.cache.get(id);
    if (cached !== undefined) return Promise.resolve(cached);
    const existing = this.pending.get(id);
    if (existing) return existing;
    const job = Promise.resolve()
      .then(() => this.load(id))
      .then((value) => {
        if (this.closed) {
          this.dispose(id, value);
          return value;
        }
        this.cache.set(id, value);
        return value;
      })
      .finally(() => {
        this.pending.delete(id);
      });
    this.pending.set(id, job);
    return job;
  }

  getProgress(group: string): ResourceProgress {
    const ids = this.groups.get(group) ?? new Set<string>();
    return { total: ids.size, done: [...ids].filter((id) => this.cache.has(id)).length };
  }

  async loadGroup(group: string, ids: Iterable<string>, notify: ProgressListener = () => {}): Promise<void> {
    const members = new Set(ids);
    const previous = this.groups.get(group);
    this.groups.set(group, members);
    previous?.forEach((id) => this.releaseUnused(id));
    const queue = [...members];
    const current = (): boolean => this.groups.get(group) === members;
    notify(this.getProgress(group));
    const worker = async (): Promise<void> => {
      while (queue.length && current()) {
        const id = queue.shift();
        if (id === undefined) break;
        await this.loadAsset(id);
        if (current()) notify(this.getProgress(group));
        else this.releaseUnused(id);
      }
    };
    const results = await Promise.allSettled([worker(), worker(), worker()]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }

  retry(group: string, notify: ProgressListener = () => {}): Promise<void> {
    const ids = this.groups.get(group);
    if (!ids) throw new Error(`Unknown group ${group}`);
    return this.loadGroup(group, ids, notify);
  }

  releaseUnused(id: string): void {
    const value = this.cache.get(id);
    if (value === undefined || this.retain(id)) return;
    for (const group of this.groups.values()) if (group.has(id)) return;
    this.dispose(id, value);
    this.cache.delete(id);
  }

  releaseGroup(group: string): void {
    const ids = this.groups.get(group);
    this.groups.delete(group);
    ids?.forEach((id) => this.releaseUnused(id));
  }

  /**
   * Final teardown for application/hot-reload disposal. Ignores group pins and
   * session retention, disposes cached values once, and disposes late results
   * that were already in flight. No new loads are accepted afterwards.
   */
  disposeAll(): void {
    if (this.closed) return;
    this.closed = true;
    this.groups.clear();
    const values = [...this.cache.entries()];
    this.cache.clear();
    this.pending.clear();
    for (const [id, value] of values) this.dispose(id, value);
  }
}
