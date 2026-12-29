import { afterEach, describe, expect, it } from 'vitest';
import { catalog, file } from './catalog.data';
import { weaponItem, weaponKey } from '../roster/cast';
import { resetLocale, setLocale } from '../../i18n';

afterEach(() => resetLocale());
const CYRILLIC = /[А-Яа-яЁё]/;

describe('cosmetic catalog title and skin localization', () => {
  it('keeps the historical Russian titles and skin names by default', () => {
    expect(catalog.length).toBe(27);
    expect(catalog[0]).toMatchObject({ id: 'VLR-7', title: 'Такт', skin: 'Розовый заяц', type: 0 });
    expect(catalog[1]).toMatchObject({ id: 'OSA-9', title: 'Стриж', skin: 'Соты' });
    expect(catalog[16]).toMatchObject({ id: 'TS-5', title: 'Орбита', skin: 'Лунное кольцо' });
    expect(catalog[17]).toMatchObject({ id: 'WR-2', title: 'Импульс', skin: '' });
    expect(catalog[26]).toMatchObject({ id: 'S-5', title: 'Оазис', skin: '', type: 4 });
  });

  it('switches all 27 titles and every non-empty skin name to English', () => {
    setLocale('en');
    expect(catalog.map((item) => item.title)).toEqual([
      'Tact',
      'Swift',
      'Rumble',
      'Zenith',
      'Metronome',
      'Avalanche',
      'Afterglow',
      'Comet',
      'Chance',
      'Swarm',
      'Granite',
      'Glint',
      'Thorn',
      'Tide',
      'Discharge',
      'Rockfall',
      'Orbit',
      'Impulse',
      'Sting',
      'Shard',
      'Aegis',
      'Nectar',
      'Sentinel',
      'Net',
      'Claw',
      'Dome',
      'Oasis',
    ]);
    expect(catalog.slice(0, 17).map((item) => item.skin)).toEqual([
      'Pink Hare',
      'Honeycomb',
      'Snow Leopard',
      'Polar Night',
      'Red Scale',
      'Dockside Crane',
      'Magma',
      'Apogee',
      'Lucky Card',
      'Dragonfly',
      'Eclipse',
      'Prism',
      'Coral',
      'White Foam',
      'Golden Arc',
      'Black Basalt',
      'Lunar Ring',
    ]);
    for (const item of catalog) {
      expect(item.title).not.toMatch(CYRILLIC);
      expect(item.skin).not.toMatch(CYRILLIC);
      if (item.i >= 17) expect(item.skin).toBe('');
    }
  });

  it('keeps ids, colors, order, equipment types and gear filenames stable', () => {
    const before = catalog.map((item) => ({
      id: item.id,
      colors: [...item.colors],
      i: item.i,
      type: item.type,
      skinPresent: item.skin.length > 0,
    }));
    const filesBefore = catalog.map((item) => [file(item), file(item, true)]);
    setLocale('en');
    expect(
      catalog.map((item) => ({
        id: item.id,
        colors: [...item.colors],
        i: item.i,
        type: item.type,
        skinPresent: item.skin.length > 0,
      })),
    ).toEqual(before);
    expect(catalog.map((item) => [file(item), file(item, true)])).toEqual(filesBefore);
    expect(catalog.map((item) => item.id).slice(0, 4)).toEqual(['VLR-7', 'OSA-9', 'KSR-4', 'ORION-SR']);
  });

  it('feeds localized catalog entries into weapon items and skin keys', () => {
    const entry = weaponItem(0, {
      TypeId: 240000,
      BulletDescription: 'AssaultPhysBullet',
      Technology: 'physical',
    });
    expect(entry).toBe(catalog[0]);
    expect(entry?.title).toBe('Такт');
    expect(weaponKey(entry as NonNullable<typeof entry>)).toBe('VLR-7');
    setLocale('en');
    expect(entry?.title).toBe('Tact');
    expect(entry?.skin).toBe('Pink Hare');
    expect(weaponKey(entry as NonNullable<typeof entry>)).toBe('VLR-7');
  });

  it('reflects the active locale immediately when switching back to Russian', () => {
    setLocale('en');
    expect(catalog[3]?.title).toBe('Zenith');
    expect(catalog[3]?.skin).toBe('Polar Night');
    setLocale('ru');
    expect(catalog[3]?.title).toBe('Зенит');
    expect(catalog[3]?.skin).toBe('Полярная ночь');
    expect(catalog[24]?.title).toBe('Коготь');
  });
});
