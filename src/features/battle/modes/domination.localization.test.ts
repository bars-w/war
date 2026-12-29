import { afterEach, describe, expect, it } from 'vitest';
import {
  ARTIFACT,
  CRYSTAL,
  CRYSTAL3,
  DOMINATION,
  DUEL,
  ELIM,
  SIEGE,
  TEAM,
  TEAM3,
  orderNames,
  rules,
} from './domination';
import { resetLocale, setLocale } from '../../../i18n';

afterEach(() => resetLocale());

const MODES = [SIEGE, ELIM, TEAM3, CRYSTAL3, TEAM, DOMINATION, CRYSTAL, ARTIFACT, DUEL] as const;
const CYRILLIC = /[А-Яа-яЁё]/;
const RU_NAMES = [
  'Осада',
  'Истребление',
  'Три отряда',
  'Три базы',
  'Противостояние',
  'Захват',
  'Сбор ресурсов',
  'Артефакт',
  'Дуэль',
];
const EN_NAMES = [
  'Siege',
  'Annihilation',
  'Three squads',
  'Three bases',
  'Skirmish',
  'Domination',
  'Resource Run',
  'Artifact',
  'Duel',
];

describe('game mode metadata localization', () => {
  it('keeps the historical Russian names, goals, details and order labels by default', () => {
    expect(MODES.map((mode) => rules[mode].name)).toEqual(RU_NAMES);
    expect(rules[SIEGE].goal).toBe('5 волн');
    expect(rules[SIEGE].detail).toContain('«Колосс»');
    expect(rules[DOMINATION].detail).toContain('Q — приказ Рифу');
    expect(rules[ARTIFACT].detail).toContain('◆');
    expect([...orderNames]).toEqual(['Авто', 'A', 'B', 'C', 'D', 'E', 'F']);
    expect(orderNames[0]).toBe('Авто');
    expect(orderNames[5]).toBe('E');
  });

  it('switches mode names, goals, descriptions and order labels to English', () => {
    setLocale('en');
    expect(MODES.map((mode) => rules[mode].name)).toEqual(EN_NAMES);
    expect(rules[SIEGE].goal).toBe('5 waves');
    expect(rules[ELIM].goal).toBe('3 rounds');
    expect(rules[TEAM].goal).toBe('Most eliminations');
    expect(rules[DOMINATION].goal).toBe('1000 points');
    expect(rules[ARTIFACT].goal).toBe('Hold for up to 100 points');
    expect(rules[DUEL].goal).toBe('One on one');
    for (const mode of MODES) {
      expect(rules[mode].detail.length).toBeGreaterThan(40);
      expect(rules[mode].detail).not.toMatch(CYRILLIC);
      expect(rules[mode].name).not.toMatch(CYRILLIC);
      expect(rules[mode].goal).not.toMatch(CYRILLIC);
    }
    expect(rules[DOMINATION].detail).toContain('Q orders Reef');
    expect(rules[ARTIFACT].detail).toContain('◆');
    expect([...orderNames]).toEqual(['Auto', 'A', 'B', 'C', 'D', 'E', 'F']);
    expect(orderNames[0]).toBe('Auto');
    expect(orderNames[6]).toBe('F');
    expect(orderNames[7]).toBeUndefined();
  });

  it('keeps all numeric rules unchanged across languages', () => {
    const numeric = MODES.map((mode) => ({
      mode,
      icon: rules[mode].icon,
      seconds: rules[mode].seconds,
      limit: rules[mode].limit,
      teams: rules[mode].teams,
    }));
    setLocale('en');
    expect(
      MODES.map((mode) => ({
        mode,
        icon: rules[mode].icon,
        seconds: rules[mode].seconds,
        limit: rules[mode].limit,
        teams: rules[mode].teams,
      })),
    ).toEqual(numeric);
    expect(numeric.map((entry) => entry.seconds)).toEqual([480, 300, 240, 480, 240, 600, 480, 720, 180]);
    expect(rules[DOMINATION].limit).toBe(1000);
    expect(rules[ARTIFACT].seconds).toBe(720);
  });

  it('reflects the active locale immediately after switching back and forth', () => {
    expect(rules[SIEGE].name).toBe('Осада');
    setLocale('en');
    expect(rules[SIEGE].name).toBe('Siege');
    expect(orderNames[0]).toBe('Auto');
    setLocale('ru');
    expect(rules[SIEGE].name).toBe('Осада');
    expect(rules[SIEGE].detail).toContain('«Колосс»');
    expect(orderNames[0]).toBe('Авто');
  });
});
