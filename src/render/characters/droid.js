import { joint, kit, halo } from "../engine/finish.js";
// Armoured machines use the same muzzle height and movement envelope as infantry.
export function droid(scene, kind) {
  const root = joint(scene),
    body = joint(root, 0, 34),
    gun = joint(body, 0, 13, 9);
  const heavy = kind === "heavy",
    boss = kind === "boss",
    fast = kind === "scout";
  const steel = 0x75889a,
    dark = 0x1d2534,
    black = 0x0b121a,
    hot = "#ff4b38";
  const tint = {
    scout: 0xc9a03b,
    rifle: 0x8c4c36,
    heavy: 0x585771,
    rocket: 0xb3422e,
    boss: 0xc63625,
  }[kind];
  const k = kit(body),
    d = boss ? 35 : heavy ? 30 : fast ? 20 : 25;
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
  k.shell(
    tint,
    [
      [13, 13, 11],
      [16, d, 18],
      [23, d - 1, 18],
      [27, d - 8, 12],
    ],
    2,
  );
  k.box(5, 20, 0, d - 1, 6, 19, black);
  k.box(9, 20, 0, d - 8, 2.2, 19.5, hot);
  k.pin(-9, 26, 0, 0.68, 11, steel, "y");
  k.ball(-9, 32, 0, 1.7, 1.6, 1.7, hot);
  for (const side of [-1, 1]) {
    k.box(-d * 0.45, 6, side * 7, 8, 24, 10, tint, -0.16);
    for (let i = 0; i < 4; i++)
      k.box(-d * 0.45, 1 + i * 3, side * 12.2, 6, 1.2, 0.7, black, 0.15);
    k.box(9, -3, side * 9, 8, 12, 4, steel, 0.24);
    if (boss || heavy || kind === "rocket") {
      k.box(-6, 13, side * 15, 21, 14, 8, tint, 0.15);
      for (let n = 0; n < 3; n++)
        k.pin(-12 + 6 * n, 13 + n * 0.6, side * 19, 2.4, 2, black);
      k.box(-6, 9, side * 19, 13, 1.4, 1, hot, 0.15);
    }
    if (boss) {
      k.box(-16, 20, side * 10, 8, 23, 6, steel, 0.38);
      k.box(-20, 29, side * 10, 6, 4, 7, hot, 0.38);
    }
  }
  k.finish();
  halo(body, 13, 20, 11, 27, 15, hot, 0.8);
  const arm = kit(gun);
  arm.box(8, 0, 0, 20, 8, 8, steel);
  arm.box(9, 3, 0, 19, 3, 9, tint);
  arm.pin(23, 0, 0, kind === "rocket" ? 5.5 : 3.2, 19, dark, "x");
  for (let i = 0; i < 3; i++)
    arm.pin(18 + 5 * i, 0, 0, kind === "rocket" ? 6.2 : 3.8, 1.8, steel, "x");
  arm.pin(33, 0, 0, 2.5, 1, hot, "x");
  arm.finish();
  const flash = halo(gun, 35, 0, 2, 44, 32, "#ff9b47");
  const legs = [-1, 1].map((s) => {
    const hip = joint(body, -3, -5, 6 * s),
      knee = joint(hip, -4, -14, 0);
    const thigh = kit(hip),
      shin = kit(knee);
    thigh.pin(0, 0, 0, 4.6, 8, steel);
    thigh.box(-2, -7, 0, 7, 16, 6, dark, -0.27);
    thigh.box(-1, -6, 3 * s, 5, 11, 2, tint, -0.27);
    thigh.finish();
    shin.pin(0, 0, 0, 4.4, 9, tint);
    shin.box(3, -7, 0, 6, 15, 6, steel, 0.41);
    shin.box(9, -13, 0, 14, 4, 7, black);
    shin.box(10, -11, 0, 11, 3, 8, tint);
    shin.finish();
    return { s, hip, knee };
  });
  return {
    root,
    pose(a, time) {
      root.visible = !a.dead;
      if (a.dead) return;
      root.position.set(a.x, -a.y, 0);
      root.rotation.y = a.face > 0 ? -0.08 : -Math.PI + 0.08;
      body.position.y =
        34 -
        16 * a.crouch +
        Math.sin(time * 4 + a.i) * 0.7 +
        Math.sin(2 * a.phase) * a.run * 1.6;
      body.scale.y = 1 - 0.18 * a.crouch;
      gun.rotation.z = Math.atan2(-Math.sin(a.ang), Math.abs(Math.cos(a.ang)));
      gun.position.x = -a.recoil;
      flash.visible = a.flash > 0;
      for (const { s, hip, knee } of legs) {
        const stride = Math.sin(a.phase) * a.run * s;
        hip.rotation.z =
          0.55 * stride - a.crouch * 0.44 - (a.ground ? 0 : 0.19);
        knee.rotation.z =
          Math.max(0, -s * Math.cos(a.phase)) * 0.7 * a.run + a.crouch * 0.92;
      }
    },
  };
}
