import { fmt, cost, outcome, button } from '../components/dom';
import { difficulties } from '../../features/battle/modes/rounds';
import { tierOf, objectiveXP } from '../../features/career/experience';
import { getLevel } from '../../features/arena/config';
import { info } from '../../data/data';
import { DOMINATION, rules } from '../../features/battle/modes/domination';
import { roleInfo } from '../../features/roster/classes';
import { required } from '../../features/battle/match/model';
import type { MatchReport } from '../../features/career/career.types';
import type { PlayHandler, TrainingActions } from '../components/ui.types';

export interface ReportsActions extends TrainingActions {
  readonly portrait: readonly string[];
  readonly play: PlayHandler;
}

export interface ReportsView {
  report(r: MatchReport, fresh: boolean): void;
}

export function reports({ panel, pop, close, play }: ReportsActions): ReportsView {
  function report(r: MatchReport, fresh: boolean): void {
    const details: Array<[string, string | number]> = [
      ['Устранения', r.kills],
      ['Гибели', r.deaths],
      ['Урон', fmt(r.damage)],
      ['Помощь', fmt(r.support)],
      ['Точность', Math.round((100 * r.hits) / Math.max(1, r.shots)) + '%'],
    ];
    if (r.gameType === DOMINATION) details.push(['Захваты', r.captures]);
    const heroInfo = required(info[r.hero], 'hero info');
    pop(
      'report',
      outcome(r) + '\u3000' + r.score.join(' : '),
      '<p>' +
        heroInfo[0] +
        '\u3000 /\u3000 ' +
        roleInfo(r.role).name +
        '\u3000 /\u3000 ' +
        rules[r.gameType].name +
        '\u3000 /\u3000 ' +
        (r.levelId ? getLevel(r.levelId).name : 'Архивная арена') +
        '</p><div class="details">' +
        details.map(([k, v]) => '<div><small>' + k + '</small><b>' + v + '</b></div>').join('') +
        '</div><div class="row reward"><b>+' +
        r.xp +
        ' опыта</b><em>+' +
        cost(r.credits) +
        '</em></div><p>' +
        (r.level > r.before
          ? 'Новый уровень ' +
            r.level +
            (r.meta ? '\u3000 /\u3000 Новый уровень аккаунта ' : '\u3000 /\u3000 Очки навыков +') +
            (r.level - r.before) +
            '\u3000 /\u3000 В награду включено ' +
            r.bonus +
            ' кр.'
          : 'Уровень ' + r.level + '\u3000 /\u3000 Награда за завершённый матч') +
        (r.assists ? '\u3000•\u3000Содействие ' + r.assists : '') +
        (r.friendly ? '\u3000•\u3000Урон своим ' + r.friendly : '') +
        (r.gameType === 'survival'
          ? '\u3000•\u3000' + difficulties[r.difficulty] + '\u3000•\u3000Волн ' + r.waves + '/5'
          : '') +
        (r.returns ? '\u3000•\u3000Возвраты ' + r.returns : '') +
        (r.guardArtifact ? '\u3000•\u3000Охрана ' + r.guardArtifact / 2 + ' с' : '') +
        (objectiveXP(r) ? '\u3000•\u3000За цели +' + objectiveXP(r) + ' опыта до бонусов' : '') +
        '\u3000•\u3000Тир ' +
        tierOf(r.before) +
        (r.delivered ? '\u3000•\u3000Доставлено ' + r.delivered : '') +
        (r.carried ? '\u3000•\u3000Владение ' + r.carried + ' с' : '') +
        '</p>',
    );
    const meta = r.meta;
    if (meta) {
      panel.insertAdjacentHTML(
        'beforeend',
        meta.eligible
          ? '<div class="meta-report"><div><b>+' +
              meta.masteryXP +
              '</b><small>XP мастерства</small></div></div>'
          : '<p class="guide">Нет награды: дуэль, недостаточно активного времени или боевого вклада.</p>',
      );
    }
    if (fresh) {
      panel.append(
        button('rematch', 'Ещё бой', () => play(), 'primary'),
        button('back', 'В ангар', close),
      );
    }
  }
  return { report };
}
