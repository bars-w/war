import { afterEach, describe, expect, it } from 'vitest';
import { info, stations, wrists } from '../data/data';
import { heroDescription, heroTitle, stationName, wristName } from './game-terms';
import { resetLocale, setLocale } from './index';

afterEach(() => resetLocale());

describe('hero abilities, wrist gadgets and stations localization', () => {
  it('keeps historical Russian metadata by default', () => {
    expect(info.map((entry) => entry[1])).toEqual(['Крылья', 'Двойной прыжок', 'Рывок', 'Антигравитация']);
    expect(info[0]?.[2]).toBe('Удерживай прыжок для полёта. Отпусти, чтобы восстановить тягу.');
    expect(info[1]?.[2]).toContain('Прижмись к боковой стене');
    expect([...wrists]).toEqual(['Ракета', 'Дротик', 'Граната', 'Щит', 'Леч. граната']);
    expect([...stations]).toEqual(['Турель', 'Ловушка', 'Мина', 'Купол', 'Медстанция']);
    expect(wrists[0]).toBe('Ракета');
    expect(stations[4]).toBe('Медстанция');
  });

  it('switches hero info tuples, wrists and stations to English', () => {
    setLocale('en');
    expect(info.map((entry) => entry[1])).toEqual(['Wings', 'Double Jump', 'Dash', 'Antigravity']);
    expect(info[0]?.[2]).toBe('Hold jump to fly. Release to recover thrust.');
    expect(info[1]?.[2]).toBe(
      'Press jump again in mid-air. Press against a side wall to cling and kick off.',
    );
    expect(info[2]?.[2]).toBe('A second jump in mid-air is a dash in the direction of movement or aim.');
    expect(info[3]?.[2]).toBe('Hold jump to rise. Hold S while airborne to hover.');
    for (const entry of info) {
      expect(entry[2]).not.toMatch(/[А-Яа-яЁё]/);
      expect(entry[0].length).toBeGreaterThan(0);
    }
    expect([...wrists]).toEqual(['Rocket', 'Dart', 'Grenade', 'Shield', 'Heal Grenade']);
    expect([...stations]).toEqual(['Turret', 'Trap', 'Mine', 'Dome', 'Med Station']);
    expect(wrists.map((label) => label.toUpperCase())).toEqual([
      'ROCKET',
      'DART',
      'GRENADE',
      'SHIELD',
      'HEAL GRENADE',
    ]);
    expect(stations[1]).toBe('Trap');
    expect(wrists.at(5)).toBeUndefined();
    expect(stations.at(5)).toBeUndefined();
  });

  it('supports explicit locale arguments and safe unknown ids', () => {
    expect(heroTitle(0, 'en')).toBe('Wings');
    expect(heroTitle(0, 'ru')).toBe('Крылья');
    expect(heroDescription(3, 'en')).toBe('Hold jump to rise. Hold S while airborne to hover.');
    expect(wristName(4, 'en')).toBe('Heal Grenade');
    expect(stationName(3, 'en')).toBe('Dome');
    expect(heroTitle(99)).toBe('');
    expect(heroDescription(-1)).toBe('');
    expect(wristName(9)).toBe('');
    expect(stationName(-3)).toBe('');
  });

  it('keeps ids, names and list lengths stable and switches back to Russian immediately', () => {
    const namesBefore = info.map((entry) => entry[0]);
    expect(wrists.length).toBe(5);
    expect(stations.length).toBe(5);
    setLocale('en');
    expect(info.map((entry) => entry[0])).toEqual(namesBefore);
    expect(info[2]?.[1]).toBe('Dash');
    expect(wrists[2]).toBe('Grenade');
    setLocale('ru');
    expect(info.map((entry) => entry[0])).toEqual(namesBefore);
    expect(info[2]?.[1]).toBe('Рывок');
    expect(info[2]?.[2]).toContain('по направлению движения или прицела');
    expect(wrists[2]).toBe('Граната');
    expect(stations[2]).toBe('Мина');
  });
});
