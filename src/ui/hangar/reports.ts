import { must as $, fmt, cost, meter, outcome, button } from '../components/dom';
import { difficulties } from '../../features/battle/modes/rounds';
import { tierOf, objectiveXP } from '../../features/career/experience';
import { getLevel } from '../../features/arena/config';
import { info } from '../../data/data';
import { contracts, contractProgress } from '../../features/career/career';
import { icon } from '../components/icons';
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
  jobs(): void;
  report(r: MatchReport, fresh: boolean): void;
}

export function reports({
  career,
  panel,
  pop,
  refresh,
  close,
  switchTab,
  toast,
  portrait,
  play,
}: ReportsActions): ReportsView {
  function jobs(): void {
    const p = career.view;
    const s = p.stats;
    const summary: readonly (readonly [string, string | number])[] = [
      ['Бои', s.matches],
      ['Победы', s.wins],
      ['Устр.', s.kills],
      ['Помощь', fmt(s.support)],
      ['Точность', Math.round((s.hits * 100) / Math.max(1, s.shots)) + '%'],
    ];
    $('jobs').innerHTML =
      '<div><h2>Контракты</h2><p>Заберите награду за выполненное задание. Повторяемые контракты обновятся.</p><div id="missions"></div></div><div id="service"><h3>Личное дело</h3><div class="details">' +
      summary.map(([key, v]) => '<div><small>' + key + '</small><b>' + v + '</b></div>').join('') +
      '</div><h3>Последние бои</h3><div id="records"></div></div>';
    const progress = contracts.map((_, i) => contractProgress(p, i));
    const closest = progress
      .filter((q) => !q.done && !q.ready && q.current > 0)
      .sort((a, b) => b.current / b.target - a.current / a.target)[0];
    contracts.forEach(([name, desc, , , , again, symbol], i) => {
      const itemProgress = required(progress[i], 'contract progress');
      const { current, target, reward, done, ready } = itemProgress;
      const line = document.createElement('div');
      line.className =
        'mission' + (ready ? ' ready' : done ? ' completed' : itemProgress === closest ? ' nearest' : '');
      line.innerHTML =
        icon(symbol) +
        '<div><b>' +
        name +
        (again ? '\u3000' + icon('reload') : '') +
        '</b><small>' +
        desc +
        '</small></div><div class="progress">' +
        fmt(current) +
        ' / ' +
        fmt(target) +
        meter(current, target) +
        '</div>';
      const take = button(
        'take' + i,
        done ? icon('check') + ' Получено' : (ready ? 'Забрать ' : '') + cost(reward),
        () => {
          if (career.claimContract(i)) {
            refresh();
            toast('Награда\u3000+' + reward + ' кр.');
          }
        },
        ready ? 'ready' : '',
      );
      take.disabled = !ready;
      line.append(take);
      $('missions').append(line);
    });
    if (!p.history.length)
      $('records').innerHTML = '<p>После первого матча здесь появятся его результат и награды.</p>';
    for (const [i, r] of p.history.entries()) {
      $('records').append(
        button(
          'report' + i,
          '<img src="' +
            (portrait[r.hero] ?? '') +
            '" alt="">' +
            icon(rules[r.gameType].icon) +
            '<b>' +
            outcome(r) +
            '</b><strong>' +
            r.score.join(' : ') +
            '</strong><em>+' +
            r.credits +
            ' кр.</em>\u3000›',
          () => report(r, false),
          r.wins ? 'won' : '',
        ),
      );
    }
  }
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
              meta.seasonXP +
              '</b><small>XP сезона</small></div><div><b>+' +
              fmt(meta.activeSeconds / 60) +
              '</b><small>Активных минут добычи</small></div><div><b>+' +
              meta.masteryXP +
              '</b><small>XP мастерства</small></div></div>'
          : '<p class="guide">Нет награды: дуэль, недостаточно активного времени или боевого вклада.</p>',
      );
    }
    if (fresh) {
      panel.append(
        button('rematch', 'Ещё бой', () => play(), 'primary'),
        button('contracts', 'Контракты', () => {
          close();
          switchTab(3);
        }),
        button('back', 'В ангар', close),
      );
    }
  }
  return { jobs, report };
}
