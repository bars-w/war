import * as T from 'three';
import { back, bridge, halo, spark } from '../../../render/engine/finish';
// A dedicated servicing bay behind the inspection model. Its camera moves independently.
export function maintenanceBay() {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 16 / 9, 1, 550);
  scene.background = new T.Color(0x0a1a2a);
  const skyline = new T.Mesh(
    new T.PlaneGeometry(426, 224),
    new T.MeshBasicMaterial({ map: back, color: 0x7295a7 }),
  );
  skyline.position.z = -165;
  scene.add(skyline);
  const dock = new T.Group();
  scene.add(dock);
  const steel = new T.MeshStandardMaterial({
    map: bridge,
    color: 0x56728b,
    metalness: 0.45,
    roughness: 0.65,
  });
  const dark = new T.MeshStandardMaterial({
    color: 0x101b23,
    metalness: 0.42,
    roughness: 0.56,
  });
  const lit = new T.MeshBasicMaterial({ color: 0x96edff });
  const orange = new T.MeshBasicMaterial({ color: 0xff9f40 });
  const rail = new T.MeshBasicMaterial({ color: 0x37637b });
  const circle = (
    r: number,
    width: number,
    z: number,
    material: T.Material,
    angle: number,
    length: number,
  ): void => {
    const m = new T.Mesh(
      new T.RingGeometry(r, r + width, Math.ceil(length * 34), 1, angle, length),
      material,
    );
    m.position.set(0, 0, z);
    dock.add(m);
  };
  const cubes = new Map<T.Material, T.Matrix4[]>();
  function bar(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    m: T.Material,
    rz = 0,
  ): void {
    let list = cubes.get(m);
    if (!list) {
      list = [];
      cubes.set(m, list);
    }
    const o = new T.Object3D();
    o.position.set(x, y, z);
    o.scale.set(w, h, d);
    o.rotation.z = rz;
    o.updateMatrix();
    list.push(o.matrix);
  }
  scene.add(new T.HemisphereLight(0xbde9ff, 0x243546, 1.3));
  const sun = new T.DirectionalLight(0x91cfff, 2.4);
  sun.position.set(-1, 5, 4);
  scene.add(sun);
  const amber = new T.DirectionalLight(0xff9b54, 1.45);
  amber.position.set(4, -1, 2);
  scene.add(amber);
  const rings: readonly (readonly [r: number, w: number, z: number, m: T.Material])[] = [
    [35, 8, -9, dark],
    [36, 4, -7, steel],
    [35, 0.8, -5, rail],
    [43, 0.9, -7, steel],
  ];
  for (const [r, w, z, m] of rings) circle(r, w, z, m, 0, Math.PI * 2);
  for (let i = 0; i < 80; i++) {
    const a = (i * Math.PI) / 40;
    bar(
      Math.cos(a) * 38,
      Math.sin(a) * 38,
      -6,
      i % 5 === 0 ? 5.8 : 2.9,
      i % 5 === 0 ? 1.54 : 0.32,
      1,
      i % 5 === 0 ? dark : rail,
      a,
    );
    if (i % 10 === 0) {
      circle(35.3, 0.55, -4, lit, a + 0.12, 0.54);
      const phi = a + 0.37;
      halo(dock, Math.cos(phi) * 35.3, Math.sin(phi) * 35.3, -3, 19, 17, 0x34c8ff, 0.32);
    }
  }
  for (const s of [-1, 1]) {
    const x = s * 46;
    bar(x, 0, 2, 9, 119, 4, dark);
    bar(x, 0, 5, 5, 119, 4, steel);
    for (const y of [-32, 32]) {
      bar(s * 39, y, 6, 6, 30, 3, steel, -s * Math.sign(y) * 0.55);
      bar(s * 40, y, 8, 0.73, 27, 1, dark, -s * Math.sign(y) * 0.55);
      bar(s * 32, y, 9, 0.75, 16, 1, lit, -s * Math.sign(y) * 0.55);
      halo(dock, s * 32, y, 10, 19, 30, 0x74deff, 0.62);
    }
    for (const y of [-14, 0, 14]) {
      bar(s * 42, y, 6, 6, 11, 3, steel);
      bar(s * 41.4, y, 8, 2, 8, 1, dark);
      bar(s * 41.4, y, 9, 0.7, 6, 1, orange);
      halo(dock, s * 41.4, y, 10, 11, 19, 0xff9830, 0.67);
    }
    for (let i = 0; i < 6; i++) bar(s * (31 + i * 1.41), -27, -9, 0.82, 4, 0.6, i % 2 ? dark : orange, -0.65);
    bar(s * 54, 0, 10, 2.4, 129, 2.4, dark);
    bar(s * 63, 0, 10, 1.6, 129, 2.4, rail);
  }
  for (let i = 0; i < 10; i++) bar(0, -29 - i * 3, -15 + i * 4, 160, 2.95, 6, steel);
  for (const [m, transforms] of cubes) {
    const parts = new T.InstancedMesh(new T.BoxGeometry(), m, transforms.length);
    transforms.forEach((v, i) => parts.setMatrixAt(i, v));
    dock.add(parts);
  }
  halo(dock, 0, 12, -16, 142, 126, 0x469ece, 0.87);
  halo(dock, -16, 34, -8, 118, 36, 0xa7e3ff, 0.5);
  halo(dock, 29, -18, -3, 56, 97, 0xff8a30, 0.19);
  const flakes = new Float32Array(180 * 3);
  for (let i = 0; i < flakes.length; i++) flakes[i] = Math.sin(i * 173.3564) * 50;
  const points = new T.BufferGeometry();
  points.setAttribute('position', new T.BufferAttribute(flakes, 3));
  const dust = new T.Points(
    points,
    new T.PointsMaterial({
      map: spark,
      transparent: true,
      color: 0x82d2f3,
      opacity: 0.63,
      depthWrite: false,
      blending: T.AdditiveBlending,
      size: 0.93,
    }),
  );
  scene.add(dust);
  return (renderer: T.WebGLRenderer, t: number, center?: boolean): void => {
    camera.position.set((center ? -4.5 : -43) + 1.2 * Math.sin(t * 0.23), -1 + Math.sin(t * 0.34) * 0.8, 175);
    dust.rotation.z = t * 0.015;
    dust.position.y = 4 * Math.sin(t * 0.16);
    renderer.render(scene, camera);
  };
}
