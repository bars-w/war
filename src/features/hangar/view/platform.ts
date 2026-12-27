import * as T from 'three';
import { bridge, halo, spark } from '../../../render/engine/finish';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { InspectionPose } from '../../roster/view/types';
// Static plinth in the armoury. Top receives the same skeletal shadow as the deck.
export function platform(scene: T.Object3D) {
  const base = new T.Group();
  scene.add(base);
  const steel = new T.MeshStandardMaterial({
    color: 0x89989f,
    roughness: 0.5,
    metalness: 0.61,
    map: bridge,
    bumpMap: bridge,
    bumpScale: 0.21,
  });
  const dark = new T.MeshStandardMaterial({
    color: 0x172535,
    roughness: 0.52,
    metalness: 0.68,
  });
  const led = new T.MeshBasicMaterial({ color: 0x69e2ff });
  function cylinder(y: number, radius: number, height: number, material: T.Material): void {
    const o = new T.Mesh(new T.CylinderGeometry(radius, radius + 0.51, height, 80), material);
    o.position.y = y;
    o.receiveShadow = true;
    base.add(o);
  }
  cylinder(-1.6, 29, 3.2, steel);
  cylinder(-3.1, 29.3, 0.8, led);
  cylinder(-5, 30.2, 3, dark);
  cylinder(-7.3, 31.2, 1.8, steel);
  cylinder(-10, 31, 4, dark);
  const slats: T.BoxGeometry[] = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    slats.push(new T.BoxGeometry(1.7, 0.12, 0.33).translate(26.5, 0.1, 0).rotateY(a));
    if (i % 8 === 0) halo(base, Math.sin(a) * 30, -3.3, Math.cos(a) * 30, 14, 6, 0x24cdff, 0.7);
  }
  const merged = mergeGeometries(slats);
  if (merged) base.add(new T.Mesh(merged, led));
  for (const i of [25, 28]) {
    const o = new T.Mesh(new T.RingGeometry(i, i + 0.28, 100), i === 28 ? dark : led);
    o.rotation.x = -Math.PI * 0.5;
    o.position.y = 0.12;
    base.add(o);
  }
  const shade = new T.Mesh(
    new T.PlaneGeometry(53, 34),
    new T.MeshBasicMaterial({
      color: 0x010407,
      map: spark,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    }),
  );
  shade.rotation.x = -Math.PI * 0.5;
  shade.position.y = 0.15;
  base.add(shade);
  return (a: InspectionPose): void => {
    shade.position.set(a.x, 0.15, a.z);
    shade.material.opacity = 0.98 - Math.min(0.9, (a.shadowLift ?? -a.y) * 0.044);
    base.visible = a.full;
  };
}
