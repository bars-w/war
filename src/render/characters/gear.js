import * as T from "three";
import { joint, kit, halo } from "../engine/finish.js";
import { landing } from "../../game/characters/motion.js";

// Rigid equipment lives on the Studio bones. The modeller's unit here is a cm.
// Local +X follows the shooter's line of sight, +Z points to their right.
const enamel = new T.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.39,
  roughness: 0.37,
});
const black = 0x171a2a,
  carbon = 0x30374c,
  silver = 0xd4e5ee,
  gold = 0xffb33e;
function mount(parent, x, y, z) {
  const node = joint(parent, x / 100, y / 100, z / 100);
  node.rotation.y = -Math.PI / 2;
  node.scale.setScalar(0.01);
  return node;
}

// A lightweight astrolabe, suspended from the raised corner of Selin's brim.
function pendant(n, detail) {
  const chain = mount(n.Head, -25.5, 21, 0);
  const a = kit(chain, detail, enamel);
  a.pin(0, -3.3, 0, 0.19, 7.3, gold, "y");
  a.ball(0, -0.8, 0, 1.5, 1.5, 1.5, gold);
  a.ball(0, -5, 0, 1.1, 1.1, 1.1, "#e1a3ff");
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI * i) / 5;
    a.box(
      3.2 * Math.sin(angle),
      -10 + 3.2 * Math.cos(angle),
      0,
      2.14,
      0.42,
      0.49,
      gold,
      -angle,
    );
  }
  for (const s of [-1, 1]) {
    a.shell(
      gold,
      [
        [0, 0.32, 0.5],
        [3.3, 2.1, 1],
        [6.6, 0.24, 0.32],
      ],
      0,
      0,
      s * 0.785,
      -10,
    );
  }
  a.pin(0, -10, 0, 1.15, 1.5, "#f9d6ff");
  a.shell(0xa652eb, [
    [-17, 0.14, 0.12],
    [-14.5, 2.2, 1.5],
    [-13, 0.52, 0.33],
  ]);
  a.finish();
  const light = halo(chain, 0, -10, 1, 16, 16, 0xe688ff);
  return (a, t) => {
    chain.rotation.set(
      0.085 * Math.sin(3 * t),
      -Math.PI / 2,
      0.095 * Math.sin(2.4 * t) +
        0.29 * Math.tanh((a.u * a.face) / 300) +
        0.21 * landing(a),
      "YXZ",
    );
    light.material.opacity = a.jet ? 0.87 : 0.33 + 0.12 * Math.sin(3 * t);
  };
}

// A directional receiver on each ear. Noel's fins unfold during wall contact,
// Aira's shorter pair sit clear of the ponytail.
function receivers(n, h, detail) {
  const noel = h === 1,
    paint = noel ? silver : 0xc81c52,
    glow = noel ? "#59eaff" : "#ff6791";
  const pair = [-1, 1].map((s) => {
    const ear = mount(n.Head, -s * (noel ? 12.5 : 9.1), 5.5, -1);
    const cover = kit(ear, detail, enamel);
    cover.pin(0, 0, 0, 3.8, 2.4, black);
    cover.pin(0, 0, 1.3 * s, 3.3, 1.1, paint);
    cover.pin(0, 0, 2 * s, 2.6, 0.6, carbon);
    cover.pin(0, 0, 2.4 * s, 1.55, 0.4, glow);
    cover.pin(0, 0, 2.7 * s, 1.05, 0.36, black);
    if (detail)
      for (let i = 0; i < 3; i++)
        cover.box(-2 + i * 1.6, -2.36, 2 * s, 1, 0.43, 0.45, silver);
    cover.finish();
    const vane = joint(ear, -1, 1, s);
    const shell = kit(vane, detail, enamel);
    const height = noel ? 16 : 7;
    shell.shell(paint, [
      [0, 3, 1],
      [3, 4, 1.3, -1],
      [height, 1, 0.7, -height * 0.64],
    ]);
    shell.box(
      -height * 0.36,
      height * 0.54,
      0.76 * s,
      0.86,
      height * 0.72,
      0.45,
      black,
      0.61,
    );
    shell.box(
      -height * 0.36,
      height * 0.54,
      1.05 * s,
      0.31,
      height * 0.55,
      0.21,
      glow,
      0.61,
    );
    shell.finish();
    return vane;
  });
  return (a, t, drive) => {
    for (const fin of pair)
      fin.rotation.z =
        (noel ? 0.68 : 0.92) - drive * 0.64 + 0.04 * Math.sin(t * 3);
  };
}

