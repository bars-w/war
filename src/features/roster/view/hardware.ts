import * as T from 'three';
import { joint, kit, halo } from '../../../render/engine/finish';
import { landing } from '../motion';
import type { ArsenalWeapon } from '../../arsenal/arsenal';
import type { CatalogEntry } from '../../catalog/catalog.types';
import type { RigNodes, StudioActor } from './types';

// The fittings are also visible in the hangar, before the match textures load.
const enamel = new T.MeshStandardMaterial({
  vertexColors: true,
  metalness: 0.32,
  roughness: 0.43,
});
type SuitTone = readonly [paint: number, rim: number, signal: string];
const suit: readonly SuitTone[] = [
  [0x552995, 0xe5bd73, '#ce8fff'],
  [0xe3eeff, 0x4562b7, '#54deff'],
  [0xd52459, 0xffdbe1, '#ff5977'],
  [0xf89f17, 0xe1e7fa, '#61ffea'],
];
const graphite = 0x1c2033,
  liner = 0x0d1523,
  alloy = 0x909db7;

// Build a knee hinge and a tapered impact guard over the shin, in centimetres.
// Local X points towards the toe, local Z out of the right side of the rig.
export function guards(nodes: RigNodes, h: number, team: number, preview: boolean) {
  const palette = suit[h];
  if (!palette) throw new Error('Unknown suit: ' + h);
  const [paint, rim, signal] = palette;
  const light = team === 1 ? '#ff543b' : team === 2 ? '#65ff99' : signal;
  const heavy = h === 3;
  const legs = ([-1, 1] as const).map((side) => {
    const mount = joint(nodes[side > 0 ? 'ShinR' : 'ShinL']);
    mount.rotation.y = -Math.PI / 2;
    mount.scale.setScalar(heavy ? 0.0116 : 0.01);
    const plate = kit(mount, preview, enamel);
    plate.shell(graphite, [
      [-23, 3.8, 7, 4.1],
      [-12, 6, 12, 4.8],
      [-4, 7, 13, 5.1],
      [1, 6, 10, 5.7],
      [4, 4, 7, 5.1],
    ]);
    plate.shell(paint, [
      [-18, 1, 6, 6.6],
      [-8, 2.1, 10, 7.8],
      [-3, 2.7, 12, 8.2],
      [1, 2.2, 10, 8],
      [3.8, 1, 6, 7],
    ]);
    plate.pin(1, -1, 6 * side, 4.6, 3.7, liner);
    plate.pin(1, -1, 8 * side, 3.6, 0.7, rim);
    plate.pin(1, -1, 8.5 * side, 2.9, 0.45, graphite);
    plate.pin(1, -1, 8.8 * side, 1.55, 0.4, light);
    plate.box(-0.5, -11, 0.45 * side, 13, 3.2, 13.4, graphite);
    plate.box(0.5, -11, 7 * side, 6, 3, 1, rim);
    if (preview) {
      plate.box(9.43, -3.1, 0, 0.8, 3.8, 5.9, liner, -0.09);
      plate.box(9.88, -3.1, 0, 0.35, 0.85, 4, light, -0.09);
      plate.box(8.61, -10, 0, 0.66, 1.15, 8.2, rim, -0.18);
      plate.box(8.3, -11.8, 0, 0.65, 0.59, 7.3, graphite, -0.18);
      plate.box(-0.2, -11, 7.7 * side, 2, 1.3, 0.5, liner);
      for (const x of [-1, 3]) plate.bolt(x, -2, 8.8 * side, 0.43);
    }
    if (heavy) {
      plate.shell(alloy, [
        [-25, 3, 6, -6],
        [-21, 7, 10, -7],
        [-8, 6, 9, -7],
        [-5, 4, 6, -6],
      ]);
      plate.pin(-7, -24, 0, 3.2, 3, graphite, 'y');
      plate.pin(-7, -25.8, 0, 2.6, 0.9, light, 'y');
      for (let i = 0; i < 3; i++) plate.box(-7, -10 - i * 3, side * 5, 4.8, 1, 0.6, liner);
    } else if (h === 2) {
      plate.shell(
        paint,
        [
          [-15, 5, 1.6, -1],
          [-11, 11, 2, -3],
          [-4, 2, 1, -11],
        ],
        0,
        side * 6.8,
      );
    } else if (h === 1) {
      for (let i = 0; i < 3; i++) plate.box(4, -6 - i * 2.7, 6 * side, 5, 0.9, 1, alloy, 0.32);
    } else {
      plate.box(5, -9, 6.4 * side, 1.9, 10, 1, rim, -0.16);
    }
    plate.finish();
    const glow = halo(mount, heavy ? -7 : 1, heavy ? -26 : -1, heavy ? 0 : 9 * side, 24, 24, light);
    return glow;
  });
  const rays: { spark: T.Sprite; length: number; delay: number }[] = [];
  if (h === 0) {
    // A pulse travels along the eight blades as their hinges open.
    const blades = ['Blade0', 'Blade1', 'Blade2', 'Blade3'] as const;
    const lengths = [0.82, 0.87, 0.76, 0.61] as const;
    for (const side of ['L', 'R'] as const) {
      for (const [i, bladeBase] of blades.entries()) {
        const blade = nodes[`${bladeBase}${side}`];
        const length = lengths[i] ?? 0;
        const spark = halo(blade, 0, -0.041, 0.016, 0.26, 0.26, light);
        rays.push({
          spark,
          length: side === 'L' ? length : -length,
          delay: i * 0.071,
        });
      }
    }
  }
  return (a: StudioActor, time: number): void => {
    for (const { spark, length, delay } of rays) {
      spark.visible = !!a.jet && !a.dead;
      if (!spark.visible) continue;
      const progress = (time * 1.58 + 1 - delay) % 1;
      spark.position.x = length * (0.19 + 0.78 * progress);
      spark.position.y = 0.002 - 0.079 * progress;
      spark.material.opacity = Math.sin(progress * Math.PI);
    }
    const active =
      h === 0 ? a.jet : h === 1 ? (a.flip ?? 0) > 0 || a.wall : h === 2 ? (a.dash ?? 0) > 0 : a.jet;
    const power = active ? 0.86 + 0.12 * Math.sin(time * 38) : landing(a) * 0.69;
    for (const glow of legs) {
      glow.visible = power > 0.02 && !a.dead;
      glow.material.opacity = power;
      glow.scale.y = heavy && active ? 56 : 24;
    }
  };
}

