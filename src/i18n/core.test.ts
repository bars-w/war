import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import {
  createTranslator,
  getLocale,
  interpolate,
  resetLocale,
  selectMessage,
  setLocale,
  t,
  translate,
} from './index';
import type { EN_MESSAGES, RU_MESSAGES, Locale, MessageKey, MessageParams } from './index';

afterEach(() => {
  resetLocale();
});

describe('i18n interpolation', () => {
  it('substitutes string and number params, including repeated placeholders', () => {
    expect(interpolate('{a} + {b} = {a}', { a: 'кристалл', b: 15 })).toBe('кристалл + 15 = кристалл');
    expect(interpolate('Player {number}', { number: 3 })).toBe('Player 3');
    expect(interpolate('{n}', { n: 0 })).toBe('0');
    expect(interpolate('{n}', { n: -2.5 })).toBe('-2.5');
  });

  it('leaves missing or malformed params visible and ignores extra params', () => {
    expect(interpolate('Reward +{amount} ◆', {})).toBe('Reward +{amount} ◆');
    expect(interpolate('Reward +{amount} ◆', { amount: Number.NaN })).toBe('Reward +{amount} ◆');
    expect(interpolate('Reward +{amount} ◆', { amount: Number.POSITIVE_INFINITY })).toBe(
      'Reward +{amount} ◆',
    );
    expect(interpolate('{title}', { title: null as unknown as string })).toBe('{title}');
    expect(interpolate('{title}', { title: 5, other: 'ignored' })).toBe('5');
    expect(interpolate('no placeholders', { unused: 'x' })).toBe('no placeholders');
    expect(interpolate('{amount}', undefined)).toBe('{amount}');
  });

  it('is single-pass and never interprets HTML or replacement patterns in params', () => {
    expect(interpolate('{outer}', { outer: '{inner}', inner: 'x' })).toBe('{inner}');
    expect(interpolate('{value}', { value: '<b>&"$&$1</b>' })).toBe('<b>&"$&$1</b>');
    expect(interpolate('<i>{value}</i>', { value: '<script>' })).toBe('<i><script></i>');
  });
});

describe('i18n catalogs, translator and fallback', () => {
  it('exposes typed keys and keeps compile-time narrowing', () => {
    expectTypeOf<Parameters<typeof t>[0]>().toEqualTypeOf<MessageKey>();
    expectTypeOf<Parameters<typeof translate>[1]>().toEqualTypeOf<MessageKey>();
    expectTypeOf<ReturnType<typeof createTranslator>['t']>().toBeFunction();
    expectTypeOf<keyof typeof EN_MESSAGES>().toEqualTypeOf<MessageKey>();
    expectTypeOf<keyof typeof RU_MESSAGES>().toEqualTypeOf<MessageKey>();
    // @ts-expect-error unknown keys are rejected at compile time
    const invalidKey: MessageKey = 'online.notASupportedKey';
    void invalidKey;
  });

  it('translates RU and EN strings with explicit and active locale', () => {
    expect(t('online.actions.ready')).toBe('Готов');
    expect(t('online.actions.ready', undefined, 'en')).toBe('Ready');
    expect(t('online.actions.ready', undefined, 'en-US')).toBe('Ready');
    expect(t('online.actions.ready', undefined, 'de-DE')).toBe('Готов');
    expect(t('commerce.reward.watch', { amount: 15 }, 'en')).toBe('Watch ad +15 ◆');
    expect(t('commerce.reward.watch', { amount: 15 })).toBe('Смотреть рекламу +15 ◆');
    expect(t('commerce.consent.allow', undefined, 'en')).toBe('Allow');
    expect(t('commerce.consent.decline', undefined, 'en')).toBe('Decline');
    expect(t('commerce.title', undefined, 'en')).toBe('Premium currency');
    expect(t('online.rating.duplicate.withChange', { before: 1000, after: 1024 }, 'en')).toBe(
      'Rating was already applied earlier: 1000 → 1024.',
    );
  });

  it('binds an explicit translator to its locale and defaults it to the active locale', () => {
    const en = createTranslator('en');
    const ru = createTranslator('ru');
    expect(en.locale).toBe('en');
    expect(en.t('online.notice.matchCancelled')).toBe('Match canceled.');
    expect(ru.t('online.notice.matchCancelled')).toBe('Матч отменён.');
    expect(en.t('commerce.product.ariaBuy', { title: 'Starter pack', price: '1.99', currency: 'USD' })).toBe(
      'Buy “Starter pack” for 1.99 USD',
    );

    setLocale('en-US');
    expect(getLocale()).toBe('en');
    expect(t('common.close')).toBe('Close');
    const active = createTranslator();
    expect(active.locale).toBe('en');
    expect(active.t('common.close')).toBe('Close');
    setLocale('ru');
    expect(active.t('common.close')).toBe('Close');
    expect(t('common.close')).toBe('Закрыть');
    expect(createTranslator().t('common.close')).toBe('Закрыть');
  });

  it('normalizes setLocale input and resets to ru', () => {
    expect(setLocale('EN-gb')).toBe('en');
    expect(setLocale('uk')).toBe('ru');
    expect(setLocale('fr')).toBe('ru');
    expect(setLocale(undefined)).toBe('ru');
    setLocale('en');
    resetLocale();
    expect(getLocale()).toBe('ru');
  });

  it('falls back en→ru and ru→en for missing or empty entries, then to the key', () => {
    const partial = {
      ru: { onlyRu: 'Только RU', emptyEn: 'RU fallback', shared: 'RU shared' },
      en: { onlyEn: 'Only EN', emptyRu: 'EN fallback', shared: 'EN shared' },
    } satisfies Record<Locale, Record<string, string>>;
    expect(selectMessage(partial, 'en', 'onlyRu')).toBe('Только RU');
    expect(selectMessage(partial, 'ru', 'onlyEn')).toBe('Only EN');
    expect(selectMessage(partial, 'en', 'emptyEn')).toBe('RU fallback');
    expect(selectMessage(partial, 'ru', 'emptyRu')).toBe('EN fallback');
    expect(selectMessage(partial, 'en', 'shared')).toBe('EN shared');
    expect(selectMessage(partial, 'ru', 'shared')).toBe('RU shared');
    expect(selectMessage(partial, 'en', 'missing')).toBeUndefined();
    expect(selectMessage({ ru: { a: '', b: 'RU b' }, en: { a: '', b: '' } }, 'en', 'a')).toBeUndefined();
    expect(selectMessage({ ru: { a: '', b: 'RU b' }, en: { a: '', b: '' } }, 'en', 'b')).toBe('RU b');
    expect(selectMessage({ ru: { a: 'RU a' }, en: { a: 'EN a' } }, 'ru', 'missing')).toBeUndefined();
  });

  it('returns unknown keys verbatim instead of throwing', () => {
    expect(translate('en', 'online.notARealKey' as MessageKey)).toBe('online.notARealKey');
    expect(translate('ru', 'commerce.notARealKey' as MessageKey, { x: 1 })).toBe('commerce.notARealKey');
  });

  it('keeps the params type restricted to strings and numbers', () => {
    const params: MessageParams = { name: 'x', count: 2 };
    expect(t('commerce.notice.restored', params)).toBe('Восстановлено покупок: 2.');
  });
});