// An expanding exhaust column. Keep the hot centre small enough to see the
// nozzle and the silhouette of the legs through it.
function exhaust(parent, x, y, z, length, radius, color) {
  const mesh = new T.Mesh(
    new T.CylinderGeometry(0.36, 1, 1, 10, 1, true).translate(0, 0.5, 0),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      forceSinglePass: true,
      uniforms: { tint: { value: new T.Color(color) }, clock: { value: 0 } },
      vertexShader: `varying vec2 coord;
    void main(){coord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 coord; uniform vec3 tint;uniform float clock;
    void main(){
      float t=coord.y;
      float plume=pow(1.-t,1.45);
      float streak=.5+.5*sin(coord.x*37.699+sin(11.*t-clock*26.));
      vec3 hot=mix(tint,vec3(1.),.86*plume);
      gl_FragColor=vec4(hot,plume*(.36+.56*streak));
    }`,
    }),
  );
  mesh.position.set(x, y, z);
  mesh.rotation.z = Math.PI;
  const light = halo(parent, x, y, z, radius * 6, radius * 5, color);
  parent.add(mesh);
  return (power, t) => {
    mesh.visible = light.visible = power > 0.025;
    if (!mesh.visible) return;
    mesh.material.uniforms.clock.value = t;
    light.material.opacity = power * 0.93;
    mesh.scale.set(
      radius,
      length * power * (1 + 0.07 * Math.sin(41 * t)),
      radius,
    );
  };
}

function boosters(n, h, detail) {
  const ren = h === 3;
  const jets = [-1, 1].map((s) => {
    const base = mount(
      ren ? n.Chest : n.Hips,
      -s * (ren ? 17 : 15),
      ren ? 6 : 1,
      ren ? -21 : -8,
    );
    const hinge = kit(base, detail, enamel);
    hinge.box(3, 0, -s * 4, 11, 7, 10, black);
    hinge.pin(-1, 0, 0, ren ? 7 : 4, 9, carbon);
    hinge.finish();
    const engine = joint(base, -1, 0, 0);
    const k = kit(engine, detail, enamel);
    if (ren) {
      k.shell(black, [
        [-20, 10, 9],
        [-11, 15, 12],
        [12, 16, 12],
        [18, 10, 10],
      ]);
      k.shell(gold, [
        [-9, 15, 12.5],
        [-5, 17, 14],
        [10, 17, 14],
        [16, 12, 12],
      ]);
      k.pin(0, 0, s * 7, 5.5, 2, black);
      k.pin(0, 0, s * 8, 4.4, 1, silver);
      k.pin(0, 0, s * 8.6, 3.6, 0.45, carbon);
      k.pin(0, 0, s * 9, 2.15, 0.42, "#5bf8ff");
      for (let j = 0; j < 3; j++)
        k.box(0, 7 + 2 * j, 7 * s, 7, 1.23, 1.4, black, 0.15);
      for (const [y, r, c] of [
        [-13, 7, silver],
        [-16, 6.6, black],
        [-18, 6, "#49ddff"],
        [-20, 6.4, carbon],
        [-22, 5.4, "#d4ffff"],
      ])
        k.pin(0, y, 0, r, 2.2, c, "y");
    } else {
      k.shell(black, [
        [-13, 4, 3],
        [-9, 8, 6],
        [1, 8, 6],
        [6, 3, 4],
      ]);
      k.shell(0xe82b62, [
        [-8, 8, 6.5],
        [1, 9, 7],
        [8, 2, 3, -2],
      ]);
      k.box(-2, -3, 3.5 * s, 1.3, 7, 0.6, silver, -0.16);
      k.pin(0, -12, 0, 2.6, 2, carbon, "y");
      k.pin(0, -13, 0, 2.2, 1, "#ff994f", "y");
    }
    k.finish();
    const plume = exhaust(
      engine,
      0,
      ren ? -23 : -13,
      0,
      ren ? 51 : 44,
      ren ? 5.5 : 2.4,
      ren ? 0x24dfff : 0xff3852,
    );
    return { engine, plume, s };
  });
  return (a, t, drive) => {
    for (const { engine, plume, s } of jets) {
      engine.rotation.set(
        -s * drive * (ren ? 0.27 : 0.08),
        0,
        ren
          ? -0.22 + drive * (0.16 - 0.24 * Math.tanh((a.u * a.face) / 270))
          : -0.48 - drive * 1.02,
      );
      plume(drive, t + s * 0.17);
    }
  };
}

