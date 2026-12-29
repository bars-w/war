import * as T from 'three';
import { halo } from '../../../render/engine/finish';
import type { View } from '../../battle/match/model';
import type { LevelConfig } from '../config';
import { cladding } from './cladding';
import { ironwork } from './ironwork';

// The Foundry Yard is a soot-dark casting hall. Warm furnace light and molten
// metal replace the observatory's mauve dusk: heavy cupolas, a pouring ladle
// and a travelling overhead crane form the skyline behind the collision plane.
// Everything here is procedural and shares the existing instancing helpers, so
// no runtime asset beyond the station atlases is added for the scene itself.

interface Flare {
  readonly sprite: T.Sprite;
  readonly base: number;
  readonly amp: number;
  readonly speed: number;
  readonly phase: number;
}

interface Tops {
  readonly xyz: number[];
  readonly uv: number[];
  readonly idx: number[];
}

const { abs, exp, floor, max, min, sin } = Math;
const clamp01 = (value: number): number => max(0, min(1, value));
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;
const smooth = (value: number): number => {
  const k = clamp01(value);
  return k * k * (3 - 2 * k);
};
const fract = (value: number): number => value - floor(value);
const hash = (x: number, y: number): number => fract(sin(x * 127.1 + y * 311.7) * 43758.5453);

function valueNoise(x: number, y: number): number {
  const xi = floor(x),
    yi = floor(y),
    xf = x - xi,
    yf = y - yi,
    u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi),
    b = hash(xi + 1, yi),
    c = hash(xi, yi + 1),
    d = hash(xi + 1, yi + 1);
  return mix(mix(a, b, u), mix(c, d, u), v);
}

function clouds(x: number, y: number): number {
  return (
    valueNoise(x, y) * 0.58 +
    valueNoise(x * 2.07 + 5.2, y * 2.11 + 1.3) * 0.28 +
    valueNoise(x * 4.3 + 9.7, y * 4.1 + 3.4) * 0.14
  );
}

interface GlowSpec {
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
  readonly strength: number;
  readonly rgb: readonly [number, number, number];
}

const skyGlows: readonly GlowSpec[] = [
  { x: 0.16, y: 0.8, rx: 0.17, ry: 0.2, strength: 0.3, rgb: [1, 0.46, 0.2] },
  { x: 0.84, y: 0.8, rx: 0.17, ry: 0.2, strength: 0.3, rgb: [1, 0.46, 0.2] },
  { x: 0.5, y: 0.89, rx: 0.24, ry: 0.2, strength: 0.24, rgb: [1, 0.52, 0.24] },
  { x: 0.5, y: 1, rx: 0.62, ry: 0.2, strength: 0.14, rgb: [0.95, 0.42, 0.2] },
  { x: 0.29, y: 0.65, rx: 0.2, ry: 0.16, strength: 0.1, rgb: [1, 0.45, 0.2] },
  { x: 0.71, y: 0.65, rx: 0.2, ry: 0.16, strength: 0.1, rgb: [1, 0.45, 0.2] },
];

