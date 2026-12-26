import { classLevel } from "../characters/schools.js";
import { roles } from "../characters/classes.js";
// Earned directly from the durable career record, including imported saves.
const feats = [
  ["Первый выход", "Завершить матч", "matches", 1, "flag"],
  ["Десять побед", "Выиграть 10 матчей", "wins", 10, "medal"],
  [
    "Снайпер",
    "Устранить 20 противников попаданием в голову",
    "headKills",
    20,
    "aim",
  ],
  ["Полевой инженер", "Поставить 25 устройств", "builds", 25, "gear"],
  [
    "Спасатель",
    "Восстановить 2 000 единиц щита союзникам",
    "support",
    2000,
    "medic",
  ],
  ["Опорный пункт", "Занять 15 точек", "captures", 15, "flag"],
  [
    "Сопровождение",
    "Прикрывать носителя артефакта 30 секунд",
    "guardArtifact",
    60,
    "shield",
  ],
  ["Возвращение", "Вернуть 3 похищенных кристалла", "returns", 3, "slots"],
  ["Охотник за машинами", "Отбить 10 волн", "waves", 10, "blast"],
  ["Падение Колосса", "Нанести решающий удар по боссу", "bosses", 1, "cross"],
];
export function awards(p) {
  const all = feats.map(([title, text, k, goal, icon]) => ({
    title,
    text,
    icon,
    goal: k === "guardArtifact" ? goal / 2 : goal,
    unit: k === "guardArtifact" ? " с" : "",
    value: (p.stats[k] || 0) / (k === "guardArtifact" ? 2 : 1),
  }));
  roles.forEach((role, i) => {
    const level = classLevel(p.classXP[i]).level;
    for (const goal of [6, 11, 16, 21, 26])
      all.push({
        title: role.name + " · " + goal,
        text: "Достигнуть уровня " + goal,
        icon: role.icon,
        value: level,
        goal,
        classId: i,
      });
  });
  return all.map((row) => ({ ...row, earned: row.value >= row.goal }));
}
