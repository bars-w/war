import { afterEach, describe, expect, it } from 'vitest';
import { baseGuns, familyNames, modelName, rack, unit } from './arsenal';
import { guns } from '../../data/data';
import { resetLocale, setLocale } from '../../i18n';
import { catalogItemName, weaponFamilyName } from '../../i18n/game-terms';

afterEach(() => resetLocale());

const RU_FAMILIES = [
  'Автомат',
  'Винтовка',
  'Дробовик',
  'Пулемёт',
  'Пистолет',
  'Зарядник',
  'Ракетница',
  'Огнемёт',
  'ПП',
  'Ближний бой',
];
const EN_FAMILIES = [
  'Assault Rifle',
  'Rifle',
  'Shotgun',
  'Machine Gun',
  'Pistol',
  'Charger',
  'Launcher',
  'Flamethrower',
  'SMG',
  'Melee',
];

describe('weapon family and model name localization', () => {
  it('keeps Russian family labels and catalog model names by default', () => {
    expect([...familyNames]).toEqual(RU_FAMILIES);
    expect(baseGuns.map((gun) => gun[0])).toEqual(RU_FAMILIES);
    expect(modelName(null, 0)).toBe('Базовый автомат');
    expect(modelName(null, 1)).toBe('Базовая винтовка');
    expect(modelName(null, 4)).toBe('Базовый пистолет');
    expect(modelName({ models: [240000, 250000, 220001, 260000, 210013] }, 4)).toBe('Хищник-2М');
  });

  it('switches family labels, base summaries, HUD summaries and model names to English', () => {
    setLocale('en');
    expect([...familyNames]).toEqual(RU_FAMILIES);
    expect(baseGuns.map((gun) => gun[0])).toEqual(EN_FAMILIES);
    expect(guns.map((gun) => gun[0])).toEqual(EN_FAMILIES);
    expect(modelName(null, 0)).toBe('Basic assault rifle');
    expect(modelName(null, 1)).toBe('Basic rifle');
    expect(modelName(null, 4)).toBe('Basic handgun');
    expect(modelName(null, 8)).toBe('Basic SMG');
    for (const family of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      expect(modelName(null, family)).not.toMatch(/[А-Яа-яЁё]/);
    }
    expect(weaponFamilyName(10)).toBe('');
  });

  it('normalizes Cyrillic lookalike letters in English catalog rows and falls back for real Cyrillic', () => {
    expect(catalogItemName({ NAME_RU: 'Хищник-2М', NAME_EN: 'Predator-2М' }, 'en')).toBe('Predator-2M');
    expect(catalogItemName({ NAME_RU: 'НоаК-О', NAME_EN: 'NwCa-О' }, 'en')).toBe('NwCa-O');
    expect(catalogItemName({ NAME_RU: 'Коул 8М', NAME_EN: 'Cole 8М' }, 'en')).toBe('Cole 8M');
    expect(catalogItemName({ NAME_RU: 'Репульсор-Нео', NAME_EN: 'Repulsor-Нео' }, 'en')).toBe('Repulsor-Neo');
    expect(catalogItemName({ NAME_RU: 'ПМ-4', NAME_EN: 'ПМ-4' }, 'en')).toBe('PM-4');
    expect(catalogItemName({ NAME_RU: 'Хищник-2М', NAME_EN: 'Predator-2М' }, 'ru')).toBe('Хищник-2М');
    expect(catalogItemName({ NAME_RU: 'Русское имя', NAME_EN: 'Настоящее русское имя' }, 'en')).toBe(
      'Русское имя',
    );
    expect(catalogItemName({ NAME_RU: 'Запасное имя', NAME_EN: '   ' }, 'en')).toBe('Запасное имя');
    expect(catalogItemName({ NAME_RU: 'Только русское', NAME_EN: '' }, 'en')).toBe('Только русское');
    expect(catalogItemName(null, 'en')).toBe('');
    setLocale('en');
    expect(modelName({ models: [240000, 250000, 220001, 260000, 210013] }, 4)).toBe('Predator-2M');
    expect(weaponFamilyName(3, 'en')).toBe('Machine Gun');
    expect(weaponFamilyName(3, 'ru')).toBe('Пулемёт');
    expect(weaponFamilyName(99, 'en')).toBe('');
  });

  it('keeps every numeric summary field and rack layout stable across languages', () => {
    const ruStats = baseGuns.map((gun) => gun.slice(1));
    const layout = rack({ main: 1, backup: [2, 3] });
    setLocale('en');
    expect(baseGuns.map((gun) => gun.slice(1))).toEqual(ruStats);
    expect(rack({ main: 1, backup: [2, 3] })).toEqual(layout);
    expect(unit).toBe(3);
    expect(baseGuns.length).toBe(10);
  });

  it('restores Russian names immediately after switching back', () => {
    expect(baseGuns[2]?.[0]).toBe('Дробовик');
    setLocale('en');
    expect(baseGuns[2]?.[0]).toBe('Shotgun');
    expect(guns[2]?.[0]).toBe('Shotgun');
    expect(modelName(null, 2)).toBe('Basic shotgun');
    setLocale('ru');
    expect(baseGuns[2]?.[0]).toBe('Дробовик');
    expect(modelName(null, 2)).toBe('Базовый дробовик');
  });
});
