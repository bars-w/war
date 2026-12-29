import { afterEach, describe, expect, it } from 'vitest';
import { bossDisplayName, difficulties, isBossRobot } from './rounds';
import { waypoint } from '../ai/tactics';
import { resetLocale, setLocale } from '../../../i18n';
import type { Fighter, RoundState } from '../match/model';

afterEach(() => resetLocale());

describe('difficulty and boss display localization', () => {
  it('keeps Russian difficulty labels and boss names by default', () => {
    expect(Array.isArray(difficulties)).toBe(true);
    expect([...difficulties]).toEqual(['Обычная', 'Тяжёлая', 'Кошмар']);
    expect(difficulties[0]).toBe('Обычная');
    expect(difficulties[2]).toBe('Кошмар');
    expect(difficulties.map((label) => label)).toEqual(['Обычная', 'Тяжёлая', 'Кошмар']);
    expect(bossDisplayName('boss')).toBe('Колосс');
    expect(bossDisplayName('warden')).toBe('Страж');
    expect(bossDisplayName('hydra')).toBe('Гидра');
    expect(bossDisplayName('titan')).toBe('Титан');
    expect(bossDisplayName(null)).toBe('Колосс');
  });

  it('switches difficulty labels to English for indexed access, iteration and array methods', () => {
    setLocale('en');
    expect(difficulties.length).toBe(3);
    expect(difficulties[0]).toBe('Normal');
    expect(difficulties[1]).toBe('Hard');
    expect(difficulties[2]).toBe('Nightmare');
    expect([...difficulties]).toEqual(['Normal', 'Hard', 'Nightmare']);
    expect([...difficulties.entries()]).toEqual([
      [0, 'Normal'],
      [1, 'Hard'],
      [2, 'Nightmare'],
    ]);
    expect(difficulties.map((label) => label.toUpperCase())).toEqual(['NORMAL', 'HARD', 'NIGHTMARE']);
    expect(difficulties[3]).toBeUndefined();
  });

  it('localizes boss names in the active locale and supports an explicit locale override', () => {
    setLocale('en');
    expect(bossDisplayName('boss')).toBe('Colossus');
    expect(bossDisplayName('warden')).toBe('Warden');
    expect(bossDisplayName('hydra')).toBe('Hydra');
    expect(bossDisplayName('titan')).toBe('Titan');
    expect(bossDisplayName(undefined)).toBe('Colossus');
    expect(bossDisplayName('warden', 'ru')).toBe('Страж');
    expect(isBossRobot('titan')).toBe(true);
    expect(isBossRobot('heavy')).toBe(false);
  });

  it('passes the active language into tactics waypoint labels', () => {
    const player = (overrides: Partial<Fighter>): Fighter =>
      ({ x: 100, y: 820, dead: 0, robot: undefined, r: 0, ...overrides }) as Fighter;
    const round = { siege: true } as RoundState;
    for (const [robot, ru, en] of [
      ['boss', 'Колосс', 'Colossus'],
      ['warden', 'Страж', 'Warden'],
      ['hydra', 'Гидра', 'Hydra'],
      ['titan', 'Титан', 'Titan'],
    ] as const) {
      const boss = player({ robot });
      expect(waypoint({ p: player({}), P: [boss], round })?.label).toBe(ru);
      setLocale('en');
      expect(waypoint({ p: player({}), P: [boss], round })?.label).toBe(en);
      setLocale('ru');
    }
  });

  it('returns to Russian labels after switching back', () => {
    setLocale('en');
    expect(difficulties[1]).toBe('Hard');
    expect(bossDisplayName('hydra')).toBe('Hydra');
    setLocale('ru');
    expect(difficulties[1]).toBe('Тяжёлая');
    expect(bossDisplayName('hydra')).toBe('Гидра');
  });
});
