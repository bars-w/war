import data from "../../.generated/catalog.json" with { type: "json" };
export const { items, weapons } = data;
export const itemIndex = new Map(items.map((item) => [item.ID, item]));
export const familyNames = [
  "Автомат",
  "Винтовка",
  "Дробовик",
  "Пулемёт",
  "Пистолет",
  "Зарядник",
  "Ракетница",
  "Огнемёт",
  "ПП",
  "Ближний бой",
];
