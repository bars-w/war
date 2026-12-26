// Three branches per role. Costs and increments are local tuning where no skill rows were supplied.
export const schools = [
  [
    "Гладиатор",
    ["Мощь", "Урон оружия +2,41%", "cross"],
    ["Точность", "Кучность +30,78%", "aim"],
    ["Натиск", "Смена оружия быстрее на 8%", "swap"],
  ],
  [
    "Титан",
    ["Живучесть", "Здоровье +12", "heart"],
    ["Броня", "Щит +10", "shield"],
    ["Защита", "Сопротивление физ. урону +4%", "shield"],
  ],
  [
    "Паладин",
    ["Поддержка", "Восстановление союзников +8%", "medic"],
    ["Генератор", "Задержка щита −0,2 с", "pulse"],
    ["Изоляция", "Сопротивление энергии +4%", "shield"],
  ],
  [
    "Джаггернаут",
    ["Радиус", "Радиус действия взрывов +5%", "blast"],
    ["Корпус", "Прочность установок +10%", "gear"],
    ["Фильтр", "Сопротивление химии +4%", "shield"],
  ],
  [
    "Отступник",
    ["Скорость", "Бег +3%", "speed"],
    ["Быстрая смена", "Перезарядка быстрее на 4%", "reload"],
    ["Нейроблок", "Короче обездвиживание на 10%", "bolt"],
  ],
];
export function classLevel(xp) {
  let level = 1,
    need = 200;
  while (level < 26 && xp >= need) {
    xp -= need;
    level++;
    need += 40;
  }
  return { level, current: level === 26 ? need : xp, need };
}
export function points(p, id) {
  return (
    classLevel(p.classXP[id]).level - p.training[id].reduce((v, n) => v + n, 0)
  );
}
export function learn(p, id, k) {
  const row = p.training[id];
  if (!Number.isInteger(k) || !(row?.[k] < 3) || points(p, id) <= 0)
    return false;
  row[k]++;
  return true;
}
export function trainingStats(p, role) {
  const get = (i, k) =>
    role ? (p.training[p.role][role.schools.indexOf(i) * 3 + k] ?? 0) : 0;
  return {
    power: 1.024113854 ** get(0, 0),
    density: 1.3078062542 ** get(0, 1),
    swap: 1 - 0.08 * get(0, 2),
    health: 12 * get(1, 0),
    armor: 10 * get(1, 1),
    healing: 1 + 0.08 * get(2, 0),
    delay: 0.2 * get(2, 1),
    radius: 1 + 0.05 * get(3, 0),
    stationHP: 1 + 0.1 * get(3, 1),
    speed: 0.03 * get(4, 0),
    reload: 0.04 * get(4, 1),
    resistRoot: 1 - 0.1 * get(4, 2),
    resist: {
      physical: 0.04 * get(1, 2),
      energy: 0.04 * get(2, 2),
      chemical: 0.04 * get(3, 2),
    },
  };
}
