import { disposeRoom } from "../engine/dispose.js";
import { station } from "./station.js";
import { supports } from "./ironwork.js";
import { frontier } from "./frontier.js";
import { outerDeck } from "./skyline.js";
import { turbines } from "./reactor.js";
import { rail } from "../engine/acrobatics.js";
import { machinery, atmosphere } from "./dock.js";
import * as T from "three";
import { getLevel } from "../../data/levels.js";
import { furnace } from "./furnace.js";
import { fittings } from "./architecture.js";
import { halo, back, atlas, spark, bridge } from "../engine/finish.js";
const night = 0x141d25,
  steel = 0x33404a,
  lite = 0x85939b,
  gold = 0xe38b27,
  cyan = 0x7feaff;
export function arena(scene) {
  let active;
  return (time, menu, level, state) => {
    if (menu) level = getLevel();
    if (active?.level !== level) {
      if (active) disposeRoom(active.root);
      const root = new T.Group();
      scene.add(root);
      active = { level, root, animate: build(root, level) };
    }
    scene.fog.color.set(
      level.id === "tide"
        ? 0x032332
        : level.frontier
          ? level.id === "orbit"
            ? 0x413243
            : 0x649b83
          : level.outdoor
            ? level.id === "polar"
              ? 0x90b4ce
              : 0x35336d
            : level.id === "reactor"
              ? 0x164945
              : level.id === "span"
                ? 0x422969
                : level.id === "mill"
                  ? 0x783820
                  : 0x387198,
    );
    active.animate(time, menu, state);
  };
}
function build(scene, level) {
  if (level.id === "tide") return station(scene, level);
  const { floors } = level,
    mill = level.id === "mill";
  const lampCanvas = document.createElement("canvas");
  lampCanvas.width = lampCanvas.height = 128;
  const ctx = lampCanvas.getContext("2d");
  for (let i = 0; i < 128; i++) {
    const f = i / 128;
    const fill = ctx.createLinearGradient(0, 0, 128, 0);
    for (const [n, k] of [
      [0, 0],
      [0.5 - f * 0.42 - 0.06, 0],
      [0.5, 1],
      [0.5 + f * 0.42 + 0.06, 0],
      [1, 0],
    ])
      fill.addColorStop(n, "rgba(255,255,255," + k * (1 - f) ** 2 + ")");
    ctx.fillStyle = fill;
    ctx.fillRect(0, i, 128, 1);
  }
  const cone = new T.CanvasTexture(lampCanvas);
  function beam(x, y, z, color, stretch = 1) {
    let o = new T.Mesh(
      new T.PlaneGeometry(230, 235 * stretch),
      new T.MeshBasicMaterial({
        map: cone,
        color,
        opacity: 0.43,
        blending: T.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    o.position.set(x, -y - 117 * stretch, z);
    bay.add(o);
    halo(bay, x, -y, z + 1, 158, 29, color, 0.96);
  }
  const bay = new T.Group();
  scene.add(bay);
  for (const x of [0, 2600]) rail(bay, x, -540, 1080);
  const drift = mill || level.outdoor ? () => {} : atmosphere(bay);
  const horizon = new T.Mesh(
    new T.PlaneGeometry(3960, 2020),
    new T.MeshBasicMaterial({ map: back, fog: false, color: 0xbbc5c6 }),
  );
  horizon.position.set(1300, -478, -1400);
  if (!level.outdoor) scene.add(horizon);
  let batches = new Map(),
    plates = [],
    UV = [],
    colors = [];
  let box = new T.BoxGeometry(),
    pipe = new T.CylinderGeometry(0.5, 0.5, 1, 12);
  let seed = 101,
    random = (n) => ((seed = (seed * 16807) % 2147483647) / 2147483647) * n;
  function part(x, y, z, w, h, d, c, rot = 0, light = false, geo = box) {
    const obj = new T.Object3D();
    obj.position.set(x, -y, z);
    obj.rotation.z = rot;
    obj.scale.set(w, h, d);
    obj.updateMatrix();
    let key = geo.uuid + light;
    if (!batches.has(key)) batches.set(key, { geo, light, pieces: [] });
    batches.get(key).pieces.push([obj.matrix, new T.Color(c)]);
  }
  // Reuse panels as cladding, ribbed deck risers and horizontal machinery.
  function panel(
    x,
    y,
    z,
    w,
    h,
    id,
    tint = 0xffffff,
    angle = 0,
    across = false,
  ) {
    const c = new T.Color(tint);
    for (let [s, t] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
      [1, 1],
      [0, 1],
    ]) {
      let u = (s - 0.5) * w,
        v = (t - 0.5) * h;
      plates.push(
        x + u * Math.cos(angle) - v * Math.sin(angle),
        -y + v * Math.cos(angle) + u * Math.sin(angle),
        z,
      );
      UV.push(
        (id + 0.007 + 0.986 * (across ? t : s)) / 4,
        0.004 + 0.992 * (across ? s : t),
      );
      colors.push(c.r, c.g, c.b);
    }
  }
  function cable(x, y, end, dy, sag, z, w) {
    let last = y;
    for (let j = 1; j <= 32; j++) {
      let f = j / 32,
        b = y + dy * f + 4 * f * (1 - f) * sag,
        l = (end - x) / 32;
      part(
        x + l * (j - 0.5),
        (last + b) / 2,
        z,
        Math.hypot(l, b - last) + 1,
        w,
        w,
        night,
        -Math.atan2(b - last, l),
      );
      last = b;
    }
  }
  const kit = { bay, part, panel, pipe, beam, cable, level };
  const details = fittings(kit);
  const newZone = level.id === "reactor" || level.id === "span";
  let turnRotor;
  if (level.frontier) turnRotor = frontier(kit, details, random);
  else if (level.outdoor) turnRotor = outerDeck(kit, details, random);
  else {
    if (!newZone) details.rooms();
    turnRotor = newZone
      ? turbines(kit)
      : mill
        ? furnace(kit, details)
        : machinery(bay);
    if (!mill && !newZone) {
      for (let x of [-32, 744, 1856, 2632]) {
        part(x, 520, -327, 179, 1640, 149, night);
        for (let s of [-1, 1]) {
          part(x + s * 109, 540, -270, 23, 1450, 23, steel, 0, false, pipe);
          part(x + s * 94, 540, -245, 10, 1450, 10, lite, 0, false, pipe);
          part(x + s * 76, 540, -204, 14, 1450, 23, night);
        }
        for (let i = -1; i < 4; i++) {
          let y = 162 + 338 * i;
          panel(x, y, -246, 147, 331, i === 1 ? 0 : i % 2 ? 1 : 3, 0xb7c6d6);
          panel(x - 57, y, -215, 37, 335, 2, 0xa0c0dc);
          part(x, y + 156, -214, 232, 24, 100, steel);
          panel(x, y + 156, -162, 230, 25, 3, 0xbcc3ca, 0, true);
          part(x, y + 155, -159, 106, 11, 6, night);
          part(x, y + 155, -155, 90, 4, 4, 0xffd690, 0, true);
          halo(bay, x, y + 155, -145, 287, 145, 0xff8a30, 1);
          beam(x, y + 156, -116, 0xff913c);
          for (let s of [-1, 1]) {
            part(x + s * 77, y - 57, -193, 3, 93, 3, cyan, 0, true);
            part(x + s * 85, y + 69, -195, 10, 151, 35, steel);
          }
        }
      }
    }
    for (let x of [165, 2435]) {
      let s = x === 165 ? 1 : -1;
      for (let j = 0; j < 4; j++) {
        let y = 145 + j * 250;
        for (let k = 0; k < 4; k++) {
          let u = x + (k - 1.5) * 103;
          part(u, y, -166, 102, 243, 92, night);
          panel(
            u,
            y,
            -118,
            102,
            243,
            [
              [1, 3, 2, 3],
              [2, 0, 3, 1],
              [1, 3, 3, 2],
              [3, 2, 1, 0],
            ][j][k],
            mill ? 0xd5916a : 0x90a7bf,
          );
        }
        part(x, y - 121, -151, 415, 19, 104, steel);
        part(x, y - 110, -97, 159, 9, 10, night);
        part(x, y - 107, -90, 132, 4, 5, 0xc0eaff, 0, true);
        halo(bay, x, y - 107, -80, 345, 113, 0x68cbff, 0.68);
        beam(x, y - 104, -46, 0x83cfff);
      }
      for (let j = 0; j < 4; j++) {
        let u = x + s * (210 + j * 12);
        part(
          u,
          528,
          -128,
          12,
          1343,
          12,
          j === 1 ? gold : steel,
          0,
          false,
          pipe,
        );
        for (let y = 18; y < 1120; y += 119) {
          part(u, y, -128, 15, 12, 15, night, 0, false, pipe);
          part(u, y + 4, -128, 15, 3, 15, lite, 0, false, pipe);
        }
      }
    }
    for (let x of [18, 745, 1857])
      for (let i = 0; i < 5; i++) {
        let end = x === 745 ? 1857 : x === 18 ? 745 : 2585;
        cable(
          x,
          31 + random(54),
          end,
          15 + random(30),
          96 + random(127),
          -183 - random(130),
          1 + random(3.2),
        );
        if (i < 2) cable(x, 756 + i * 14, end, -51, 93 + i * 28, -158, 2.1);
      }
    for (let x of [421, 2114, 1070, 1418]) {
      for (let i = 0; i < 3; i++) part(x + 7 * i, 113, -146, 2, 295, 2, night);
      part(x + 7, 255, -146, 33, 23, 21, night);
      part(x + 7, 264, -134, 17, 3, 2, gold, 0, true);
    }
  }
  const verts = [],
    uv = [];
  for (let [x, y, u, v, thick, kind] of floors) {
    if (["vent", "cargo", "wall", "roof"].includes(kind)) {
      details.cladding(x, y, u, thick, kind);
      continue;
    }
    if (thick > 34 && y === v) details.cladding(x, y + 30, u, thick - 30, kind);
    const w = Math.hypot(u - x, v - y),
      ang = -Math.atan2(v - y, u - x);
    let xx = (a) => x + a * Math.cos(ang),
      yy = (a, b) => y - a * Math.sin(ang) + b;
    function piece(s, b, z, l, h, d, c, light = false, extra = 0) {
      part(xx(s, b), yy(s, b), z, l, h, d, c, ang + extra, light);
    }
    function ribbon(a, b, z, c, e, k) {
      for (const [s, t] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
        [1, 1],
        [0, 1],
      ]) {
        let l = a + (b - a) * s;
        let up = c + (e - c) * t;
        verts.push(
          xx(l, up),
          -yy(l, up),
          typeof z === "number" ? z : z[0] + (z[1] - z[0]) * t,
        );
        uv.push(0.002 + 0.996 * s, 1 - (k + 0.01 + 0.98 * (1 - t)) * 0.25);
      }
    }
    // Sleeves at the inner ends of ramps fill the wedge between nonparallel beams.
    for (const [px, py] of [
      [x, y],
      [u, v],
    ]) {
      if (
        floors.some((f) => f[0] === px && f[1] === py) &&
        floors.some((f) => f[2] === px && f[3] === py) &&
        ang !== 0
      ) {
        part(px, py + 17, -22, 27, 33, 114, night);
        panel(px, py + 17, 39, 23, 33, 3, 0x939fa1);
        for (const s of [-1, 1])
          part(px + s * 10, py + 17, 40, 2.4, 32, 2, steel);
        part(px, py + 4, 41, 20, 5, 2, steel);
        part(px, py + 4, 42, 12, 2, 1, cyan, 0, true);
        part(px, py + 30, 40, 22, 6, 2, steel);
      }
    }
    // A sheared box keeps the two end caps vertical.
    const prism = new T.Object3D();
    const depth = ang ? thick : 34;
    prism.matrix.set(
      u - x,
      0,
      0,
      (x + u) / 2,
      y - v,
      depth,
      0,
      -(y + v + depth) / 2,
      0,
      0,
      115,
      -24,
      0,
      0,
      0,
      1,
    );
    const key = box.uuid + false;
    batches.get(key).pieces.push([prism.matrix, new T.Color(night)]);
    piece(w / 2, 1, -24, w, 1.8, 120, steel);
    piece(w / 2, depth - 2, 32, w, 3, 7, night);
    for (const s of [-1, 1]) {
      const at = s < 0 ? 5 : w - 5;
      part(xx(at), yy(at, depth / 2), 35, 8, depth - 2, 5, steel);
      part(
        xx(at),
        yy(at, depth / 2),
        38,
        2.4,
        depth * 0.53,
        1.5,
        mill ? 0xffab50 : cyan,
        0,
        true,
      );
    }
    const count = Math.ceil(w / 133),
      width = w / count;
    for (let i = 0; i < count; i++) {
      const a = width * (i + 0.5),
        l = width * i,
        r = l + width;
      ribbon(l, r, 37, depth - 2, 1, i % 4 === 2 || w < 240 ? 2 : 1);
      ribbon(l, r, [36, -85], -0.16, -0.16, 3);
      if (i === 0 || i === count - 1) {
        const off = i === 0 ? 0 : w - 44;
        ribbon(off, off + 44, 38, 12, -0.2, 0);
      }
      piece(a, -0.42, -75, width - 2, 0.67, 5, lite);
      piece(l + 1, -0.28, -24, 1.3, 1, 118, steel);
      piece(a, -2, -70, width, 1.2, 1.6, 0x829297);
      if (i % 3 !== 2) {
        piece(a, 5.3, 37.61, 12, 1.54, 0.6, mill ? 0xffac55 : 0xabfbff, true);
        halo(
          bay,
          xx(a, 5),
          -yy(a, 5),
          41,
          89,
          29,
          mill ? 0xff6017 : 0x51d4ff,
          0.77,
        );
      }
      if (ang || i % 4 !== 1) {
        piece(a, -34, -74, width + 1, 2.3, 3, steel);
        piece(a, -35, -74, width, 0.65, 3, lite);
        piece(a, -17, -74, width, 1.56, 2, night);
        for (let side of [-1, 1])
          part(
            xx(a + side * (width / 2 - 2)),
            yy(a + side * (width / 2 - 2), -17),
            -74,
            3.4,
            36,
            3.4,
            steel,
          );
      }
    }
    if (kind === "bay" && w > 125) {
      piece(w / 2, thick - 4, 33, 93, 7, 8, night);
      piece(w / 2, thick - 3, 38, 69, 2.5, 2, 0xffcf82, true);
      beam(xx(w / 2), yy(w / 2, thick), -32, 0xff9842, 0.77);
    }
  }
  supports(bay, level);
  details.finish();
  const bridgeGeo = new T.BufferGeometry();
  bridgeGeo.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
  bridgeGeo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  bridgeGeo.computeVertexNormals();
  const bridgeParts = new T.Mesh(
    bridgeGeo,
    new T.MeshStandardMaterial({
      map: bridge,
      bumpMap: bridge,
      bumpScale: 0.38,
      roughness: 0.48,
      metalness: 0.28,
    }),
  );
  bay.add(bridgeParts);
  bridgeParts.receiveShadow = true;

  for (let { geo, light, pieces } of batches.values()) {
    let mat = light
      ? new T.MeshBasicMaterial()
      : new T.MeshStandardMaterial({ roughness: 0.6, metalness: 0.37 });
    if (!light)
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.trim = { value: atlas };
        shader.vertexShader =
          "varying vec3 localPos;\n" +
          shader.vertexShader.replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\nlocalPos=(instanceMatrix*vec4(position,1.)).xyz;",
          );
        shader.fragmentShader =
          "varying vec3 localPos;uniform sampler2D trim;\n" +
          shader.fragmentShader.replace(
            "#include <map_fragment>",
            `
vec2 q=vec2(localPos.x+localPos.z*.31,-localPos.y+localPos.z);
float n=texture2D(trim,vec2(.883+.1*sin(q.x*.026),.42+.31*sin(q.y*.013))).r;
diffuseColor.rgb*=.22+5.9*n;
diffuseColor.rgb+=max(n-.14,0.)*.095;
`,
          );
      };
    let m = new T.InstancedMesh(geo, mat, pieces.length);
    pieces.forEach(([a, c], i) => {
      m.setMatrixAt(i, a);
      m.setColorAt(i, c);
    });
    m.receiveShadow = !light;
    bay.add(m);
  }
  const geometry = new T.BufferGeometry();
  for (let [name, array, size] of [
    ["position", plates, 3],
    ["uv", UV, 2],
    ["color", colors, 3],
  ])
    geometry.setAttribute(name, new T.Float32BufferAttribute(array, size));
  geometry.computeVertexNormals();
  bay.add(
    new T.Mesh(
      geometry,
      new T.MeshStandardMaterial({
        map: atlas,
        bumpMap: atlas,
        bumpScale: 0.44,
        roughness: 0.62,
        metalness: 0.34,
        vertexColors: true,
      }),
    ),
  );
  const dust = new T.BufferGeometry(),
    dots = [];
  for (let i = 0; i < 1400; i++)
    dots.push(random(3100) - 230, -random(1320), -random(265) + 52);
  dust.setAttribute("position", new T.Float32BufferAttribute(dots, 3));
  const motes = new T.Points(
    dust,
    new T.PointsMaterial({
      color: newZone ? level.color : mill ? 0xff903e : 0xbceeff,
      map: spark,
      size: 15,
      transparent: true,
      opacity: 0.63,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  if (!level.outdoor) scene.add(motes);
  return (t, menu, state) => {
    bay.visible = !menu;
    turnRotor(t, state);
    drift(t);
    motes.position.set(62 * Math.sin(t * 0.21), 45 * Math.sin(t * 0.53), 0);
    horizon.material.color.set(menu ? 0x758594 : 0x8e9ba8);
  };
}
