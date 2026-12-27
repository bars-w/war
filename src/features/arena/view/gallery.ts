import * as T from 'three';
import { halo } from '../../../render/engine/finish';
import type { LevelConfig } from '../config';
import type { Ironwork } from './maps.types';

// Architecture behind the collision plane. Partition fixed parts with the
// existing ironwork batches, and keep tinted spill/shadows in one draw.
export function gallery(scene: T.Object3D, p: Ironwork, level: LevelConfig): void {
  const { box, bar, tube, arc, glow, pin } = p;
  const steel = 0x465a75,
    night = 0x121e32,
    ochre = 0xc67c2e;
  const positions: number[] = [],
    colors: number[] = [];
  function wash(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    z: number,
    depth: number,
    tint: T.ColorRepresentation,
    alpha: number,
  ): void {
    const color = new T.Color(tint);
    for (const i of [0, 2, 1, 1, 2, 3]) {
      const x = i % 2 ? x2 : x1,
        y = i % 2 ? y2 : y1;
      positions.push(x, -y - (i > 1 ? depth : 0), z);
      colors.push(color.r, color.g, color.b, i > 1 ? 0 : alpha);
    }
  }
  for (const [x, y, u, v, d, k] of level.floors) {
    if (k !== 'deck') continue;
    wash(x, y + d - 6, u, v + d - 6, -30, 42, 0x030916, 0.83);
    wash(x, y - 2, u, v - 2, -44, -74, 0x0b1630, 0.64);
  }
  // Rainwater settling tanks, copper drains and ribbed arched windows.
  for (const [x, r] of [
    [165, 97],
    [429, 94],
    [693, 86],
    [1185, 87],
    [1455, 106],
  ] as const) {
    const crown = 928;
    for (const [z, d, c] of [
      [-176, 19, night],
      [-156, 9, steel],
      [-145, 3, 0x58aaa9],
    ] as const) {
      arc(x, crown, r, 69, z, d, c, 0, Math.PI, false, 14);
      for (const s of [-1, 1]) tube(x + s * r, crown, x + s * r, 1010, z, d, c);
    }
    for (const sign of [-1, 1])
      for (let i = 0; i < 3; i++) {
        const u = x + (sign * (i + 0.5) * r) / 3.3;
        bar(u, 928 - 65 * Math.sqrt(1 - ((u - x) / r) ** 2), u, 985, -167, 4, 8, 0x36797b);
      }
    wash(x - r, 982, x + r, 982, -138, -99, 0x249c94, 0.55);
    box(x, 993, -110, r * 2 + 10, 52, 82, night);
    glow(x, 965, -74, r * 1.9, 2, 5, 0x5ca7a9);
    for (let i = 0; i < 7; i++) {
      const u = x - r + 17 + ((i * 71) % (r * 2 - 30));
      bar(u, 975, u + 5, 974, -66, 1.35, 1, 0xda8898, true);
    }
    pin(x, 861, -136, 25, 12, night);
    pin(x, 861, -127, 14, 9, 0xa7efd1, true);
    halo(scene, x, -864, -114, 90, 54, 0x34dbba, 0.4);
  }
  // A pair of turbine inlet collars frames the deep central passage.
  for (const s of [-1, 1]) {
    const x = 2340 + s * 196;
    for (let i = 0; i < 3; i++) {
      const z = -190 + i * 37,
        r = 74 + i * 7;
      arc(x, 934, r, r, z, 15, night, 0, Math.PI, false, 18);
      arc(x, 934, r - 6, r - 6, z + 5, 3, i === 2 ? 0x36688b : steel, 0, Math.PI, false, 18);
      for (const dx of [-r, r]) box(x + dx, 969, z, 15, 73, 18, night);
    }
    for (let i = 0; i < 3; i++) glow(x - 15 + 15 * i, 850, -95, 10, 3, 4, 0x72cfea);
    wash(x - 76, 858, x + 76, 858, -96, 120, 0x197fc3, 0.38);
  }
  // Freight return line. The amber signal bars count off the loading bays.
  for (const [i, x] of [3000, 3290, 3530, 3970, 4210, 4520].entries()) {
    box(x, 920, -163, 203, 160, 40, night);
    for (const s of [-1, 1]) {
      const u = x + s * 93;
      box(u, 925, -115, 15, 142, 60, ochre);
      bar(u, 921, u - s * 42, 862, -91, 10, 11, steel);
      for (let j = 0; j < 4; j++) bar(u - 7, 939 + j * 11, u + 7, 932 + j * 11, -84, 6, 3, night);
    }
    for (let j = 0; j < 9; j++) box(x, 870 + j * 13, -131, 175, 12, 9, j % 2 ? 0x664335 : 0x684338);
    box(x, 859, -104, 211, 23, 55, steel);
    box(x, 860, -72, 88, 14, 10, night);
    for (let j = 0; j <= i % 3; j++) glow(x + 24 * (j - (i % 3) / 2), 860, -65, 18, 4, 2, 0xffac50);
    wash(x - 85, 864, x + 85, 864, -70, 106, 0xc45e17, 0.38);
    halo(scene, x, -863, -59, 135, 52, 0xff6a1a, 0.33);
  }
  // Framing ribs on A and vertical rolling-door pockets on C.
  for (const s of [-1, 1]) {
    const x = 1510 + s * 157;
    bar(x, 547, x, 394, -100, 16, 28, night);
    bar(x, 394, x - 51 * s, 360, -100, 17, 28, steel);
    bar(x, 398, x - 50 * s, 364, -84, 2, 2, 0x459fae, true);
    for (let j = 0; j < 4; j++) box(x, 432 + 18 * j, -81, 7, 10, 4, steel);
    const u = 3220 + s * 150;
    box(u, 728, -116, 45, 177, 49, night);
    for (const dx of [-13, 13]) tube(u + dx, 649, u + dx, 820, -83, 9, steel);
    box(u, 674, -64, 40, 37, 29, ochre);
    pin(u, 674, -46, 24, 10, night);
    pin(u, 674, -39, 15, 9, steel);
    pin(u, 674, -32, 7, 3, ochre, true);
    bar(u, 748, u + s * 47, 820, -73, 11, 14, night);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 4));
  const shading = new T.Mesh(
    geo,
    new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      side: T.DoubleSide,
      depthWrite: false,
      forceSinglePass: true,
    }),
  );
  scene.add(shading);
}
