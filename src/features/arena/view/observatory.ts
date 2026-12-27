import * as T from 'three';
import { halo } from '../../../render/engine/finish';
import { ironwork } from './ironwork';
import type { Ironwork, MapPoint3 } from './maps.types';

// A paraboloid on a two-axis yoke. The focal horn and radial ribs follow
// the reflector through the same bearing, independently of the gantry.
function telescope(
  scene: T.Object3D,
  p: Ironwork,
  x: number,
  y: number,
  z: number,
  size: number,
): (t: number) => void {
  const steel = 0x39435c,
    red = 0x9b3a31;
  const base = 1050;
  for (const s of [-1, 1]) {
    p.bar(x + s * size * 0.14, y, x + s * size * 0.54, base, z, 24, 28, red);
    p.bar(x + s * size * 0.14, y, x - s * size * 0.54, base, z - 18, 11, 16, steel);
  }
  for (let i = 0; i <= 9; i++) {
    const h = y + ((base - y) * i) / 9;
    p.box(x, h, z, size * (0.52 + i * 0.085), 12, 48, steel);
    p.glow(x, h - 2, z + 25, 20, 3, 2, 0xff6536);
  }
  const bearing = new T.Group();
  scene.add(bearing);
  bearing.position.set(x, -y, z);
  bearing.scale.setScalar(size);
  const dish = new T.Group();
  bearing.add(dish);
  dish.rotation.z = -0.66;
  const curve = (r: number): number => 0.21 + 0.34 * r * r;
  const skin = new T.LatheGeometry(
    Array.from({ length: 11 }, (_, i) => new T.Vector2(i / 10, curve(i / 10))),
    40,
  );
  const ceramic = new T.MeshStandardMaterial({
    color: 0xe6d6c1,
    side: T.DoubleSide,
    roughness: 0.7,
    metalness: 0.18,
  });
  dish.add(new T.Mesh(skin, ceramic));
  const ribs: T.Matrix4[] = [];
  function rod(a: MapPoint3, b: MapPoint3, r: number): void {
    const u = new T.Vector3(...a),
      v = new T.Vector3(...b),
      dir = v.clone().sub(u);
    const mid = u.lerp(v, 0.5),
      q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().normalize());
    ribs.push(new T.Matrix4().compose(mid, q, new T.Vector3(r, dir.length(), r)));
  }
  for (let i = 0; i < 20; i++) {
    const theta = (i * Math.PI) / 10;
    const point = (r: number, h: number, angle = theta): MapPoint3 => [
      r * Math.cos(angle),
      h,
      r * Math.sin(angle),
    ];
    for (let k = 0; k < 6; k++) {
      const r = k / 6,
        b = (k + 1) / 6;
      rod(point(r, curve(r) - 0.009), point(b, curve(b) - 0.009), 0.012);
      if (k === 5 || k === 3) rod(point(b, curve(b)), point(b, curve(b), theta + Math.PI / 10), 0.011);
    }
    rod(point(0.1, 0.04), point(0.91, curve(0.91)), 0.014);
    if (i % 5 === 0) rod(point(0.91, curve(0.91)), [0, 1.05, 0], 0.013);
  }
  const struts = new T.InstancedMesh(
    new T.CylinderGeometry(1, 1, 1, 6),
    new T.MeshStandardMaterial({ color: steel }),
    ribs.length,
  );
  ribs.forEach((matrix, i) => struts.setMatrixAt(i, matrix));
  dish.add(struts);
  for (const [h, r, length, color] of [
    [0.08, 0.22, 0.33, steel],
    [1.05, 0.085, 0.18, red],
    [1.16, 0.045, 0.04, steel],
  ] as const) {
    const m = new T.Mesh(
      new T.CylinderGeometry(r, r * 1.18, length, 16),
      new T.MeshStandardMaterial({ color }),
    );
    m.position.y = h;
    dish.add(m);
  }
  p.pin(x, y, z, size * 0.39, size * 0.38, steel);
  return (t: number): void => {
    bearing.rotation.y = -0.44 + 0.32 * Math.sin(0.096 * t + x);
  };
}

