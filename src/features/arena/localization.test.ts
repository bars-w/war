import { afterEach, describe, expect, it } from 'vitest';
import { getLevel, levels } from './config';
import { getLocale, resetLocale, setLocale, t } from '../../i18n';

afterEach(() => resetLocale());

const CYRILLIC = /[А-Яа-яЁё]/;

describe('arena metadata localization', () => {
  it('keeps the historical Russian arena metadata by default', () => {
    expect(getLocale()).toBe('ru');
    expect(levels.map((level) => level.name)).toEqual([
      'Небесный рубеж',
      'Литейный двор',
      'Реакторный контур',
    ]);
    const ridge = getLevel('ridge');
    expect(ridge.name).toBe(t('arena.ridge.name'));
    expect(ridge.route).toBe(t('arena.ridge.route'));
    expect(ridge.team).toBe(t('arena.ridge.team'));
    expect(ridge.route).toContain('метеостанция');
  });

  it('switches names, routes and team tips to English without changing ids or geometry', () => {
    const before = levels.map((level) => ({
      id: level.id,
      width: level.width,
      floors: level.floors.length,
      spawns: level.spawns.length,
      sites: level.sites.length,
    }));
    setLocale('en');
    expect(getLocale()).toBe('en');
    expect(levels.map((level) => level.name)).toEqual(['Skyline Ridge', 'Foundry', 'Reactor Ring']);
    for (const level of levels) {
      expect(level.route.length).toBeGreaterThan(20);
      expect(level.team.length).toBeGreaterThan(20);
      expect(level.route).not.toMatch(CYRILLIC);
      expect(level.team).not.toMatch(CYRILLIC);
    }
    expect(getLevel('foundry').route).toContain('cupola');
    expect(getLevel('reactor').team).toContain('Launch pads');
    expect(getLevel('unknown').id).toBe('ridge');
    expect(
      levels.map((level) => ({
        id: level.id,
        width: level.width,
        floors: level.floors.length,
        spawns: level.spawns.length,
        sites: level.sites.length,
      })),
    ).toEqual(before);
  });

  it('restores Russian metadata after switching the active locale back', () => {
    setLocale('en');
    expect(getLevel('ridge').name).toBe('Skyline Ridge');
    setLocale('ru');
    expect(getLevel('ridge').name).toBe('Небесный рубеж');
    expect(getLevel('reactor').name).toBe('Реакторный контур');
  });
});
