import * as T from "three";
import { ironwork } from "./ironwork.js";
import { halo } from "../engine/finish.js";

// The crane sits beyond the passenger line. The trolley, lifting tackle and
// container share a horizontal axis, with the ropes stretching between pulleys.
export function crane(scene) {
  const orange = 0xf09a2d,
    dark = 0x202c42,
    red = 0x9b3227,
    silver = 0x8999a3;
  const iron = new T.MeshStandardMaterial({ roughness: 0.72, metalness: 0.18 });
  const p = ironwork(scene, 5000, iron);
  const x = 3450,
    z = -475,
    y = 289;
  for (const s of [-1, 1]) {
    p.box(x + 42 * s, 621, z, 14, 703, 44, orange);
    p.box(x + 42 * s, 621, z + 24, 6, 703, 5, dark);
    p.bar(x + 47 * s, y - 27, x + 8 * s, 129, z, 12, 25, orange);
    for (let i = 0; i < 8; i++) {
      const h = y + 85 * i;
      p.bar(
        x + s * 38,
        h,
        x - s * 38,
        h + 85,
        z - 11 * s,
        7,
        10,
        i % 3 ? orange : dark,
      );
    }
    for (const offset of [0, 7])
      p.tube(
        x,
        132 + offset,
        x + (s === 1 ? 184 : -429),
        y - 44 + offset,
        z,
        3,
        dark,
      );
  }
  for (let i = 0; i < 8; i++) p.box(x, y + 85 * i, z + 6, 108, 9, 65, dark);
  p.box(x, 132, z, 40, 17, 40, red);
  p.glow(x, 115, z, 9, 12, 10, 0xff653e);
  halo(scene, x, -114, z + 7, 85, 87, 0xff571c, 0.84);
  // Cantilever and counterweight.
  for (const h of [y - 43, y]) {
    p.box(x - 148, h, z, 705, 10, 61, orange);
    p.box(x - 148, h + 6, z, 705, 4, 62, dark);
  }
  for (let j = 0; j < 20; j++) {
    const a = x - 498 + 35 * j;
    p.bar(
      a,
      y - 43 * (j % 2),
      a + 35,
      y - 43 * (1 - (j % 2)),
      z,
      8,
      35,
      orange,
    );
    if (j >= 16 || j < 3)
      p.box(a + 16, y - 20, z + 21, 33, 38, 12, j % 2 ? red : 0xffe6c6);
  }
  p.box(x + 143, y + 34, z, 103, 63, 69, dark);
  for (let i = 0; i < 5; i++)
    p.box(x + 104 + i * 19, y + 34, z + 7, 15, 61, 70, silver);
  p.box(x - 89, y + 34, z, 79, 67, 62, orange);
  for (let i = 0; i < 3; i++)
    p.glow(
      x - 113 + i * 24,
      y + 31,
      z + 32,
      20,
      37,
      4,
      i ? 0xf9aa68 : 0xffe9ad,
    );
  p.box(x - 90, y + 72, z, 107, 9, 81, dark);
  p.finish();
  const trolley = new T.Group(),
    load = new T.Group();
  scene.add(trolley, load);
  const wheels = ironwork(trolley, 1000, iron);
  wheels.box(0, 12, 0, 84, 21, 72, dark);
  wheels.box(0, 19, 0, 88, 9, 75, orange);
  const crate = ironwork(load, 1000, iron);
  for (const s of [-1, 1]) {
    wheels.pin(28 * s, 2, 36, 23, 11, dark);
    wheels.pin(28 * s, 2, 44, 11, 6, silver);
    crate.pin(18 * s, -26, 0, 20, 18, dark);
    crate.bar(18 * s, -26, 60 * s, 0, 0, 5, 7, silver);
    crate.box(64 * s, 41, 0, 6, 79, 76, dark);
  }
  crate.box(0, -27, 0, 45, 13, 16, orange);
  crate.box(0, 41, 0, 126, 70, 62, 0x176777);
  for (let j = -5; j <= 5; j++) crate.box(j * 11, 41, 32, 5, 69, 6, 0x26848e);
  for (const h of [3, 78]) {
    crate.box(0, h, 1, 136, 9, 75, dark);
    for (let i = -4; i <= 4; i++)
      crate.box(i * 14, h, 40, 7, 8, 2, orange, -0.36);
  }
  crate.box(0, 41, 36, 30, 31, 3, dark);
  crate.glow(0, 41, 38, 14, 14, 2, 0xffc271, 0.785);
  wheels.finish();
  crate.finish();
  const ropes = [];
  const cord = new T.BoxGeometry(2.6, 1, 3);
  const cable = new T.MeshBasicMaterial({ color: dark });
  for (const s of [-1, 1]) {
    const rope = new T.Mesh(cord, cable);
    rope.position.set(s * 18, 0, 0);
    trolley.add(rope);
    ropes.push(rope);
  }
  return (time) => {
    const distance = 302 + 117 * Math.cos(time * 0.29);
    const drop = 118 + 118 * Math.pow(Math.sin(time * 0.29), 6);
    trolley.position.set(x - distance, -y, z);
    load.position.set(x - distance, -y - drop, z);
    for (const rope of ropes) {
      rope.position.y = -drop * 0.5;
      rope.scale.y = drop - 31;
    }
  };
}
