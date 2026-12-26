// Local ballistics profiles. The CSV gives the projectile family, not solver coefficients.
export function ballistics(gun) {
  const description = gun.BulletDescription,
    rocket = gun.subclass === "launcher";
  return {
    charge: gun.Action.startsWith("ChargeFriend"),
    gravity:
      description === "LowgrabLauncherEnerBullet"
        ? 90
        : rocket && description.includes("Phys")
          ? 285
          : description.includes("Chem")
            ? 90
            : 0,
    bounce:
      !rocket &&
      /EnerBullet/.test(description) &&
      !description.includes("Charger")
        ? 1
        : 0,
    pierce: /Sniper/.test(description) ? 1 : 0,
    fragment: rocket && /Chem|Demonic/.test(description),
    radius: rocket ? 138 * (gun.radiusBonus ?? 1) : undefined,
    width: description.includes("Sprayer")
      ? 8
      : description.startsWith("BullShotgun")
        ? 3
        : 1,
  };
}
export function scatter(gun) {
  const scale = {
    assaultrifle: 5.28,
    rifle: 0.6,
    shotgun: 22.1,
    machinegun: 7.5,
    handgun: 7.5,
    support: 1.92,
    launcher: 2.52,
    sprayer: 15.5,
    smg: 5.52,
  };
  return (scale[gun.subclass] ?? 1) / gun.Density;
}
