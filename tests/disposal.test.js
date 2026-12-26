import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Texture,
  Group,
  Mesh,
  InstancedMesh,
  BoxGeometry,
  MeshBasicMaterial,
} from "three";
import { disposeRoom } from "../src/render/engine/dispose.js";
test("arena changes release owned GPU objects once and preserve shared geometry and textures", () => {
  const scene = new Group(),
    shared = new Texture(),
    body = new BoxGeometry();
  shared.userData.shared = true;
  body.userData.studio = true;
  let freed = 0;
  for (const asset of [shared, body])
    asset.addEventListener("dispose", () =>
      assert.fail("shared asset disposed"),
    );
  for (let i = 0; i < 20; i++) {
    const root = new Group();
    scene.add(root);
    const local = new Texture();
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial({ map: shared, alphaMap: local });
    const instances = new InstancedMesh(geometry, material, 2);
    for (const asset of [geometry, material, local, instances])
      asset.addEventListener("dispose", () => freed++);
    root.add(
      instances,
      new Mesh(geometry, material),
      new Mesh(geometry, material),
      new Mesh(body, material),
    );
    disposeRoom(root);
    assert.equal(scene.children.length, 0);
    assert.equal(freed, (i + 1) * 4);
  }
});
