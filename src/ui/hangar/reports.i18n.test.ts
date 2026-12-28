import { afterEach, describe, expect, it, vi } from 'vitest';
import { reports } from './reports';
import type { MatchReport } from '../../features/career/career.types';
import type { ReportsActions } from './reports';
import { info } from '../../data/data';
import { roleInfo } from '../../features/roster/classes';
import { rules } from '../../features/battle/modes/domination';
import { getLevel } from '../../features/arena/config';
import { resetLocale, setLocale } from '../../i18n';

const CYRILLIC = /[\u0400-\u04FF]/;

class FakeButton {
  id = '';
  className = '';
  innerHTML = '';
  onclick: (() => void) | null = null;
}

function makeReport(overrides: Partial<MatchReport> = {}): MatchReport {
  return {
    id: 1,
    gameType: 'domination',
    levelId: 'ridge',
    hero: 0,
    role: 0,
    difficulty: 0,
    wins: 1,
    draws: 0,
    kills: 12,
    deaths: 3,
    damage: 12345,
    support: 2345,
    hits: 40,
    shots: 80,
    captures: 5,
    score: [300, 120],
    xp: 120,
    credits: 1500,
    before: 2,
    level: 5,
    bonus: 100,
    meta: { eligible: true, masteryXP: 42 },
    assists: 3,
    friendly: 0,
    waves: 0,
    returns: 2,
    guardArtifact: 8,
    delivered: 4,
    carried: 5,
    ...overrides,
  } as unknown as MatchReport;
}

function harness() {
  const appended: FakeButton[] = [];
  const panel = {
    appended,
    html: [] as string[],
    insertAdjacentHTML(_position: string, html: string): void {
      this.html.push(html);
    },
    append(...nodes: FakeButton[]): void {
      appended.push(...nodes);
    },
  };
  const popCalls: Array<{ type: string; title: string; html: string | undefined }> = [];
  const play = vi.fn();
  const close = vi.fn();
  vi.stubGlobal('document', {
    createElement(): FakeButton {
      return new FakeButton();
    },
  });
  const actions = {
    panel,
    pop: (type: string, title: string, html?: string) => {
      popCalls.push({ type, title, html });
    },
    close,
    play,
    portrait: [],
    career: {},
    syncStorage: vi.fn(),
    refresh: vi.fn(),
    switchTab: vi.fn(),
    toast: vi.fn(),
  } as unknown as ReportsActions;
  return { view: reports(actions), panel, popCalls, play, close };
}

function domainNames(report: MatchReport): string[] {
  return [
    info[report.hero]?.[0] ?? '',
    roleInfo(report.role).name,
    rules[report.gameType].name,
    report.levelId ? getLevel(report.levelId).name : '',
  ].filter((value) => value.length > 0);
}

function stripDomain(html: string, names: readonly string[]): string {
  let result = html;
  for (const name of names) result = result.split(name).join('');
  return result;
}

