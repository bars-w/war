// Stable numeric IDs reserved for Sector 07's curated arsenal. No imported weapon
// is unlocked simply because it exists in the underlying reference database.
export const variantIds = Array.from({ length: 10 }, (_, family) =>
  Array.from(
    { length: family === 9 ? 6 : [5, 7].includes(family) ? 1 : 4 },
    (_, i) => 299100 + family * 10 + i,
  ),
);
export const variantKinds = ["standard", "chemical", "energy", "fire"];
export const variantLabels = [
  "Стандарт",
  "Химический",
  "Энергетический",
  "Огненный",
];
export const baseNames = [
  "VLR-7 Такт",
  "ORION-SR Зенит",
  "KSR-4 Раскат",
  "MAR-12 Метроном",
  "PD-9 Шанс",
  "GPM-30 Лавина",
  "RKT-5 Комета",
  "FTL-6 Зарево",
  "OSA-9 Стриж",
  "K-1 Шип",
];
const melee = [
  ["K-1 Шип", "Knife_Melee", 12, 1, 1, 1],
  ["KAGE-9 Разряд", "Sword_Melee", 14, 1.22, 0.82, 1.15],
  ["S-2 Прилив", "Fist_Melee", 13, 0.77, 1.3, 0.85],
  ["T-3 Обвал", "Hammer_Melee", 15, 1.5, 0.67, 1.05],
  ["TS-5 Шокер", "Taser_Melee", 16, 0.89, 1.12, 0.95],
  ["KAGE-X Сабля", "Sword_Melee", 14, 1.1, 0.91, 1.1],
];
export function installVariants(byId, itemIndex, baseIds) {
  variantIds.forEach((ids, family) => {
    const source = byId.get(baseIds[family]);
    ids.forEach((id, i) => {
      const m = family === 9 ? melee[i] : null;
      const damage = m ? m[3] : [1, 0.8, 1.25, 1.05][i];
      const speed = m ? m[4] : [1, 1.25, 0.8, 1][i];
      const tech = m
        ? "physical"
        : [5, 7].includes(family)
          ? source.Technology
          : ["physical", "chemical", "energy", "fire"][i];
      const name = m
        ? m[0]
        : baseNames[family] + ["", " · CH", " · EN", " · FX"][i];
      const gun = {
        ...source,
        TypeId: id,
        Technology: tech,
        Damage: source.Damage * damage,
        FireRate: source.FireRate / speed,
        Range: source.Range * (m ? m[5] : 1),
        BulletDescription: m ? m[1] : source.BulletDescription,
        visualIndex: m ? m[2] : [0, 3, 2, 4, 8, 5, 7, 6, 1][family],
        fixedVariant: true,
        Rarity: m ? (i ? 2 : 0) : [0, 2, 2, 5][i],
        Level: 1,
      };
      byId.set(id, gun);
      itemIndex.set(id, { ID: id, NAME_RU: name, NAME_EN: name });
    });
  });
}
