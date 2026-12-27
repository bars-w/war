import { test, vi } from "vitest";
import assert from "node:assert/strict";
import { ASSET_MANIFEST as manifest } from "../src/assets/manifest.generated";
import cues from "../src/audio/cues.json" with { type: "json" };
import { effects, placement } from "../src/audio/effects";
import { music, soundtrack } from "../src/audio/score";
import { createMatch } from "../src/features/battle/match/match";
import { families } from "../src/features/arsenal/arsenal";

test("the score and sprite are hashed resources, with isolated clip ranges", () => {
  for (const key of [
    ...Object.keys(music.lobby),
    ...Object.keys(music.match),
    "foley",
  ]) {
    const asset = manifest["audio/" + key];
    assert.ok(asset.size > 0);
    assert.ok(asset.path.endsWith(key + ".mp3"));
  }
  let end = 0;
  for (const [offset, length] of Object.values(cues)) {
    assert.ok(length > 0 && offset - end > 0.03);
    end = offset + length;
  }
});

test("distant shots lose treble and level, with symmetrical stereo positioning", () => {
  const near = placement(66, 0, true),
    east = placement(480, 0, true),
    west = placement(-480, 0, true);
  assert.ok(east.pan > 0 && east.pan < 1);
  assert.equal(east.pan, -west.pan);
  assert.equal(east.gain, west.gain);
  assert.ok(east.gain < near.gain && east.cutoff < near.cutoff);
  assert.ok(placement(0, 300, true).gain < near.gain);
  assert.equal(placement(0, 0, false).gain, 1);
});

test("weapon slots select distinct cues, rotate takes and reserve local feedback", () => {
  const starts = [];
  const gain = { cancelScheduledValues() {}, setTargetAtTime() {} };
  const node = () => ({
    gain,
    connect() {},
    pan: {},
    playbackRate: {},
    start(...args) {
      starts.push(args);
    },
  });
  const ac = {
    createGain: node,
    createBufferSource: node,
    createStereoPanner: node,
  };
  const fx = effects(ac, {}, { bus: {}, score: { gain } });
  for (const [i, name] of families.entries()) {
    fx.play(
      name === "launcher" ? "rocket" : name === "melee" ? "blade" : name,
      { remote: true },
      i,
    );
  }
  assert.equal(new Set(starts.map((s) => s[1])).size, families.length);
  starts.length = 0;
  for (let i = 0; i < 4; i++) fx.play("rifle", { remote: true }, 20 + i * 0.1);
  assert.deepEqual(
    starts.map((s) => s[1]),
    [1, 2, 0, 1].map((i) => cues["rifle" + i][0]),
  );
  fx.play("rifle", { remote: true }, 20.32);
  assert.equal(starts.length, 4);
  fx.play("rifle", {}, 20.32);
  assert.equal(starts.length, 6);
  assert.ok(starts.at(-1)[0] > starts.at(-2)[0]);
  fx.thrust(true, false, 21);
  fx.thrust(true, false, 21.1);
  assert.equal(starts.length, 7);
  assert.equal(starts.at(-1)[1], cues.jet[0]);
});

test("the local handgun reload follows all five animation cues", () => {
  const log = [];
  const game = createMatch(0, (name, data) => {
    if (!data?.remote) log.push(name);
  }, undefined, undefined, undefined, undefined, undefined, undefined, { random: Math.random, now: Date.now });
  game.step(1 / 180, { swap: 2 });
  for (let i = 0; i < 55; i++) game.step(1 / 180);
  game.step(1 / 180, { fire: true });
  game.step(1 / 180, { K: { KeyR: true } });
  for (let i = 0; i < 300; i++) game.step(1 / 180);
  const expected = [
    "draw",
    "handgun",
    "release",
    "out",
    "insert",
    "rack",
    "lock",
  ];
  assert.deepEqual(
    log.filter((key) => expected.includes(key)),
    expected,
  );
});

test("late playback cannot replace the selected track or restart music on pause", async (t) => {
  const players = [],
    queue = [],
    labels = [];
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const ac = {
    currentTime: 0,
    createMediaElementSource: () => ({ connect() {} }),
    createGain: () => ({
      connect() {},
      gain: {
        cancelScheduledValues() {},
        setValueAtTime() {},
        setTargetAtTime() {},
      },
    }),
  };
  class Media {
    constructor() {
      players.push(this);
    }
    play() {
      this.paused = false;
      return new Promise((resolve) => queue.push(resolve));
    }
    pause() {
      this.paused = true;
    }
  }
  const score = soundtrack(
    ac,
    {},
    (key) => key,
    (key) => labels.push(key),
    Media,
  );
  score.sync("lobby", false);
  assert.equal(queue.length, 0);
  score.sync("lobby", true);
  score.select("aurora");
  queue.shift()();
  queue.shift()();
  await Promise.resolve();
  score.sync("match", true);
  queue.shift()();
  await Promise.resolve();
  vi.advanceTimersByTime(1500);
  assert.ok(players[0].paused);
  assert.equal(players[1].src, "audio/slipstream");
  score.sync("match", true);
  assert.equal(queue.length, 0);
  players[1].duration = 180;
  players[1].currentTime = 177;
  players[1].ontimeupdate();
  assert.deepEqual(labels, ["lanterns", "aurora", "slipstream", "furnace"]);
  score.sync("match", false);
  queue.shift()();
  await Promise.resolve();
  vi.advanceTimersByTime(1500);
  assert.ok(players.every((p) => p.paused));
  vi.useRealTimers();
});
