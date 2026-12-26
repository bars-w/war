import * as T from "three";
import { bridge } from "../engine/finish.js";
// Batched profiles for arch ribs, curved struts, jambs and working machinery.
// Distances use the collision coordinate system. Positive z faces the player.
const block = new T.BoxGeometry(),
  round = new T.CylinderGeometry(0.5, 0.5, 1, 12),
  oval = new T.SphereGeometry(0.5, 12, 8),
  hoop = new T.TorusGeometry(1, 0.035, 6, 40);
const painted = new T.MeshStandardMaterial({
  roughness: 0.65,
  metalness: 0.34,
});
const exterior = painted.clone();
painted.onBeforeCompile = (shader) => {
  shader.uniforms.patina = { value: bridge };
  shader.vertexShader =
    "varying vec3 steelPosition;\n" +
    shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\nsteelPosition=(instanceMatrix*vec4(position,1.)).xyz;",
    );
  shader.fragmentShader =
    "varying vec3 steelPosition;uniform sampler2D patina;\n" +
    shader.fragmentShader.replace(
      "#include <map_fragment>",
      `
 vec2 p=steelPosition.xy+vec2(.31,1.)*steelPosition.z;
 vec3 oxide=texture2D(patina,vec2(.01,.265)+fract(p*vec2(.0013,.0032))*vec2(.98,.205)).rgb;
 float speck=texture2D(patina,vec2(.01,.52)+fract(p*.006)*vec2(.98,.19)).r;
 diffuseColor.rgb*=clamp(.53+oxide*2.7+speck*.95, .4, 1.44);
 diffuseColor.rgb+=vec3(.034,.019,.009)*smoothstep(.15,.55,speck);
 float left=min(steelPosition.x,4680.-steelPosition.x);
 float b=abs(steelPosition.x-2340.);
 float lamp=exp(-pow(abs(left-220.)*.012,2.))+exp(-pow(abs(left-1380.)*.010,2.))+exp(-pow(abs(left-1760.)*.013,2.));
 float ambient=0.36+0.38*smoothstep(-120.,23.,steelPosition.z);
 float sky=1.-smoothstep(235.,450.,b);
 float stripe=.5+.5*cos(.03*left);
 vec3 cold=vec3(.32,1.1,1.38)*sky*(.42+.45*stripe);
 vec3 warm=lamp*vec3(1.33,.68,.27);
 diffuseColor.rgb*=ambient*(vec3(.63,.78,.85)+warm+cold);

 `,
    );
};
const lit = new T.MeshBasicMaterial();
export function ironwork(parent, cellSize = 720, metal = painted) {
  const groups = new Map(),
    t = new T.Object3D();
  function place(
    x,
    y,
    z,
    w,
    h,
    d,
    c,
    rot = 0,
    shape = block,
    light = false,
    rx = 0,
  ) {
    const key = shape.id + ":" + light + ":" + Math.floor(x / cellSize);
    if (!groups.has(key)) groups.set(key, { shape, light, parts: [] });
    t.position.set(x, -y, z);
    t.rotation.set(rx, 0, rot);
    t.scale.set(w, h, d);
    t.updateMatrix();
    groups.get(key).parts.push([t.matrix.clone(), new T.Color(c)]);
  }
  const pin = (x, y, z, w, h, c, glow = false) =>
    place(x, y, z, w, h, w, c, 0, round, glow, Math.PI / 2);
  const tube = (x, y, u, v, z, d, c, light = false) =>
    place(
      (x + u) / 2,
      (y + v) / 2,
      z,
      d,
      Math.hypot(u - x, v - y) + 0.26,
      d,
      c,
      Math.atan2(u - x, v - y),
      round,
      light,
    );
  const bar = (x, y, u, v, z, h, d, c, light = false) =>
    place(
      (x + u) / 2,
      (y + v) / 2,
      z,
      Math.hypot(u - x, v - y) + 0.15,
      h,
      d,
      c,
      -Math.atan2(v - y, u - x),
      block,
      light,
    );
  function path(fn, n, z, d, c, light = false) {
    let [x, y] = fn(0);
    for (let i = 1; i <= n; i++) {
      const [u, v] = fn(i / n);
      tube(x, y, u, v, z, d, c, light);
      x = u;
      y = v;
    }
  }
  function arc(
    cx,
    cy,
    rx,
    ry,
    z,
    d,
    c,
    start = 0,
    end = Math.PI,
    light = false,
    n = 24,
  ) {
    path(
      (f) => [
        cx + rx * Math.cos(start + (end - start) * f),
        cy - ry * Math.sin(start + (end - start) * f),
      ],
      n,
      z,
      d,
      c,
      light,
    );
  }
  function finish() {
    for (const { shape, light, parts } of groups.values()) {
      const m = new T.InstancedMesh(shape, light ? lit : metal, parts.length);
      parts.forEach(([matrix, color], i) => {
        m.setMatrixAt(i, matrix);
        m.setColorAt(i, color);
      });
      m.computeBoundingSphere();
      parent.add(m);
    }
    groups.clear();
  }
  return {
    box: place,
    bar,
    pin,
    tube,
    arc,
    path,
    finish,
    post: (x, y, z, w, h, c) => place(x, y, z, w, h, w, c, 0, round),
    glow: (x, y, z, w, h, d, c, a = 0) =>
      place(x, y, z, w, h, d, c, a, block, true),
    rim: (x, y, z, w, h, c, light = false) =>
      place(x, y, z, w, h, w, c, 0, hoop, light),
    ball: (x, y, z, w, h, d, c, rot = 0) =>
      place(x, y, z, w, h, d, c, rot, oval),
  };
}
// Structural members sit behind the playable plane. Each uninterrupted deck
// is attached to pylons or to the bulkhead, rather than braced in mid-air.
export function supports(parent, level) {
  const { box, post, pin, tube, bar, arc, glow, finish, path } = ironwork(
    parent,
    720,
    exterior,
  );
  const outside = level.outdoor,
    garden = level.id === "garden",
    dark = 0x12202a,
    iron = garden
      ? 0x344237
      : level.id === "mill"
        ? 0x664332
        : level.id === "polar"
          ? 0x586776
          : 0x33404d,
    edge = garden ? 0x818857 : level.id === "orbit" ? 0x958167 : 0x75848b,
    amber =
      level.id === "span"
        ? 0xcb82ff
        : level.id === "reactor"
          ? 0x60ffe8
          : level.id === "garden"
            ? 0xffd26e
            : 0xfaaa49;
  const all = level.floors,
    lanes = all.filter((f) => ["bay", "deck"].includes(f[5]) && f[1] < 948);
  const done = new Set();
  for (const first of lanes) {
    if (
      done.has(first) ||
      lanes.some((f) => f[2] === first[0] && f[3] === first[1])
    )
      continue;
    const lane = [];
    let f = first;
    while (f && !done.has(f)) {
      done.add(f);
      lane.push(f);
      f = lanes.find((g) => g[0] === f[2] && g[1] === f[3]);
    }
    const x = first[0],
      end = lane.at(-1)[2],
      len = end - x;
    const count = Math.max(1, Math.ceil(len / 435));
    const run = Math.min(len * 0.19, 58);
    const pierX = Array.from(
      { length: count + 1 },
      (_, i) => x + run + ((len - 2 * run) * i) / count,
    );
    const surface = (at) => {
      const h = lane.find((g) => g[0] <= at && g[2] >= at);
      return h[1] + ((h[3] - h[1]) * (at - h[0])) / (h[2] - h[0]);
    };
    const cableStay = outside && first[1] < 350;
    for (let j = 0; j <= count; j++) {
      const a = pierX[j],
        y = surface(a) + 16,
        z = -96;
      if (cableStay) {
        const u = a + (j === 0 ? -38 : 38);
        tube(u, 1, a, y, -74, 6, dark);
        tube(u + 2, 1, a + 2, y, -70, 1.8, edge);
        box(u, 31, -55, 31, 16, 76, iron);
        box(a, y, -52, 32, 28, 92, iron);
        pin(a, y, -4, 18, 8, dark);
        pin(a, y, 1, 10, 2, edge);
        continue;
      }
      if (garden && x === 1112) continue;
      const next = all
        .filter((b) => b[0] <= a && b[2] >= a && Math.min(b[1], b[3]) > y + 29)
        .map((b) => b[1] + ((a - b[0]) * (b[3] - b[1])) / (b[2] - b[0]));
      const base = Math.min(...next, 1003) + 14,
        h = base - y,
        w = len > 320 ? 50 : 34;
      box(a, y + 6, -42, w * 1.72, 24, 150, dark);
      box(a, y + h / 2, z, w, h, 34, iron);
      for (const s of [-1, 1]) {
        post(a + s * w * 0.39, y + h / 2, z + 20, w * 0.23, h, dark);
        post(a + s * w * 0.41, y + h / 2, z + 25, w * 0.074, h, edge);
        const reach = Math.min(h * 0.45, s < 0 ? a - x : end - a, 103);
        if (reach > 16) {
          const yt = surface(a + s * reach) + 19;
          const curve = (t) => [
            a +
              s *
                (w * 0.3 +
                  (1 - Math.cos(t * Math.PI * 0.5)) * (reach - w * 0.3)),
            y + reach + (yt - y - reach) * Math.sin(t * Math.PI * 0.5),
          ];
          path(curve, 10, z + 6, 19, iron);
          path(curve, 10, z + 14, 4, edge);
        }
      }
      for (let b = y + 22; b < base; b += 149) {
        box(a, b, z + 5, w * 1.27, 16, 58, dark);
        box(a, b - 5, z + 34, w * 1.28, 3, 4, edge);
        glow(a, b + 1, z + 36, 14, 2, 1, amber);
      }
      box(a, base - 23, z, w * 1.44, 47, 70, dark);
      box(a, base - 46, z, w * 1.54, 10, 74, iron);
      if (j === 0 && garden)
        for (let k = 0; k < 4; k++)
          path(
            (t) => [a - 21 + k * 10 + 12 * Math.sin(t * 7 + k), y + t * h],
            14,
            z + 29,
            4 + k,
            0x354725,
          );
    }
    for (const [a, b, u, v, d] of lane) {
      bar(a, b + 13, u, v + 13, -75, 29, 53, dark);
      if (b !== v) {
        // Individual treads and risers break the straight profile of each flight.
        const n = Math.max(4, Math.round((u - a) / 16));
        for (let i = 0; i < n; i++) {
          const px = a + ((u - a) * (i + 0.5)) / n,
            py = b + ((v - b) * (i + 0.5)) / n;
          box(px, py + 4, -13, (u - a) / n + 1, 9, 108, dark);
          box(px, py - 0.05, -13, (u - a) / n + 0.1, 1.7, 109, edge);
        }
      }
    }
  }
  finish();
}
