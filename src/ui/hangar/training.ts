import { heroRank } from '../../features/career/meta';
import { button, buttonById, must as $ } from '../components/dom';
import { schools, points as classPoints, classLevel } from '../../features/roster/schools';
import { info } from '../../data/data';
import { spec, perks, mobility, branches } from '../../features/career/career';
import { icon } from '../components/icons';
import { FREE, roleInfo } from '../../features/roster/classes';
import { required } from '../../features/battle/match/model';
import type { TrainingActions } from '../components/ui.types';

export function training({ career, panel, pop, refresh, close, switchTab, toast }: TrainingActions): void {
  function roleSkills(): void {
    const p = career.view;
    const role = roleInfo(p.role);
    const id = p.role;
    const level = classLevel(p.classXP[id] ?? 0);
    pop('classSkills', role.name + ' • Ур. ' + level.level, '<p id="xpLine"></p><div id="schools"></div>');
    $('xpLine').textContent =
      (level.level === 26 ? 'Максимальный уровень' : level.current + ' / ' + level.need + ' опыта класса') +
      '\u3000•\u3000Свободно очков ' +
      classPoints(p, id);
    for (const [row, index] of (role.schools ?? []).entries()) {
      const [branch, ...branchSkills] = required(schools[index], 'school');
      const col = document.createElement('section');
      col.innerHTML = '<h3>' + branch + '</h3>';
      for (const [j, [name, effect, symbol]] of branchSkills.entries()) {
        const k = 3 * row + j;
        const n = p.training[id]?.[k] ?? 0;
        const [title, description] =
          id === 2 && k === 2
            ? ['Контузия', 'Химзащита +4% · Шанс оглушения гранатой до +20%']
            : id === 3 && k === 2
              ? ['Разряд', 'Физзащита +4% · При потере щита +20% к шансу обездвижить врага']
              : id === 3 && k === 5
                ? ['Барьер', 'Химзащита +4% · Купол замедляет врагов ещё на 6%']
                : [name, effect];
        const b = button(
          'classSkill' + k,
          icon(symbol) +
            '<span><b>' +
            title +
            '</b><small>' +
            description +
            '</small></span><em>' +
            n +
            '/3</em>',
          () => {
            if (career.trainClassSkill(id, k)) {
              refresh();
              roleSkills();
            }
          },
        );
        b.classList.toggle('learned', n > 0);
        b.disabled = n === 3 || !classPoints(p, id);
        col.append(b);
      }
      $('schools').append(col);
    }
    const active = spec(p).actions;
    const desc = document.createElement('p');
    desc.className = 'guide';
    desc.textContent =
      'Первый навык каждой школы усиливает Z (форсаж оружия, ур. ' +
      (active[0] ?? 0) +
      '), второй — X (защита и восстановление, ур. ' +
      (active[1] ?? 0) +
      '). Максимум 3 уровня.';
    panel.append(desc);
    panel.append(
      button('refundClass', 'Сбросить очки класса', () => {
        career.refundClassTraining(id);
        refresh();
        roleSkills();
      }),
      button('doneClass', 'Готово', close, 'primary'),
    );
  }
  function skills(): void {
    const p = career.view;
    const h = p.hero;
    const tree = $('train');
    const points = career.available();
    const skills = required(p.skills[h], 'hero skills');
    const heroInfo = required(info[h], 'hero info');
    tree.innerHTML =
      '<div class="row"><h2>Навыки</h2><button class="link" id="backHero">' +
      heroInfo[0] +
      (p.meta ? ' · Ур. ' + heroRank(p).level : '') +
      '\u3000↗</button></div><div class="row intro"><p>Свободных очков\u3000<em>' +
      points +
      '</em>\u3000 /\u3000 По одному за уровень</p><button id="refund">Сбросить бесплатно</button></div>';
    if (p.role !== FREE) {
      const schoolButton = button(
        'schoolButton',
        'Школы • ' + roleInfo(p.role).name + '\u3000+' + classPoints(p, p.role),
        roleSkills,
        'link',
      );
      required(tree.querySelector('.row'), 'skills header').insertBefore(schoolButton, $('backHero'));
    }
    $('backHero').onclick = () => switchTab(0);
    const refund = buttonById('refund');
    refund.onclick = () => {
      career.refundPerks();
      refresh();
    };
    refund.disabled = !skills.some(Boolean);
    for (const [i, label] of branches.entries()) {
      const line = document.createElement('div');
      line.className = 'branch';
      line.innerHTML = '<span>' + label + '</span>';
      for (const id of [i * 2, i * 2 + 1]) {
        const [name, effect, symbol] = required(id === 3 ? mobility[h] : perks[id], 'perk');
        const n = skills[id] ?? 0;
        const previous = skills[id - 1];
        const lock = id % 2 === 1 && previous !== undefined && previous < 2;
        const b = button(
          'perk' + id,
          icon(symbol) +
            '<div><b>' +
            name +
            '</b><small>' +
            (lock ? 'Сначала 2 очка слева' : effect) +
            '</small></div><strong>' +
            n +
            '/3</strong>' +
            (lock ? icon('lock') : '<i>+</i>'),
          () => {
            if (career.trainPerk(id)) {
              refresh();
              toast(name + '\u3000' + (n + 1) + ' / 3');
            }
          },
          'perk' + (n ? ' learned' : ''),
        );
        b.disabled = !points || n === 3 || lock;
        b.title = effect + ' за каждое очко';
        line.append(b);
      }
      tree.append(line);
    }
    tree.insertAdjacentHTML(
      'beforeend',
      '<small>Каждый боец распределяет очки независимо. Бонус указан за одно очко.</small>',
    );
  }
  skills();
}
