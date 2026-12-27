import { test } from 'vitest';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { ResourceManager } from '../src/assets/ResourceManager';
import { decodeModel } from '../src/resources/assets';
import { hangarAssets, matchAssets, mapAssets } from '../src/resources/groups';
import { levels } from '../src/features/arena/config';
import { createMatch } from '../src/features/battle/match/match';
import { rules } from '../src/features/battle/modes/domination';
import { freshProfile, spec } from '../src/features/career/career';
import type { CombatBonus } from '../src/features/battle/match/model';
import { assetEntry, at, must } from './helpers/runtime';

test('concurrent loads share requests and release only unreferenced assets', async () => {
  const loads: string[] = [],
    disposed: string[] = [];
  const manager = new ResourceManager(
    (id) => {
      loads.push(id);
      return Promise.resolve(id);
    },
    (id) => disposed.push(id),
  );
  await Promise.all([
    manager.loadGroup('room', ['metal', 'wood', 'metal']),
    manager.loadGroup('hero', ['metal']),
  ]);
  assert.deepEqual(loads, ['metal', 'wood']);
  assert.deepEqual(manager.getProgress('room'), { done: 2, total: 2 });
  await manager.loadGroup('room', ['glass']);
  assert.deepEqual(disposed, ['wood']);
  manager.releaseGroup('hero');
  assert.deepEqual(disposed, ['wood', 'metal']);
});
test('retry keeps successful loads and retries failed requests', async () => {
  let failed = false;
  const calls: string[] = [];
  const manager = new ResourceManager(
    (id) => {
      calls.push(id);
      if (id === 'missing' && !failed) {
        failed = true;
        throw Error('offline');
      }
      return Promise.resolve(id);
    },
    () => {},
  );
  await assert.rejects(manager.loadGroup('scene', ['a', 'missing']), /offline/);
  await manager.retry('scene');
  assert.deepEqual(calls, ['a', 'missing', 'missing']);
});
test('late result after changing selection does not replace active preview', async () => {
  let finish: ((value: string) => void) | undefined;
  const manager = new ResourceManager(
    (id) =>
      id === 'old'
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(id),
    () => {},
  );
  const old = manager.loadGroup('preview', ['old']);
  await manager.loadGroup('preview', ['new']);
  must(finish, 'pending loader')('old');
  await old;
  assert.deepEqual([...manager.cache.keys()], ['new']);
});
test('raw gzip and server-decoded GLBs are both supported', async () => {
  const bytes = Uint8Array.of(103, 108, 84, 70);
  assert.deepEqual(await decodeModel(gzipSync(bytes)), bytes);
  assert.equal(await decodeModel(bytes), bytes);
});
test('all four initial previews fit one Lite body and two attachments', () => {
  for (let hero = 0; hero < 4; hero++) {
    const ids = hangarAssets(hero, freshProfile().kit);
    assert.equal(ids.filter((id) => id.startsWith('models/')).length, 3);
    assert.equal(ids.filter((id) => id.endsWith('_Lite')).length, 1);
    assert.ok(ids.every((id) => assetEntry(id) && !id.includes('Distance')));
  }
});
test('all maps and modes have complete asset groups, including reserve preset', () => {
  const profile = freshProfile();
  for (const level of levels) {
    assert.ok(assetEntry('maps/map-' + level.id));
    for (const type of Object.keys(rules)) {
      const bonus = {
        ...spec(profile),
        presets: [{ kit: { ...profile.kit, deviceId: 4, wristId: 4 } }],
      } as unknown as CombatBonus;
      const game = createMatch(0, undefined, profile.kit, bonus, type, level.id, undefined, undefined, {
        random: Math.random,
        now: Date.now,
      });
      const ids = matchAssets(game.state);
      assert.ok(
        ids.every((id) => assetEntry(id) && !id.endsWith('_Lite')),
        level.id + type,
      );
      assert.ok(ids.includes('models/S-5') && ids.includes('models/WH-6'));
      assert.deepEqual(
        ids.filter((id) => id.startsWith('textures/')),
        mapAssets(level),
      );
    }
  }
  assert.ok(mapAssets(at(levels, 0)).includes('textures/rooms'));
});
