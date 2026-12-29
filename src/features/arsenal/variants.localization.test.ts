import { afterEach, describe, expect, it } from 'vitest';
import { byId, itemIndex, modelName } from './arsenal';
import { variantIds, variantLabels, variantName } from './variants';
import { resetLocale, setLocale } from '../../i18n';

afterEach(() => resetLocale());

const RU_LABELS = ['Стандарт', 'Химический', 'Энергетический', 'Огненный'];
const EN_LABELS = ['Standard', 'Chemical', 'Energy', 'Fire'];

describe('crafted weapon variant localization', () => {
  it('keeps Russian variant labels, names and catalog rows by default', () => {
    expect([...variantLabels]).toEqual(RU_LABELS);
    expect(variantLabels[0]).toBe('Стандарт');
    expect(variantName(0, 0)).toBe('VLR-7 Такт');
    expect(variantName(0, 1)).toBe('VLR-7 Такт · CH');
    expect(variantName(2, 3)).toBe('KSR-4 Раскат · FX');
    expect(variantName(9, 1)).toBe('KAGE-9 Разряд');
    expect(itemIndex.get(299101)?.NAME_RU).toBe('VLR-7 Такт · CH');
    expect(itemIndex.get(299190)?.NAME_RU).toBe('K-1 Шип');
    expect(modelName({ models: [299100] }, 0)).toBe('VLR-7 Такт');
  });

  it('switches craft labels, English catalog rows and model names while keeping Russian rows intact', () => {
    setLocale('en');
    expect([...variantLabels]).toEqual(EN_LABELS);
    expect(variantLabels.map((label) => label.toUpperCase())).toEqual(
      EN_LABELS.map((label) => label.toUpperCase()),
    );
    expect(variantLabels[4]).toBeUndefined();
    expect(variantName(0, 0, 'en')).toBe('VLR-7 Tact');
    expect(variantName(0, 1, 'en')).toBe('VLR-7 Tact · CH');
    expect(variantName(0, 2, 'en')).toBe('VLR-7 Tact · EN');
    expect(variantName(0, 3, 'en')).toBe('VLR-7 Tact · FX');
    expect(variantName(1, 0, 'en')).toBe('ORION-SR Zenith');
    expect(variantName(3, 0, 'en')).toBe('MAR-12 Metronome');
    expect(variantName(4, 0, 'en')).toBe('PD-9 Chance');
    expect(variantName(5, 0, 'en')).toBe('GPM-30 Avalanche');
    expect(variantName(6, 0, 'en')).toBe('RKT-5 Comet');
    expect(variantName(7, 0, 'en')).toBe('FTL-6 Afterglow');
    expect(variantName(8, 0, 'en')).toBe('OSA-9 Swift');
    expect(variantName(9, 0, 'en')).toBe('K-1 Thorn');
    expect(variantName(9, 5, 'en')).toBe('KAGE-X Saber');
    expect(itemIndex.get(299100)?.NAME_EN).toBe('VLR-7 Tact');
    expect(itemIndex.get(299100)?.NAME_RU).toBe('VLR-7 Такт');
    expect(itemIndex.get(299150)?.NAME_EN).toBe('GPM-30 Avalanche');
    expect(itemIndex.get(299160)?.NAME_EN).toBe('RKT-5 Comet');
    expect(itemIndex.get(299195)?.NAME_EN).toBe('KAGE-X Saber');
    expect(modelName({ models: [299100] }, 0)).toBe('VLR-7 Tact');
    expect(modelName({ models: [299100, 299110, 299120, 299130, 299141] }, 4)).toBe('PD-9 Chance · CH');
    for (const id of variantIds.flat()) {
      const item = itemIndex.get(id);
      expect(item?.NAME_EN, 'variant ' + id).not.toMatch(/[А-Яа-яЁё]/);
      expect(item?.NAME_EN.length, 'variant ' + id).toBeGreaterThan(2);
    }
  });

  it('serves every requested locale independently and handles malformed indices safely', () => {
    expect(variantName(0, 0, 'ru')).toBe('VLR-7 Такт');
    expect(variantName(0, 0, 'en')).toBe('VLR-7 Tact');
    setLocale('en');
    expect(variantName(0, 0, 'ru')).toBe('VLR-7 Такт');
    expect(variantName(9, 1, 'ru')).toBe('KAGE-9 Разряд');
    expect(variantName(99, 0, 'en')).toBe('');
    expect(variantName(0, 99, 'en')).toBe('');
    expect(variantName(9, 99, 'en')).toBe('');
    expect(variantIds.reduce((sum, row) => sum + row.length, 0)).toBe(36);
  });

  it('keeps weapon stats and upgrade rows unchanged across languages', () => {
    const stats = (id: number) => {
      const weapon = byId.get(id);
      return {
        damage: weapon?.Damage,
        fireRate: weapon?.FireRate,
        clip: weapon?.ClipSize,
        speed: weapon?.BulletSpeed,
        reload: weapon?.ReloadTime,
        tech: weapon?.Technology,
      };
    };
    const before = [299100, 299101, 299142, 299190, 299195].map(stats);
    setLocale('en');
    expect([299100, 299101, 299142, 299190, 299195].map(stats)).toEqual(before);
    expect(variantIds.map((row) => row.length)).toEqual([4, 4, 4, 4, 4, 1, 4, 1, 4, 6]);
  });

  it('restores Russian labels and model names immediately after switching back', () => {
    expect(variantLabels[2]).toBe('Энергетический');
    setLocale('en');
    expect(variantLabels[2]).toBe('Energy');
    expect(modelName({ models: [299100] }, 0)).toBe('VLR-7 Tact');
    setLocale('ru');
    expect(variantLabels[2]).toBe('Энергетический');
    expect(modelName({ models: [299100] }, 0)).toBe('VLR-7 Такт');
  });
});
