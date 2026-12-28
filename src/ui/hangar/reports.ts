import { button } from '../components/dom';
import { icon } from '../components/icons';
import { tierOf, objectiveXP } from '../../features/career/experience';
import { getLevel } from '../../features/arena/config';
import { info } from '../../data/data';
import { DOMINATION, rules } from '../../features/battle/modes/domination';
import { roleInfo } from '../../features/roster/classes';
import { required } from '../../features/battle/match/model';
import type { MatchReport } from '../../features/career/career.types';
import type { PlayHandler, TrainingActions } from '../components/ui.types';
import { getLocale, t, type Locale, type MessageKey } from '../../i18n';

export interface ReportsActions extends TrainingActions {
  readonly portrait: readonly string[];
  readonly play: PlayHandler;
}

export interface ReportsView {
  report(r: MatchReport, fresh: boolean): void;
}

const DIFFICULTY_KEYS: readonly MessageKey[] = [
  'common.difficulty.normal',
  'common.difficulty.hard',
  'common.difficulty.nightmare',
];

const GROUP_SEPARATOR = '\u3000 /\u3000';
const BULLET = '\u3000•\u3000';

function numberLocale(locale: Locale): string {
  return locale === 'en' ? 'en-US' : 'ru-RU';
}

function formatNumber(value: number, locale: Locale): string {
  return value.toLocaleString(numberLocale(locale));
}

function outcomeLabel(r: MatchReport, locale: Locale): string {
  if (r.wins) return t('reports.outcome.victory', undefined, locale);
  if (r.draws) return t('reports.outcome.draw', undefined, locale);
  return t('reports.outcome.defeat', undefined, locale);
}

function difficultyLabel(difficulty: number, locale: Locale): string {
  return t(DIFFICULTY_KEYS[difficulty] ?? 'common.difficulty.normal', undefined, locale);
}

function levelSummary(r: MatchReport, locale: Locale): string {
  if (r.level > r.before) {
    const change = r.level - r.before;
    const levelPart = r.meta
      ? t('reports.level.accountUp', { count: change }, locale)
      : t('reports.level.skillPoints', { count: change }, locale);
    return (
      t('reports.level.raised', { level: r.level }, locale) +
      GROUP_SEPARATOR +
      levelPart +
      GROUP_SEPARATOR +
      t('reports.level.bonusIncluded', { bonus: r.bonus }, locale)
    );
  }
  return (
    t('reports.level.current', { level: r.level }, locale) +
    GROUP_SEPARATOR +
    t('reports.level.matchReward', undefined, locale)
  );
}

function bonusParts(r: MatchReport, locale: Locale): string[] {
  const parts: string[] = [];
  if (r.assists) parts.push(t('reports.bonus.assists', { count: r.assists }, locale));
  if (r.friendly) parts.push(t('reports.bonus.friendly', { count: r.friendly }, locale));
  if (r.gameType === 'survival') {
    parts.push(difficultyLabel(r.difficulty, locale));
    parts.push(t('reports.bonus.waves', { waves: r.waves }, locale));
  }
  if (r.returns) parts.push(t('reports.bonus.returns', { count: r.returns }, locale));
  if (r.guardArtifact) {
    parts.push(t('reports.bonus.guard', { seconds: r.guardArtifact / 2 }, locale));
  }
  const objective = objectiveXP(r);
  if (objective) parts.push(t('reports.bonus.objectives', { xp: objective }, locale));
  parts.push(t('reports.bonus.tier', { tier: tierOf(r.before) }, locale));
  if (r.delivered) parts.push(t('reports.bonus.delivered', { count: r.delivered }, locale));
  if (r.carried) parts.push(t('reports.bonus.carried', { seconds: r.carried }, locale));
  return parts;
}

export function reports({ panel, pop, close, play }: ReportsActions): ReportsView {
  function report(r: MatchReport, fresh: boolean): void {
    const locale = getLocale();
    const details: Array<[string, string | number]> = [
      [t('reports.eliminations', undefined, locale), r.kills],
      [t('reports.deaths', undefined, locale), r.deaths],
      [t('reports.damage', undefined, locale), formatNumber(r.damage, locale)],
      [t('reports.assists', undefined, locale), formatNumber(r.support, locale)],
      [t('reports.accuracy', undefined, locale), Math.round((100 * r.hits) / Math.max(1, r.shots)) + '%'],
    ];
    if (r.gameType === DOMINATION) {
      details.push([t('reports.captures', undefined, locale), r.captures]);
    }
    const heroInfo = required(info[r.hero], 'hero info');
    const arenaName = r.levelId ? getLevel(r.levelId).name : t('reports.archivedArena', undefined, locale);
    const bonuses = bonusParts(r, locale);
    pop(
      'report',
      outcomeLabel(r, locale) + '\u3000' + r.score.join(' : '),
      '<p>' +
        heroInfo[0] +
        GROUP_SEPARATOR +
        roleInfo(r.role).name +
        GROUP_SEPARATOR +
        rules[r.gameType].name +
        GROUP_SEPARATOR +
        arenaName +
        '</p><div class="details">' +
        details.map(([k, v]) => '<div><small>' + k + '</small><b>' + v + '</b></div>').join('') +
        '</div><div class="row reward"><b>' +
        t('reports.xpReward', { xp: r.xp }, locale) +
        '</b><em>+' +
        icon('credit') +
        ' ' +
        formatNumber(r.credits, locale) +
        '</em></div><p>' +
        levelSummary(r, locale) +
        (bonuses.length > 0 ? BULLET + bonuses.join(BULLET) : '') +
        '</p>',
    );
    const meta = r.meta;
    if (meta) {
      panel.insertAdjacentHTML(
        'beforeend',
        meta.eligible
          ? '<div class="meta-report"><div><b>+' +
              meta.masteryXP +
              '</b><small>' +
              t('reports.meta.masteryXp', undefined, locale) +
              '</small></div></div>'
          : '<p class="guide">' + t('reports.meta.ineligible', undefined, locale) + '</p>',
      );
    }
    if (fresh) {
      panel.append(
        button('rematch', t('reports.rematch', undefined, locale), () => play(), 'primary'),
        button('back', t('common.toHangar', undefined, locale), close),
      );
    }
  }
  return { report };
}
