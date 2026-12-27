import { describe, expect, test } from 'vitest';
import { ResourceManager } from './ResourceManager';

describe('ResourceManager final teardown', () => {
  test('disposeAll releases retained groups and rejects new loads', async () => {
    const disposed: string[] = [];
    const manager = new ResourceManager<string>(
      (id) => Promise.resolve(id),
      (id) => disposed.push(id),
      (id) => id.startsWith('model/'),
    );
    await manager.loadGroup('scene', ['model/a', 'model/b', 'texture/c']);
    manager.disposeAll();
    manager.disposeAll();
    expect(disposed.sort()).toEqual(['model/a', 'model/b', 'texture/c']);
    expect(manager.cache.size).toBe(0);
    await expect(manager.loadAsset('later')).rejects.toThrow('disposed');
  });

  test('a result that finishes after disposeAll is disposed instead of cached', async () => {
    let resolveLoad: ((value: string) => void) | undefined;
    const disposed: string[] = [];
    const manager = new ResourceManager<string>(
      () =>
        new Promise<string>((resolve) => {
          resolveLoad = resolve;
        }),
      (id) => disposed.push(id),
      () => true,
    );
    const pending = manager.loadAsset('model/late');
    await Promise.resolve();
    manager.disposeAll();
    resolveLoad?.('model/late');
    await expect(pending).resolves.toBe('model/late');
    expect(disposed).toEqual(['model/late']);
    expect(manager.cache.size).toBe(0);
  });
});