export function skyline(scene: T.Object3D, p: Ironwork): (t: number) => void {
  const dishes = [telescope(scene, p, 1870, 350, -565, 330), telescope(scene, p, 1083, 433, -730, 145)];
  // Relay towers are well behind the running surfaces, at different depths.
  for (const [x, y, z] of [
    [260, 195, -455],
    [1250, 264, -520],
    [2635, 184, -640],
    [3490, 338, -530],
    [4520, 282, -520],
  ] as const) {
    for (const s of [-1, 1]) p.bar(x + s * 6, y + 65, x + s * 54, 865, z, 6, 9, 0x293449);
    for (let j = 0; j < 7; j++) {
      const a = 8 + 6 * j,
        h = y + 68 + 65 * j;
      p.bar(x - a, h, x + a + 6, h + 65, z - 8, 3, 5, 0x39435c);
      p.bar(x + a, h, x - a - 6, h + 65, z - 8, 3, 5, 0x39435c);
    }
    p.tube(x, y, x, y + 130, z, 6, 0x35384e);
    for (let j = 0; j < 3; j++) p.box(x, y + 47 + j * 21, z, 40 - j * 8, 3, 6, 0x35384e);
    p.glow(x, y, z, 7, 9, 7, 0xff5d35);
    halo(scene, x, -y, z + 5, 57, 51, 0xff4d21, 0.78);
  }
  return (t: number): void => {
    for (const turn of dishes) turn(t);
  };
}

export function turbine(scene: T.Object3D, p: Ironwork): (t: number) => void {
  const x = 2340,
    y = 511,
    z = -109;
  // Static concentric casing, a recessed impeller and a separate drive shaft.
  p.pin(x, y, z - 52, 283, 32, 0x102032);
  p.rim(x, y, z - 15, 146, 146, 0x11182a);
  p.rim(x, y, z + 6, 143, 143, 0x303f54);
  for (const sign of [-1, 1]) {
    p.bar(x + sign * 114, y + 84, x + sign * 157, 678, -92, 25, 41, 0x192334);
    p.box(x + sign * 157, 672, -86, 51, 24, 56, 0x313950);
  }
  for (const [r, c] of [
    [139, 0x151723],
    [133, 0x507477],
    [126, 0x272d43],
    [121, 0xde8b40],
  ] as const)
    p.rim(x, y, z, r, r, c);
  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 16,
      u = Math.cos(a),
      v = Math.sin(a);
    p.pin(x + 132 * u, y + 132 * v, z + 7, 5, 5, 0xc0ad8e);
    if (i % 4 === 0) {
      p.bar(x + 37 * u, y + 37 * v, x + 123 * u, y + 123 * v, z + 10, 8, 11, 0x242e41);
      p.bar(x + 106 * u, y + 106 * v, x + 118 * u, y + 118 * v, z + 17, 3, 2, 0xffb258, true);
    }
  }
  const wheel = new T.Group();
  scene.add(wheel);
  wheel.position.set(x, -y, z - 17);
  const rotor = ironwork(wheel, 5000);
  for (let i = 0; i < 14; i++) {
    const a = (i * Math.PI) / 7;
    const tip = a + 0.34;
    const a1 = Math.cos(a) * 22,
      b1 = Math.sin(a) * 22,
      a2 = Math.cos(tip) * 113,
      b2 = Math.sin(tip) * 113;
    rotor.bar(a1, b1, a2, b2, 0, 19, 10, 0x36777e);
    rotor.bar(a1, b1, a2, b2, 6, 3, 3, 0x80b9bb);
  }
  rotor.finish();
  for (const [depth, d, color] of [
    [13, 81, 0x121a2d],
    [21, 66, 0x47757b],
    [26, 47, 0x122431],
    [29, 27, 0xb26b32],
    [31, 13, 0xffce84],
  ] as const)
    p.pin(x, y, z + depth, d, 10, color, depth >= 29);
  halo(scene, x, -y, z + 42, 97, 97, 0xff6d22, 0.32);
  return (t: number): void => {
    wheel.rotation.z = t * 0.74;
  };
}
