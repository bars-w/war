import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Vector3 } from "three";
import { weapons, weaponSlot, playable } from "../src/game/equipment/arsenal.js";
import { catalog } from "../src/data/catalog.mjs";
import { slots, weaponItem } from "../src/data/cast.js";
import { motion, clipTime } from "../src/render/characters/animation.js";
import { fit, sampler, displayBody } from "../src/render/characters/fitting.mjs";
import { reloadPose, bladeMotion } from "../src/game/characters/motion.js";

async function load(id) {
  const buf = gunzipSync(readFileSync("assets/models/" + id + ".glb.gz"));
  return new GLTFLoader().parseAsync(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
    "",
  );
}

test("all playable equipment maps to Studio weapons with both thumbnail finishes", () => {
  const models = new Set();
  for (const spec of weapons.filter((w) => playable(w.TypeId))) {
    const item = weaponItem(weaponSlot(spec), spec);
    assert.ok(item?.skin, spec.TypeId.toString());
    models.add(item.id);
  }
  assert.equal(models.size, 17);
  for (const id of models)
    for (const finish of ["", "_Skin"]) {
      assert.equal(
        readFileSync("assets/icons/" + id + finish + ".png")
          .subarray(1, 4)
          .toString(),
        "PNG",
      );
    }
});

test("in-game and hangar rigs have movement clips and hold every Studio weapon", async () => {
  const props = [];
  for (const item of catalog.slice(0, 17))
    for (const suffix of ["", "_Skin"]) {
      const { scene } = await load(item.id + suffix);
      props.push({ item, scene });
    }
  for (const [h, name] of slots.entries())
    for (const lod of ["_Distance", "_Lite"]) {
      const hero = await load(name + lod);
      const { nodes, sample } = sampler(hero);
      displayBody(hero.scene);
      assert.ok(nodes.WristModule);
      const standing = { h, ground: true, u: 0, v: 0, phase: 1, face: 1 };
      const states = [
        {},
        { dead: 3 },
        { snare: 0.2 },
        { stun: 0.3 },
        { u: 300 },
        { u: -300 },
        { crouch: 1 },
        { crouch: 1, u: 80 },
        { land: 0.14 },
        { land: 0.2, impact: 1 },
        { ground: false, v: 5 },
        { ground: false, v: -5 },
        { ground: false, jet: true },
        { ground: false, jet: true, v: -310 },
        { ground: false, jet: true, u: -300 },
        { ground: false, jet: true, u: 300 },
        { ground: false, wall: true },
        { ground: false, flip: 0.2 },
        { ground: false, kickOff: 0.12 },
        ...Array.from({ length: 8 }, (_, j) => ({
          ground: false,
          dash: 0.1,
          du: Math.cos((j * Math.PI) / 4),
          dv: Math.sin((j * Math.PI) / 4),
        })),
      ];
      for (const state of states)
        for (const flying of [0, 0.45]) {
          const a = { ...standing, ...state };
          const action = motion(a, flying),
            clip = hero.animations.find((c) => c.name === action);
          assert.ok(clip, name + " " + action);
          const time = clipTime(clip, a, 0.24);
          assert.ok(time >= 0 && time <= clip.duration);
          sample(action, time);
          hero.scene.updateMatrixWorld(true);
          for (const node of Object.values(nodes))
            assert.ok(node.matrixWorld.elements.every(Number.isFinite));
        }
      for (const { item, scene } of props)
        for (const aim of [0, 1]) {
          sample("CH_IDLE", 0.5);
          fit(nodes, scene, item, {
            aim,
            pitch: aim ? 0 : -0.39,
            yaw: aim ? 0 : 0.64,
            bore: 1.28,
            recoil: 0,
            load: reloadPose(0),
            slash: bladeMotion(0),
          });
          for (const grip of ["GripR", "GripL"]) {
            const marker = scene.getObjectByName(grip);
            if (!marker && grip === "GripL") continue;
            const err = nodes[grip]
              .getWorldPosition(new Vector3())
              .distanceTo(marker.getWorldPosition(new Vector3()));
            assert.ok(err < 0.001, [name, item.id, aim, grip, err].join(" "));
          }
        }
    }
});

test("the five wrist modules and five deployables are animated", async () => {
  for (const item of catalog.slice(17)) {
    const asset = await load(item.id);
    const { sample, nodes } = sampler(asset);
    assert.ok(nodes[item.type === 3 ? "WristModule" : "HeadUnit"]);
    assert.ok(asset.animations.length >= (item.type === 3 ? 1 : 3));
    for (const clip of asset.animations) {
      sample(clip.name, clip.duration * 0.5);
      asset.scene.updateMatrixWorld(true);
      for (const node of Object.values(nodes))
        assert.ok(node.matrixWorld.elements.every(Number.isFinite));
    }
  }
});
