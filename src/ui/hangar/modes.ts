import { must as $, button } from '../components/dom';
import { keyFor, timeLabel } from '../../features/battle/modes/trial';
import { url } from '../../resources/images';
import { difficulties } from '../../features/battle/modes/rounds';
import { getLevel, levels } from '../../features/arena/config';
import { info } from '../../data/data';
import { icon } from '../components/icons';
import { DOMINATION, rules, createControl } from '../../features/battle/modes/domination';
import { required } from '../../features/battle/match/model';
import type { LevelConfig } from '../../features/arena/config';
import type { GameMode, MatchState } from '../../features/battle/match/model';
import type { PlayHandler, TrainingActions } from '../components/ui.types';

export interface ModesActions extends TrainingActions {
  readonly play: PlayHandler;
}

const heroName = (h: number): string => required(info[h], 'hero info')[0];
const modeTypes = Object.keys(rules) as GameMode[];

// Draw the briefing from the same platforms and coordinates used in the match.
function briefingMap(level: LevelConfig, dom: boolean): string {
  const sx = (x: number): number => Math.round(x * (611 / level.width) + 5),
    sy = (y: number): number => Math.round(y * 0.22 + 5);
  const plates = level.floors
    .map(
      ([x, y, u, v, d, k]) =>
        `<path fill="${k === 'vent' ? '#ec9c49' : k === 'cargo' ? '#b7bda0' : '#4d6774'}" d="M${sx(x)} ${sy(y)}L${sx(u)} ${sy(v)}v${d * 0.22}L${sx(x)} ${sy(y + d)}Z"/><path stroke="#b6cfda" stroke-width="2" d="M${sx(x)} ${sy(y)}L${sx(u)} ${sy(v)}"/>`,
    )
    .join('');
  const markers = dom
    ? createControl(level)
        .points.map(
          (z) => `<g transform="translate(${sx(z.x)} ${sy(z.y) - 21})">
 <path fill="#ffb74c" stroke="#071823" stroke-width="3" d="M0 -21L21 0 0 21 -21 0Z"/>
 <text text-anchor="middle" y="6" fill="#071823" font-size="18" font-weight="bold">${z.id}</text></g>`,
        )
        .join('')
    : '';
  const pads = level.pads
    .map(
      ([x, y]) =>
        `<path stroke="#59fffc" fill="none" stroke-width="4" d="M${sx(x) - 7} ${sy(y) - 8}l7 -6 7 6m-14 7l7 -6 7 6"/>`,
    )
    .join('');
  const start = sy(required(level.spawns[0], 'spawn point')[1]) - 10;
  return `<svg class="tactics" viewBox="0 0 620 238" role="img" aria-label="${level.name}. Старт слева.">
 ${plates}<path d="M30 ${start - 11}l19 11 -19 11Z" fill="#56efff"/><path d="M590 ${start - 11}l-19 11 19 11Z" fill="#ff5261"/>
 ${markers}${pads}</svg>`;
}
export const formatMode = (type: GameMode): string =>
  (type === 'survival'
    ? 'PvE'
    : rules[type].teams === 3
      ? '2 × 2 × 2'
      : type === 'duel'
        ? '1 × 1'
        : '3 × 3') +
  '\u3000 /\u3000 ' +
  rules[type].seconds / 60 +
  ' мин';
