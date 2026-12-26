import * as T from "three";
import { spark } from "./finish.js";
import seaAtlas from "../art/thalassa.png";
const atlas = new T.TextureLoader().load(seaAtlas);
atlas.colorSpace = T.SRGBColorSpace;
atlas.anisotropy = 4;
const { sin, cos, PI } = Math;
// Recessed back walls of the pressure hull, behind separate passage frames.
export function mural(parent, section, x, y, z, w, h, color, mirror = false) {
  const geom = new T.PlaneGeometry(1, 1);
  const uv = geom.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(
      i,
      (section % 2) * 0.5 +
        0.003 +
        0.494 * (mirror ? 1 - uv.getX(i) : uv.getX(i)),
      (section < 2 ? 0.5 : 0) + 0.004 + 0.492 * uv.getY(i),
    );
  }
  const m = new T.Mesh(
    geom,
    new T.MeshBasicMaterial({ map: atlas, color, fog: false }),
  );
  if (section !== 0) {
    m.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>
      vec2 edge=fract(vMapUv*2.0);
      float rim=smoothstep(.0,.13,min(edge.x,1.-edge.x))*smoothstep(.0,.17,min(edge.y,1.-edge.y));
      diffuseColor.rgb*=mix(.12,1.02,rim);
     `,
      );
    };
  }
  parent.add(m);
  m.scale.set(w, h, 1);
  m.position.set(x, -y, z);
  return m;
}
// The ray's membrane is a parametric surface. The two sides of the disc beat
// together, with the wave travelling aft and a flexible tail trailing the body.
function manta(parent) {
  const root = new T.Group();
  parent.add(root);
  const n = 48,
    k = 20,
    cols = [],
    rest = [],
    cells = [];
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= k; j++) {
      const side = (2 * i) / n - 1,
        r = Math.abs(side),
        u = j / k;
      const front =
        -83 + 138 * r ** 1.65 - 22 * Math.exp(-900 * (r - 0.154) ** 2);
      const chord = (147 - 38 * r) * (1 - r ** 1.55) + 1.2;
      const y =
        19 * Math.sin(Math.PI * u) ** 0.65 * Math.exp(-12 * r * r) +
        4 * (1 - u) * r;
      rest.push(front + chord * u, y, side * 190);
      const stripe = Math.exp(-350 * (u - 0.21 - 0.28 * r) ** 2);
      const spot = i % 3 === 0 && (j === 9 || j === 12) && r > 0.22;
      const c = new T.Color(0x062333).lerp(
        new T.Color(0x176579),
        r * 0.75 + stripe * 0.25,
      );
      if (spot || j === 0 || j === k || i === 1 || i === n - 1)
        c.set(spot ? 0x95ffe3 : 0x42c7ce);
      cols.push(c.r, c.g, c.b);
      if (i && j) {
        const a = i * (k + 1) + j;
        cells.push(a, a - 1, a - 1 - k - 1, a, a - 1 - k - 1, a - k - 1);
      }
    }
  const geo = new T.BufferGeometry();
  geo.setIndex(cells);
  const xyz = new T.Float32BufferAttribute(rest, 3);
  geo.setAttribute("position", xyz);
  geo.setAttribute("color", new T.Float32BufferAttribute(cols, 3));
  const wing = new T.Mesh(
    geo,
    new T.MeshBasicMaterial({
      vertexColors: true,
      side: T.DoubleSide,
      fog: false,
    }),
  );
  wing.frustumCulled = false;
  root.add(wing);
  const sphere = new T.SphereGeometry(1, 24, 16);
  function blob(x, y, z, a, b, c, color) {
    const o = new T.Mesh(
      sphere,
      new T.MeshBasicMaterial({ color, fog: false }),
    );
    o.position.set(x, y, z);
    o.scale.set(a, b, c);
    root.add(o);
    return o;
  }
  blob(-19, 0, 0, 68, 15, 31, 0x0b3040);
  blob(-24, -5, 0, 62, 11, 30, 0x307789);
  for (const d of [-1, 1]) {
    blob(-66, 5, d * 24, 9, 6, 7, 0x061924);
    blob(-70, 6, d * 28, 3.8, 2, 3.8, 0x70ffe9);
    blob(-88, 1, d * 22, 22, 4.6, 6, 0x145467).rotation.z = 0.22;
  }
  const tail = new T.BufferGeometry();
  const line = new T.Float32BufferAttribute(new Float32Array(99), 3);
  tail.setAttribute("position", line);
  for (let a = 0; a < 3; a++) {
    const l = new T.Line(
      tail,
      new T.LineBasicMaterial({ color: 0x0a3344, fog: false }),
    );
    l.position.y = a - 1;
    l.frustumCulled = false;
    root.add(l);
  }
  return (t) => {
    const phase = t * 1.72;
    for (let i = 0; i < xyz.count; i++) {
      const r = Math.abs(rest[3 * i + 2]) / 190;
      xyz.setY(
        i,
        rest[3 * i + 1] +
          r ** 1.7 * 74 * Math.sin(phase - 1.6 * r - rest[3 * i] * 0.012),
      );
    }
    xyz.needsUpdate = true;
    for (let i = 0; i <= 32; i++)
      line.setXYZ(
        i,
        38 + i * 5,
        Math.sin(phase - i * 0.13) * i * 0.54,
        i * 0.75 * Math.sin(i * 0.18 - phase),
      );
    line.needsUpdate = true;
    root.position.set(
      2340 - 488 * Math.sin(t * 0.154 - 0.8),
      -554 + 38 * Math.sin(0.51 * t),
      -492 + 90 * Math.cos(0.154 * t - 0.8),
    );
    root.rotation.set(
      0.38 + 0.25 * sin(t * 0.71),
      Math.atan2(-0.26 * sin(t * 0.154 - 0.8), cos(t * 0.154 - 0.8)),
      0.14 * sin(0.48 * t + 0.8),
      "YXZ",
    );
  };
}
export function reef(parent) {
  const backdrop = mural(parent, 0, 2340, 480, -1430, 2000, 1333, 0xafdeed);
  const glide = manta(parent);
  const fx = new T.BufferGeometry(),
    dots = [];
  for (let i = 0; i < 810; i++)
    dots.push(
      930 + ((i * 751) % 2981),
      -(i * 179) % 1050,
      -294 - ((i * 37) % 470),
    );
  const a = new T.Float32BufferAttribute(dots, 3);
  fx.setAttribute("position", a);
  const bubbles = new T.Points(
    fx,
    new T.PointsMaterial({
      map: spark,
      color: 0x9feafa,
      transparent: true,
      opacity: 0.85,
      size: 14,
      blending: T.AdditiveBlending,
      depthWrite: false,
    }),
  );
  parent.add(bubbles);
  const fish = new T.BufferGeometry();
  fish.setAttribute(
    "position",
    new T.Float32BufferAttribute(
      [
        -16, 0, 0, -4, 5, 0, 10, 0, 0, -16, 0, 0, 10, 0, 0, -5, -4, 0, 7, 0, 0,
        16, 5, 0, 16, -5, 0, -8, 2, 0, 3, 7, 0, 4, 0, 0,
      ],
      3,
    ),
  );
  const school = new T.InstancedMesh(
    fish,
    new T.MeshBasicMaterial({
      color: 0x073644,
      side: T.DoubleSide,
      fog: false,
    }),
    115,
  );
  school.frustumCulled = false;
  const instance = new T.Object3D();
  parent.add(school);
  return (t, state) => {
    const x = state.X + 640 / state.zoom,
      y = state.Y + 360 / state.zoom;
    const w = Math.max(1990, 2720 / state.zoom);
    backdrop.position.set(
      x + (2340 - x) * 0.235,
      -y - 215 + (y - 540) * 0.17,
      -1430,
    );
    backdrop.scale.set(w, (w * 2) / 3, 1);
    glide(t);
    for (let i = 0; i < a.count; i++) {
      a.setY(i, 20 - ((i * 179 + t * (14 + (i % 25))) % 1050));
      a.setX(i, dots[3 * i] + 5 * sin(2 * t + i));
    }
    a.needsUpdate = true;
    for (let i = 0; i < school.count; i++) {
      const j = i % 3,
        phase = i * 487.13 + t * 0.55;
      const scale = 0.37 + (0.5 + 0.5 * cos(i * 83)) * 0.45,
        dir = j === 1 ? -1 : 1;
      instance.position.set(
        2350 +
          dir *
            (820 -
              ((t * (45 + j * 10) + j * 385 + 148 * sin(i * 57) + 1850) %
                1640)),
        -390 - j * 117 + 29 * cos(phase) + 30 * sin(0.81 * phase),
        -724 + 100 * cos(i * 25),
      );
      instance.scale.set(dir * scale * (1 + 0.1 * sin(19 * t + i)), scale, 1);
      instance.rotation.z = 0.17 * sin(phase) + 0.1 * cos(2 * t + i);
      instance.updateMatrix();
      school.setMatrixAt(i, instance.matrix);
    }
    school.instanceMatrix.needsUpdate = true;
  };
}
