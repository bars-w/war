import type * as T from 'three';
import { landing } from '../motion';
import { linkage, upper, lower } from './stride';
import { defenses } from './rig';
import { joint, kit, halo } from '../../../render/engine/finish';
import type { RobotKind } from '../../battle/match/model';
import type { DroidActor } from './types';

const tints: Readonly<Record<RobotKind, number>> = {
  scout: 0xc9a03b,
  rifle: 0x8c4c36,
  heavy: 0x585771,
  rocket: 0xb3422e,
  jammer: 0x8069df,
  boss: 0xc63625,
  // Verdigris armour with mint emitters: the Warden never reads as a recoloured Colossus.
  warden: 0x1f8f8a,
  // Amethyst carapace with magenta nodes and gold trim for the three-headed Hydra.
  hydra: 0x8c3fb0,
  // Pale titanium with ivory slabs and amber coils for the biped siege Titan.
  titan: 0xa8b0b8,
};

// Armoured machines use the same muzzle height and movement envelope as infantry.
export function droid(scene: T.Object3D, kind: RobotKind) {
  const root = joint(scene),
    body = joint(root, 0, 34),
    gun = joint(body, 0, 13, 9),
    head = joint(body, 0, 15, 0);
  const defend = defenses(root, 1);
  const heavy = kind === 'heavy',
    boss = kind === 'boss',
    warden = kind === 'warden',
    hydra = kind === 'hydra',
    titan = kind === 'titan',
    fast = kind === 'scout',
    jammer = kind === 'jammer';
  const steel = 0x75889a,
    dark = 0x1d2534,
    black = 0x0b121a,
    brass = 0xe6b45c,
    ivory = 0xd8d0bf,
    hot = warden ? '#62f4de' : hydra ? '#ff54c8' : titan ? '#ffc65c' : '#ff4b38';
  const tint = tints[kind];
  // The Hydra's chest cannon sits below its three fanned necks.
  if (hydra) gun.position.y = 7;
  const k = kit(body),
    d = warden ? 38 : titan ? 37 : hydra ? 34 : boss ? 35 : heavy ? 30 : fast ? 20 : 25;
  k.shell(dark, [
    [-12, 14, 12],
    [-5, d - 3, 18],
    [9, d, 20],
    [15, 18, 14],
  ]);
  k.pin(0, 0, 0, 9, 23, steel);
  k.pin(0, 0, 0, 7.6, 24, black);
  k.pin(0, 0, 0, 5.4, 25, tint);
  k.pin(0, 0, 0, 2.7, 26, hot);
  const hydraHeads: { neck: T.Group; skull: T.Group; base: number; phase: number }[] = [];
  const hydraEyes: T.Sprite[] = [];
  if (hydra) {
    // Three serpentine reactor heads on articulated necks replace the single
    // visor. Each head burns a magenta eye pair, and the necks sway in pose().
    const specs = [
      { x: 3, y: 17, z: 7, yaw: 0.44, flip: true, scale: 1.18, phase: 0.4, color: 0x8c3fb0 },
      { x: -2, y: 17, z: -3, yaw: 0.14, flip: false, scale: 1.28, phase: 1.7, color: 0x9d45c4 },
      { x: 1, y: 11, z: -8, yaw: -0.34, flip: false, scale: 1.12, phase: 3.1, color: 0x7b35a3 },
    ] as const;
    for (const spec of specs) {
      const neck = joint(body, spec.x, spec.y, spec.z);
      neck.rotation.y = spec.flip ? Math.PI : 0;
      neck.rotation.z = spec.yaw;
      neck.scale.setScalar(spec.scale);
      const nk = kit(neck);
      nk.pin(2, 0, 0, 4.6, 12, steel, 'x');
      nk.pin(1.5, 0, 0, 6.2, 2.8, dark, 'x');
      nk.pin(4.6, 0, 0, 5.6, 2.4, tint, 'x');
      nk.pin(7.4, 0, 0, 5.0, 2.2, dark, 'x');
      nk.pin(9.8, 0, 0, 4.4, 2.0, steel, 'x');
      nk.box(5.4, 5.2, 0, 9, 2.4, 4.2, brass, 0.06);
      nk.box(5, 6.8, 0, 4.2, 1.4, 1.6, hot, 0.06);
      nk.finish();
      const skull = joint(neck, 13.2, 0, 0);
      const hk = kit(skull);
      hk.shell(
        spec.color,
        [
          [-3.8, 8, 7, 1],
          [-1.4, 13, 11, 0],
          [4.8, 15, 11.5, 1],
          [8.6, 8, 7, 2],
        ],
        0,
      );
      hk.box(8.6, -2.8, 0, 8.5, 4.2, 8, dark, 0.02);
      hk.box(8.2, -5.2, 0, 9, 1.8, 7.2, black, 0.16);
      hk.box(10.6, -1.4, 0, 4, 1.4, 7, hot, 0.02);
      for (const z of [-1, 1]) {
        hk.box(11.2, -4.4, 2.4 * z, 1.6, 3.6, 1.4, steel, 0.5);
        hk.box(7.4, 2.0, 2.6 * z, 3.2, 2.4, 2.6, hot, 0.04);
        hk.box(3.4, -1.4, 5.1 * z, 9, 5, 2, steel, 0.02);
        hk.box(-2, 5.6, 3 * z, 8, 2, 2, brass, -0.62);
      }
      hk.box(4.2, 2.0, 0, 9, 2.6, 9.4, black, 0.04);
      hk.box(3.6, 4.6, 0, 10, 1.8, 10, steel, 0.05);
      hk.box(-3.4, 6.2, 0, 11, 2.4, 4.4, steel, -0.5);
      hk.box(-7.6, 9.4, 0, 4.6, 2.4, 3.0, brass, -0.5);
      hk.finish();
      for (const z of [-1, 1]) hydraEyes.push(halo(skull, 7.4, 2.0, 7.4 * z, 24, 11, 0xff6ad5, 0.55));
      hydraHeads.push({ neck, skull, base: spec.yaw, phase: spec.phase });
    }
  }
  if (!hydra) {
    const visor = kit(head);
    visor.shell(
      tint,
      [
        [-2, 13, 11],
        [1, d, 18],
        [8, d - 1, 18],
        [12, d - 8, 12],
      ],
      2,
    );
    visor.box(5, 5, 0, d - 1, 6, 19, black);
    visor.box(9, 5, 0, d - 8, 2.2, 19.5, hot);
    visor.box(8, 9, 0, d - 4, 2.4, 20, steel);
    visor.pin(-9, 11, 0, 0.68, 11, steel, 'y');
    visor.ball(-9, 17, 0, 1.7, 1.6, 1.7, hot);
    for (const s of [-1, 1]) {
      visor.pin(-5, 5, 10 * s, 4.6, 2, black);
      visor.pin(-5, 5, 11 * s, 3.8, 1.2, steel);
      visor.pin(-5, 5, 12 * s, 2.5, 1.2, dark);
      if (fast) visor.box(-10, 11, 9 * s, 13, 2.4, 2.6, tint, -0.61);
    }
    if (warden) {
      // Tower-helm brow, brass crest and swept sensor fins replace the plain
      // visor silhouette without touching the shared head of the other droids.
      visor.box(3, 10.5, 0, 30, 2.8, 20.5, steel);
      visor.box(-1, 15.2, 0, 20, 3.6, 9, brass);
      for (const s of [-1, 1]) {
        visor.box(-5, 16.2, 7.6 * s, 11, 5.4, 2.4, tint, 0.28 * s);
        visor.box(-9.5, 17.4, 7.6 * s, 2.6, 2.6, 2.6, brass, 0.28 * s);
      }
    }
    if (titan) {
      // Bunker brow, ivory glacis plate and a single amber sensor mast.
      visor.box(3, 10.2, 0, 31, 3.2, 21, ivory);
      visor.box(1, 14.4, 0, 18, 3.2, 14, dark, 0.02);
      visor.box(-6, 16.6, 0, 3.2, 9, 3.2, steel, 0.02);
      visor.ball(-6, 21.8, 0, 2.8, 2.6, 2.8, hot);
      for (const s of [-1, 1]) visor.box(4, 8.4, 9.6 * s, 10, 4.2, 2.2, brass, 0.06 * s);
    }
    visor.finish();
  }
  if (jammer) {
    // Parabolic emitter above the torso and twin shoulder aerials make the
    // suppressor readable before its violet pulse gives away the mechanic.
    k.pin(-13, 27, 0, 12, 3.2, dark, 'z');
    k.pin(-10.5, 27, 0, 9.2, 2.2, tint, 'z');
    k.pin(-8, 27, 0, 4.2, 2.4, 0xcbb9ff, 'z');
    k.pin(-6, 27, 0, 1.7, 2.5, black, 'z');
    for (const s of [-1, 1]) {
      k.box(-12, 26, 12 * s, 2.2, 22, 2.2, steel, 0.3 * s);
      k.box(-11, 37, 15 * s, 2.6, 2.6, 2.6, 0xd6c6ff, 0.3 * s);
      k.box(-11, 8, 14 * s, 14, 5, 3, tint, 0.16 * s);
    }
  }
  for (const side of [-1, 1]) {
    k.box(-d * 0.45, 6, side * 7, 8, 24, 10, tint, -0.16);
    for (let i = 0; i < 4; i++) k.box(-d * 0.45, 1 + i * 3, side * 12.2, 6, 1.2, 0.7, black, 0.15);
    k.box(9, -3, side * 9, 8, 12, 4, steel, 0.24);
    if (boss || heavy || kind === 'rocket') {
      k.box(-6, 13, side * 15, 21, 14, 8, tint, 0.15);
      for (let n = 0; n < 3; n++) k.pin(-12 + 6 * n, 13 + n * 0.6, side * 19, 2.4, 2, black);
      k.box(-6, 9, side * 19, 13, 1.4, 1, hot, 0.15);
    }
    if (boss) {
      k.box(-16, 20, side * 10, 8, 23, 6, steel, 0.38);
      k.box(-20, 29, side * 10, 6, 4, 7, hot, 0.38);
    }
  }
  // Separate silhouettes even through shields and at the widest zoom.
  if (fast) {
    k.shell(tint, [
      [-4, 9, 10, -10],
      [3, 15, 12, -13],
      [17, 2, 4, -26],
    ]);
    k.box(-17, 5, 0, 15, 2, 13, black, -0.73);
  } else if (kind === 'rocket') {
    for (const s of [-1, 1]) {
      k.box(-18, 20, s * 10, 13, 22, 10, black, 0.22);
      for (const j of [0, 1, 2]) {
        const y = 18 + j * 6;
        k.box(-18, y, 13 * s, 19, 5.6, 8, tint, 0.22);
        k.box(-17, y, 17.2 * s, 11, 2, 1, steel, 0.22);
        k.box(-8, y + 2, 13 * s, 2, 4, 8, hot, 0.22);
      }
    }
  } else if (heavy) {
    for (const s of [-1, 1]) {
      k.shell(
        steel,
        [
          [-14, 8, 6, 9],
          [-8, 14, 9, 9],
          [17, 18, 10, 8],
          [23, 11, 7, 5],
        ],
        0,
        18 * s,
      );
      k.box(8, 5, 23 * s, 10, 21, 2, dark, 0.12);
      for (let j = 0; j < 3; j++) k.box(8, 9 - j * 4, 24 * s, 8, 2, 1, 0xe5ac4b, -0.38);
    }
  } else if (jammer) {
    for (const s of [-1, 1]) {
      k.box(-2, 5, 15 * s, 10, 20, 4, black, 0.12 * s);
      for (let j = 0; j < 3; j++) k.box(1, 10 - j * 5, 17.8 * s, 6, 1.6, 1, 0xdbcaff, 0.12 * s);
    }
  } else if (boss) {
    for (const s of [-1, 1]) {
      const rings: readonly (readonly [r: number, z: number, color: T.ColorRepresentation])[] = [
        [15, 19, black],
        [13, 20, steel],
        [11, 21, dark],
        [8, 22, hot],
        [5, 23, '#ffcc6c'],
      ];
      for (const [r, z, c] of rings) k.pin(-5, 9, z * s, r, 2.1, c);
      for (let j = 0; j < 6; j++) {
        const angle = (j * Math.PI) / 3;
        k.box(-5 + Math.cos(angle) * 13, 9 + Math.sin(angle) * 13, 24 * s, 6, 4, 2, tint, angle);
      }
    }
  } else if (warden) {
    // Twin forward-swept tower shields flank the torso and cannon. Their brass
    // caps and tall emissive slits make the Warden readable at the widest zoom.
    for (const s of [-1, 1]) {
      k.shell(
        tint,
        [
          [-22, 14, 5, 11],
          [-15, 22, 7, 15],
          [10, 22, 7, 15],
          [19, 15, 5, 12],
        ],
        0,
        23.5 * s,
      );
      k.box(14, 2, 19.4 * s, 3, 32, 3, steel, 0.02 * s);
      k.box(25.4, 15, 23.5 * s, 3.2, 6.5, 8.6, brass);
      k.box(25.4, -18.5, 23.5 * s, 3.2, 7, 8.6, brass);
      k.box(11.5, 1, 27.2 * s, 3.4, 21, 1.4, hot);
      k.box(6.5, -1, 27 * s, 3.6, 9, 1.2, brass);
      k.box(14, 21.5, 23.5 * s, 12, 4, 5.6, steel, 0.05 * s);
      k.box(13, 23.2, 25 * s, 6, 2.4, 2.4, brass, 0.05 * s);
      k.box(11, -24.5, 23.5 * s, 9, 4.5, 4.4, steel, -0.08 * s);
      k.box(0, 23, 15 * s, 20, 9, 9, dark, 0.22 * s);
      k.box(3, 27, 17 * s, 14, 4, 7, tint, 0.22 * s);
    }
    // Belt skirt, dorsal command cupola and twin plasma exhausts.
    k.box(4, -12, 0, 12, 10, 22, steel);
    k.box(10, -10, 0, 4, 6, 14, tint);
    k.box(12.4, -10, 0, 1.2, 2.4, 8, hot);
    k.pin(-12, 30, 0, 6.4, 6, dark, 'y');
    k.pin(-12, 34, 0, 5, 2, steel, 'y');
    k.pin(-12, 35.6, 0, 1.8, 1.6, hot, 'y');
    for (const s of [-1, 1]) {
      k.box(-20, 20, 8 * s, 9, 16, 5.5, steel, 0.12 * s);
      k.pin(-20, 29.5, 8 * s, 2.6, 6, dark, 'y');
      k.pin(-20, 32.6, 8 * s, 1.7, 2.4, hot, 'y');
    }
    // A heavier outer reactor bezel: the two rings sit behind the shared core
    // discs, widening the glowing eye instead of covering it.
    k.pin(0, 0, 0, 13.2, 21.8, steel);
    k.pin(0, 0, 0, 12.5, 22.6, dark);
  } else if (hydra) {
    // The biped legs are replaced by a stacked, armoured coil: alternating
    // amethyst and dark segments curl back to a glowing tail stinger.
    k.shell(tint, [
      [-14, 31, 35, -3],
      [-8, 33, 36, -1],
      [-3, 27, 29, 0],
    ]);
    k.box(3, -7, 0, 21, 4, 30, brass, 0.12);
    k.box(12, -7, 0, 2, 2.2, 18, hot, 0.12);
    k.shell(dark, [
      [-24, 28, 34, -8],
      [-17, 33, 38, -5],
      [-11, 31, 36, -3],
    ]);
    k.box(-5, -17, 0, 24, 4, 32, brass, 0.2);
    k.box(7, -18, 0, 2, 2, 16, hot, 0.2);
    k.shell(tint, [
      [-31, 18, 22, -13],
      [-26, 25, 30, -10],
      [-21, 23, 28, -7],
    ]);
    k.box(-14, -28, 0, 16, 3.4, 22, brass, 0.28);
    k.shell(dark, [
      [-37, 5, 6, -23],
      [-33, 12, 14, -20],
      [-29, 14, 16, -17],
    ]);
    k.box(-23, -35.5, 0, 5, 2.6, 6, hot, -0.25);
    k.box(-25, -36.5, 0, 3.4, 2, 4, brass, -0.25);
    for (const s of [-1, 1]) {
      // Back rocket pods flank the coil; each shows three launch tubes.
      k.shell(
        steel,
        [
          [-4, 12, 8, -12],
          [0, 17, 10, -14],
          [9, 17, 10, -14],
          [13, 11, 7, -11],
        ],
        0,
        11 * s,
      );
      k.box(-17.5, 5, 14 * s, 7, 10, 6, tint, 0.35);
      for (let j = 0; j < 3; j++) k.pin(-20, 1.5 + j * 3.4, 14 * s + (j - 1) * 1.8, 1.5, 3, black, 'x');
      k.box(-9, 14, 9 * s, 4, 4, 4, hot, -0.4);
    }
  } else if (titan) {
    // Siege-mech fittings: ivory glacis slabs flanking the amber core, twin
    // louvered exhaust towers behind the shoulders and hazard-striped pauldrons.
    for (const s of [-1, 1]) {
      k.box(13, 3, 12 * s, 9, 22, 10.5, ivory, 0.04 * s);
      k.box(18, 10, 12 * s, 3, 2.6, 8, dark, 0.04 * s);
      k.box(18, -4, 12 * s, 3, 2.2, 8, brass, 0.04 * s);
      k.box(-17, 22, 13 * s, 13, 26, 10, dark, 0.08 * s);
      k.box(-17, 36, 13 * s, 15, 3.6, 11.5, ivory, 0.08 * s);
      for (let j = 0; j < 5; j++)
        k.box(-24, 13 + j * 4.4, 13 * s, 2.2, 2.0, 8.4, j % 2 ? hot : brass, 0.08 * s);
      k.box(2, 18, 17 * s, 20, 6, 12, ivory, 0.16 * s);
      k.box(9, 20.8, 17 * s, 11, 2.4, 9, brass, 0.16 * s);
      k.box(13, 18, 17 * s, 3.2, 3.4, 11, dark, 0.16 * s);
    }
  }
  k.finish();
  const core = boss
    ? [-1, 1].map((s) => halo(body, -5, 9, 25 * s, 39, 39, 0xff6821))
    : warden
      ? [-1, 1].map((s) => halo(body, 0, 0, 14.8 * s, 38, 38, 0x62f4de, 0.55))
      : hydra
        ? [halo(body, 0, 0, 15.2, 38, 38, 0xff54c8, 0.52), halo(body, -6, 21, 0, 30, 26, 0xb27cff, 0.4)]
        : titan
          ? [
              halo(body, 0, 0, 14.8, 36, 36, 0xffc65c, 0.5),
              halo(body, -18, 22, 17, 26, 30, 0xffb347, 0.4),
              halo(body, -18, 22, -17, 26, 30, 0xffb347, 0.4),
            ]
          : jammer
            ? [halo(body, -12, 27, 0, 36, 36, 0x9b7cff, 0.5)]
            : [];
  const scan = halo(head, 13, 5, 11, 27, 15, hot, 0.8);
  const arm = kit(gun);
  arm.box(8, 0, 0, 20, 8, 8, steel);
  arm.box(9, 3, 0, 19, 3, 9, tint);
  arm.pin(23, 0, 0, kind === 'rocket' ? 5.5 : 3.2, 19, dark, 'x');
  for (let i = 0; i < 3; i++) arm.pin(18 + 5 * i, 0, 0, kind === 'rocket' ? 6.2 : 3.8, 1.8, steel, 'x');
  arm.pin(33, 0, 0, 2.5, 1, hot, 'x');
  arm.pin(0, 0, 4, 5.6, 3, dark);
  arm.pin(0, 0, 6, 3.9, 1, steel);
  arm.pin(0, 0, 6.6, 1.9, 1, hot);
  for (let i = 0; i < 4; i++) arm.box(6 + 3 * i, 0, 4.1, 1.4, 4, 0.9, black, -0.24);
  if (heavy || boss) {
    arm.pin(24, -6, 0, 2.7, 17, steel, 'x');
    arm.pin(31, -6, 0, 3.2, 5, black, 'x');
    arm.box(11, -5, 0, 14, 5, 8, tint);
  }
  if (warden) {
    // Braced heavy cannon with twin cooling sleeves and a mint-burning muzzle.
    arm.box(14, 0, 0, 30, 9, 11, dark);
    arm.box(16, 3, 0, 24, 4, 9, tint);
    arm.pin(27, 0, 6, 3.6, 20, steel, 'x');
    arm.pin(27, 0, -6, 3.6, 20, steel, 'x');
    arm.box(10, -7, 0, 16, 5, 12, brass);
    arm.pin(37, 0, 0, 4, 8, black, 'x');
    arm.pin(37, 0, 0, 2.2, 9, hot, 'x');
  }
  if (hydra) {
    // Slim chest cannon tucked below the three necks.
    arm.box(18, 0, 0, 18, 6, 9, tint);
    arm.box(11, -4, 0, 12, 3.2, 10, brass, 0.1);
    arm.pin(29, 0, 0, 3.4, 7, black, 'x');
    arm.pin(29, 0, 0, 1.8, 8, hot, 'x');
  }
  if (titan) {
    // Long twin-rail siege cannon: dark receiver, pale rails, alternating
    // steel/brass coils with amber rings and an ivory muzzle brake.
    arm.box(24, 0, 0, 46, 8, 11, dark);
    arm.box(22, 2.6, 0, 40, 2.6, 7, tint);
    arm.box(25, -4.6, 0, 40, 2.6, 9, steel);
    for (let i = 0; i < 5; i++) {
      arm.pin(12 + i * 8, 0, 0, 6.4, 3.4, i % 2 ? brass : steel, 'x');
      arm.pin(16 + i * 8, 0, 0, 5.0, 1.6, hot, 'x');
    }
    arm.box(47, 0, 0, 8, 7, 12, ivory);
    arm.pin(51, 0, 0, 3.4, 7, black, 'x');
    arm.pin(51, 0, 0, 1.8, 8, hot, 'x');
  }
  if (kind === 'rifle') {
    arm.pin(30, 0, 0, 2.1, 13, steel, 'x');
    arm.pin(9, 8, 0, 3.8, 16, dark, 'x');
    arm.pin(17, 8, 0, 3.1, 1, hot, 'x');
    arm.box(12, 4, 0, 6, 5, 6, black);
  }
  arm.finish();
  const flash = halo(
    gun,
    titan ? 57 : warden ? 41 : hydra ? 36 : 35,
    0,
    2,
    titan ? 54 : warden ? 48 : 44,
    32,
    warden ? '#8ffff0' : hydra ? '#ff9be6' : titan ? '#ffe09a' : '#ff9b47',
  );
  const legs = [-1, 1].map((s) => {
    const hip = joint(body, 0, -5, 6 * s),
      knee = joint(hip, 0, -upper),
      ankle = joint(knee, 0, -lower);
    if (hydra) return { s, hip, knee, ankle };
    const thigh = kit(hip),
      shin = kit(knee),
      boot = kit(ankle);
    thigh.pin(0, 0, 0, 4.6, 8, steel);
    thigh.box(0, -7, 0, 7, 16, 6, dark);
    thigh.box(0, -6, 3 * s, 5, 11, 2, tint);
    thigh.pin(-3, -8, 0, 1.28, 12, steel, 'y');
    thigh.finish();
    shin.pin(0, 0, 0, 4.4, 9, tint);
    shin.pin(0, 0, 4.5 * s, 3, 1, black);
    shin.pin(0, 0, 5 * s, 1.6, 1, hot);
    shin.shell(steel, [
      [-15, 5, 5],
      [-8, 7, 6],
      [-3, 8, 7],
    ]);
    shin.box(3, -7, 0, 3, 9, 8, tint, 0.14);
    shin.finish();
    boot.pin(0, 0, 0, 3, 8, dark);
    boot.box(2, -1.7, 0, 15, 2.6, 8, black);
    boot.box(4, 0.3, 0, 11, 2.4, 8, tint, -0.06);
    if (warden) {
      thigh.box(0, -5, 3 * s, 8, 14, 3.2, tint, 0.08 * s);
      thigh.box(2.2, -3, 0, 3, 12, 7, brass, 0.08 * s);
      shin.box(2, 2, 0, 5, 8, 9, steel, 0.05 * s);
      shin.box(4.2, 1, 0, 1.2, 6, 5, hot);
      boot.box(4, 0.8, 0, 13, 3.2, 9.6, steel, -0.06);
    }
    if (titan) {
      thigh.box(0, -6, 4.6 * s, 10, 15, 3.2, ivory, 0.08 * s);
      thigh.box(1.5, -2, 0, 4, 10, 8, brass, 0.06 * s);
      shin.box(2.6, -5, 4.2 * s, 9, 17, 3, ivory, 0.06 * s);
      shin.box(4, -11, 0, 3, 7, 9, steel, 0.06 * s);
      boot.box(3.4, 0.5, 0, 17, 3.2, 10, ivory, -0.06);
      boot.box(6, 1.6, 0, 4, 2.2, 6, hot, -0.06);
    }
    boot.finish();
    return { s, hip, knee, ankle };
  });
  return {
    root,
    pose(a: DroidActor, time: number): void {
      root.visible = !a.dead;
      if (a.dead) return;
      root.position.set(a.x, -a.y, 0);
      root.rotation.y = a.face > 0 ? -0.08 : -Math.PI + 0.08;
      const slope = defend(a, false, false);
      body.position.y =
        33.2 -
        15 * a.crouch -
        5 * landing(a) -
        1.2 * a.run +
        Math.sin(time * 4 + a.i) * 0.48 +
        Math.sin(2 * a.phase) * a.run * 1.35;
      const angle = Math.atan2(-Math.sin(a.ang), Math.abs(Math.cos(a.ang)));
      head.position.x = fast ? 5 + a.run * 2 : 0;
      head.rotation.z = angle * 0.38 + 0.035 * Math.sin(time * 3 + a.i);
      head.position.y = (fast ? 10 : 15) - 2 * a.crouch - a.recoil * 0.19;
      for (const glow of core) {
        const heat = Math.min(1, a.recoil / 5 + 0.1 * (1 + Math.sin(time * 5)));
        glow.scale.setScalar((warden ? 25 : 28) + heat * (warden ? 21 : 17));
        const aegis = warden && (a.sphere ?? 0) > 0 ? 0.16 : 0;
        glow.material.opacity = Math.min(1, 0.36 + 0.52 * heat + aegis);
      }
      if (hydra) scan.visible = false;
      else {
        scan.material.opacity = 0.36 + Math.min(0.62, a.flash * 12 + a.recoil * 0.05);
        scan.position.x = 9 + 4 * Math.sin(time * 4 + a.i);
      }
      gun.rotation.z = angle;
      gun.position.x = -a.recoil * Math.cos(angle);
      gun.position.y = (hydra ? 7 : 13) - a.recoil * Math.sin(angle);
      if (warden) flash.scale.set(26 + Math.abs(Math.sin(time * 9)) * 12, 34, 1);
      if (titan) flash.scale.set(28 + Math.abs(Math.sin(time * 11)) * 14, 36, 1);
      if (hydra) {
        for (const { neck, skull, base, phase } of hydraHeads) {
          neck.rotation.z = base + Math.sin(time * 2.2 + phase) * 0.075 + angle * 0.14 - a.recoil * 0.007;
          skull.rotation.z = Math.sin(time * 2.9 + phase * 1.3) * 0.07 + (a.flash > 0 ? 0.07 : 0);
          skull.position.y = Math.sin(time * 3.4 + phase) * 0.7;
        }
        for (const [index, eye] of hydraEyes.entries())
          eye.material.opacity = 0.44 + 0.16 * Math.sin(time * 4.6 + index * 1.1) + (a.flash > 0 ? 0.32 : 0);
      }
      flash.visible = a.flash > 0;
      for (const { s, hip, knee, ankle } of legs) {
        const jointPose = linkage(a, s, body.position.y - 5, slope);
        hip.rotation.z = jointPose.hip;
        knee.rotation.z = jointPose.knee;
        ankle.rotation.z = jointPose.foot;
      }
    },
  };
}
