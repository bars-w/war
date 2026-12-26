import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { halo, spark } from "../engine/finish.js";
const { sin, cos, PI } = Math;

// Seamless noise field sampled at different scales on the stems and rock walls.
function grain(rand) {
  const n = 256,
    a = new Uint8Array(n * n);
  for (let i = 0; i < a.length; i++) a[i] = rand(255);
  const map = new T.DataTexture(a, n, n, T.RedFormat);
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.needsUpdate = true;
  return map;
}
function organic(map, wood) {
  const mat = new T.MeshLambertMaterial({
    vertexColors: true,
    side: T.DoubleSide,
  });
  mat.customProgramCacheKey = () => (wood ? "roots" : "stone");
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.grains = { value: map };
    shader.vertexShader =
      "varying vec3 site;varying vec3 normalAt;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n site=position;normalAt=normal;",
      );
    shader.fragmentShader =
      `varying vec3 site;varying vec3 normalAt;uniform sampler2D grains;
 float field(vec2 p){return texture2D(grains,p/256.).r;}
 ` +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>
 vec2 pos=site.xy+vec2(.73,.61)*site.z;
 float deep=field(pos*.042);
 float stain=field(pos*.127);
 float grain=field(pos*.63);
 float crack=field(pos*vec2(${wood ? ".23,.018" : ".098,.18"})+2.*deep+.41*stain);
 float moss=smoothstep(.35,.76,.32*normalAt.y+.61*deep+.28*stain+.2*grain);
 vec3 normalTint=mix(diffuseColor.rgb,vec3(.118,.237,.035),moss);
 diffuseColor.rgb=normalTint*(.18+.67*crack+.29*grain+.38*deep)*(.45+.54*smoothstep(.2,.52,crack));
 `,
      );
  };
  return mat;
}
export function canopy(parent, leaves, seed) {
  const wood = [],
    rock = [],
    noise = grain(seed);
  function bake(pieces, bark) {
    const g = mergeGeometries(pieces);
    parent.add(new T.Mesh(g, organic(noise, bark)));
    for (const geo of pieces) geo.dispose();
  }
  function pigment(g, c) {
    const a = new T.Color(c),
      arr = [];
    for (let i = 0; i < g.attributes.position.count; i++)
      arr.push(a.r, a.g, a.b);
    g.setAttribute("color", new T.Float32BufferAttribute(arr, 3));
    return g;
  }
  // Sweep a tapering, fluted section along a cubic spline. Root ridges
  // follow the limb, with a much thicker buttress at the base.
  function limb(points, r, b, tint) {
    const curve = new T.CatmullRomCurve3(
      points.map(([x, y, z]) => new T.Vector3(x, -y, z)),
    );
    const n = r > 23 ? 27 : 16,
      m = r > 23 ? 24 : 9;
    const g = new T.TubeGeometry(curve, n, 1, m, false),
      p = g.attributes.position;
    const axis = new T.Vector3(),
      v = new T.Vector3();
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      curve.getPointAt(f, axis);
      for (let j = 0; j <= m; j++) {
        const off = i * (m + 1) + j,
          a = (j / m) * 2 * PI;
        const radius =
          (r + (b - r) * f) *
          (1 +
            0.12 * sin(7 * a + 4 * f) +
            0.09 * sin(4 * a - 6 * f) +
            0.069 * cos(3 * a + 17 * f));
        v.fromBufferAttribute(p, off)
          .sub(axis)
          .multiplyScalar(radius)
          .add(axis);
        p.setXYZ(off, v.x, v.y, v.z);
      }
    }
    g.computeVertexNormals();
    wood.push(pigment(g, tint));
  }
  function crag(x, y, z, w, h, d) {
    const geo = new T.IcosahedronGeometry(1, 2),
      p = geo.attributes.position;
    const k = seed(15);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i),
        scale = 0.87 + 0.1 * cos(k + x * 5 + z * 2) + 0.08 * sin(4 * y + z * 6);
      p.setXYZ(i, x * scale, y * scale - 0.24 * x, z * scale);
    }
    geo.scale(w, h, d);
    geo.rotateZ(seed(0.7) - 0.35);
    geo.translate(x, -y, z);
    geo.computeVertexNormals();
    rock.push(
      pigment(
        geo,
        [0x485352, 0x596052, 0x4c4940, 0x273b38][Math.floor(seed(4))],
      ),
    );
  }
  for (const s of [-1, 1]) {
    const X = (x) => (s < 0 ? x : 2600 - x);
    for (const [x, w, z] of [
      [97, 96, -215],
      [383, 58, -231],
      [865, 112, -294],
      [1115, 58, -179],
    ]) {
      const bend = seed(70) - 30;
      const tree = (pts, r, b, c) =>
        limb(
          pts.map(([v, y, d]) => [X(x + v), y, z + d]),
          r,
          b,
          c,
        );
      tree(
        [
          [0, 1170, 0],
          [bend, 837, -5],
          [-42, 678, 3],
          [14, 438, 5],
          [-19, 279, -19],
          [-100, -145, -21],
        ],
        w,
        w * 0.49,
        0x5e4930,
      );
      for (let i = 0; i < 7; i++) {
        const a = seed(2) - 1;
        tree(
          [
            [a * w * 2.7, 1056, seed(60)],
            [a * w * 1.6, 921, 44],
            [a * w * 0.77 + bend, 810, w * 0.57],
            [-42 + a * w * 0.43, 651, w * 0.69],
            [a * w, 418, w * 0.3],
          ],
          w * 0.32,
          3,
          i % 2 ? 0x5d5234 : 0x413622,
        );
      }
      tree(
        [
          [-20, 600, 0],
          [30, 548, 30],
          [87, 463, 30],
          [192, 424, 10],
          [261, 357, -56],
        ],
        w * 0.53,
        4,
        0x44351f,
      );
      tree(
        [
          [26, 563, 0],
          [-46, 405, 1],
          [-181, 332, -22],
          [-248, 217, -83],
        ],
        w * 0.45,
        5,
        0x51412e,
      );
      for (let j = 0; j < 6; j++) {
        const a = 58 + j * 30,
          h = 474 - j * 15;
        leaves.bush(X(x + a), h, z + 52, 46 + seed(32), 9, j === 2);
        if (j % 2) leaves.vine(X(x + a), h + 9, z + 46, 8 + seed(11));
      }
    }
    for (const x of [115, 309, 448, 791, 924, 1066]) {
      const tall = x === 924 || x === 115;
      for (let j = 0; j < (tall ? 9 : 4); j++) {
        const y = 1053 - j * 69,
          h = 98 + seed(68);
        crag(X(x + seed(90) - 45), y, -226, 75 + seed(85), h, 62 + seed(54));
        leaves.bush(X(x), y - h * 0.8, -142, 34 + seed(34), 10);
      }
    }
    // Old masonry, partially swallowed by the buttress roots.
    for (let i = 0; i < 11; i++) {
      const x = 740 + i * 34,
        y = 865 - 69 * sin(i * 0.27);
      crag(X(x), y, -126, 52 + seed(23), 68 + seed(26), 46 + seed(13));
      leaves.bush(X(x), y - 75, -86, 32 + seed(17), 11, i % 4 === 0);
    }
    for (let i = 0; i < 6; i++) {
      const x = 1031 + seed(44),
        y = 508 + 41 * i;
      halo(parent, X(x), -y, -92, 54, 46, 0xff920d, 0.61);
      leaves.bush(X(x), y, -78, 29, 12, true);
    }
    // A pair of roots form the living vault under the central catwalk.
    for (let j = 0; j < 4; j++)
      limb(
        [
          [X(997 + j * 24), 964, -128],
          [X(1074 + j * 19), 773, -122],
          [X(1116 + j * 15), 599, -115],
          [X(1189 + j * 10), 508, -96],
          [X(1330 + j * 8), 452, -91],
        ],
        35 - j * 3.2,
        9,
        0x4a4427,
      );
    for (let j = 0; j < 10; j++) {
      const x = 1102 + 18 * j,
        y = 474 + 114 * (1 - Math.sqrt(j / 10));
      leaves.bush(X(x), y - 23, -79, 28 + seed(22), 10, j % 4 === 0);
      if (j % 2 === 0) leaves.vine(X(x), y, -67, 6 + seed(6));
    }
  }
  bake(wood, true);
  bake(rock, false);
  const seeds = [],
    geometry = new T.BufferGeometry();
  for (let i = 0; i < 180; i++)
    seeds.push(seed(2600), -175 - seed(860), -80 - seed(125));
  const pos = new T.Float32BufferAttribute(seeds, 3);
  geometry.setAttribute("position", pos);
  const motes = new T.Points(
    geometry,
    new T.PointsMaterial({
      map: spark,
      color: 0xfffa74,
      size: 18,
      transparent: true,
      blending: T.AdditiveBlending,
      opacity: 0.93,
      depthWrite: false,
    }),
  );
  parent.add(motes);
  return (t) => {
    for (let i = 0; i < pos.count; i++) {
      pos.setXY(
        i,
        seeds[3 * i] + 37 * sin(i * 61 + t * 0.42) + 9 * cos(1.7 * t + i),
        seeds[3 * i + 1] + 26 * sin(i + t * 0.57) + 8 * cos(t * 1.7 + i * 19),
      );
    }
    pos.needsUpdate = true;
  };
}
