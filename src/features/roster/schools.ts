import type { RoleWithSchools } from './classes';

export type SkillInfo = readonly [name: string, effect: string, icon: string];
export type SchoolInfo = readonly [name: string, ...skills: SkillInfo[]];
// Three branches per role. Costs and increments are local tuning where no skill rows were supplied.
export const schools: readonly SchoolInfo[] = [
  [
    'Гладиатор',
    ['Мощь', 'Урон оружия +2,41%', 'cross'],
    ['Точность', 'Кучность +30,78%', 'aim'],
    ['Натиск', 'Смена оружия быстрее на 8%', 'swap'],
  ],
  [
    'Титан',
    ['Живучесть', 'Здоровье +12', 'heart'],
    ['Щит', 'Прочность щита +10', 'shield'],
    ['Защита', 'Сопротивление физ. урону +4%', 'shield'],
  ],
  [
    'Паладин',
    ['Поддержка', 'Восстановление союзников +8%', 'medic'],
    ['Генератор', 'Задержка щита −0,2 с', 'pulse'],
    ['Изоляция', 'Сопротивление энергии +4%', 'shield'],
  ],
  [
    'Джаггернаут',
    ['Радиус', 'Радиус действия взрывов +5%', 'blast'],
    ['Корпус', 'Прочность установок +10%', 'gear'],
    ['Фильтр', 'Сопротивление химии +4%', 'shield'],
  ],
  [
    'Отступник',
    ['Скорость', 'Бег +3%', 'speed'],
    ['Быстрая смена', 'Перезарядка быстрее на 4%', 'reload'],
    ['Нейроблок', 'Короче обездвиживание на 10%', 'bolt'],
  ],
];
export interface ClassLevel {
  level: number;
  current: number;
  need: number;
}
export interface TrainingProfile {
  classXP: readonly number[];
  training: number[][];
  role: number;
}
export type TrainingResistances = Record<'physical' | 'energy' | 'chemical', number> &
  Partial<Record<'biological', number>>;
export interface TrainingStats {
  power: number;
  density: number;
  swap: number;
  health: number;
  shield: number;
  healing: number;
  delay: number;
  radius: number;
  stationHP: number;
  speed: number;
  reload: number;
  resistRoot: number;
  resist: TrainingResistances;
}
export function classLevel(xp: number): ClassLevel {
  let level = 1,
    need = 200;
  while (level < 26 && xp >= need) {
    xp -= need;
    level++;
    need += 40;
  }
  return { level, current: level === 26 ? need : xp, need };
}
export function points(p: TrainingProfile, id: number): number {
  const row = p.training[id];
  const spent = row ? row.reduce((v, n) => v + n, 0) : 0;
  return classLevel(p.classXP[id] ?? 0).level - spent;
}
export function learn(p: TrainingProfile, id: number, k: number): boolean {
  const row = p.training[id];
  if (!Number.isInteger(k) || row === undefined) return false;
  const current = row[k];
  if (current === undefined || !(current < 3) || points(p, id) <= 0) return false;
  row[k] = current + 1;
  return true;
}
export function trainingStats(p: TrainingProfile, role: RoleWithSchools | undefined): TrainingStats {
  const get = (i: number, k: number): number => {
    if (!role) return 0;
    const row = p.training[p.role];
    if (!row) return 0;
    return row[role.schools.indexOf(i) * 3 + k] ?? 0;
  };
  return {
    power: 1.024113854 ** get(0, 0),
    density: 1.3078062542 ** get(0, 1),
    swap: 1 - 0.08 * get(0, 2),
    health: 12 * get(1, 0),
    shield: 10 * get(1, 1),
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
