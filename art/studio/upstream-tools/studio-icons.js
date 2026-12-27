import * as T from "three";
import { loadStudio, instance } from "../src/resources/assets.js";
import { sampler } from "../src/render/characters/fitting.mjs";
import { catalog } from "../src/data/catalog.mjs";
import { slots } from "../src/data/cast.js";

const render = new T.WebGLRenderer({
  alpha: true,
  antialias: true,
  preserveDrawingBuffer: true,
});
const scene = new T.Scene();
window.iconsReady = loadStudio().then(() => {
  window.iconIds = [
    ...slots,
    ...catalog.slice(0, 17).flatMap((i) => [i.id, i.id + "_Skin"]),
  ];
  window.iconFor = (id) => {
    const hero = slots.includes(id);
    render.setSize(hero ? 384 : 360, hero ? 384 : 140);
    const asset = instance(hero ? id + "_Lite" : id);
    const body = asset.scene;
    scene.clear();
    scene.add(body);
    if (hero) {
      sampler(asset).sample("CH_IDLE", 0.5);
      body.rotation.y = 0.36;
    }
    const box = new T.Box3().setFromObject(body, true),
      center = box.getCenter(new T.Vector3()),
      size = box.getSize(new T.Vector3());
    const height = hero ? 0.47 : Math.max(size.y, (size.x * 140) / 360) * 1.07;
    if (hero)
      center
        .copy(body.getObjectByName("Head").getWorldPosition(new T.Vector3()))
        .add(new T.Vector3(0, 0.067, 0));
    const aspect = hero ? 1 : 360 / 140;
    const camera = new T.OrthographicCamera(
      (-aspect * height) / 2,
      (aspect * height) / 2,
      height / 2,
      -height / 2,
      0.01,
      12,
    );
    camera.position.copy(center);
    camera.position.z += 4;
    render.render(scene, camera);
    return render.domElement.toDataURL();
  };
});
