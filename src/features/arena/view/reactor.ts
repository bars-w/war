import * as T from 'three';
import { halo } from '../../../render/engine/finish';
import type { View } from '../../battle/match/model';
import type { LevelConfig } from '../config';
import { cladding } from './cladding';
import { ironwork } from './ironwork';

// Reactor Containment: a cold indigo hall around a luminous cyan core.
// The palette deliberately avoids ridge's dusk vermilion and foundry's ember
// orange: abyssal navy steel, copper windings and ion cyan / violet light.
// Everything is procedural geometry plus two in-memory data textures; no new
// runtime scene assets are downloaded for this arena.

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

const { exp, floor, max, min, sin } = Math;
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
    v = yf * yf * (3 - 2 * yf),
    a = hash(xi, yi),
    b = hash(xi + 1, yi),
    c = hash(xi, yi + 1),
    d = hash(xi + 1, yi + 1);
  return mix(mix(a, b, u), mix(c, d, u), v);
}

function wisps(x: number, y: number): number {
  return (
    valueNoise(x, y) * 0.56 +
    valueNoise(x * 2.11 + 4.3, y * 2.07 + 8.1) * 0.29 +
    valueNoise(x * 4.4 + 9.1, y * 4.2 + 2.7) * 0.15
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
  { x: 0.16, y: 0.8, rx: 0.17, ry: 0.2, strength: 0.26, rgb: [0.22, 0.72, 0.92] },
  { x: 0.84, y: 0.8, rx: 0.17, ry: 0.2, strength: 0.26, rgb: [0.22, 0.72, 0.92] },
  { x: 0.5, y: 0.86, rx: 0.25, ry: 0.22, strength: 0.28, rgb: [0.26, 0.82, 0.92] },
  { x: 0.5, y: 1, rx: 0.64, ry: 0.2, strength: 0.13, rgb: [0.2, 0.5, 0.82] },
  { x: 0.3, y: 0.5, rx: 0.24, ry: 0.18, strength: 0.15, rgb: [0.52, 0.34, 0.94] },
  { x: 0.7, y: 0.56, rx: 0.24, ry: 0.18, strength: 0.13, rgb: [0.5, 0.3, 0.94] },
];

// A cool procedural containment vista: deep navy vault, soft cyan / violet
// plasma drift, star dust and the hazy glow of distant coolant towers.
function paintReactorSky(width = 1024, height = 326): T.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const v = row / (height - 1),
      s = 1 - v;
    for (let col = 0; col < width; col++) {
      const u = col / (width - 1);
      let r: number, g: number, b: number;
      if (s < 0.56) {
        const k = s / 0.56;
        r = mix(0.016, 0.036, k);
        g = mix(0.024, 0.06, k);
        b = mix(0.056, 0.13, k);
      } else {
        const k = (s - 0.56) / 0.44;
        r = mix(0.036, 0.07, k);
        g = mix(0.06, 0.19, k);
        b = mix(0.13, 0.28, k);
      }
      for (const glow of skyGlows) {
        const dx = (u - glow.x) / glow.rx,
          dy = (s - glow.y) / glow.ry;
        const f = exp(-(dx * dx + dy * dy)) * glow.strength;
        r += f * glow.rgb[0];
        g += f * glow.rgb[1];
        b += f * glow.rgb[2];
      }
      const n = wisps(u * 3.3 + s * 0.7 + 1.9, s * 4.8 - u * 1.2 + 3.4);
      const n2 = wisps(u * 6.4 - s * 1.5 + 7.2, s * 8.6 + u * 2.4 + 0.9);
      const cloud = smooth((n - 0.4) / 0.36) * smooth((s - 0.05) / 0.24) * (1 - smooth((s - 0.68) / 0.32));
      // dark storm lanes with cool cyan/violet rims
      const tint = smooth((u + s * 0.35 - 0.42) / 0.35);
      r = mix(r, r * 0.46 + 0.028 + tint * 0.045, cloud * 0.72);
      g = mix(g, g * 0.5 + 0.045 + (1 - tint) * 0.03, cloud * 0.72);
      b = mix(b, b * 0.58 + 0.075 + tint * 0.03, cloud * 0.72);
      const wisp = smooth((n2 - 0.52) / 0.3) * smooth(s / 0.3) * (1 - smooth((s - 0.52) / 0.36));
      r += wisp * 0.045;
      g += wisp * 0.08;
      b += wisp * 0.1;
      // distant cold plasma nodes
      for (const [hx, hy, hs] of [
        [0.12, 0.82, 0.05],
        [0.29, 0.86, 0.04],
        [0.72, 0.85, 0.04],
        [0.89, 0.82, 0.05],
        [0.5, 0.9, 0.06],
      ] as const) {
        const dx = (u - hx) / 0.03,
          dy = (s - hy) / 0.038;
        const f = exp(-(dx * dx + dy * dy)) * hs;
        r += f * 0.45;
        g += f * 0.85;
        b += f;
      }
      // star / ion dust in the upper vault
      const cell = hash(floor(u * 190) + 3.1, floor(s * 64) + 9.4);
      const gx = fract(u * 190) - 0.5,
        gy = fract(s * 64) - 0.5;
      const star = cell > 0.986 ? exp(-(gx * gx + gy * gy) * 46) * 0.5 * (1 - s) : 0;
      r += star * 0.55;
      g += star * 0.85;
      b += star;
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

// Hex-perforated blue steel for deck tops.
function hexGrate(): T.DataTexture {
  const size = 32,
    data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const row = floor(y / 8),
        ox = (row % 2) * 4,
        cx = ((x + ox) % 8) - 4,
        cy = (y % 8) - 4,
        hole = Math.hypot(cx, cy) < 2.35,
        grain = (hash(x * 2.7 + 1.3, y * 4.1 + 0.6) - 0.5) * 18,
        base = hole ? 76 : 144 + (((x + y) % 3) - 1) * 5,
        value = Math.round(clamp01((base + (hole ? 0 : grain)) / 255) * 255),
        i = (y * size + x) * 4;
      data[i] = Math.round(value * 0.82);
      data[i + 1] = Math.round(value * 0.95);
      data[i + 2] = value;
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

// Sooty naval steel with cool furnace bounce and faint oxidation streaks.
function reactorSteel(): T.MeshStandardMaterial {
  const metal = new T.MeshStandardMaterial({ roughness: 0.68, metalness: 0.46 });
  metal.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 hullPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nhullPos=(instanceMatrix*vec4(position,1.)).xyz;',
      );
    shader.fragmentShader =
      'varying vec3 hullPos;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float seam=sin(hullPos.x*.041+sin(hullPos.y*.022)*1.6);
        float grain=.5+.5*sin(hullPos.x*.29+sin(hullPos.y*.17)*2.)*sin(hullPos.y*.24+sin(hullPos.x*.19)*1.7);
        float oxide=smoothstep(.5,.94,seam*.62+.38*grain);
        diffuseColor.rgb*=mix(vec3(.9,.96,1.08),vec3(1.12,.92,.74),oxide*.42);
        diffuseColor.rgb+=vec3(.008,.022,.036)*oxide;
        float bounce=1.-smoothstep(-930.,-280.,hullPos.y);
        float ion=exp(-pow((hullPos.x-2240.)/640.,2.));
        diffuseColor.rgb*=vec3(.93,.98,1.08)+bounce*(.2+.16*ion)*vec3(.2,.74,1.);
        `,
      );
  };
  return metal;
}

export function reactor(scene: T.Object3D, level: LevelConfig): (t: number, state: View) => void {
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

  const ink = 0x080e1d,
    paleSteel = 0x86a4c4,
    copper = 0xb9794a,
    brassC = 0xdba76a,
    cyan = 0x4fe3ff,
    violet = 0xa27bff,
    ice = 0xd9f7ff;

  // 1. Deep navy plasma haze and icy tread tops.
  const sky = new T.Mesh(
    new T.PlaneGeometry(W + 420, 1720),
    new T.MeshBasicMaterial({ map: paintReactorSky(), fog: false }),
  );
  sky.position.set(mid, -405, -1320);
  scene.add(sky);

  const p = ironwork(scene, 1120, reactorSteel());
  const finish = cladding(scene);

  // 2. Containment walls: a tall central control vault flanked by cooler
  // pump houses and machinery lofts. Gaps above the wings keep the cold sky
  // and the far skyline visible instead of boxing the scene in.
  const bays: readonly {
    readonly x: number;
    readonly w: number;
    readonly top: number;
    readonly atlas: string;
    readonly tile: number;
    readonly topTint: number;
    readonly bottomTint: number;
    readonly z: number;
    readonly accent: number;
  }[] = [
    {
      x: 40,
      w: 730,
      top: 612,
      atlas: 'rooms',
      tile: 2,
      topTint: 0x82a9c7,
      bottomTint: 0x38597c,
      z: -246,
      accent: cyan,
    },
    {
      x: 870,
      w: 580,
      top: 548,
      atlas: 'panels',
      tile: 1,
      topTint: 0x7796bb,
      bottomTint: 0x2f496d,
      z: -270,
      accent: violet,
    },
    {
      x: 1510,
      w: 1460,
      top: 318,
      atlas: 'station',
      tile: 0,
      topTint: 0x8fb8d2,
      bottomTint: 0x2d4b69,
      z: -252,
      accent: cyan,
    },
    {
      x: 3030,
      w: 580,
      top: 548,
      atlas: 'panels',
      tile: 1,
      topTint: 0x7796bb,
      bottomTint: 0x2f496d,
      z: -270,
      accent: violet,
    },
    {
      x: 3710,
      w: 730,
      top: 612,
      atlas: 'rooms',
      tile: 2,
      topTint: 0x82a9c7,
      bottomTint: 0x38597c,
      z: -246,
      accent: cyan,
    },
  ];
  const bayBottom = 1068;
  for (const [index, bay] of bays.entries()) {
    const b = bay.x + bay.w,
      cx = bay.x + bay.w / 2,
      centre = index === 2;
    finish.wall(
      bay.atlas,
      bay.tile,
      bay.x,
      bay.top,
      bay.z,
      bay.w,
      bayBottom - bay.top,
      bay.topTint,
      bay.bottomTint,
    );
    const frameZ = bay.z + 28;
    for (const sx of [bay.x + 9, b - 9]) {
      p.box(
        sx,
        (bay.top + bayBottom) / 2,
        frameZ,
        centre ? 42 : 28,
        bayBottom - bay.top + 18,
        centre ? 46 : 34,
        index % 2 ? 0x16243e : 0x1b2e4d,
      );
      p.box(sx, (bay.top + bayBottom) / 2, frameZ + 20, 7, bayBottom - bay.top + 8, 6, bay.accent);
      for (let y = bay.top + 44; y < bayBottom - 30; y += 86) p.box(sx, y, frameZ + 23, 14, 12, 4, paleSteel);
    }
    p.box(cx, bay.top - 16, frameZ, bay.w + 10, 28, 38, 0x121f36);
    p.box(cx, bay.top - 3, frameZ + 19, bay.w - 30, 5, 5, 0x365a84);
    for (let bolt = 0; bolt < (centre ? 12 : 5); bolt++)
      p.box(
        bay.x + 34 + (bolt * (bay.w - 68)) / (centre ? 11 : 4),
        bay.top - 16,
        frameZ + 21,
        8,
        8,
        4,
        0x9db9d2,
      );
    p.box(cx, bayBottom - 18, frameZ, bay.w + 10, 22, 36, 0x0d182c);
    const lampWidth = centre ? 210 : 128;
    p.box(cx, bay.top - 42, frameZ + 18, lampWidth + 16, 12, 6, 0x0b1426);
    p.glow(cx, bay.top - 42, frameZ + 21, lampWidth, 4.5, 4, centre ? ice : 0xa9dcff);
    bloom(
      cx,
      bay.top - 38,
      frameZ + 30,
      centre ? 330 : 240,
      centre ? 150 : 96,
      centre ? 0x58ddff : 0x6fa8ff,
      centre ? 0.28 : 0.2,
      0.6 + index * 0.07,
      0.06,
      index,
    );
    if (!centre) {
      // copper coolant loop draped across the outer pump houses
      const py = bay.top + 96;
      p.tube(bay.x + 26, py, b - 26, py, frameZ + 14, 18, 0x8f5d3c);
      for (let vx = bay.x + 76; vx < b - 40; vx += 122) p.box(vx, py, frameZ + 22, 14, 26, 26, 0x24364f);
      p.rim(cx, py + 34, frameZ + 24, 22, 22, brassC);
      p.glow(cx, py + 34, frameZ + 28, 26, 4, 3, cyan);
    }
  }
  finish.finish();

  // 3. Core cradle and the luminous containment sphere at the heart of the hall.
  {
    const x = mid,
      cy = 468,
      z = -188;
    p.box(x, 1018, z, 480, 112, 232, 0x0b1428);
    p.box(x, 948, z + 4, 426, 44, 250, 0x1a2c4c);
    p.box(x, 900, z + 10, 304, 52, 220, 0x223b63);
    for (const s of [-1, 1]) {
      p.box(x + s * 198, 728, z, 54, 392, 96, 0x192c4c);
      p.box(x + s * 198, 728, z + 50, 16, 392, 8, 0x3e628c);
      for (let k = 0; k < 4; k++) p.glow(x + s * 198, 606 + k * 74, z + 56, 22, 8, 4, k % 2 ? violet : cyan);
      p.box(x + s * 198, 524, z, 72, 16, 114, 0x2d4e7c);
      p.box(x + s * 198, 936, z, 72, 16, 114, 0x2d4e7c);
      p.tube(x + s * 198, cy, x + s * 116, cy, z + 30, 22, copper);
      for (const dx of [176, 150, 124]) p.box(x + s * dx, cy, z + 34, 9, 34, 33, brassC);
      p.tube(x + s * 44, cy + 148, x + s * 118, cy + 96, z + 8, 12, copper);
      p.bar(x + s * 252, 940, x + s * 150, 760, z - 6, 22, 26, 0x263f67);
    }
    p.ball(x, cy, z, 356, 356, 260, 0x10294c);
    p.ball(x, cy, z + 12, 312, 312, 232, 0x174d76);
    p.ball(x, cy, z + 24, 250, 250, 194, 0x238cb9);
    p.ball(x, cy, z + 34, 186, 186, 150, 0x47dcf3);
    p.ball(x, cy, z + 42, 120, 120, 100, 0xaef8ff);
    p.ball(x, cy, z + 46, 64, 64, 56, 0xf2ffff);
    p.rim(x, cy, z + 52, 392, 392, 0x2e547f);
    p.rim(x, cy, z + 54, 394, 394, 0x5e8ab9);
    p.rim(x, cy, z + 56, 342, 342, violet, true);
    p.rim(x, cy, z + 58, 268, 268, 0x93ebff, true);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      p.pin(x + 330 * Math.cos(a), cy + 330 * Math.sin(a), z + 48, 14, 12, 0xb9d9ee);
    }
    for (const dx of [-74, 74]) {
      for (let k = 0; k < 4; k++)
        p.glow(x + dx, 196 + k * 26, z + 10, 5 - k * 0.6, 22, 4, k % 2 ? cyan : 0x9ff4ff);
      for (let k = 0; k < 3; k++) p.glow(x + dx, 636 + k * 28, z + 10, 5, 24, 4, k % 2 ? cyan : violet);
      p.glow(x + dx, 870, z + 40, 5, 80, 4, 0x48d6ee);
    }
    bloom(x, cy, z + 74, 600, 560, 0x1fbde6, 0.34, 1.25, 0.12);
    bloom(x, cy, z + 86, 310, 310, 0x6ff2ff, 0.5, 1.85, 0.14);
    bloom(x, cy, z + 92, 150, 150, 0xd2ffff, 0.66, 2.5, 0.12);
    bloom(x, 912, z + 60, 520, 150, 0x2bc8ee, 0.32, 1.4, 0.1);
  }

  // 4. Far skyline: waisted coolant towers, antenna masts, domes and skybridges.
  {
    const z = -720;
    for (const [x, top, baseW, midW] of [
      [240, 330, 250, 150],
      [1020, 290, 240, 140],
      [3460, 290, 240, 140],
      [4240, 330, 250, 150],
    ] as const) {
      const base = 925,
        courses = 10,
        step = (base - top) / courses;
      for (let k = 0; k < courses; k++) {
        const t = (k + 0.5) / courses,
          ww = midW + (baseW - midW) * (2 * t - 1) * (2 * t - 1);
        p.box(x, top + step * (k + 0.5), z, ww, step + 1.5, ww * 0.78, k % 2 ? 0x152643 : 0x111d36);
        if (k % 3 === 1) p.box(x, top + step * (k + 0.5), z + ww * 0.14, ww + 14, 8, ww * 0.8, 0x2a4468);
      }
      p.box(x, top - 8, z, midW + 22, 16, midW * 0.8 + 10, 0x243c61);
      p.glow(x, top + 10, z + midW * 0.32, midW + 10, 5, 4, cyan);
      p.glow(x, top + 42, z + midW * 0.34, midW * 0.72, 4, 4, violet);
      bloom(x, top - 16, z + midW * 0.4, 240, 130, 0x2ad5f5, 0.24, 0.8, 0.1, x * 0.015);
    }
    for (const [x, top] of [
      [626, 360],
      [3854, 360],
      [1550, 430],
      [2930, 430],
    ] as const) {
      const base = 880,
        bands = 8,
        step = (base - top) / bands;
      for (let k = 0; k < bands; k++) {
        const ww = 26 - k * 2.1;
        p.box(x, top + step * (k + 0.5), z, ww, step + 2, ww, k % 2 ? 0x1b2c4b : 0x162440);
        if (k % 2 === 1) p.box(x, top + step * k, z + 2, ww + 16, 6, ww + 2, 0x2b4264);
      }
      p.box(x, top - 12, z, 34, 14, 26, 0x243c61);
      p.glow(x, top - 22, z + 8, 8, 8, 6, violet);
      bloom(x, top - 24, z + 14, 90, 90, 0x9a71ff, 0.34, 1.1, 0.16, x);
    }
    for (const [x, r, y] of [
      [760, 170, 830],
      [3720, 170, 830],
    ] as const) {
      p.ball(x, y, z, r * 2, r * 1.3, 160, 0x14233f);
      for (let k = 0; k < 3; k++)
        p.box(x, y - 30 + k * 36, z + r * 0.62, r * (1.7 - k * 0.34), 8, 16, 0x2a4267);
      p.glow(x, y - 18, z + r * 0.68, r * 0.9, 5, 4, 0x3fcde6);
    }
    for (const [a, b, y] of [
      [120, 720, 664],
      [3760, 4360, 664],
    ] as const) {
      p.bar(a, y, b, y + 40, z + 24, 14, 22, 0x1e314f);
      p.bar(a, y + 40, b, y + 40, z + 24, 9, 20, 0x263c5c);
      for (let k = 1; k < 6; k++) p.box(a + ((b - a) * k) / 6, y + 20, z + 24, 5, 48, 18, 0x283e5e);
    }
  }

  // 5. Riveted hall columns, ceiling girders, cold lamps and copper coolant mains.
  for (const x of [122, 884, 1682, 2798, 3596, 4358]) {
    const cz = -116;
    p.box(x, 540, cz, 42, 880, 46, 0x1d2e4d);
    p.box(x, 540, cz + 26, 22, 880, 8, 0x4d6d93);
    p.box(x, 104, cz + 2, 94, 26, 76, 0x122038);
    p.box(x, 976, cz + 2, 78, 24, 72, 0x122038);
    for (let k = 0; k < 14; k++) {
      const yy = 152 + k * 58;
      p.box(x, yy, cz + 31, 10, 10, 3, 0x7ea3c8);
      if (k % 3 === 0) p.glow(x, yy, cz + 32, 18, 4, 2.5, cyan);
    }
    for (let k = 0; k < 4; k++) p.box(x, 862 + k * 20, cz + 31, 25, 15, 3, k % 2 ? cyan : 0x0d1628);
    p.bar(x, 132, x + (x < mid ? 330 : -330), 48, cz - 8, 9, 12, 0x1b2c4a);
  }
  for (const [yy, hh, dz, z] of [
    [56, 14, 24, -108],
    [24, 8, 20, -104],
  ] as const)
    p.box(mid, yy, z, W - 60, hh, dz, 0x16243e);
  for (let x = 110; x < W - 110; x += 128) {
    p.bar(x, 58, x + 64, 26, -108, 7, 9, 0x243a5c);
    p.bar(x + 128, 58, x + 64, 26, -108, 7, 9, 0x1d2f4c);
    if (Math.round(x / 128) % 2 === 0) p.box(x, 57, -96, 8, 22, 14, 0x13213a);
  }
  const lampXs = [420, 1110, 1810, 2670, 3370, 4060] as const;
  for (const x of lampXs) {
    p.tube(x, 62, x, 138, -92, 4.5, ink);
    p.box(x, 146, -92, 94, 14, 54, 0x1b2b47);
    p.box(x, 154, -91, 72, 6, 38, 0x0e1930);
    p.glow(x, 155, -77, 76, 5, 9, 0xd6f6ff);
    p.box(x, 162, -92, 116, 6, 60, 0x22395b);
    bloom(x, 156, -66, 220, 112, 0x7bd8ff, 0.42, 0.9, 0.1, x * 0.013);
  }
  const beamMaterial = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader:
      'varying vec2 v; varying vec3 tint; void main(){ v=uv; tint=instanceColor; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }',
    fragmentShader:
      'varying vec2 v; varying vec3 tint; void main(){ float u=1.-v.y; float x=abs(v.x-.5)/(.055+.4*u); float edge=1.-smoothstep(.25,1.,x); float beam=edge*pow(v.y,1.7)*(.14+.14*exp(-u*9.)); gl_FragColor=vec4(tint,beam); }',
  });
  const beams = new T.InstancedMesh(new T.PlaneGeometry(1, 1), beamMaterial, lampXs.length);
  const beamDummy = new T.Object3D();
  for (const [index, x] of lampXs.entries()) {
    const length = 250;
    beamDummy.position.set(x, -156 - length / 2, -70);
    beamDummy.scale.set(length * 0.95, length, 1);
    beamDummy.updateMatrix();
    beams.setMatrixAt(index, beamDummy.matrix);
    beams.setColorAt(index, new T.Color(0x8fe2ff));
  }
  scene.add(beams);

  // Copper coolant mains hugging the back wall, with ion-lit sight glasses.
  p.tube(34, 954, W - 34, 954, -84, 32, 0x8b5a3b);
  p.tube(54, 932, W - 54, 932, -86, 10, 0xcaa06c);
  for (let x = 170; x < W; x += 240) {
    p.box(x, 954, -84, 14, 48, 50, 0x1b2a44);
    p.box(x, 932, -86, 10, 24, 26, 0x2d3e5a);
  }
  for (let x = 302; x < W - 60; x += 480) p.glow(x, 954, -66, 56, 5, 4, 0x38cdea);
  for (const x of [1090, 3390]) {
    p.rim(x, 954, -52, 36, 36, brassC);
    for (const s of [-1, 1]) p.bar(x - 24, 954 - s * 24, x + 24, 954 + s * 24, -52, 6, 7, 0xa76844);
    p.pin(x, 954, -50, 12, 9, 0x17263e);
    bloom(x, 954, -48, 130, 80, 0x49dcff, 0.2, 1.1, 0.08, x * 0.01);
  }
  for (const [x, top, color, diameter] of [
    [512, 560, 0x8a5a3b, 26],
    [1320, 610, 0x3e587d, 20],
    [3160, 610, 0x3e587d, 20],
    [3968, 560, 0x8a5a3b, 26],
    [1780, 640, 0x9a6845, 15],
    [2700, 640, 0x9a6845, 15],
  ] as const) {
    p.tube(x, 960, x, top, -88, diameter, color);
    for (let yy = top + 70; yy < 940; yy += 112) {
      p.box(x, yy, -88, diameter + 10, 12, diameter + 10, 0x1a2945);
      if (yy < 920) p.glow(x, yy + 14, -88 + diameter / 2 + 2, diameter * 0.55, 3, 2, cyan);
    }
  }
  // Ion bleed strips under the central crown.
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++)
      p.glow(mid + s * (40 + k * 16), 636 + (k % 2) * 3, -72, 9, 5, 6, k % 2 ? violet : 0x52ddff);
    bloom(mid + s * 72, 640, -58, 220, 72, 0x3acdf5, 0.2, 1.3, 0.1, s);
  }

  // 6. Traversable containment decks. Flat surfaces feed the hex-grate tops.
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
      tops.uv.push(qx / 62, qz / 62);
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
      p.box(mid, y + 12, 36, W, 24, 12, 0x18273f);
      p.bar(0, y + 2.4, W, y + 2.4, 40.4, 2.4, 4.4, 0x67e2ff, true);
      p.bar(0, y + d - 4, W, y + d - 4, 40, 6, 8, 0x091324);
      for (let x = 32; x < W; x += 64)
        p.box(x, y + 11, 42.6, 46, 6, 1.4, Math.floor(x / 64) % 2 ? 0x3fcdea : 0x0c172a);
      // Coolant sight-channels set into the deck top behind the play plane.
      for (const [chx, chw] of [
        [560, 300],
        [mid, 380],
        [W - 560, 300],
      ] as const) {
        p.glow(chx, y - 1.4, -28, chw, 2.2, 9, 0x2ec6e6);
        for (let k = -2; k <= 2; k++) p.box(chx + k * (chw / 5), y - 1.9, -28, 8, 1.6, 15, 0x1d3554);
      }
      continue;
    }
    if (kind === 'cargo') {
      // Capacitor / coolant cells: navy casing, copper straps, charged seams.
      p.box(cx, y + d / 2, 0, w, d, 74, 0x223a5b);
      p.box(cx, y + 3, 0, w + 4, 6, 80, 0x86a8ca);
      p.box(cx, y + d - 3, 0, w + 2, 6, 78, 0x0c172a);
      for (const sx of [a + 5, b - 5]) {
        p.box(sx, y + d / 2, 34, 7, d + 2, 9, 0x8f5d3c);
        p.box(sx, y + d / 2, 39, 3.5, d * 0.6, 3, violet);
      }
      p.glow(cx, y + d * 0.32, 38.5, w - 16, 2.4, 3, 0x5ce6ff);
      p.glow(cx, y + d * 0.68, 38.5, w - 16, 2.4, 3, 0xa884ff);
      for (const sx of [a + 12, b - 12]) p.box(sx, y + 4, 36, 4, 4, 4, 0xd7edfa);
      continue;
    }
    if (kind === 'vent') {
      // Hanging coolant duct; its hazard lip warns of the low crouch clearance.
      p.box(cx, y + d / 2, 4, w, d, 72, 0x22344e);
      p.box(cx, y + d / 2, 42, w - 14, d - 15, 4, 0x0b1527);
      for (const sx of [a + 7, b - 7]) p.box(sx, y + d / 2, 30, 8, d + 3, 64, 0x9a6742);
      const stripes = Math.max(1, floor(w / 16));
      for (let k = 0; k < stripes; k++)
        p.box(a + 8 + k * 16, y + d - 4.5, 42.8, 8, 4.5, 2.2, k % 2 ? 0x0c172a : 0x5fe4ff);
      p.glow(cx, y + d - 1.2, 41, w - 22, 2.2, 3, 0x7a8bff);
      bloom(cx, y + d + 8, 38, w * 0.9, 34, 0x59cfff, 0.16, 1.5, 0.06, cx * 0.01);
      continue;
    }

    const ring = kind === 'ring',
      pocket = kind === 'pocket';
    const lip = ring ? 0xc59bff : pocket ? 0xffdca6 : 0x67e2ff;
    if (y === v) {
      topQuad(a, y, b);
      const segments = Math.max(1, Math.ceil(w / 54));
      for (let i = 0; i < segments; i++) {
        const x = a + ((i + 0.5) * w) / segments;
        p.box(x, y + d / 2, -9, w / segments + 0.25, d, 96, i % 3 === 1 ? 0x1d3050 : 0x162640);
      }
      p.bar(a, y + 2.3, b, y + 2.3, 40.4, 2.3, 4.6, lip, true);
      p.bar(a, y + d - 3.2, b, y + d - 3.2, 40, 5, 8, 0x0a1325);
      for (let x = a + 14; x < b - 8; x += 38) p.box(x, y + 15, 38.9, 5, 5, 2.2, 0xa8c4dd);
      p.box(cx, y + d + 10, -42, w - 44, 9, 16, 0x12213a);
      for (let x = a + 34; x < b - 20; x += 128) p.box(x, y + d + 18, -42, 5, 22, 10, 0x1b3050);
    } else {
      const steps = Math.ceil(w / 13);
      for (let i = 0; i < steps; i++) {
        const x = a + ((i + 0.5) * w) / steps,
          h = y + ((v - y) * (i + 0.5)) / steps;
        p.box(x, h + d / 2, -9, w / steps + 0.3, d, 96, i % 2 ? 0x1b2d4b : 0x15243e);
        p.box(x, h + 3, -9, w / steps - 0.4, 5, 98, 0x47688f);
        p.glow(x, h + 1.2, 40.5, w / steps - 1, 1.3, 2.4, i % 4 === 0 ? 0xc8f9ff : 0x4bd2f2);
      }
      p.bar(a, y + 3, b, v + 3, 40.6, 2.2, 4.2, 0x67e2ff, true);
      p.bar(a, y + d - 2.5, b, v + d - 2.5, 40, 4.5, 8, 0x0a1325);
      p.bar(a, y + d + 5, b, v + d + 5, -14, 7, 12, 0x2c486b);
      p.bar(a, y + d + 22, b, v + d + 22, -14, 5, 9, 0x1b2f4d);
      for (let i = 0; i <= steps; i += max(1, Math.round(steps / 7))) {
        const x = a + (w * i) / steps,
          h = y + ((v - y) * i) / steps;
        p.tube(x, h + d + 4, x, h + d + 22, -14, 5, 0x20375a);
      }
      continue;
    }

    if (ring) {
      // Suspended ring gallery: violet underglow, copper hangers and a thin
      // composite truss under the walkway.
      const lower = y + d + 74;
      p.box(cx, lower, -36, w - 18, 9, 24, 0x2c3a63);
      for (let i = 0; i <= 6; i++) {
        const x = a + 14 + ((w - 28) * i) / 6;
        p.tube(x, y + d, x, lower, -36, 5.5, 0x263f66);
        if (i < 6) {
          const next = a + 14 + ((w - 28) * (i + 1)) / 6;
          p.bar(x, lower, next, y + d, -36, 5.5, 7, i % 2 ? 0x9a6a44 : 0x243a60);
        }
      }
      p.glow(cx, y + d + 4, 28, w - 76, 2.6, 3, 0xb891ff);
      p.rim(cx, lower + 8, -34, 30, 30, 0x8c6dff, true);
      for (const sx of [a + 28, b - 28]) {
        p.tube(sx, y - 4, sx, 42, -70, 6, 0x1a2d4d);
        p.box(sx, y + 2, -70, 18, 14, 18, brassC);
        p.box(sx, 96, -70, 20, 18, 20, 0x8f5d3c);
      }
      p.box(cx, y - 32, -55, w - 12, 5, 6, 0x9c8ad4);
      p.box(cx, y - 17, -55, w - 14, 3, 4, 0x3a4c7a);
      for (let x = a + 16; x < b - 8; x += 42) p.box(x, y - 19, -55, 4.5, 26, 5, 0x334b77);
      for (let x = a + 30; x < b - 20; x += 64) p.glow(x, y + d + 9, -31, 18, 2.4, 3, 0x7fe7ff);
    }

    if (pocket) {
      // Capsule-shaped side pocket with copper bands and a warm service lamp.
      for (const sx of [a - 2, b + 2]) {
        p.box(sx, y + 12, -4, 20, 24, 76, 0x283e61);
        p.box(sx, y + 4, 0, 16, 8, 72, 0x8f6a4c);
      }
      p.box(cx, y + 14, -44, w - 54, 20, 26, 0x152742);
      p.box(cx, y - 26, -46, w - 20, 5, 6, copper);
      p.box(cx, y - 38, -46, w - 10, 4, 5, 0xd7a56a);
      for (let x = a + 20; x < b - 10; x += 34) p.tube(x, y - 37, x, y, -46, 4, 0x6d4c39);
      for (const sx of [a + 34, b - 34]) p.tube(sx, y - 2, sx, 44, -62, 6, 0x1c3050);
      p.glow(cx, y + 8, -30, w - 100, 4, 4, 0xffd79a);
      bloom(cx, y + 16, -26, 150, 92, 0xffb86b, 0.24, 1.2, 0.08, cx * 0.01);
    }
  }

  // Side bulkheads and roof soffit in riveted navy steel.
  for (const x of [18, W - 18]) {
    p.box(x, 512, -76, 30, 950, 54, 0x182b4a);
    p.box(x, 512, -46, 8, 948, 6, 0x4c6c92);
    for (let yy = 70, k = 0; yy < 980; yy += 64, k++)
      p.box(x, yy, -44, 16, 10, 4, k % 2 ? 0x58dcf5 : 0x2f4a70);
  }
  for (const [yy, hh, z] of [
    [22, 16, -84],
    [40, 8, -80],
  ] as const)
    p.box(mid, yy, z, W - 40, hh, 20, 0x13213a);
  for (let x = 90; x < W - 90; x += 184) p.box(x, 32, -88, 12, 30, 18, 0x1f3558);

  // 7. Magnetic launch pads: copper-coiled grates with rising ion chevrons.
  for (const [index, [x, y]] of level.pads.entries()) {
    const ion = index % 2 ? violet : 0x6fe8ff;
    p.box(x, y - 1.2, 0, 98, 5.2, 80, 0x0b1426);
    for (const side of [-1, 1]) {
      p.box(x + 46 * side, y - 1.8, 0, 9, 7, 84, side > 0 ? copper : brassC);
      p.glow(x + 39 * side, y - 2.4, 0, 3, 1.8, 72, ion);
    }
    for (let j = 0; j < 6; j++) p.glow(x, y - 2.4, -29 + j * 11.6, 60, 1, 3, j % 2 ? 0x62dcff : 0xc19cff);
    bloom(x, y + 2, 6, 154, 48, index % 2 ? 0x9a7dff : 0x5cdcff, 0.58, 1.8, 0.1, index);
  }

  p.finish();

  const plateGeometry = new T.BufferGeometry();
  plateGeometry.setAttribute('position', new T.Float32BufferAttribute(tops.xyz, 3));
  plateGeometry.setAttribute('uv', new T.Float32BufferAttribute(tops.uv, 2));
  plateGeometry.setIndex(tops.idx);
  plateGeometry.computeVertexNormals();
  scene.add(
    new T.Mesh(
      plateGeometry,
      new T.MeshStandardMaterial({
        map: hexGrate(),
        color: 0x7f98b5,
        roughness: 0.72,
        metalness: 0.46,
        side: T.DoubleSide,
      }),
    ),
  );

  // 8. Dynamic core: precessing containment rings and orbiting ion motes.
  const gyro = new T.Group();
  gyro.position.set(mid, -468, -136);
  scene.add(gyro);
  const gyroGeometry = new T.TorusGeometry(1, 0.013, 6, 80);
  const gyroSpecs: readonly (readonly [
    color: number,
    radius: number,
    tilt: number,
    speed: number,
    alpha: number,
  ])[] = [
    [0x7deeff, 152, 1.04, 0.33, 0.66],
    [0xa27bff, 176, -0.72, -0.24, 0.54],
    [0xe2ceb0, 124, 0.42, 0.5, 0.34],
  ];
  const gyroRings = gyroSpecs.map(([color, radius, tilt, speed, alpha], index) => {
    const mesh = new T.Mesh(
      gyroGeometry,
      new T.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: alpha,
        blending: T.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    mesh.scale.setScalar(radius);
    mesh.rotation.set(tilt, index * 0.8, index * 0.5);
    gyro.add(mesh);
    return { mesh, tilt, speed, index };
  });

  const orbitCount = 26;
  const orbitSeeds = Array.from({ length: orbitCount }, (_, i) => ({
    a: hash(i * 1.91 + 2.3, 4.7) * Math.PI * 2,
    b: hash(i * 2.63 + 5.1, 1.9),
    c: hash(i * 3.71 + 7.7, 3.3),
    d: hash(i * 4.29 + 0.6, 6.1),
  }));
  const orbiters = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({
      transparent: true,
      opacity: 0.88,
      blending: T.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
    orbitCount,
  );
  const tint = new T.Color();
  for (const [index, seed] of orbitSeeds.entries())
    orbiters.setColorAt(index, tint.setHSL(seed.d > 0.58 ? 0.73 : 0.52, 0.95, 0.62 + 0.16 * seed.c));
  orbiters.frustumCulled = false;
  scene.add(orbiters);
  const orbitDummy = new T.Object3D();

  // 9. Drifting ion dust across the whole hall.
  const moteCount = 104;
  const moteSeeds = Array.from({ length: moteCount }, (_, i) => ({
    a: hash(i * 1.37 + 0.4, 2.71),
    b: hash(i * 2.17 + 5.0, 1.13),
    c: hash(i * 3.7 + 9.0, 4.2),
    d: hash(i * 4.9 + 1.0, 7.7),
  }));
  const motes = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({
      transparent: true,
      opacity: 0.8,
      blending: T.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
    moteCount,
  );
  for (const [index, seed] of moteSeeds.entries())
    motes.setColorAt(
      index,
      tint.setHSL(seed.d > 0.68 ? 0.72 : seed.d > 0.28 ? 0.52 : 0.94, 0.9, 0.6 + 0.16 * seed.c),
    );
  motes.frustumCulled = false;
  scene.add(motes);
  const moteDummy = new T.Object3D();

  // 10. Coolant steam plumes rising off the far towers and the floor vents.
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
    { x: 240, y: 322, z: -742, w: 240, h: 430, color: [0.3, 0.52, 0.62], alpha: 0.5, seed: 1.3 },
    { x: W - 240, y: 322, z: -742, w: 240, h: 430, color: [0.3, 0.52, 0.62], alpha: 0.5, seed: 4.1 },
    { x: 1020, y: 282, z: -742, w: 190, h: 340, color: [0.26, 0.46, 0.58], alpha: 0.42, seed: 2.2 },
    { x: W - 1020, y: 282, z: -742, w: 190, h: 340, color: [0.26, 0.46, 0.58], alpha: 0.42, seed: 5.7 },
    { x: mid - 316, y: 868, z: -104, w: 128, h: 280, color: [0.46, 0.64, 0.74], alpha: 0.26, seed: 3.4 },
    { x: mid + 316, y: 868, z: -104, w: 128, h: 280, color: [0.46, 0.64, 0.74], alpha: 0.26, seed: 6.2 },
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

  // Pad chevrons fade independently as they rise off each magnetic grate.
  const chevronGeometry = new T.BoxGeometry(16, 3.4, 2);
  const arrows: { group: T.Group; y: number; j: number }[] = [];
  for (const [padIndex, [x, y]] of level.pads.entries()) {
    for (let j = 0; j < 2; j++) {
      const group = new T.Group();
      for (const side of [-1, 1]) {
        const arm = new T.Mesh(
          chevronGeometry,
          new T.MeshBasicMaterial({
            color: side > 0 ? (padIndex % 2 ? 0xd2b1ff : 0xa8f4ff) : 0x6fdcff,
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
    for (const flare of flares)
      flare.sprite.material.opacity =
        flare.base * (1 - flare.amp + flare.amp * (0.5 + 0.5 * sin(t * flare.speed + flare.phase)));
    for (const { mesh, tilt, speed, index } of gyroRings) {
      mesh.rotation.x = tilt + 0.34 * sin(t * speed + index * 1.7);
      mesh.rotation.y = t * speed * 1.35 + index * 1.1;
      mesh.rotation.z = index * 0.9 + 0.28 * sin(t * speed * 0.7 + index);
    }
    for (let i = 0; i < orbitCount; i++) {
      const seed = orbitSeeds[i];
      if (!seed) continue;
      const angle = seed.a + t * (0.35 + seed.b * 0.42),
        radius = 176 + seed.b * 58;
      orbitDummy.position.set(
        mid + Math.cos(angle) * radius,
        -468 + Math.sin(angle * 1.0 + seed.c * 6.2) * radius * 0.68,
        -148 + Math.sin(angle * 0.7 + seed.c * 5.1) * 24,
      );
      orbitDummy.rotation.set(t * 1.2 + seed.a * 5, t * 0.9 + seed.b * 6, t * 1.5 + seed.d * 7);
      const size = (2.1 + seed.c * 3.0) * (0.65 + 0.35 * sin(t * 2.8 + seed.a * 9));
      orbitDummy.scale.set(size, size * 1.4, size);
      orbitDummy.updateMatrix();
      orbiters.setMatrixAt(i, orbitDummy.matrix);
    }
    orbiters.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < moteCount; i++) {
      const seed = moteSeeds[i];
      if (!seed) continue;
      const x =
        fract(seed.a + ((t * (0.0016 + seed.d * 0.0042)) % 1)) * W + 26 * sin(t * 0.6 + seed.c * 6.28);
      const cycle = fract(seed.b + t * (0.014 + seed.d * 0.026));
      const yy = 968 - cycle * 900;
      moteDummy.position.set(x, -yy + 6 * sin(t * 1.9 + seed.a * 9), -104 + seed.c * 52);
      moteDummy.rotation.set(t * 0.9 + seed.a * 6, t * 0.7 + seed.b * 6, t * 1.1 + seed.d * 6);
      const size = (1.1 + seed.c * 2.4) * (0.55 + 0.45 * sin(t * 2.3 + seed.d * 11));
      moteDummy.scale.set(size, size * 1.55, size);
      moteDummy.updateMatrix();
      motes.setMatrixAt(i, moteDummy.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;
    for (const material of plumes) {
      const clock = material.uniforms.uTime;
      if (clock) clock.value = t;
    }
    for (const { group, y, j } of arrows) {
      const u = (t * 1.08 + j * 0.5 + y * 0.0007) % 1;
      group.position.y = -y + 12 + u * 42;
      for (const arm of group.children)
        if (arm instanceof T.Mesh && arm.material instanceof T.MeshBasicMaterial)
          arm.material.opacity = sin(u * Math.PI);
    }
  };
}