export function bindModes(actions: ModesActions): (state: MatchState) => void {
  const { pop, refresh, close, switchTab, panel, toast, play } = actions;
  $('modePicker').onclick = () => {
    pop(
      'modes',
      'Режим боя',
      '<section id="challenge"><b>Осада\u3000/\u3000Сложность</b></section><div id="modeList"></div>',
    );
    for (const [i, label] of difficulties.entries()) {
      const b = button('stage' + i, label, () => {
        if (i === 0 || i === 1 || i === 2) {
          actions.career.setDifficulty(i);
          actions.syncStorage();
        }
        for (const el of $('challenge').querySelectorAll('button'))
          el.setAttribute('aria-pressed', String(el === b));
      });
      b.setAttribute('aria-pressed', String(actions.career.view.difficulty === i));
      $('challenge').append(b);
    }
    for (const type of modeTypes) {
      const rule = rules[type];
      const pick = button(
        'mode-' + type,
        icon(rule.icon) +
          '<span><b>' +
          rule.name +
          ' <em>' +
          formatMode(type) +
          '</em></b><small>' +
          rule.detail +
          '</small></span>',
        () => {
          actions.career.setGameType(type);
          refresh();
          close();
        },
      );
      pick.setAttribute('aria-pressed', String(type === actions.career.view.gameType));
      $('modeList').append(pick);
    }
  };
  $('rules').onclick = () => chooseMap(false);
  function chooseMap(course: boolean): void {
    const p = actions.career.view;
    const dom = course || p.gameType === DOMINATION;
    pop(
      'rules',
      levels.length > 1 ? 'Выбор карты' : 'Об арене',
      course
        ? `<div id="maps"></div><p><b>Забег • ${heroName(p.hero)}</b><br>Выберите арену. Пройдите точки по порядку, начиная с A.</p><div class="guide">Голубые стрелки отмечают трамплины. Ромбы показывают порядок прохождения.</div>`
        : `<div id="maps"></div><p><b>${rules[p.gameType].name}\u3000 /\u3000 ${formatMode(p.gameType)}</b><br>
    ${rules[p.gameType].detail}</p>
    <div class="guide">Голубые стрелки отмечают трамплины.\u3000 <kbd>Пробел</kbd> Прыжок с трамплина\u3000 <kbd>S</kbd> / <kbd>C</kbd> Пройти под вентиляцией</div>`,
    );
    for (const level of levels) {
      const chosen = p.levelId === level.id;
      const card = button(
        'map-' + level.id,
        `<div class="location"><img alt="" src="${url('maps/map-' + level.id)}">
       <strong>${level.name}<small>${chosen ? '✓ ВЫБРАНА' : level.id === 'ridge' ? 'НОВАЯ' : ''}</small></strong></div>
       <span>${briefingMap(level, dom)}${course ? level.team : dom ? level.route : level.team}</span>`,
        () => {
          actions.career.setLevelId(level.id);
          refresh();
          close();
          if (course) trialInfo();
        },
      );
      card.setAttribute('aria-pressed', String(chosen));
      card.style.setProperty('--accent', level.color);
      $('maps').append(card);
    }
  }
  const beginRun = () => play('trial');
  function trialInfo(): void {
    const p = actions.career.view;
    const level = getLevel(p.levelId);
    const best = p.trials[keyFor(level, p.hero)];
    pop(
      'course',
      'Забег на время',
      `<div class="courseHead"><b>${level.name}</b> • ${heroName(p.hero)}</div>
      ${briefingMap(level, true)}
      <p>Пройдите точки <b>${level.sites.map((_, i) => 'ABCDE'[i]).join(' → ')}</b> по порядку. Время пойдёт с первого шага или прыжка. Для отметки достаточно коснуться зоны.</p>
      <p>${level.team}</p>
      <div class="guide"><kbd>M</kbd> Карта\u3000<kbd>T</kbd> Рестарт\u3000<kbd>Esc</kbd> Пауза</div>
      <p>Соло, без стрельбы и ботов. Рекорд для этого бойца\u3000<b>${timeLabel(best?.at(-1))}</b></p>`,
    );
    panel.append(
      button('startRun', 'На старт', beginRun, 'primary'),
      button('chooseRunMap', levels.length > 1 ? 'Сменить карту' : 'Об арене', () => chooseMap(true)),
    );
  }
  $('trial').onclick = trialInfo;
  function trialReport(state: MatchState): void {
    const run = required(state.trial, 'trial run'),
      result = run.splits.at(-1),
      record = actions.career.recordTrial(state),
      control = required(state.control, 'trial control');
    $('menu').hidden = false;
    switchTab(0);
    pop(
      'course',
      record ? 'Личный рекорд' : 'Маршрут пройден',
      `<div class="courseHead"><b>${state.level.name}</b> • ${heroName(state.p.h)}</div>
     <div class="totalTime">${timeLabel(result)}</div>
     <div class="splitList"><div>Точка</div><div>Время</div><div>Прошлый рекорд</div>${run.splits.map((n, i) => '<b>' + required(control.points[i], 'control point').id + '</b><b>' + timeLabel(n) + '</b><span>' + timeLabel(run.best[i]) + '</span>').join('')}</div><p>Забеги сохраняют личное время отдельно от статистики боёв.</p>`,
    );
    panel.append(
      button('againRun', 'Повторить', beginRun, 'primary'),
      button('startFight', 'В бой', play),
      button('toHangar', 'В ангар', close),
    );
    if (!actions.career.saved) toast('Скачайте профиль, чтобы сохранить рекорд.');
  }
  return trialReport;
}
