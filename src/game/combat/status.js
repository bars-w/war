// Only technologies represented by supplied weapons and poison damage are used.
const table = {
  physical: ["physical", "bleeding", 5],
  medium: ["physical", "bleeding", 5],
  energy: ["energy", "burn", 7.5],
  chemical: ["chemical", "burn", 2.5],
  plasma: ["energy", "burn", 5],
  ion: ["energy", "burn", 5],
  fire: ["energy", "burn", 5],
  lightenergy: ["energy", "burn", 5],
  electro: ["energy", "burn", 5],
  angel: ["physical", "bleeding", 5],
  demon: ["physical", "bleeding", 5],
  cleartech: ["physical", "bleeding", 5],
  biological: ["biological", null, 0],
};
export const element = (t) => table[t]?.[0] ?? "physical";
export const labels = {
  defense: "Броня",
  might: "Мощь",
  precision: "Фокус",
  swiftness: "Разгон",
  regen: "Реген.",
  weakness: "Слабость",
  vulnerability: "Уязвимость",
  slow: "Замедл.",
  bleeding: "Кровь",
  burn: "Ожог",
};
export const freshEffects = () =>
  Object.fromEntries(Object.keys(labels).map((k) => [k, []]));
export const stacks = (a, k) => a.effects?.[k]?.length ?? 0;
export function stack(a, k, duration, by = a) {
  const list = a.effects[k];
  if (list.length >= 20) list.shift();
  list.push({ by, time: duration, next: 1 });
}
export function afflict(a, b, tech) {
  const [, kind, time] = table[tech] ?? table.physical;
  if (kind) stack(a, kind, time, b);
  if (tech === "electro") {
    a.float = 0.75;
    a.v = Math.min(-94, a.v);
  }
}
export function onHit(a, b, impact) {
  if (
    impact.fixedVariant ||
    !impact.tech ||
    impact.dot ||
    impact.poison ||
    impact.device
  )
    return;
  // Local trigger: accumulate actual shot strength so pellets don't apply eight full stacks.
  a.exposure +=
    Math.min(1, Math.abs(impact.n ?? 20) / 65) * (1 + (b.bonus?.proc ?? 0));
  if (a.exposure >= 1 - 1e-8 || impact.tech === "electro") {
    a.exposure = Math.max(0, a.exposure - 1);
    afflict(a, b, impact.tech);
    if (impact.tech === "chemical") stack(a, "weakness", 3, b);
    if (impact.tech === "plasma" || impact.tech === "ion")
      stack(a, "vulnerability", 3, b);
    if (impact.tech === "electro") a.jam = 2.316104;
  }
}
// Local tuning for the destroyer's optional perk. Roll once per enemy.
export function grenadeStun(level, distance, roll) {
  if (!(level > 0) || distance >= 1 || distance < 0) return 0;
  const chance = Math.min(3, level) * 0.2 * (1 - distance);
  return roll < chance ? 1 : 0;
}
export function activate(a, index) {
  const level = a.bonus?.actions?.[index] ?? 0;
  if (!level || a.activeCD[index] > 0 || a.jam > 0) return false;
  const kinds = index
    ? ["defense", "regen"]
    : ["might", "precision", "swiftness"];
  for (let n = 0; n < level; n++)
    for (const kind of kinds) stack(a, kind, index ? 7 : 5);
  a.activeCD[index] = index ? 28 : 20;
  return true;
}
export function tickEffects(a, dt, damage, fx) {
  for (const kind in a.effects) {
    const list = a.effects[kind];
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i];
      s.time -= dt;
      s.next -= dt;
      if (s.next < 1e-8 && !a.dead) {
        s.next += 1;
        if (kind === "regen") a.hp = Math.min(a.max, a.hp + 2.731 * 1.0447);
        if (kind === "bleeding" || kind === "burn") {
          damage(a, s.by, 2.731 * 1.0447, false, {
            dot: true,
            tech: kind === "burn" ? "fire" : "physical",
            x: a.x,
            y: a.y - 34,
          });
          fx(a.x, a.y - 35, kind === "burn" ? "#ff8b38" : "#e73b58", 3, 58);
        }
      }
      if (s.time <= 1e-8) list.splice(i, 1);
    }
  }
}
