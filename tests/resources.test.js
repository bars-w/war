import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { ResourceManager } from "../src/core/resources.js";
import { decodeModel } from "../src/resources/assets.js";
import {
  hangarAssets,
  matchAssets,
  mapAssets,
} from "../src/resources/groups.js";
import { levels } from "../src/data/levels.js";
import { createMatch } from "../src/game/match/match.js";
import { rules } from "../src/game/modes/domination.js";
import { freshProfile, spec } from "../src/game/progression/career.js";
import manifest from "../.generated/manifest.json" with { type: "json" };
import mock from "../src/platforms/test.js";

test("concurrent loads share requests and release only unreferenced assets", async () => {
  const loads = [],
    disposed = [];
  const manager = new ResourceManager(
    async (id) => {
      loads.push(id);
      return id;
    },
    (id) => disposed.push(id),
  );
  await Promise.all([
    manager.loadGroup("room", ["metal", "wood", "metal"]),
    manager.loadGroup("hero", ["metal"]),
  ]);
  assert.deepEqual(loads, ["metal", "wood"]);
  assert.deepEqual(manager.getProgress("room"), { done: 2, total: 2 });
  await manager.loadGroup("room", ["glass"]);
  assert.deepEqual(disposed, ["wood"]);
  manager.releaseGroup("hero");
  assert.deepEqual(disposed, ["wood", "metal"]);
});
test("retry keeps successful loads and retries failed requests", async () => {
  let failed = false;
  const calls = [];
  const manager = new ResourceManager(
    async (id) => {
      calls.push(id);
      if (id === "missing" && !failed) {
        failed = true;
        throw Error("offline");
      }
      return id;
    },
    () => {},
  );
  await assert.rejects(manager.loadGroup("scene", ["a", "missing"]), /offline/);
  await manager.retry("scene");
  assert.deepEqual(calls, ["a", "missing", "missing"]);
});
test("late result after changing selection does not replace active preview", async () => {
  let finish;
  const manager = new ResourceManager(
    (id) =>
      id === "old"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(id),
    () => {},
  );
  const old = manager.loadGroup("preview", ["old"]);
  await manager.loadGroup("preview", ["new"]);
  finish("old");
  await old;
  assert.deepEqual([...manager.cache.keys()], ["new"]);
});
test("raw gzip and server-decoded GLBs are both supported", async () => {
  const bytes = Uint8Array.of(103, 108, 84, 70);
  assert.deepEqual(await decodeModel(gzipSync(bytes)), bytes);
  assert.equal(await decodeModel(bytes), bytes);
});
test("all four initial previews fit one Lite body and two attachments", () => {
  for (let hero = 0; hero < 4; hero++) {
    const ids = hangarAssets(hero, freshProfile().kit);
    assert.equal(ids.filter((id) => id.startsWith("models/")).length, 3);
    assert.equal(ids.filter((id) => id.endsWith("_Lite")).length, 1);
    assert.ok(ids.every((id) => manifest[id] && !id.includes("Distance")));
  }
});
test("all maps and modes have complete asset groups, including reserve preset", () => {
  const profile = freshProfile();
  for (const level of levels) {
    assert.ok(manifest["maps/map-" + level.id]);
    for (const type of Object.keys(rules)) {
      const bonus = {
        ...spec(profile),
        presets: [{ kit: { ...profile.kit, deviceId: 4, wristId: 4 } }],
      };
      const game = createMatch(
        0,
        undefined,
        profile.kit,
        bonus,
        type,
        level.id,
      );
      const ids = matchAssets(game.state);
      assert.ok(
        ids.every((id) => manifest[id] && !id.endsWith("_Lite")),
        level.id + type,
      );
      assert.ok(ids.includes("models/S-5") && ids.includes("models/WH-6"));
      assert.deepEqual(
        ids.filter((id) => id.startsWith("textures/")),
        mapAssets(level),
      );
    }
  }
  assert.ok(
    !mapAssets(levels.find((l) => l.id === "polar")).includes("textures/city"),
  );
});
test("test platform works without browser storage or a vendor SDK", () => {
  assert.equal(mock.storage.getItem("test"), null);
  mock.storage.setItem("test", "saved");
  assert.equal(mock.storage.getItem("test"), "saved");
  assert.equal(mock.capabilities.ads, false);
});
