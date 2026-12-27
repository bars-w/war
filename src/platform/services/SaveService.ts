import type { SaveStoragePort } from '../contracts/player';

export interface SaveEnvelope<T> {
  readonly schemaVersion: number;
  readonly savedAt: string;
  readonly data: T;
}

export type SaveLoadResult<T> =
  | {
      readonly status: 'ok';
      readonly data: T;
      readonly version: number;
      readonly recoveredFromBackup: boolean;
      readonly migrated: boolean;
    }
  | { readonly status: 'empty' }
  | { readonly status: 'corrupt'; readonly recoveredFromBackup: false }
  | { readonly status: 'incompatible'; readonly version: number | null; readonly recoveredFromBackup: false }
  | { readonly status: 'error'; readonly message: string; readonly recoveredFromBackup: false };

export interface SaveMigration {
  /** Migrate data from `fromVersion` to `fromVersion + 1`. */
  readonly fromVersion: number;
  migrate(data: unknown): unknown;
}

export interface SaveServiceOptions<T> {
  readonly key: string;
  readonly currentVersion: number;
  readonly validate: (value: unknown) => value is T;
  readonly migrations?: readonly SaveMigration[];
  readonly now?: () => Date;
}

/**
 * Versioned, validated, backup-protected save envelope over any storage port.
 * Never overwrites unreadable/incompatible data with defaults and never silently
 * reports a failed write as success.
 */
export class SaveService<T> {
  private readonly storage: SaveStoragePort;
  private readonly options: SaveServiceOptions<T>;

  constructor(storage: SaveStoragePort, options: SaveServiceOptions<T>) {
    this.storage = storage;
    this.options = options;
  }

  get backupKey(): string {
    return `${this.options.key}.backup`;
  }

  async load(): Promise<SaveLoadResult<T>> {
    let raw: string | null;
    try {
      raw = await this.storage.read(this.options.key);
    } catch (error: unknown) {
      return { status: 'error', message: describeError(error), recoveredFromBackup: false };
    }
    if (raw === null) return { status: 'empty' };
    const primary = this.decode(raw, this.options.currentVersion);
    if (primary.kind === 'ok') {
      return {
        status: 'ok',
        data: primary.data,
        version: primary.version,
        recoveredFromBackup: false,
        migrated: primary.migrated,
      };
    }
    if (primary.kind === 'incompatible') {
      return { status: 'incompatible', version: primary.version, recoveredFromBackup: false };
    }

    // Corrupt primary -> try the previous known-good backup, if any.
    try {
      const backupRaw = await this.storage.read(this.backupKey);
      if (backupRaw !== null) {
        const backup = this.decode(backupRaw, this.options.currentVersion);
        if (backup.kind === 'ok') {
          return {
            status: 'ok',
            data: backup.data,
            version: backup.version,
            recoveredFromBackup: true,
            migrated: backup.migrated,
          };
        }
      }
    } catch {
      // The backup read is best-effort; the primary corruption is still reported below.
    }
    return { status: 'corrupt', recoveredFromBackup: false };
  }

  async save(data: T): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
    if (!this.options.validate(data)) return { ok: false, message: 'Refusing to save invalid data' };
    const envelope: SaveEnvelope<T> = {
      schemaVersion: this.options.currentVersion,
      savedAt: (this.options.now ?? (() => new Date()))().toISOString(),
      data,
    };
    try {
      const previous = await this.storage.read(this.options.key);
      if (previous !== null) {
        const decoded = this.decode(previous, this.options.currentVersion);
        if (decoded.kind === 'ok' && !decoded.migrated) {
          await this.storage.write(this.backupKey, previous);
        }
      }
      await this.storage.write(this.options.key, JSON.stringify(envelope));
      return { ok: true };
    } catch (error: unknown) {
      return { ok: false, message: describeError(error) };
    }
  }

  private decode(
    raw: string,
    targetVersion: number,
  ):
    | { kind: 'ok'; data: T; version: number; migrated: boolean }
    | { kind: 'corrupt' }
    | { kind: 'incompatible'; version: number | null } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { kind: 'corrupt' };
    }
    if (
      !isRecord(parsed) ||
      typeof parsed.schemaVersion !== 'number' ||
      !Number.isInteger(parsed.schemaVersion)
    ) {
      return { kind: 'corrupt' };
    }
    const version = parsed.schemaVersion;
    if (version > targetVersion) return { kind: 'incompatible', version };
    if (version < 1) return { kind: 'incompatible', version };
    let data: unknown = parsed.data;
    let current = version;
    let migrated = false;
    while (current < targetVersion) {
      const step = this.options.migrations?.find((item) => item.fromVersion === current);
      if (!step) return { kind: 'incompatible', version };
      try {
        data = step.migrate(data);
      } catch {
        return { kind: 'corrupt' };
      }
      current += 1;
      migrated = true;
    }
    if (!this.options.validate(data)) return { kind: 'corrupt' };
    return { kind: 'ok', data, version: current, migrated };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
