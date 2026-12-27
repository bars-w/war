import { describe, expect, it } from 'vitest';
import { SaveService, type SaveMigration } from '../../src/platform/services/SaveService';
import { MemoryStorage } from '../../src/platform/testing/TestPlatformAdapter';

interface Progress {
  readonly bestTimeMs: number | null;
  readonly quality: 'auto' | 'low' | 'medium' | 'high' | 'ultra';
  readonly muted: boolean;
}

const QUALITIES = new Set(['auto', 'low', 'medium', 'high', 'ultra']);

function isProgress(value: unknown): value is Progress {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.bestTimeMs === null ||
      (typeof candidate.bestTimeMs === 'number' &&
        Number.isFinite(candidate.bestTimeMs) &&
        candidate.bestTimeMs >= 0)) &&
    typeof candidate.quality === 'string' &&
    QUALITIES.has(candidate.quality) &&
    typeof candidate.muted === 'boolean'
  );
}

const migrations: readonly SaveMigration[] = [
  {
    fromVersion: 1,
    migrate(value: unknown): unknown {
      if (typeof value !== 'object' || value === null) throw new Error('bad v1 data');
      const old = value as Record<string, unknown>;
      return { bestTimeMs: old.bestTimeMs ?? null, quality: 'auto', muted: false };
    },
  },
];

function service(storage: MemoryStorage): SaveService<Progress> {
  return new SaveService(storage, {
    key: 'progress',
    currentVersion: 2,
    validate: isProgress,
    migrations,
    now: () => new Date('2026-12-27T00:00:00.000Z'),
  });
}

describe('SaveService', () => {
  it('returns empty for a fresh profile and saves a versioned envelope', async () => {
    const storage = new MemoryStorage();
    const saves = service(storage);
    expect(await saves.load()).toEqual({ status: 'empty' });
    const progress: Progress = { bestTimeMs: 42_100, quality: 'high', muted: false };
    expect(await saves.save(progress)).toEqual({ ok: true });
    const raw = storage.values.get('progress');
    expect(raw).toBeDefined();
    const envelope = JSON.parse(raw ?? '{}') as { schemaVersion: number; savedAt: string; data: Progress };
    expect(envelope.schemaVersion).toBe(2);
    expect(envelope.savedAt).toBe('2026-12-27T00:00:00.000Z');
    expect(await saves.load()).toMatchObject({
      status: 'ok',
      data: progress,
      migrated: false,
      recoveredFromBackup: false,
    });
  });

  it('migrates older data through ordered migrations and reports migration', async () => {
    const storage = new MemoryStorage();
    storage.values.set(
      'progress',
      JSON.stringify({ schemaVersion: 1, savedAt: 'x', data: { bestTimeMs: 87_000 } }),
    );
    expect(await service(storage).load()).toMatchObject({
      status: 'ok',
      migrated: true,
      data: { bestTimeMs: 87_000, quality: 'auto', muted: false },
    });
  });

  it('keeps the previous good save as backup and recovers from corrupt primary', async () => {
    const storage = new MemoryStorage();
    const saves = service(storage);
    const first: Progress = { bestTimeMs: 60_000, quality: 'medium', muted: false };
    const second: Progress = { bestTimeMs: 51_000, quality: 'high', muted: true };
    await saves.save(first);
    await saves.save(second);
    expect(JSON.parse(storage.values.get(saves.backupKey) ?? '{}')).toMatchObject({ data: first });
    storage.values.set('progress', '{definitely not json');
    const recovered = await saves.load();
    expect(recovered).toEqual({
      status: 'ok',
      data: first,
      version: 2,
      recoveredFromBackup: true,
      migrated: false,
    });
  });

  it('refuses to mask incompatible future saves with old backup data', async () => {
    const storage = new MemoryStorage();
    const saves = service(storage);
    await saves.save({ bestTimeMs: 1000, quality: 'low', muted: false });
    await saves.save({ bestTimeMs: 900, quality: 'low', muted: false });
    storage.values.set(
      'progress',
      JSON.stringify({ schemaVersion: 3, savedAt: 'future', data: { unknown: true } }),
    );
    expect(await saves.load()).toEqual({ status: 'incompatible', version: 3, recoveredFromBackup: false });
    expect(storage.values.get('progress')).toContain('"schemaVersion":3');
  });

  it('reports corrupt data when neither primary nor backup validates', async () => {
    const storage = new MemoryStorage();
    storage.values.set('progress', '{"schemaVersion":2,"data":{"bad":true}}');
    expect(await service(storage).load()).toEqual({ status: 'corrupt', recoveredFromBackup: false });
  });

  it('rejects invalid values before touching storage', async () => {
    const storage = new MemoryStorage();
    const saves = service(storage);
    await saves.save({ bestTimeMs: 1000, quality: 'low', muted: false });
    const original = storage.values.get('progress');
    const invalid = { bestTimeMs: -10, quality: 'high', muted: false } as Progress;
    expect(await saves.save(invalid)).toEqual({ ok: false, message: 'Refusing to save invalid data' });
    expect(storage.values.get('progress')).toBe(original);
  });

  it('does not overwrite a corrupt primary with defaults and surfaces read/write errors', async () => {
    const storage = new MemoryStorage();
    const saves = service(storage);
    storage.values.set('progress', 'broken');
    storage.failures.failWrite = true;
    expect(await saves.save({ bestTimeMs: 10, quality: 'auto', muted: false })).toMatchObject({ ok: false });
    expect(storage.values.get('progress')).toBe('broken');
    storage.failures.failWrite = false;
    storage.failures.failRead = true;
    expect(await saves.load()).toMatchObject({ status: 'error', recoveredFromBackup: false });
  });

  it('reports failed backup write without corrupting primary', async () => {
    const storage = new MemoryStorage();
    const saves = service(storage);
    await saves.save({ bestTimeMs: 5000, quality: 'low', muted: false });
    const original = storage.values.get('progress');
    storage.failures.failWrite = true;
    const result = await saves.save({ bestTimeMs: 4000, quality: 'low', muted: false });
    expect(result.ok).toBe(false);
    expect(storage.values.get('progress')).toBe(original);
  });
});