afterEach(() => {
  resetLocale();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('match report localization', () => {
  it('keeps the Russian report wording, labels, markup classes and reward buttons by default', () => {
    const h = harness();
    const report = makeReport();
    h.view.report(report, true);
    expect(h.popCalls).toHaveLength(1);
    const call = h.popCalls[0];
    expect(call?.type).toBe('report');
    expect(call?.title).toBe('Победа\u3000300 : 120');
    const html = call?.html ?? '';
    for (const label of [
      'Устранения',
      'Гибели',
      'Урон',
      'Помощь',
      'Точность',
      'Захваты',
      'Новый уровень 5',
      'Новый уровень аккаунта 3',
      'В награду включено 100 кр.',
      '+120 опыта',
      'Содействие 3',
      'Возвраты 2',
      'Охрана 4 с',
      'За цели +40 опыта до бонусов',
      'Тир 1',
      'Доставлено 4',
      'Владение 5 с',
      '50%',
    ]) {
      expect(html, label).toContain(label);
    }
    expect(html).toContain('class="details"');
    expect(html).toContain('class="row reward"');
    expect(h.panel.html.join('')).toContain('class="meta-report"');
    expect(h.panel.html.join('')).toContain('XP мастерства');
    expect(h.panel.html.join('')).toContain('+42');
    expect(h.panel.appended.map((button) => button.innerHTML)).toEqual(['Ещё бой', 'В ангар']);
    expect(h.panel.appended.map((button) => button.id)).toEqual(['rematch', 'back']);
    expect(h.panel.appended[0]?.className).toBe('primary');
    h.panel.appended[0]?.onclick?.();
    expect(h.play).toHaveBeenCalledTimes(1);

    const defeat = harness();
    defeat.view.report(
      makeReport({
        wins: 0,
        draws: 0,
        meta: { eligible: false, masteryXP: 0, xp: 0, credits: 0, activeSeconds: 0 },
      }),
      false,
    );
    expect(defeat.popCalls[0]?.title.startsWith('Поражение')).toBe(true);
    expect(defeat.panel.html.join('')).toContain(
      'Нет награды: дуэль, недостаточно активного времени или боевого вклада.',
    );
    expect(defeat.panel.appended).toHaveLength(0);
    const draw = harness();
    draw.view.report(makeReport({ wins: 0, draws: 1 }), false);
    expect(draw.popCalls[0]?.title.startsWith('Ничья')).toBe(true);
  });

  it('renders every generated report line in English without Cyrillic (domain names excepted) and formats numbers for en-US', () => {
    setLocale('en');
    const h = harness();
    const report = makeReport();
    h.view.report(report, true);
    const call = h.popCalls[0];
    expect(call?.title).toBe('Victory\u3000300 : 120');
    const raw = call?.html ?? '';
    const html = stripDomain(raw, domainNames(report));
    expect(CYRILLIC.test(html)).toBe(false);
    for (const label of [
      'Eliminations',
      'Deaths',
      'Damage',
      'Assists',
      'Accuracy',
      'Captures',
      'New level 5',
      'New account level 3',
      'Reward includes 100 cr',
      '+120 XP',
      'Assists 3',
      'Returns 2',
      'Guard 4 s',
      'Objectives +40 XP before bonuses',
      'Tier 1',
      'Delivered 4',
      'Controlled 5 s',
      '12,345',
      '2,345',
    ]) {
      expect(html, label).toContain(label);
    }
    expect(html).not.toContain('Устранения');
    expect(h.panel.appended.map((button) => button.innerHTML)).toEqual(['Rematch', 'To hangar']);
    expect(h.panel.html.join('')).toContain('+42');
    expect(h.panel.html.join('')).toContain('Mastery XP');
  });

  it('renders English defeat/draw, survival difficulty, waves and archived arena without Cyrillic', () => {
    setLocale('en-GB');
    const survival = makeReport({
      gameType: 'survival',
      levelId: null,
      difficulty: 2,
      wins: 0,
      draws: 0,
      before: 5,
      level: 5,
      waves: 5,
      meta: { eligible: false, masteryXP: 0, xp: 0, credits: 0, activeSeconds: 0 },
    });
    const h = harness();
    h.view.report(survival, false);
    const html = stripDomain(h.popCalls[0]?.html ?? '', domainNames(survival));
    expect(CYRILLIC.test(html)).toBe(false);
    expect(h.popCalls[0]?.title.startsWith('Defeat')).toBe(true);
    expect(html).toContain('Nightmare');
    expect(html).toContain('Waves 5/5');
    expect(html).toContain('Archived arena');
    expect(html).toContain('Level 5');
    expect(html).toContain('Reward for a completed match');
    expect(html).not.toContain('Captures');
    expect(h.panel.html.join('')).toContain(
      'No reward: duel, not enough active time or combat contribution.',
    );
    expect(h.panel.appended).toHaveLength(0);

    const draw = harness();
    setLocale('ru');
    draw.view.report(makeReport({ wins: 0, draws: 1, gameType: 'survival', difficulty: 1 }), false);
    expect(draw.popCalls[0]?.title.startsWith('Ничья')).toBe(true);
    expect(draw.popCalls[0]?.html).toContain('Тяжёлая');
    expect(draw.popCalls[0]?.html).toContain('Волн 0/5');
  });
});