// Light-catching enamel crests give each shoulder a different side profile.
// Both sides carry the same team stripe when the character faces left.
function mantles(n, h, detail, team) {
  const paint = [0x542a96, 0xe2edff, 0xd02250, 0xf29916][h];
  const signal = team === 1 ? "#ff583e" : team === 2 ? "#68ff96" : "#71e5fc";
  for (const s of [-1, 1]) {
    const node = mount(n.Chest, -s * (h === 3 ? 21 : 17), 13, -1);
    const k = kit(node, detail, enamel);
    if (h === 0) {
      k.shell(black, [
        [-4, 13, 10],
        [3, 17, 13],
        [7, 10, 9, -3],
      ]);
      k.shell(paint, [
        [0, 18, 14],
        [6, 16, 13, -2],
        [12, 3, 3, -14],
      ]);
      k.box(-6, 7, 5 * s, 15, 1.3, 1, gold, -0.43);
      k.box(-2, 4, 7 * s, 11, 0.8, 1, gold);
      k.pin(-7, 4.5, 7.6 * s, 1.7, 1, gold);
    } else if (h === 1) {
      k.shell(carbon, [
        [-6, 14, 9],
        [4, 18, 15],
        [8, 11, 10, -3],
      ]);
      k.shell(paint, [
        [-1, 20, 16],
        [7, 22, 14, -4],
        [9, 9, 10, -8],
      ]);
      k.shell(
        silver,
        [
          [4, 14, 3, -7],
          [10, 10, 2, -13],
          [19, 1, 1, -22],
        ],
        0,
        5 * s,
      );
      k.box(-11, 9, 7 * s, 13, 1.6, 1, signal, -0.6);
    } else if (h === 2) {
      k.shell(black, [
        [-3, 14, 10],
        [5, 18, 14],
        [7, 12, 10],
      ]);
      k.shell(paint, [
        [0, 17, 15],
        [4, 21, 15, -2],
        [8, 10, 12, -5],
      ]);
      for (let j = 0; j < 2; j++)
        k.box(-10 - j * 4, 4 + j * 3, 5 * s, 10, 1.6, 2, silver, -0.38);
    } else {
      k.shell(black, [
        [-9, 15, 16],
        [-2, 22, 17],
        [9, 18, 15],
      ]);
      k.shell(paint, [
        [-4, 23, 18],
        [7, 24, 17, -2],
        [11, 14, 13, -4],
      ]);
      for (let j = 0; j < 3; j++)
        k.box(-8 + j * 3, 6, 9 * s, 1.4, 6, 1, black, -0.21);
    }
    const z = s * (h === 3 ? 9.5 : 8);
    k.box(0, 1, z, 13, 5.4, 1.6, black);
    k.box(0, 1, z + s, 10, 2.4, 0.9, signal);
    if (detail) {
      k.box(-2, 1, z + 1.6 * s, 1, 3.2, 0.45, black, -0.31);
      for (const x of [-5, 5]) k.bolt(x, -0.96, z + 1.3 * s, 0.42);
    }
    k.finish();
  }
}

export function fittings(n, h, detail, team) {
  mantles(n, h, detail, team);
  const mounts =
    h === 0
      ? [pendant(n, detail)]
      : h === 1
        ? [receivers(n, h, detail)]
        : h === 2
          ? [receivers(n, h, detail), boosters(n, h, detail)]
          : [boosters(n, h, detail)];
  let drive = 0;
  return (a, t, dt) => {
    const on =
      !a.dead &&
      (h === 2 ? a.dash > 0 : h === 1 ? a.wall || a.flip > 0 : !!a.jet);
    const weight = dt === null ? 1 : 1 - Math.exp(-dt * (on ? 32 : 15));
    drive += (+on - drive) * weight;
    for (const fn of mounts) fn(a, t, drive);
  };
}
