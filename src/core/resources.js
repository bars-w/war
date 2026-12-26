// A group owns a set of IDs. Concurrent consumers share the same in-flight promise.
export class ResourceManager {
  /**
   * @param {(id:string)=>Promise<any>} load
   * @param {(id:string, value:any)=>void} dispose
   * @param {(id:string)=>boolean} retain
   */
  constructor(load, dispose, retain = () => false) {
    this.retain = retain;
    this.load = load;
    this.dispose = dispose;
    /** @type {Map<string,Promise<any>>} */
    this.pending = new Map();
    /** @type {Map<string,any>} */
    this.cache = new Map();
    /** @type {Map<string,Set<string>>} */
    this.groups = new Map();
  }
  /** @param {string} id */
  loadAsset(id) {
    if (this.cache.has(id)) return Promise.resolve(this.cache.get(id));
    const existing = this.pending.get(id);
    if (existing) return existing;
    const job = Promise.resolve()
      .then(() => this.load(id))
      .then((value) => {
        this.cache.set(id, value);
        return value;
      })
      .finally(() => this.pending.delete(id));
    this.pending.set(id, job);
    return job;
  }
  /** @param {string} group */
  getProgress(group) {
    const ids = this.groups.get(group) ?? new Set();
    return {
      total: ids.size,
      done: [...ids].filter((id) => this.cache.has(id)).length,
    };
  }
  /** @param {string} group @param {Iterable<string>} ids @param {(progress:{done:number,total:number})=>void} notify */
  async loadGroup(group, ids, notify = () => {}) {
    const members = new Set(ids);
    const previous = this.groups.get(group);
    this.groups.set(group, members);
    previous?.forEach((id) => this.releaseUnused(id));
    const queue = [...members];
    const current = () => this.groups.get(group) === members;
    notify(this.getProgress(group));
    const worker = async () => {
      while (queue.length && current()) {
        const id = queue.shift();
        if (id === undefined) break;
        await this.loadAsset(id);
        if (current()) notify(this.getProgress(group));
        else this.releaseUnused(id);
      }
    };
    const results = await Promise.allSettled([worker(), worker(), worker()]);
    for (const result of results)
      if (result.status === "rejected") throw result.reason;
  }
  /** @param {string} group @param {(progress:{done:number,total:number})=>void} notify */
  retry(group, notify = () => {}) {
    const ids = this.groups.get(group);
    if (!ids) throw Error("Unknown group " + group);
    return this.loadGroup(group, ids, notify);
  }
  /** @param {string} id */
  releaseUnused(id) {
    if (!this.cache.has(id) || this.retain(id)) return;
    for (const group of this.groups.values()) if (group.has(id)) return;
    this.dispose(id, this.cache.get(id));
    this.cache.delete(id);
  }
  /** @param {string} group */
  releaseGroup(group) {
    const ids = this.groups.get(group);
    this.groups.delete(group);
    ids?.forEach((id) => this.releaseUnused(id));
  }
}