// A soft procedural furnace haze: gradient vault, distant blooms, rolling
// smoke and scattered hot spots. It stays smooth on purpose: the sharp
// silhouettes are real geometry so they never staircase when the camera zooms.
function paintSky(width = 1024, height = 326): T.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const v = row / (height - 1),
      s = 1 - v;
    for (let col = 0; col < width; col++) {
      const u = col / (width - 1);
      let r: number, g: number, b: number;
      if (s < 0.58) {
        const k = s / 0.58;
        r = mix(0.025, 0.055, k);
        g = mix(0.03, 0.05, k);
        b = mix(0.06, 0.082, k);
      } else {
        const k = (s - 0.58) / 0.42;
        r = mix(0.055, 0.2, k);
        g = mix(0.05, 0.095, k);
        b = mix(0.082, 0.083, k);
      }
      for (const glow of skyGlows) {
        const dx = (u - glow.x) / glow.rx,
          dy = (s - glow.y) / glow.ry;
        const f = exp(-(dx * dx + dy * dy)) * glow.strength;
        r += f * glow.rgb[0];
        g += f * glow.rgb[1];
        b += f * glow.rgb[2];
      }
      // Layered furnace smoke: dense dark billows crossed by thinner warm wisps.
      const n = clouds(u * 3.4 + s * 0.8 + 2.3, s * 5.2 - u * 1.3 + 4.1);
      const n2 = clouds(u * 6.1 - s * 1.6 + 8.1, s * 9.4 + u * 2.2 + 0.7);
      const cloud = smooth((n - 0.4) / 0.36) * smooth((s - 0.05) / 0.22) * (1 - smooth((s - 0.7) / 0.3));
      r = mix(r, r * 0.48 + 0.06, cloud * 0.78);
      g = mix(g, g * 0.46 + 0.045, cloud * 0.78);
      b = mix(b, b * 0.54 + 0.052, cloud * 0.78);
      const wisp = smooth((n2 - 0.52) / 0.3) * smooth(s / 0.3) * (1 - smooth((s - 0.55) / 0.35));
      r += wisp * 0.035;
      g += wisp * 0.024;
      b += wisp * 0.02;
      // Distant furnace mouths, small and soft instead of hard silhouettes.
      for (const [hx, hy, hs] of [
        [0.12, 0.8, 0.07],
        [0.27, 0.82, 0.055],
        [0.74, 0.81, 0.055],
        [0.89, 0.8, 0.07],
        [0.5, 0.86, 0.085],
      ] as const) {
        const dx = (u - hx) / 0.035,
          dy = (s - hy) / 0.045;
        const f = exp(-(dx * dx + dy * dy)) * hs;
        r += f;
        g += f * 0.52;
        b += f * 0.22;
      }
      const edge = smooth(min(u, 1 - u) / 0.07);
      r *= 0.64 + 0.36 * edge;
      g *= 0.64 + 0.36 * edge;
      b *= 0.64 + 0.36 * edge;
      const i = (row * width + col) * 4;
      data[i] = Math.round(clamp01(r) * 255);
      data[i + 1] = Math.round(clamp01(g) * 255);
      data[i + 2] = Math.round(clamp01(b) * 255);
      data[i + 3] = 255;
    }
  }
  const texture = new T.DataTexture(data, width, height, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

// Small tileable tread plate for the visible deck tops.
function treadPlate(): T.DataTexture {
  const size = 32,
    data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (x % 4) - 1.5,
        dy = (y % 4) - 1.5,
        diamond = abs(dx) + abs(dy) < 1.55 ? 24 : 0,
        shade = ((x >> 2) + (y >> 2)) & 1 ? -7 : 6,
        grain = (hash(x * 3.17 + 0.7, y * 7.31 + 2.1) - 0.5) * 22,
        value = Math.round(clamp01((128 + diamond + shade + grain) / 255) * 255),
        i = (y * size + x) * 4;
      data[i] = value;
      data[i + 1] = Math.round(value * 0.93);
      data[i + 2] = Math.round(value * 0.87);
      data[i + 3] = 255;
    }
  const texture = new T.DataTexture(data, size, size, T.RGBAFormat);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

// Painted ironwork with rust streaks and warm furnace bounce from below.
function foundrySteel(): T.MeshStandardMaterial {
  const metal = new T.MeshStandardMaterial({ roughness: 0.72, metalness: 0.4 });
  metal.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 sootPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nsootPos=(instanceMatrix*vec4(position,1.)).xyz;',
      );
    shader.fragmentShader =
      'varying vec3 sootPos;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float streak=sin(sootPos.x*.047+sin(sootPos.y*.023)*1.7);
        float grain=.5+.5*sin(sootPos.x*.31+sin(sootPos.y*.19)*2.1)*sin(sootPos.y*.27+sin(sootPos.x*.17)*1.8);
        float rust=smoothstep(.48,.92,streak*.62+.38*grain);
        diffuseColor.rgb*=mix(vec3(.94,.96,1.),vec3(1.26,.83,.62),rust*.55);
        diffuseColor.rgb+=vec3(.035,.015,.007)*rust;
        float bounce=1.-smoothstep(-880.,-250.,sootPos.y);
        float heart=exp(-pow((sootPos.x-2520.)/560.,2.));
        diffuseColor.rgb*=vec3(1.)+bounce*(.34+heart*.24)*vec3(1.,.42,.17);
        `,
      );
  };
  return metal;
}

export function foundry(scene: T.Object3D, level: LevelConfig): (t: number, state: View) => void {
  const W = level.width,
    mid = W / 2;
  const flares: Flare[] = [];
  const bloom = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    color: T.ColorRepresentation,
    base: number,
    speed = 1,
    amp = 0.18,
    phase = 0,
  ): T.Sprite => {
    const sprite = halo(scene, x, -y, z, w, h, color, base);
    flares.push({ sprite, base, amp, speed, phase });
    return sprite;
  };

  const ink = 0x101218,
    steel = 0x56616f,
    copper = 0xa25a32,
    brass = 0xc38d50,
    ember = 0xff7a28,
    orange = 0xff9a3c,
    gold = 0xffd88c;

  // 1. Far sawtooth backdrop and the deep soot-vault panorama.
  const sky = new T.Mesh(
    new T.PlaneGeometry(W + 420, 1720),
    new T.MeshBasicMaterial({ map: paintSky(), fog: false }),
  );
  sky.position.set(mid, -405, -1320);
  scene.add(sky);

  const p = ironwork(scene, 1260, foundrySteel());
  const finish = cladding(scene);

  // 2. Rear furnace houses: three separate mill blocks, each with glowing
  // doors, an upper machinery loft and a deep roof cornice. The wide gaps
  // between them keep the night panorama, cupolas and crane visible instead
  // of sealing the hall into a continuous basement wall.
  const bayWidth = W / 12,
    bayTop = 700,
    bayBottom = 1060,
    bayZ = -238;
  interface HouseBay {
    readonly index: number;
    readonly atlas: string;
    readonly tile: number;
    readonly topTint: number;
    readonly bottomTint: number;
  }
  const houses: readonly {
    readonly bays: readonly HouseBay[];
    readonly loft: readonly [atlas: string, tile: number, top: number, topTint: number, bottomTint: number];
  }[] = [
    {
      bays: [
        { index: 2, atlas: 'rooms', tile: 3, topTint: 0xb28a72, bottomTint: 0x6a3d2b },
        { index: 3, atlas: 'station', tile: 1, topTint: 0xcf9f7c, bottomTint: 0x744b37 },
      ],
      loft: ['panels', 1, 466, 0x716461, 0x352c2f],
    },
    {
      bays: [
        { index: 5, atlas: 'station', tile: 1, topTint: 0xd8a983, bottomTint: 0x7b503b },
        { index: 6, atlas: 'station', tile: 1, topTint: 0xd8a983, bottomTint: 0x7b503b },
      ],
      loft: ['panels', 3, 438, 0x76665d, 0x382e2d],
    },
    {
      bays: [
        { index: 8, atlas: 'station', tile: 1, topTint: 0xcf9f7c, bottomTint: 0x744b37 },
        { index: 9, atlas: 'rooms', tile: 3, topTint: 0xb28a72, bottomTint: 0x6a3d2b },
      ],
      loft: ['panels', 1, 466, 0x716461, 0x352c2f],
    },
  ];
  for (const house of houses) {
    const first = house.bays[0]?.index ?? 0,
      last = house.bays[house.bays.length - 1]?.index ?? first,
      groupA = first * bayWidth,
      groupB = (last + 1) * bayWidth,
      groupCx = (groupA + groupB) / 2,
      groupW = groupB - groupA;
    for (const { index, atlas, tile, topTint, bottomTint } of house.bays) {
      const a = index * bayWidth,
        b = a + bayWidth,
        cx = (a + b) / 2;
      finish.wall(atlas, tile, a, bayTop, bayZ, bayWidth, bayBottom - bayTop, topTint, bottomTint);
      for (const sx of [a + 7, b - 7]) {
        p.box(
          sx,
          (bayTop + bayBottom) / 2,
          bayZ + 26,
          24,
          bayBottom - bayTop + 16,
          30,
          index % 2 ? 0x251b1e : 0x2e2022,
        );
        p.box(
          sx,
          (bayTop + bayBottom) / 2,
          bayZ + 42,
          6,
          bayBottom - bayTop + 10,
          5,
          index % 3 === 0 ? 0x704632 : 0x45373b,
        );
      }
      p.box(cx, bayTop - 14, bayZ + 28, bayWidth + 6, 26, 36, 0x1b161a);
      p.box(cx, bayTop - 2, bayZ + 48, bayWidth - 34, 6, 5, 0x3e2b29);
      for (let bolt = 0; bolt < 6; bolt++)
        p.box(a + 30 + (bolt * (bayWidth - 60)) / 5, bayTop - 14, bayZ + 47, 8, 8, 4, 0x7c5c42);
      p.box(cx, bayBottom - 18, bayZ + 28, bayWidth + 6, 22, 34, 0x1d171a);
      const gate = tile === 1,
        lampWidth = gate ? 176 : 122;
      p.box(cx, bayTop - 38, bayZ + 47, lampWidth + 16, 11, 6, 0x171216);
      p.glow(cx, bayTop - 38, bayZ + 50, lampWidth, 4, 4, gate ? 0xffd08a : 0xffb45a);
      bloom(
        cx,
        bayTop - 35,
        bayZ + 58,
        gate ? 300 : 230,
        gate ? 118 : 88,
        0xff8a3a,
        gate ? 0.42 : 0.25,
        0.6 + index * 0.07,
        0.06,
        index * 0.9,
      );
    }
    // Roof cornice over the whole block.
    p.box(groupCx, bayTop - 34, bayZ + 26, groupW + 44, 30, 52, 0x1b151a);
    p.box(groupCx, bayTop - 54, bayZ + 30, groupW + 62, 12, 58, 0x3d2825);
    for (let x = groupA + 26; x < groupB - 10; x += 58) p.box(x, bayTop - 56, bayZ + 60, 12, 8, 4, 0x8a6446);
    for (let x = groupA + 70; x < groupB - 20; x += 140) {
      p.glow(x, bayTop - 70, bayZ + 56, 42, 5, 4, 0xffc06a);
      bloom(x, bayTop - 66, bayZ + 64, 170, 66, 0xff9a3c, 0.24, 1.1, 0.07, x * 0.013);
    }
    // Upper machinery loft sitting on the cornice, narrower than the block.
    const [atlas, tile, topY, topTint, bottomTint] = house.loft;
    const loftW = groupW - 130,
      loftA = groupCx - loftW / 2,
      loftZ = bayZ - 26,
      loftBottom = bayTop - 48;
    finish.wall(atlas, tile, loftA, topY, loftZ, loftW, loftBottom - topY, topTint, bottomTint);
    for (const sx of [loftA + 8, loftA + loftW - 8])
      p.box(sx, (topY + loftBottom) / 2, loftZ + 30, 18, loftBottom - topY + 8, 30, 0x1b161b);
    p.box(groupCx, topY - 12, loftZ + 28, loftW + 20, 24, 38, 0x1a1419);
    p.box(groupCx, topY - 4, loftZ + 46, loftW - 20, 5, 5, 0x4b342c);
    p.box(groupCx, loftBottom + 1, loftZ + 28, loftW + 16, 18, 34, 0x21191d);
    for (const ratio of [0.2, 0.4, 0.6, 0.8])
      p.box(
        loftA + loftW * ratio,
        (topY + loftBottom) / 2,
        loftZ + 20,
        5,
        loftBottom - topY - 14,
        6,
        0x282024,
      );
    // Three warm clerestory slits along each loft.
    for (const offset of [-0.27, 0, 0.27]) {
      const wx = groupCx + offset * loftW;
      p.box(wx, topY + 46, loftZ + 33, loftW * 0.17, 26, 5, 0x151116);
      p.glow(wx, topY + 46, loftZ + 37, loftW * 0.15, 16, 4, 0xffb45a);
    }
    // Rooftop ventilator cowl.
    p.box(groupCx, topY - 36, loftZ + 14, 128, 36, 64, 0x211a1f);
    p.box(groupCx, topY - 60, loftZ + 14, 156, 12, 82, 0x36282a);
    p.box(groupCx, topY - 86, loftZ + 14, 92, 40, 54, 0x1a151b);
    p.glow(groupCx, topY - 88, loftZ + 44, 54, 5, 4, 0xff9a3c);
  }
  finish.finish();

  // 3. Twin cupolas (bloomery stacks) stand in front of the furnace houses,
  // directly behind the side terraces, and pour light from their tap holes.
  for (const [side, x] of [
    [-1, 1730],
    [1, W - 1730],
  ] as const) {
    const z = -176;
    p.box(x, 1012, z, 360, 106, 280, 0x181417);
    p.box(x, 955, z + 4, 336, 26, 276, 0x241b1e);
    p.box(x, 790, z, 310, 330, 250, 0x5a2a22);
    for (const [by, bh, bw] of [
      [634, 22, 342],
      [752, 12, 322],
      [886, 26, 344],
      [948, 20, 336],
    ] as const)
      p.box(x, by, z + 6, bw, bh, 272, 0x261d20);
    for (const dx of [-128, -64, 0, 64, 128]) p.box(x + dx, 790, z + 128, 7, 324, 6, 0x3b211d);
    p.box(x, 612, z, 286, 28, 236, 0x3a2320);
    const courses: readonly (readonly [number, number, number, number])[] = [
      [584, 272, 52, 0x4e261f],
      [537, 238, 46, 0x42221d],
      [489, 204, 50, 0x3a201d],
      [438, 170, 52, 0x331e1d],
      [384, 142, 56, 0x2d1c1e],
      [328, 118, 56, 0x271a1e],
      [278, 100, 50, 0x22181d],
    ];
    for (const [cy, cw, ch, col] of courses) p.box(x, cy, z, cw, ch, cw * 0.78, col);
    p.post(x, 242, z, 118, 28, 0x1b161b);
    p.post(x, 221, z, 82, 22, 0x161318);
    p.post(x, 202, z, 46, 18, 0x111116);
    p.post(x, 170, z, 14, 46, 0x34333e);
    for (const dx of [-108, -36, 36, 108]) p.box(x + dx, 640, z + 140, 12, 12, 8, 0x5c3d32);
    // Tap hole and glowing metal heart.
    p.box(x, 852, z + 132, 140, 74, 14, ink);
    p.box(x, 818, z + 138, 156, 12, 14, 0x2b1d1e);
    p.glow(x, 853, z + 141, 100, 24, 5, ember);
    p.glow(x, 853, z + 143, 66, 10, 5, gold);
    bloom(x, 855, z + 156, 300, 210, 0xff6a22, 0.56, 1.6, 0.24, x * 0.01);
    // Charging door higher up the narrowing stack.
    p.box(x, 365, z + 50, 66, 76, 10, ink);
    p.box(x, 323, z + 54, 78, 10, 12, 0x2a1c1d);
    p.glow(x, 382, z + 56, 40, 10, 4, 0xff5a20);
    p.glow(x, 352, z + 56, 40, 8, 4, 0xff8a33);
    // Service rings with railings, both facing the combat plane.
    for (const [ry, rw, fz] of [
      [452, 170, 72],
      [606, 286, 116],
    ] as const) {
      p.box(x, ry, z + fz, rw + 44, 10, 26, 0x1c181d);
      p.box(x, ry - 24, z + fz + 8, rw + 48, 4, 5, 0x5e3d2e);
      p.box(x, ry - 12, z + fz + 8, rw + 44, 3, 4, 0x332322);
      for (let i = -3; i <= 3; i++) p.box(x + i * (rw / 7), ry - 15, z + fz + 8, 4, 22, 4, 0x2c2020);
    }
    // Maintenance ladder up the hearth.
    for (const dx of [80, 104]) p.tube(x + dx, 955, x + dx, 636, z + 140, 5, 0x2a2226);
    for (let ly = 926; ly > 650; ly -= 24) p.box(x + 92, ly, z + 140, 26, 4, 5, 0x4a3d3a);
    // Downcomer sweeping down the outer flank into the gas main.
    const pipeX = x + side * 210;
    p.tube(x + side * 34, 300, x + side * 150, 300, z - 6, 30, 0x5d342a);
    p.tube(x + side * 150, 300, pipeX, 382, z - 6, 30, 0x5d342a);
    p.tube(pipeX, 382, pipeX, 646, z - 6, 30, 0x4f2f29);
    p.tube(pipeX, 646, x + side * 252, 730, z - 6, 28, 0x403033);
    p.tube(x + side * 252, 730, x + side * 252, 918, z - 6, 28, 0x3a2f32);
    for (const fy of [422, 556, 790]) p.box(pipeX, fy, z - 2, 48, 12, 40, 0x261d20);
    p.box(x + side * 252, 902, z - 10, 92, 96, 86, 0x392a2b);
    p.box(x + side * 252, 1010, z - 10, 104, 120, 94, 0x1e171b);
    p.glow(x + side * 252, 884, z + 36, 44, 5, 4, orange);
  }

  // 3b. Far skyline behind the gaps between houses: sawtooth roofs, stacks,
  // gasometers and pipe bridges. Fog turns them into dark layered shapes
  // against the haze, giving the open bays real depth.
  {
    const z = -760;
    for (let i = 0; i < 10; i++) {
      const x = 180 + i * 520;
      // Classic sawtooth mill roof: sloped dark monitors with dim glazed slots.
      for (let k = 0; k < 4; k++) {
        const tooth = x - 186 + k * 124;
        p.box(tooth + 30, 806, z, 140, 13, 150, 0x211920, -0.6);
        p.box(tooth + 30, 806, z + 4, 134, 12, 142, 0x281d22, -0.6);
        p.box(tooth + 92, 822, z, 13, 78, 140, 0x19141a);
        p.glow(tooth + 92, 800, z + 72, 5, 34, 4, 0xff9a3c);
      }
      p.box(x, 864, z, 500, 68, 140, 0x17141a);
      p.box(x, 828, z + 6, 510, 9, 152, 0x221a20);
      p.box(x, 916, z + 8, 420, 10, 20, 0x201920);
      p.box(x, 985, z - 4, 516, 190, 144, 0x14121a);
    }
    for (const [x, top, width] of [
      [310, 378, 82],
      [690, 498, 54],
      [2280, 420, 66],
      [2780, 446, 58],
      [4330, 462, 56],
      [4740, 388, 80],
    ] as const) {
      const base = 850,
        bands = 9,
        step = (base - top) / bands;
      for (let k = 0; k < bands; k++) {
        const cw = width - k * 2.4;
        p.box(x, top + step * (k + 0.5), z, cw, step + 2, cw * 0.9, k % 2 ? 0x20181f : 0x1b151c);
        if (k % 2 === 0) p.box(x, top + step * k, z + cw * 0.1, cw + 14, 8, cw * 0.9, 0x2a1e23);
      }
      p.box(x, top + 10, z + 4, width + 22, 22, width + 8, 0x2a1d22);
      p.box(x, top - 16, z, width - 20, 16, width - 26, 0x241b22);
      p.glow(x, top - 28, z + width * 0.34, 12, 5, 6, 0xff8a33);
      bloom(x, top - 30, z + width * 0.42, 100, 84, 0xff5a2a, 0.26, 0.8, 0.1, x * 0.02);
    }
    for (const [x, tankW, top] of [
      [470, 172, 600],
      [4540, 180, 606],
    ] as const) {
      p.post(x, 790, z, tankW, 350, 0x1a1720);
      p.post(x, top - 8, z, tankW * 0.72, 50, 0x221b21);
      p.post(x, top - 42, z, tankW * 0.34, 24, 0x1a151c);
      for (const s of [-1, 1]) p.box(x + s * (tankW / 2 + 12), 790, z + 16, 11, 370, 14, 0x2b2025);
      for (const by of [640, 720, 800, 880, 950]) p.box(x, by, z + 18, tankW + 34, 9, 16, 0x2b2025);
      p.box(x, 790, z + 24, tankW + 34, 346, 8, 0x19151b);
    }
    for (const [a, b, y] of [
      [120, 760, 640],
      [4300, 4920, 632],
    ] as const) {
      p.bar(a, y, b, y + 46, z + 22, 14, 22, 0x201920);
      p.bar(a, y + 46, b, y + 46, z + 22, 9, 20, 0x261c22);
      for (let k = 1; k < 6; k++) p.box(a + ((b - a) * k) / 6, y + 23, z + 22, 5, 52, 18, 0x2a2025);
    }
  }

  // 4. Overhead plate girder with lattice web, end trucks and operator cab.
  const girderZ = -390;
  p.box(mid, 108, girderZ, W - 440, 42, 64, 0x47261f);
  p.box(mid, 86, girderZ + 2, W - 420, 10, 82, steel);
  p.box(mid, 130, girderZ + 2, W - 430, 10, 80, 0x2e2021);
  for (let i = 0, n = floor((W - 520) / 132); i < n; i++) {
    const x = 330 + i * 132;
    p.bar(x, 94, x + 132, 122, girderZ + 34, 7, 6, i % 2 ? 0x7a3c26 : 0x2d2122);
    p.bar(x + 132, 94, x, 122, girderZ + 34, 7, 6, 0x2d2122);
    p.box(x, 108, girderZ + 34, 6, 38, 5, 0x2b1d1d);
  }
  for (const x of [320, W - 320]) {
    p.box(x, 150, girderZ - 6, 96, 74, 96, 0x3a2725);
    p.pin(x, 150, girderZ + 46, 56, 16, 0x1e1a1f);
    p.glow(x, 150, girderZ + 54, 12, 12, 4, 0xffb04a);
    bloom(x, 150, girderZ + 64, 126, 76, 0xff8a3a, 0.36, 0.8, 0.1, x * 0.011);
  }
  // Operator cab under the girder near the left truck.
  p.box(620, 182, girderZ + 12, 132, 94, 86, 0x352523);
  p.box(620, 222, girderZ + 12, 154, 10, 100, 0x1f181b);
  p.box(620, 166, girderZ + 54, 104, 42, 4, ink);
  for (let i = -1; i <= 1; i++) p.glow(620 + i * 33, 166, girderZ + 58, 24, 30, 3, 0xffd28a);
  bloom(620, 166, girderZ + 68, 158, 90, 0xffb45a, 0.32, 0.7, 0.08);

  // 5. Riveted hall columns, roof lattice, suspended lamps and steam mains.
  for (const x of [140, 1000, 2010, 3030, 4040, 4900]) {
    const columnZ = -126;
    p.box(x, 538, columnZ, 44, 890, 46, 0x3a2523);
    p.box(x, 538, columnZ + 26, 24, 890, 8, 0x4e545d);
    p.box(x, 104, columnZ + 2, 96, 26, 76, 0x1d171b);
    p.box(x, 978, columnZ + 2, 78, 24, 72, 0x1d171b);
    for (let k = 0; k < 14; k++) {
      const yy = 150 + k * 58;
      p.box(x, yy, columnZ + 31, 10, 10, 3, 0x7c5f46);
      if (k % 3 === 0) p.box(x, yy, columnZ + 31, 24, 5, 3, 0x281b1d);
    }
    for (let k = 0; k < 4; k++) p.box(x, 866 + k * 20, columnZ + 31, 25, 15, 3, k % 2 ? 0xd2963c : 0x1c1719);
    p.bar(x, 130, x + (x < mid ? 360 : -360), 46, columnZ - 8, 9, 12, 0x2c2225);
  }
  for (const [yy, hh, depth, z] of [
    [56, 14, 24, -108],
    [24, 8, 20, -104],
  ] as const)
    p.box(mid, yy, z, W - 60, hh, depth, 0x231c20);
  for (let x = 110; x < W - 110; x += 132) {
    p.bar(x, 58, x + 66, 26, -108, 7, 9, 0x332325);
    p.bar(x + 132, 58, x + 66, 26, -108, 7, 9, 0x2a2023);
    if (Math.round(x / 132) % 2 === 0) p.box(x, 57, -96, 8, 22, 14, 0x1b161a);
  }
  const lampXs = [430, 1160, 1850, 3190, 3880, 4610] as const;
  for (const x of lampXs) {
    p.tube(x, 62, x, 140, -92, 4.5, ink);
    p.box(x, 148, -92, 112, 15, 60, 0x2c2628);
    p.glow(x, 157, -78, 88, 5, 9, 0xffe0a0);
    p.box(x, 166, -91, 90, 6, 42, 0x1c1517);
    bloom(x, 158, -66, 236, 112, 0xffa64d, 0.5, 0.9, 0.1, x * 0.013);
  }
  // Volumetric-ish lamp cones in one additive instanced draw.
  const beamMaterial = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader:
      'varying vec2 v; varying vec3 tint; void main(){ v=uv; tint=instanceColor; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }',
    fragmentShader:
      'varying vec2 v; varying vec3 tint; void main(){ float u=1.-v.y; float x=abs(v.x-.5)/(.055+.4*u); float edge=1.-smoothstep(.25,1.,x); float beam=edge*pow(v.y,1.7)*(.18+.16*exp(-u*9.)); gl_FragColor=vec4(tint,beam); }',
  });
  const beams = new T.InstancedMesh(new T.PlaneGeometry(1, 1), beamMaterial, lampXs.length);
  const beamDummy = new T.Object3D();
  for (const [index, x] of lampXs.entries()) {
    const length = 264;
    beamDummy.position.set(x, -158 - length / 2, -70);
    beamDummy.scale.set(length * 0.95, length, 1);
    beamDummy.updateMatrix();
    beams.setMatrixAt(index, beamDummy.matrix);
    beams.setColorAt(index, new T.Color(0xffb057));
  }
  scene.add(beams);

  // Steam main along the back wall and vertical risers between the columns.
  p.tube(40, 952, W - 40, 952, -84, 30, 0x6a3b2b);
  p.tube(60, 932, W - 60, 932, -86, 10, 0x8a4d31);
  for (let x = 180; x < W; x += 252) {
    p.box(x, 952, -84, 14, 46, 48, 0x2a2023);
    p.box(x, 932, -86, 10, 24, 26, 0x2a2023);
  }
  for (const x of [1120, 3920]) {
    p.rim(x, 952, -52, 36, 36, brass);
    for (const d of [-1, 1]) p.bar(x - 24, 952 - d * 24, x + 24, 952 + d * 24, -52, 6, 7, 0x8f3d2b);
    p.pin(x, 952, -50, 12, 9, 0x2a1e20);
  }
  for (const [x, top, color, diameter] of [
    [520, 540, 0x6f3f2d, 28],
    [1700, 610, 0x4a4a55, 22],
    [3340, 610, 0x4a4a55, 22],
    [4520, 540, 0x6f3f2d, 28],
    [2230, 650, 0x7d4a31, 16],
    [2810, 650, 0x7d4a31, 16],
  ] as const) {
    p.tube(x, 958, x, top, -88, diameter, color);
    for (let yy = top + 70; yy < 940; yy += 110)
      p.box(x, yy, -88, diameter + 10, 12, diameter + 10, 0x2b2024);
  }
  // Glowing runner channels hugging the casting floor behind the play plane.
  for (const s of [-1, 1]) {
    for (let k = 0; k < 5; k++)
      p.glow(mid + s * (520 + k * 74), 940 - (k % 2) * 4, -72, 84, 7, 8, k % 2 ? 0xff7a28 : 0xffa544);
    bloom(mid + s * 680, 928, -60, 420, 110, 0xff6a22, 0.3, 1.2, 0.12, s);
  }

  // 6. The pouring ladle at the heart of the hall, suspended on four chains.
  {
    const x = mid,
      z = -168;
    p.box(x, 205, z, 318, 18, 46, 0x1e1619);
    for (const s of [-1, 1]) {
      p.tube(x + s * 116, 204, x + s * 68, 62, z - 8, 6, ink);
      p.tube(x + s * 116, 204, x + s * 68, 62, z + 8, 6, ink);
      p.box(x + s * 124, 232, z, 26, 52, 30, 0x3d3438);
      p.pin(x + s * 124, 232, z + 26, 34, 16, 0x6e655f);
      p.box(x + s * 68, 70, z, 26, 22, 28, 0x6e5340);
    }
    p.box(x, 255, z, 264, 16, 96, 0x2e2224);
    const shell: readonly (readonly [number, number, number, number, number])[] = [
      [276, 252, 30, 140, 0x3e2824],
      [322, 224, 62, 126, 0x4e2d27],
      [386, 180, 66, 108, 0x5c3127],
      [448, 132, 60, 88, 0x4b2a24],
      [490, 86, 28, 64, 0x33211f],
    ];
    for (const [cy, cw, ch, cd, col] of shell) p.box(x, cy, z, cw, ch, cd, col);
    for (const cy of [300, 420]) p.box(x, cy, z, 236, 8, 134, 0x7a5138);
    p.box(x, 506, z + 6, 70, 8, 54, 0x1b1517);
    p.glow(x, 511, z + 18, 52, 6, 30, 0xffe6ad);
    p.glow(x, 515, z + 20, 34, 5, 18, 0xfff4dc);
    // White-hot stream dropping into the trough behind the casting deck.
    for (const [sy, sw, sh, color] of [
      [540, 10, 58, 0xffe2a0],
      [592, 8, 54, 0xffc978],
      [642, 7, 52, 0xffb055],
      [690, 6, 50, 0xff9a3c],
      [738, 5.5, 50, 0xff8a33],
      [786, 5, 48, 0xff7a2a],
      [832, 5, 48, 0xff6a22],
      [880, 6, 50, 0xff5a1e],
    ] as const)
      p.glow(x + 8, sy, z + 8, sw, sh, 8, color);
    p.box(x + 64, 928, z + 20, 430, 28, 180, 0x241b1e);
    p.box(x + 64, 944, z + 30, 360, 12, 140, 0x3a2420);
    p.glow(x + 64, 925, z + 32, 330, 7, 120, 0xff8a33);
    p.glow(x + 64, 923, z + 32, 210, 5, 70, 0xffd27a);
    bloom(x, 520, z + 30, 220, 120, 0xffa544, 0.58, 2.1, 0.16);
    bloom(x + 8, 690, z + 16, 260, 300, 0xff7a28, 0.3, 1.7, 0.13);
    bloom(x + 64, 920, z + 60, 520, 220, 0xff6a22, 0.4, 1.4, 0.12);
  }

  // 7. Traversable foundry decks, converted into heavy plate work. Flat decks
  // collect their top quads for the shared tread-plate mesh below.
  const tops: Tops = { xyz: [], uv: [], idx: [] };
  const topQuad = (a: number, y: number, b: number): void => {
    const start = tops.xyz.length / 3,
      worldY = -y + 0.24;
    for (const [qx, qz] of [
      [a, -58],
      [b, -58],
      [a, 39],
      [b, 39],
    ] as const) {
      tops.xyz.push(qx, worldY, qz);
      tops.uv.push(qx / 70, qz / 70);
    }
    tops.idx.push(start, start + 2, start + 1, start + 1, start + 2, start + 3);
  };

  for (const [a, y, b, v, d, kind] of level.floors) {
    const w = b - a,
      cx = (a + b) / 2;
    if (kind === 'wall' || kind === 'roof') continue;
    if (kind === 'base') {
      topQuad(a, y, b);
      p.box(mid, y + d / 2, -12, W, d, 86, ink);
      p.box(mid, y + 12, 36, W, 24, 12, 0x2d2225);
      p.bar(0, y + 2.4, W, y + 2.4, 40.4, 2.4, 4.4, 0xd08b46, true);
      p.bar(0, y + d - 4, W, y + d - 4, 40, 6, 8, 0x150f12);
      for (let x = 32; x < W; x += 64)
        p.box(x, y + 11, 42.6, 46, 6, 1.4, Math.floor(x / 64) % 2 ? 0xffa544 : 0x1b1517);
      continue;
    }
    if (kind === 'cargo') {
      p.box(cx, y + d / 2, 0, w, d, 74, 0x4b2d24);
      p.box(cx, y + 3, 0, w + 4, 6, 80, 0x8a6a4c);
      p.box(cx, y + d - 3, 0, w + 2, 6, 78, 0x1b1416);
      for (const sx of [a + 5, b - 5]) p.box(sx, y + d / 2, 34, 7, d + 2, 9, 0x241a1c);
      p.glow(cx, y + d * 0.32, 38.5, w - 16, 2.4, 3, 0xffb04f);
      p.glow(cx, y + d * 0.68, 38.5, w - 16, 2.4, 3, 0xff8a33);
      for (const sx of [a + 12, b - 12]) p.box(sx, y + 4, 36, 4, 4, 4, 0xd09a55);
      continue;
    }
    if (kind === 'vent') {
      p.box(cx, y + d / 2, 4, w, d, 72, 0x342b2c);
      p.box(cx, y + d / 2, 42, w - 14, d - 16, 4, 0x1b161a);
      for (const sx of [a + 7, b - 7]) p.box(sx, y + d / 2, 30, 8, d + 3, 64, 0x8a5a38);
      const stripes = Math.max(1, Math.floor(w / 16));
      for (let k = 0; k < stripes; k++)
        p.box(a + 8 + k * 16, y + d - 4.5, 42.8, 8, 4.5, 2.2, k % 2 ? 0x1a1416 : 0xffb04f);
      p.glow(cx, y + d - 1.2, 41, w - 22, 2.2, 3, 0xff8a33);
      bloom(cx, y + d + 8, 38, w * 0.9, 36, 0xff7a28, 0.18, 1.5, 0.06, cx * 0.01);
      continue;
    }

    const overhead = kind === 'balcony' || kind === 'gantry' || kind === 'crane';
    if (y === v) {
      topQuad(a, y, b);
      const segments = Math.max(1, Math.ceil(w / 56));
      for (let i = 0; i < segments; i++) {
        const x = a + ((i + 0.5) * w) / segments;
        p.box(x, y + d / 2, -9, w / segments + 0.25, d, 96, i % 3 === 1 ? 0x24222b : 0x1b1d25);
      }
      const lip = kind === 'gantry' || kind === 'crane' ? 0xffc56e : overhead ? 0xffb055 : 0xffad4e;
      p.bar(a, y + 2.3, b, y + 2.3, 40.4, 2.3, 4.6, lip, true);
      p.bar(a, y + d - 3.2, b, y + d - 3.2, 40, 5, 8, 0x191216);
      for (let x = a + 14; x < b - 8; x += 40) p.box(x, y + 15, 38.9, 5, 5, 2.2, 0xb1895a);
      // shallow service tray hugging the back of the slab
      p.box(cx, y + d + 10, -42, w - 48, 9, 16, 0x211a1f);
      for (let x = a + 36; x < b - 20; x += 132) p.box(x, y + d + 18, -42, 5, 22, 10, 0x2a2024);
    } else {
      const steps = Math.ceil(w / 13);
      for (let i = 0; i < steps; i++) {
        const x = a + ((i + 0.5) * w) / steps,
          h = y + ((v - y) * (i + 0.5)) / steps;
        p.box(x, h + d / 2, -9, w / steps + 0.3, d, 96, i % 2 ? 0x212029 : 0x1a1c24);
        p.box(x, h + 3, -9, w / steps - 0.4, 5, 98, 0x4d5662);
        p.glow(x, h + 1.2, 40.5, w / steps - 1, 1.3, 2.4, i % 4 === 0 ? 0xffd88c : 0xff9a3c);
      }
      p.bar(a, y + 3, b, v + 3, 40.6, 2.2, 4.2, 0xffb45a, true);
      p.bar(a, y + d - 2.5, b, v + d - 2.5, 40, 4.5, 8, 0x191216);
      p.bar(a, y + d + 5, b, v + d + 5, -14, 7, 12, 0x4a2821);
      p.bar(a, y + d + 22, b, v + d + 22, -14, 5, 9, 0x2e2123);
      for (let i = 0; i <= steps; i += max(1, Math.round(steps / 7))) {
        const x = a + (w * i) / steps,
          h = y + ((v - y) * i) / steps;
        p.tube(x, h + d + 4, x, h + d + 22, -14, 5, 0x372526);
      }
      continue;
    }

    if (kind === 'balcony') {
      // Suspended coal hopper tapering down behind the charging balcony.
      p.box(cx, y + d + 22, -10, w - 56, 36, 74, 0x4a2b22);
      p.box(cx, y + d + 48, -10, w - 118, 32, 62, 0x382520);
      p.box(cx, y + d + 74, -10, w - 186, 30, 48, 0x281c1c);
      p.box(cx, y + d + 90, -10, w - 250, 10, 38, 0x191416);
      p.glow(cx, y + d + 16, 29, w - 100, 3, 3, 0xff8a33);
      for (const sx of [a + 46, b - 46]) {
        p.tube(sx, y - 2, sx, 58, -52, 7, 0x2e2527);
        p.box(sx, y - 52, -52, 16, 14, 16, 0x6e5340);
        p.box(sx, 96, -52, 18, 18, 18, 0x6e5340);
      }
      for (const sx of [a + 10, b - 10]) p.box(sx, y + 10, 40, 14, 14, 5, 0xd2963c);
    }
    if (kind === 'gantry' || kind === 'crane') {
      // Warren truss beneath each crane gantry, hanger rods to the roof and a
      // railing on the rear edge only so the combat plane stays unobstructed.
      const lower = y + d + 92;
      p.box(cx, lower, -38, w - 20, 10, 26, 0x34211f);
      for (let i = 0; i <= 6; i++) {
        const x = a + 16 + ((w - 32) * i) / 6;
        p.tube(x, y + d, x, lower, -38, 6, 0x2d2226);
        if (i < 6) {
          const next = a + 16 + ((w - 32) * (i + 1)) / 6;
          p.bar(x, lower, next, y + d, -38, 6, 7, i % 2 ? 0x5e3323 : 0x2a2023);
        }
      }
      p.glow(cx, y + d + 4, 28, w - 80, 2.6, 3, 0xff9a3c);
      for (const sx of [a + 30, b - 30]) {
        p.tube(sx, y - 4, sx, 42, -70, 6, 0x1e1b22);
        p.box(sx, y + 2, -70, 18, 14, 18, 0x6e5340);
      }
      p.box(cx, y - 33, -55, w - 12, 5, 6, 0x8a5a3a);
      p.box(cx, y - 18, -55, w - 14, 3, 4, 0x4a3029);
      for (let x = a + 16; x < b - 8; x += 46) p.box(x, y - 20, -55, 5, 28, 5, 0x3d2a26);
      if (kind === 'crane') {
        p.tube(cx, y + d + 10, cx, y + d + 50, -42, 5, ink);
        p.box(cx, y + d + 58, -42, 46, 12, 27, 0x2a2226);
        p.glow(cx, y + d + 66, -42, 28, 5, 14, 0xffd58c);
        bloom(cx, y + d + 78, -36, 150, 100, 0xffa33d, 0.42, 1.3, 0.08);
      }
    }
  }

  // Side bulkheads and roof soffit frame the play space in riveted iron.
  for (const x of [18, W - 18]) {
    p.box(x, 512, -76, 30, 950, 54, 0x2a1f22);
    p.box(x, 512, -46, 8, 948, 6, 0x5d3f32);
    for (let yy = 70, k = 0; yy < 980; yy += 64, k++)
      p.box(x, yy, -44, 16, 10, 4, k % 2 ? 0xc8903f : 0x7c5b41);
  }
  for (const [yy, hh, z] of [
    [22, 16, -84],
    [40, 8, -80],
  ] as const)
    p.box(mid, yy, z, W - 40, hh, 20, 0x1b171d);
  for (let x = 90; x < W - 90; x += 188) p.box(x, 32, -88, 12, 30, 18, 0x292026);

  // 8. Launch pads: glowing bellows grates with rising amber chevrons.
  for (const [x, y] of level.pads) {
    p.box(x, y - 1.2, 0, 98, 5.2, 80, 0x121116);
    for (const side of [-1, 1]) {
      p.box(x + 46 * side, y - 1.8, 0, 9, 7, 84, side > 0 ? copper : brass);
      p.glow(x + 39 * side, y - 2.4, 0, 3, 1.8, 72, 0xffa544);
    }
    for (let j = 0; j < 6; j++) p.glow(x, y - 2.4, -29 + j * 11.6, 60, 1, 3, j % 2 ? 0xff8a33 : 0xffc266);
    bloom(x, y + 2, 6, 154, 46, 0xff8a33, 0.64, 1.8, 0.1, x * 0.01);
  }

  p.finish();

  // Tread-plate tops for the flat walkable surfaces.
  const plateGeometry = new T.BufferGeometry();
  plateGeometry.setAttribute('position', new T.Float32BufferAttribute(tops.xyz, 3));
  plateGeometry.setAttribute('uv', new T.Float32BufferAttribute(tops.uv, 2));
  plateGeometry.setIndex(tops.idx);
  plateGeometry.computeVertexNormals();
  scene.add(
    new T.Mesh(
      plateGeometry,
      new T.MeshStandardMaterial({
        map: treadPlate(),
        color: 0x9b887c,
        roughness: 0.78,
        metalness: 0.42,
        side: T.DoubleSide,
      }),
    ),
  );

  // 9. Moving overhead crane trolley with a suspended charging bucket.
  const trolley = new T.Group();
  scene.add(trolley);
  const tp = ironwork(trolley, 6000, foundrySteel());
  tp.box(0, 152, 0, 152, 24, 58, 0x352523);
  tp.box(0, 144, 0, 132, 14, 70, 0x4a2a22);
  for (const dx of [-42, 42]) tp.pin(dx, 133, 34, 30, 12, 0x1b171b);
  tp.box(0, 124, 0, 22, 30, 30, 0x2a1d1c);
  for (const dx of [-24, 24]) tp.tube(dx, 150, dx, 246, 0, 4.5, ink);
  tp.box(0, 248, 0, 112, 14, 44, 0x2a2326);
  for (const dx of [-36, 36]) tp.tube(dx, 252, dx, 336, 0, 4, ink);
  const bucket: readonly (readonly [number, number, number, number])[] = [
    [350, 124, 26, 0x3a2522],
    [384, 108, 46, 0x4c2b24],
    [432, 86, 50, 0x3c2521],
    [474, 62, 36, 0x2b1c1c],
  ];
  for (const [cy, cw, ch, col] of bucket) tp.box(0, cy, 0, cw, ch, cw * 0.72, col);
  tp.box(0, 350, 0, 134, 8, 96, 0x69727b);
  tp.box(0, 384, 0, 114, 6, 82, 0x6e5340);
  tp.glow(0, 495, 0, 38, 8, 40, 0xffa544);
  tp.glow(0, 497, 0, 22, 6, 24, 0xffe0a0);
  tp.finish();
  halo(trolley, 0, -498, 4, 132, 144, 0xff7a28, 0.55);

  // 10. Draught embers and soft furnace plumes.
  const emberCount = 132;
  const emberSeeds = Array.from({ length: emberCount }, (_, i) => ({
    a: hash(i * 1.37 + 0.4, 2.71),
    b: hash(i * 2.17 + 5.0, 1.13),
    c: hash(i * 3.7 + 9.0, 4.2),
    d: hash(i * 4.9 + 1.0, 7.7),
  }));
  const embers = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({
      transparent: true,
      opacity: 0.92,
      blending: T.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
    emberCount,
  );
  const emberColor = new T.Color();
  for (let i = 0; i < emberCount; i++) {
    const seed = emberSeeds[i];
    if (!seed) continue;
    embers.setColorAt(i, emberColor.setHSL(0.035 + 0.05 * seed.d, 1, 0.5 + 0.2 * seed.c));
  }
  embers.frustumCulled = false;
  scene.add(embers);
  const emberDummy = new T.Object3D();

  const plumeGeometry = new T.PlaneGeometry(1, 1);
  const plumes: T.ShaderMaterial[] = [];
  const plumeSpecs: readonly {
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    color: readonly [number, number, number];
    alpha: number;
    seed: number;
  }[] = [
    { x: 1730, y: 146, z: -188, w: 240, h: 420, color: [0.34, 0.24, 0.21], alpha: 0.58, seed: 1.3 },
    { x: W - 1730, y: 146, z: -188, w: 240, h: 420, color: [0.34, 0.24, 0.21], alpha: 0.58, seed: 4.1 },
    { x: 760, y: 862, z: -128, w: 150, h: 320, color: [0.58, 0.52, 0.49], alpha: 0.3, seed: 2.2 },
    { x: W - 760, y: 862, z: -128, w: 150, h: 320, color: [0.58, 0.52, 0.49], alpha: 0.3, seed: 5.7 },
  ];
  for (const spec of plumeSpecs) {
    const material = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSeed: { value: spec.seed },
        uOpacity: { value: spec.alpha },
        uColor: { value: new T.Vector3(...spec.color) },
      },
      vertexShader:
        'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `
        uniform float uTime; uniform float uSeed; uniform float uOpacity; uniform vec3 uColor; varying vec2 vUv;
        void main(){
          float rise=vUv.y;
          float w=.10+.44*rise;
          float sway=.22*sin(rise*6.2-uTime*.55+uSeed*6.283)+.10*sin(rise*13.0+uSeed*4.0);
          float x=(vUv.x-.5)/w-sway*rise;
          float n=.5+.28*sin(x*7.0+rise*9.0-uTime*.7+uSeed*5.0)+.22*sin(x*13.0-rise*5.0+uTime*.33+uSeed*9.0);
          float body=1.0-smoothstep(.30,1.0,abs(x)+.18*(n-.5));
          float fade=smoothstep(0.0,.08,rise)*(1.0-smoothstep(.45,1.0,rise));
          gl_FragColor=vec4(uColor*(.72+.48*n),body*fade*uOpacity*(.5+.5*n));
        }`,
    });
    const plume = new T.Mesh(plumeGeometry, material);
    plume.position.set(spec.x, -spec.y + spec.h / 2, spec.z);
    plume.scale.set(spec.w, spec.h, 1);
    scene.add(plume);
    plumes.push(material);
  }

  // Pad chevrons are tiny meshes so each can fade independently.
  const chevronGeometry = new T.BoxGeometry(16, 3.4, 2);
  const arrows: { group: T.Group; y: number; j: number }[] = [];
  for (const [x, y] of level.pads) {
    for (let j = 0; j < 3; j++) {
      const group = new T.Group();
      for (const side of [-1, 1]) {
        const arm = new T.Mesh(
          chevronGeometry,
          new T.MeshBasicMaterial({
            color: side > 0 ? 0xffd48a : 0xff9a3c,
            transparent: true,
            depthWrite: false,
          }),
        );
        arm.position.x = side * 7;
        arm.rotation.z = -side * 0.5;
        group.add(arm);
      }
      group.position.set(x, -y, -12);
      scene.add(group);
      arrows.push({ group, y, j });
    }
  }

  return (t: number, state: View): void => {
    const cx = state.X + 640 / state.zoom,
      cy = state.Y + 360 / state.zoom;
    sky.position.set(mid + (cx - mid) * 0.49, -600 - (cy - 540) * 0.57 + 195, -1320);
    trolley.position.set(mid + 840 * sin(t * 0.065), 0, -382);
    trolley.rotation.z = 0.024 * sin(t * 0.72);
    for (const flare of flares)
      flare.sprite.material.opacity =
        flare.base * (1 - flare.amp + flare.amp * (0.5 + 0.5 * sin(t * flare.speed + flare.phase)));
    for (const material of plumes) {
      const clock = material.uniforms.uTime;
      if (clock) clock.value = t;
    }
    for (let i = 0; i < emberCount; i++) {
      const seed = emberSeeds[i];
      if (!seed) continue;
      const x = fract(seed.a + ((t * (0.002 + seed.d * 0.006)) % 1)) * W + 36 * sin(t * 0.7 + seed.c * 6.28);
      const cycle = fract(seed.b + t * (0.022 + seed.d * 0.034));
      const yy = 972 - cycle * 910;
      emberDummy.position.set(x, -yy + 5 * sin(t * 2.1 + seed.a * 9), -96 + seed.c * 54);
      emberDummy.rotation.set(t * 1.1 + seed.a * 6, t * 0.8 + seed.b * 6, t * 1.4 + seed.d * 6);
      const size = (1.3 + seed.c * 3.1) * (0.6 + 0.4 * sin(t * 2.6 + seed.d * 11));
      emberDummy.scale.set(size, size * 1.55, size);
      emberDummy.updateMatrix();
      embers.setMatrixAt(i, emberDummy.matrix);
    }
    embers.instanceMatrix.needsUpdate = true;
    for (const { group, y, j } of arrows) {
      const u = (t * 1.05 + j / 3) % 1;
      group.position.y = -y + 12 + u * 42;
      for (const arm of group.children)
        if (arm instanceof T.Mesh && arm.material instanceof T.MeshBasicMaterial)
          arm.material.opacity = sin(u * Math.PI);
    }
  };
}
