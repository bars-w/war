import * as T from 'three';
import { halo } from '../../../render/engine/finish';
import { ironwork } from './ironwork';
import type { Ironwork } from './maps.types';

// Upturned copper eaves stand behind the horizontal edges of the two stations.
// Use the same steel and vermilion as the trusses further down the mountain.
export function rooftops(scene: T.Object3D, p: Ironwork): (t: number) => void {
  const ink = 0x182439,
    vermilion = 0xcb4427,
    bronze = 0xf2ab50;
  for (const [x, y, w] of [
    [210, 559, 530],
    [4445, 543, 556],
  ] as const) {
    const edge = (u: number): number => y - 29 * Math.pow(Math.abs(u), 5);
    for (let i = 0; i < 36; i++) {
      const u = i / 18 - 1,
        v = (i + 1) / 18 - 1;
      const a = x + (u * w) / 2,
        b = x + (v * w) / 2;
      for (const [dy, z, d, color] of [
        [0, -129, 26, ink],
        [13, -106, 10, vermilion],
        [19, -104, 3, bronze],
      ] as const) {
        p.bar(a, edge(u) + dy, b, edge(v) + dy, z, d, 49, color);
      }
      p.pin(a, edge(u) - 9, -101, 10, 17, 0x307175);
      if (i % 3 === 0) p.box(a, edge(u) + 26, -114, 7, 18, 32, vermilion);
    }
    for (const side of [-1, 1]) {
      const pillar = x + side * 179;
      p.box(pillar, y + 144, -99, 13, 275, 22, vermilion);
      p.box(pillar, y + 47, -95, 28, 8, 27, bronze);
      p.bar(pillar, y + 70, pillar + side * 55, y + 12, -101, 9, 14, vermilion);
      // Ribbed lanterns hang at two different lengths under the overhang.
      for (let j = 0; j < 2; j++) {
        const a = pillar - side * (39 + j * 32),
          h = y + 82 + j * 23;
        p.tube(a, y + 14, a, h, -91, 2, ink);
        p.ball(a, h, -91, 29, 39, 29, vermilion);
        p.pin(a, h, -80, 17, 4, 0xff862e, true);
        for (let i = -2; i <= 2; i++) p.box(a, h + 5 * i, -76, 24 - i * i, 1, 1, vermilion);
        for (const s of [-1, 1]) p.post(a, h + 18 * s, -91, 15, 5, ink);
        p.post(a, h + 27, -91, 4, 14, bronze);
        halo(scene, a, -h, -73, 93, 94, 0xff6224, 0.76);
      }
    }
  }
  // Instrument towers on the exposed upper path. The cups follow the wind.
  const meters: T.Group[] = [];
  for (const [x, y] of [
    [893, 466],
    [1730, 242],
    [2592, 304],
    [3638, 452],
  ] as const) {
    p.post(x, y - 48, -86, 5, 105, ink);
    for (const side of [-1, 1]) p.bar(x, y - 51, x + side * 24, y, -88, 4, 6, ink);
    p.box(x, y - 29, -83, 21, 24, 16, 0xeb903f);
    p.glow(x, y - 33, -74, 12, 3, 2, 0xa9faff);
    p.post(x, y - 106, -86, 8, 21, vermilion);
    const cups = new T.Group();
    scene.add(cups);
    const rotor = ironwork(cups);
    for (let i = 0; i < 3; i++) {
      const a = (2 * Math.PI * i) / 3;
      const dx = 23 * Math.cos(a),
        dz = 23 * Math.sin(a);
      rotor.ball(dx, 0, dz, 10, 10, 11, 0xf6ce88);
      const arm = new T.Mesh(new T.BoxGeometry(23, 2, 2), new T.MeshStandardMaterial({ color: ink }));
      arm.position.set(dx / 2, 0, dz / 2);
      arm.rotation.y = -a;
      cups.add(arm);
    }
    rotor.finish();
    cups.position.set(x, -y + 108, -86);
    meters.push(cups);
  }
  // Open shafts have a cable guide instead of a solid rear panel.
  for (const [x, y] of [
    [893, 517],
    [3728, 503],
  ] as const) {
    p.pin(x, y, -76, 56, 30, ink);
    p.pin(x, y, -57, 45, 11, vermilion);
    p.rim(x, y, -50, 20, 20, bronze);
    p.pin(x, y, -51, 14, 9, ink);
    for (const s of [-1, 1]) {
      p.tube(x + s * 26, y, x + s * 26, 1020, -69, 5, ink);
      p.tube(x + s * 31, y, x + s * 31, 1020, -69, 2, bronze);
    }
  }
  return (t: number): void =>
    meters.forEach((meter, i) => {
      meter.rotation.y = t * (3.7 + 0.17 * i) + 0.6 * Math.sin(t * 1.4);
    });
}
