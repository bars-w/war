import { classLevel } from '../roster/schools';
import { roles } from '../roster/classes';
import type { Award, ClassAward, FeatAward, FeatDefinition, PlayerProfileV4 } from './career.types';

// Earned directly from the durable career record, including imported saves.
const feats: readonly FeatDefinition[] = [
  ['Первый выход', 'Завершить матч', 'matches', 1, 'flag'],
  ['Десять побед', 'Выиграть 10 матчей', 'wins', 10, 'medal'],
  ['Снайпер', 'Устранить 20 противников попаданием в голову', 'headKills', 20, 'aim'],
  ['Полевой инженер', 'Поставить 25 устройств', 'builds', 25, 'gear'],
  ['Спасатель', 'Восстановить 2 000 единиц щита союзникам', 'support', 2000, 'medic'],
  ['Опорный пункт', 'Занять 15 точек', 'captures', 15, 'flag'],
  ['Сопровождение', 'Прикрывать носителя артефакта 30 секунд', 'guardArtifact', 60, 'shield'],
  ['Возвращение', 'Вернуть 3 похищенных кристалла', 'returns', 3, 'slots'],
  ['Охотник за машинами', 'Отбить 10 волн', 'waves', 10, 'blast'],
  ['Падение Колосса', 'Нанести решающий удар по боссу', 'bosses', 1, 'cross'],
];

type PendingAward = Omit<FeatAward, 'earned'> | Omit<ClassAward, 'earned'>;

export function awards(p: Pick<PlayerProfileV4, 'stats' | 'classXP'>): Award[] {
  const all: PendingAward[] = feats.map(([title, text, k, goal, icon]) => ({
    title,
    text,
    icon,
    goal: k === 'guardArtifact' ? goal / 2 : goal,
    unit: k === 'guardArtifact' ? ' с' : '',
    value: (p.stats[k] || 0) / (k === 'guardArtifact' ? 2 : 1),
  }));
  roles.forEach((role, i) => {
    const level = classLevel(p.classXP[i] ?? 0).level;
    for (const goal of [6, 11, 16, 21, 26])
      all.push({
        title: role.name + ' · ' + goal,
        text: 'Достигнуть уровня ' + goal,
        icon: role.icon,
        value: level,
        goal,
        classId: i,
      });
  });
  return all.map((row): Award => ({ ...row, earned: row.value >= row.goal }));
}