// A short bloom surrounding a faceted core. Both follow the actual muzzle,
// including its kick and the angle of the gun on the inspection turntable.
export function muzzle(marker: T.Object3D, item: CatalogEntry) {
  const flash = joint(marker);
  const energy = item.i === 11,
    size = item.type === 1 ? 0.68 : item.i === 2 ? 1.26 : 1;
  const flare = halo(flash, 0.14, 0, 0, 1.34, 0.88, energy ? 0x8080ff : 0xff7726);
  // Work in centimetres so that each spike can share one emissive mesh.
  const shape = joint(flash);
  shape.scale.setScalar(0.01);
  const core = kit(shape, false);
  core.shell(
    energy ? '#edffff' : '#fff7b4',
    [
      [0, 3, 3],
      [6, 9, 7],
      [14, 4, 3],
      [38, 0, 0],
    ],
    0,
    0,
    -Math.PI / 2,
  );
  for (const s of [-1, 1]) {
    core.shell(
      energy ? '#8aefff' : '#ffba3f',
      [
        [0, 1, 1],
        [7, 4, 3],
        [19, 0, 0],
      ],
      0,
      0,
      -Math.PI / 2 + s * 0.58,
    );
  }
  core.finish();
  return (a: StudioActor): void => {
    const intensity = a.flash / 0.06;
    flash.visible = intensity > 0 && !a.dead;
    if (!flash.visible) return;
    flash.scale.setScalar(size * Math.sqrt(intensity));
    shape.rotation.x = 1.6 * intensity;
    flare.material.opacity = intensity;
  };
}

// Distinct brake, shroud and cooling-jacket profiles. Build back from the
// existing muzzle socket so attachments never move the bore, grip or flash.
export function barrelKit(marker: T.Object3D, item: CatalogEntry, spec: ArsenalWeapon): void {
  if (![0, 1, 2, 3, 4, 8].includes(item.i)) return;
  const collar = joint(marker);
  collar.scale.setScalar(item.type === 1 ? 0.0065 : 0.01);
  const k = kit(collar, false, enamel);
  const style = spec.TypeId % 3;
  const paint = spec.Technology === 'physical' ? 0xb39465 : 0x7bb6cd;
  if (style === 0) {
    k.pin(-4, 0, 0, 2.35, 8, graphite, 'x');
    for (const x of [-7, -4, -1]) k.pin(x, 0, 0, 2.7, 1.1, alloy, 'x');
  } else if (style === 1) {
    k.pin(-6, 0, 0, 3.15, 12, liner, 'x');
    k.pin(-10, 0, 0, 3.32, 1.6, paint, 'x');
    for (const s of [-1, 1]) k.box(-5, 0, 3 * s, 7, 1.85, 0.8, alloy);
  } else {
    k.box(-5, 0, 0, 10, 6, 5.4, graphite);
    for (const x of [-8, -5, -2]) k.box(x, 0, 0, 1.6, 6.6, 5.9, paint, 0.16);
  }
  k.finish();
}
