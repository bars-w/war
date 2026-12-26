import { cast } from "../../data/cast.js";
import { studioFighter } from "../characters/fighter.js";
import { maintenanceBay } from "../hangar/bay.js";
import { quality } from "./quality.js";
import { platform } from "../hangar/platform.js";
import { inspection } from "../hangar/inspection.js";
import * as T from "three";
export function light(scene, hero = false) {
  if (hero) {
    const fill = new T.DirectionalLight(0xfff1de, 1.46);
    fill.position.set(-1.6, 1.1, 3.8);
    scene.add(fill);
  }
  let key;

  scene.add(new T.HemisphereLight(0xc0daff, 0x667382, 1.13));
  for (let [x, y, z, c, n] of [
    [-3, 5, 3, 0xfff6df, 3.85],
    [2, 1, -2, 0x65ceff, 6],
    [-3, 0.7, -4, 0xff9635, 4],
    [3, 0.12, 1, 0x8ac5ff, 0.67],
  ]) {
    let l = new T.DirectionalLight(c, n);
    l.position.set(x, y, z);
    if (!key) {
      key = l;
      l.castShadow = true;
      scene.add(l.target);
      const size = hero ? 52 : 640;
      Object.assign(l.shadow.camera, {
        left: -size,
        right: size,
        bottom: -size,
        top: size,
        near: 1,
        far: size * 5,
      });
      l.shadow.camera.updateProjectionMatrix();
      l.shadow.mapSize.set(1024, 1024);
      l.shadow.bias = -0.00015;
      l.shadow.normalBias = hero ? 0.061 : 0.62;
      l.shadow.radius = 2;
    }
    scene.add(l);
  }
  return (x, y) => {
    const s = hero ? 22 : 256;
    key.position.set(x - s * 3, y + s * 5, s * 3);
    key.target.position.set(x, y, 0);
  };
}
export function createView(canvas) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  const fallback = /SwiftShader|llvmpipe/.test(
    renderer
      .getContext()
      .getParameter(
        renderer.getContext().getExtension("WEBGL_debug_renderer_info")
          ?.UNMASKED_RENDERER_WEBGL || renderer.getContext().RENDERER,
      ),
  );
  const resolution = fallback
    ? 1280
    : Math.min(
        2240,
        Math.max(1600, Math.round((innerWidth * devicePixelRatio) / 16) * 16),
      );
  renderer.setSize(resolution, (resolution * 9) / 16, false);
  renderer.autoClear = false;
  const scale = quality(renderer, fallback, resolution);
  const scene = new T.Scene(),
    preview = new T.Scene();
  scene.background = new T.Color(0x84aabc);
  scene.fog = new T.Fog(0x387198, 1400, 2470);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  light(preview, true)(0, 35);
  const moveLight = light(scene);
  const depth = 1400,
    camera = new T.PerspectiveCamera(
      (2 * Math.atan(360 / depth) * 180) / Math.PI,
      16 / 9,
      5,
      4500,
    );
  const portrait = new T.PerspectiveCamera(32, 16 / 9, 2, 500);
  portrait.position.set(-23, 45, 98);
  const bay = maintenanceBay();
  const inspect = inspection();
  const stage = platform(preview);
  const models = new Map();
  let actors = [];
  const weaponsKey = (a) =>
    [
      cast.skin,
      a.wristId,
      ...(a.models ?? []),
      ...[120, 130, 140, 150, 168, 169, 180, 190, 51].map(
        (k) => a.gear?.["s" + k],
      ),
      a.robot,
      a.r,
    ].join("_");
  const pool = new Map();
  function evict(cache, limit, live) {
    if (cache.size <= limit) return;
    for (const [id, entry] of cache) {
      if (live.includes(entry)) continue;
      entry.root.removeFromParent();
      entry.root.traverse((m) => {
        if (m.isSkinnedMesh) m.skeleton.dispose();
        if (
          m.isMesh &&
          !m.isSprite &&
          !m.geometry.userData.studio &&
          m.geometry.type !== "SphereGeometry"
        )
          m.geometry.dispose();
        if (
          m.isSprite ||
          (m.material?.isShaderMaterial && !m.material?.userData?.shared) ||
          m.material?.userData?.personal
        )
          m.material.dispose();
      });
      cache.delete(id);
      break;
    }
  }
  let paint, drawBeacons, turn, droid;
  function prepare(combat) {
    if (turn) return;
    droid = combat.droid;
    turn = combat.arena(scene);
    paint = combat.effects(scene);
    drawBeacons = combat.beacons(scene);
    scene.traverse((obj) => {
      if (obj.isLight) obj.layers.enable(1);
    });
  }
  function draw(state, time, selection, options = {}) {
    let { X, Y, P, B, F, shake } = state,
      menu = selection !== null;
    scale(menu, time);
    renderer.shadowMap.enabled =
      !fallback && document.getElementById("quality").value !== "eco";
    if (!menu) turn(time, menu, state.level, state);
    let zoom = menu ? 1.36 : state.zoom;
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    if (menu) {
      X = 620 + Math.sin(time * 0.12) * 100;
      Y = 326;
      shake = 0;
    }
    // Elevated off-axis camera keeps the combat plane and pointer in exact register.
    const raised = menu ? 0 : 210;
    camera.projectionMatrix.elements[9] =
      (-raised * camera.projectionMatrix.elements[5]) / depth;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    moveLight(X + 640 / zoom, -Y - 360 / zoom);
    camera.position.set(
      X + 640 / zoom + shake * (Math.random() - 0.5),
      -Y - 360 / zoom + raised + shake * (Math.random() - 0.5),
      depth,
    );
    if (
      !menu &&
      (actors.length !== P.length ||
        P.some(
          (a, i) =>
            actors[i]?.weapons !== weaponsKey(a) ||
            actors[i]?.h !== a.h ||
            actors[i]?.main !== a.main,
        ) ||
        actors[0]?.style !== P[0].bonus?.style)
    ) {
      actors.forEach((a) => scene.remove(a.root));
      actors = P.map((a) => {
        let key =
          weaponsKey(a) +
          "-" +
          a.r +
          "-" +
          a.i +
          "-" +
          a.h +
          "-" +
          a.main +
          "-" +
          a.bonus?.style;
        if (!pool.has(key))
          pool.set(key, {
            ...(a.robot
              ? droid(scene, a.robot)
              : studioFighter(scene, a.h, a.r, false, a)),
            h: a.h,
            main: a.main,
            weapons: weaponsKey(a),
            style: a.bonus?.style,
          });
        const rig = pool.get(key);
        scene.add(rig.root);
        return rig;
      });
    }
    evict(pool, 12, actors);

    let stride;
    actors.forEach((rig, i) => {
      const a = P[i];
      if (
        menu ||
        a.x + 160 < X ||
        a.x - 160 > X + 1280 / zoom ||
        a.y + 150 < Y ||
        a.y - 210 > Y + 720 / zoom
      )
        rig.root.visible = false;
      else {
        const phase = rig.pose(a, time);
        if (a === state.p) stride = phase;
      }
    });
    if (!menu) {
      drawBeacons(state.control, time);
      paint(state, false, actors);
    }
    renderer.clear();
    if (menu) bay(renderer, time, options.center);
    else renderer.render(scene, camera);

    if (menu) {
      const id =
        weaponsKey(options) +
        "-" +
        selection +
        "-" +
        options.main +
        "-" +
        options.bonus?.style;
      if (!models.has(id))
        models.set(id, studioFighter(preview, selection, false, true, options));
      evict(models, 4, [models.get(id)]);
      for (const [key, m] of models) m.root.visible = id === key;
      const pose = inspect(selection, time, portrait, options);
      stage(pose);
      models.get(id).pose(pose, time, true);
      renderer.clearDepth();
      renderer.render(preview, portrait);
    }
    return stride;
  }

  draw.prepare = prepare;
  return draw;
}
