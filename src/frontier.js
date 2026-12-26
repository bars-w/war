import { canopy } from "./canopy.js";
import * as T from "three";
import { halo, kit, joint, spark } from "./finish.js";
import { pads } from "./skyline.js";
import landscape from "../art/frontiers.png";
const atlas = new T.TextureLoader().load(landscape);
atlas.colorSpace = T.SRGBColorSpace;
const { sin, cos, PI } = Math;
const black = 0x17222f,
  steel = 0x38485a,
  white = 0xb2b9bc,
  hot = 0xff8430,
  aqua = 0x77edff;
function horizon(bay, garden) {
  const g = new T.PlaneGeometry(1, 1);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++)
    uv.setY(i, (garden ? 0.505 : 0.005) + 0.49 * uv.getY(i));
  const bg = new T.Mesh(
    g,
    new T.MeshBasicMaterial({
      map: atlas,
      fog: false,
      color: garden ? 0xbdced6 : 0xead6d4,
    }),
  );
  bay.add(bg);
  return ({ X, Y, zoom }) => {
    const distance = 1840 / 1400,
      w = 1280 / zoom,
      x = X + w / 2,
      y = Y + 360 / zoom;
    const width = w * (1 + distance) * 2.29,
      height = (width * 0.98) / 3;
    bg.position.set(
      x - (x - 1300) * width * 0.000221,
      -y -
        210 * distance +
        (y - 540) * height * 0.00023 -
        (garden ? 0.012 : 0.035) * height,
      -1840,
    );
    bg.scale.set(width, height, 1);
  };
}
// Curved, two-sided blades. All of the vines and fern fronds on a map
// share a single draw call. Weight is zero where each blade joins its stem.
function foliage(bay, rand) {
  const points = [],
    colors = [],
    weights = [],
    faces = [];
  function leaf(x, y, z, dx, dy, w, bend, tint) {
    const start = weights.length,
      c = new T.Color(tint);
    const size = Math.hypot(dx, dy) || 1;
    for (let j = 0; j <= 5; j++) {
      const t = j / 5,
        arch = 4 * t * (1 - t),
        r = w * (0.045 + Math.sin(PI * t) ** 0.78);
      for (const side of [-1, 0, 1]) {
        points.push(
          x + dx * t + (dy * r * side) / size,
          -y - dy * t + bend * arch + (dx * r * side) / size,
          z + arch * w * (side ? 0 : 0.53) + t * 3,
        );
        const f = (0.47 + 0.4 * t + 0.21 * arch) * (side === 1 ? 0.59 : 1);
        colors.push(c.r * f, c.g * f, c.b * f);
        weights.push(t * t);
        const i = start + 3 * j + side + 1;
        if (j && side !== -1) faces.push(i - 4, i - 1, i, i - 4, i, i - 3);
      }
    }
  }
  const greens = [0x28723e, 0x77bb46, 0x579737, 0xa7c55a, 0x296852, 0x327841];
  function bush(x, y, z, size, count, red = false) {
    for (let i = 0; i < count; i++) {
      const a = rand(3.9) - 1.95,
        len = (0.47 + rand(0.67)) * size;
      leaf(
        x,
        y,
        z + rand(5),
        sin(a) * len,
        -cos(a) * len * 0.77,
        len * (0.08 + rand(0.11)),
        len * 0.17,
        red && i % 3 === 0 ? 0xf97337 : greens[Math.floor(rand(6))],
      );
    }
  }
  function vine(x, y, z, size) {
    let last = x;
    for (let i = 0; i < size; i++) {
      const px = x + sin(i * 0.33 + x) * 7,
        a = y + i * 10;
      leaf(last, a, z, px - last, 10, 1.8, 0, 0x526632);
      const len = (1 - i / size) * 14 + 6;
      leaf(
        px,
        a,
        z,
        (i % 2 === 0 ? 1 : -1) * len,
        len * 0.87,
        len * 0.31,
        2,
        greens[Math.floor(rand(6))],
      );
      last = px;
    }
  }
  function bake() {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(points, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    g.setAttribute("sway", new T.Float32BufferAttribute(weights, 1));
    g.setIndex(faces);
    g.computeVertexNormals();
    const t = { value: 0 };
    const mat = new T.MeshLambertMaterial({
      side: T.DoubleSide,
      vertexColors: true,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.wind = t;
      shader.vertexShader =
        "uniform float wind; attribute float sway;\n" +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\ntransformed.x += sway*2.35*sin(.033*position.x+wind*1.6); transformed.y += sway*1.4*cos(.015*position.y+wind*2.1);",
        );
    };
    bay.add(new T.Mesh(g, mat));
    return (time) => (t.value = time);
  }
  return { bush, vine, bake };
}
function falls(bay, x, y, z, width, height) {
  const t = { value: 0 };
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { t },
    vertexShader: `
 varying vec2 st;
 void main(){st=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `
 varying vec2 st; uniform float t;
 void main(){
  float x=st.x+.008*sin(st.y*13.+t*3.);
  float strength=smoothstep(.0,.13,x)*smoothstep(.0,.13,1.-x);
  float bands=.3+.7*pow(.5+.5*sin(x*133.+sin(x*42.)*4.),2.);
  float stream=.7+.3*sin(st.y*37.+t*14.+sin(x*113.)*11.);
  vec3 c=mix(vec3(.12,.47,.47),vec3(.87,1.,1.),bands*stream);
  gl_FragColor=vec4(c,strength*(.26+.5*bands)*smoothstep(.0,.21,st.y));}`,
  });
  const waterfall = new T.Mesh(new T.PlaneGeometry(width, height), mat);
  waterfall.position.set(x, -y - height / 2, z);
  bay.add(waterfall);
  return (time) => (t.value = time);
}
export function frontier(
  { bay, part, panel, cable, pipe, level },
  details,
  rand,
) {
  const garden = level.id === "garden";
  const background = horizon(bay, garden),
    motion = [];
  const light = (x, y, z, w, h, color, amount = 0.74) =>
    halo(bay, x, -y, z, w, h, color, amount);
  const strip = (x, y, z, w, h, c) => part(x, y, z, w, h, 2, c, 0, true);
  const bar = (x, y, u, v, z, w, c, lit = false) =>
    part(
      (x + u) / 2,
      (y + v) / 2,
      z,
      Math.hypot(u - x, v - y),
      w,
      w,
      c,
      -Math.atan2(v - y, u - x),
      lit,
    );
  const plant = garden ? foliage(bay, rand) : null;
  function column(x, y, b, z, w) {
    const c = garden ? 0x465c52 : steel;
    for (const s of [-1, 1]) {
      part(x + (s * w) / 2, (y + b) / 2, z, 8, b - y, 19, c);
      part(x + (s * w) / 2, (y + b) / 2, z + 9, 4, b - y, 4, white);
    }
    const n = Math.ceil((b - y) / 103);
    for (let i = 0; i < n; i++) {
      const v = y + ((b - y) * i) / n,
        end = v + (b - y) / n;
      const d = ((i % 2 ? 1 : -1) * w) / 2;
      part(x, v, z, w + 21, 13, 31, black);
      bar(x - d, v, x + d, end, z - 2, 7, c);
      if (i % 3 === 0)
        strip(x, v, z + 17, w * 0.75, 2, garden ? 0xc1ff6b : hot);
    }
  }
  for (const s of [-1, 1]) {
    const at = (a) => (s < 0 ? a : 2600 - a);
    if (garden) {
      // The source of each cascade is set into its own masonry spillway.
      const x = at(599);
      part(x, 332, -511, 360, 195, 142, 0x3c574a);
      for (let i = -2; i <= 2; i++)
        panel(x + i * 70, 333, -438, 69, 178, 1, 0x7d8f78);
      part(x, 395, -401, 204, 71, 77, 0x182f2c);
      part(x, 411, -341, 226, 17, 59, 0x6a7660);
      for (const side of [-1, 1]) {
        part(x + side * 111, 366, -361, 18, 139, 92, 0x627b63);
        plant.vine(x + side * 102, 335, -303, 14);
        plant.bush(x + side * 96, 355, -315, 61, 19);
      }
      motion.push(falls(bay, x, 391, -315, 194, 734));
      for (let i = 0; i < 7; i++) {
        const px = x - 156 + i * 49;
        plant.bush(px, 248, -411, 99, 16, true);
        plant.vine(px, 245, -400, 8 + rand(13));
        light(
          x + rand(200) - 100,
          993 + rand(110),
          -188,
          375,
          242,
          0xadffea,
          0.29,
        );
      }
      column(at(138), 221, 1060, -215, 60);

      cable(at(132), 285, at(913), -53, 167, -221, 4);
      cable(at(135), 300, at(913), -66, 190, -219, 2);
      bar(at(190), 606, at(373), 818, -150, 22, 0x4d6353);
      for (const x of [22, 141, 299, 568, 854, 1052, 1198]) {
        plant.bush(at(x), 1068, -139, 122, 19, x % 2 === 1);
        plant.vine(at(x), 0, -140, 11 + rand(27));
      }
      for (const x of [805]) {
        part(at(x), 841, -199, 39, 556, 59, 0x374b40);
        for (let i = 0; i < 5; i++)
          part(at(x), 579 + i * 112, -199, 49, 12, 65, 0x6d735e);
        plant.bush(at(x), 567, -176, 63, 12);
      }
    } else {
      // Paired articulated solar collectors sit well behind the combat plane.
      for (const x of [at(283), at(946)]) {
        const support = joint(bay, x, -526, -631);
        const g = kit(support, false);
        g.box(0, 0, 0, 24, 370, 23, black);
        g.box(0, 0, 0, 340, 19, 18, steel);
        for (const side of [-1, 1]) {
          g.box(side * 92, 0, 1, 141, 272, 13, white);
          for (let a = -2; a <= 2; a++)
            for (let b = -3; b <= 3; b++) {
              const px = side * 92 + a * 27,
                py = b * 38;
              g.box(px, py, 8, 26, 37, 4, 0x132d51);
              g.box(px, py, 11, 1.1, 37, 2, 0x6287b1);
            }
        }
        g.pin(0, 0, 16, 24, 16, steel, "z", 16);
        g.pin(0, 0, 25, 11, 4, "#ffcf74", "z", 16);
        g.finish();
        motion.push((time) => {
          support.rotation.z = s * 0.48 + time * 0.039;
          support.rotation.y = s * (0.38 + 0.23 * sin(time * 0.27));
        });
        column(x, 681, 1280, -630, 45);
      }
      column(at(140), 309, 1170, -221, 51);
      column(at(656), 433, 1207, -281, 82);
      bar(at(1094), 697, at(1280), 928, -119, 19, steel);
      bar(at(834), 828, at(1200), 1128, -149, 21, steel);
      for (const side of [-1, 1]) {
        const x = at(690) + side * 60;
        part(x, 564, -240, 8, 320, 12, black);
        strip(x, 576, -232, 3, 121, 0xff682e);
        light(x, 560, -223, 66, 270, 0xff591e, 0.55);
      }
      for (const x of [167, 384, 507, 782, 1038]) {
        const px = at(x);
        part(px, 1097, -325, 89, 339, 113, 0x414456, 0, false, pipe);
        part(px, 935, -325, 94, 12, 118, hot, 0, false, pipe);
        part(px, 916, -325, 8, 32, 8, white);
        strip(px, 899, -319, 5, 5, hot);
        light(px, 899, -315, 58, 51, hot);
      }
    }
  }
  if (garden) {
    details.paint(1300, 832, 46, 124, 27, "БИО  /  53", "", "#c1ff7f", true);
    for (const x of [1123, 1477]) {
      part(x, 529, -124, 15, 201, 23, 0x627260);
      cable(x, 449, 1300, 123, 14, -142, 3);
      plant.vine(x, 456, -104, 27);
    }
  } else {
    details.paint(1300, 712, 44, 171, 31, "ЛУНА   61", "", "#ffa06a", true);
    const ship = joint(bay);
    const g = kit(ship, false);
    g.box(0, 0, 0, 142, 22, 43, steel);
    g.box(31, 11, 0, 70, 21, 38, white);
    g.box(48, 13, 19, 32, 7, 3, "#86eaff");
    for (const side of [-1, 1]) {
      g.box(-29, 4, side * 27, 74, 37, 20, black);
      g.box(-39, 12, side * 27, 17, 19, 24, hot);
    }
    g.finish();
    light(1300, 863, -91, 571, 216, 0xf56639, 0.24);
    halo(ship, -89, 4, 23, 136, 35, aqua, 1);
    motion.push((t) => {
      ship.position.set(
        ((t * 141 + 1100) % 5640) - 940,
        -281 + 45 * sin(t * 0.4),
        -1080,
      );
      ship.rotation.z = 0.095 * cos(t * 0.4);
    });
  }
  for (const [x, y, u, v, d, k] of level.floors) {
    if (k === "roof" || k === "vent" || k === "wall" || k === "cargo") continue;
    const n = Math.ceil((u - x) / 97);
    for (let i = 0; i < n; i++) {
      const a = (i + 0.02) / n,
        b = (i + 0.98) / n;
      const l = x + (u - x) * a,
        r = x + (u - x) * b,
        h = y + (v - y) * a,
        t = y + (v - y) * b;
      if (garden) {
        bar(l, h + 3, r, t + 3, 39, 6, 0x5d8234);
        bar(l, h - 1, r, t - 1, -65, 5, 0x88af39);
        plant.bush(l + 24, h + 4, -50, 13 + rand(21), 10, i % 3 === 0);
        if (i % 2 === 0 && k !== "base") {
          plant.vine(l + 13, h + d - 5, 39, 3 + rand(6));
          plant.vine(l + 20, h + d, 39, 2 + rand(4));
        }
      } else {
        bar(l, h + 4, r, t + 4, 39, 5.8, white);
        bar(l, h + d - 5, r, t + d - 5, 39, 5, hot);
        bar(
          l,
          h + 6,
          l + (r - l) * 0.32,
          h + 6 + (t - h) * 0.32,
          44,
          3,
          i % 2 ? hot : aqua,
          true,
        );
        if (i % 3 === 0) light(l + 9, h + 5, 45, 65, 36, hot, 0.54);
      }
    }
  }
  if (garden) {
    motion.push(canopy(bay, plant, rand));
    motion.push(plant.bake());
  }
  pads(level, part, strip, bar, light, motion);
  const dust = [];
  for (let i = 0; i < 1000; i++)
    dust.push(rand(2900) - 150, -rand(1240), rand(522) - 482);
  const cloud = new T.BufferGeometry();
  cloud.setAttribute("position", new T.Float32BufferAttribute(dust, 3));
  const pollen = new T.Points(
    cloud,
    new T.PointsMaterial({
      color: garden ? 0xfff89a : 0xbfeaff,
      map: spark,
      size: garden ? 11 : 5,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
      blending: T.AdditiveBlending,
    }),
  );
  bay.add(pollen);
  return (time, state) => {
    background(state);
    for (const fn of motion) fn(time);
    pollen.position.set(
      73 * sin(time * 0.18),
      garden ? 35 * cos(time * 0.58) : 67 * cos(time * 0.099),
      0,
    );
  };
}
