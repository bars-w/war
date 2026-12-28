import { afterEach, describe, expect, it } from 'vitest';
import { resetLocale, setLocale } from '../../i18n';
import { renderCommerceSection } from './commerce-ui';
import type { CommerceConsentView, CommerceProductView, CommerceView } from '../components/ui.types';

const CYRILLIC = /[\u0400-\u04FF]/;

afterEach(() => {
  resetLocale();
});

function product(overrides: Partial<CommerceProductView> = {}): CommerceProductView {
  return {
    id: 'crystals_80',
    title: 'Starter Pack 80',
    description: 'Crystals for cosmetics',
    price: '1.99',
    currencyCode: 'USD',
    kind: 'consumable',
    benefit: '+80 ◆',
    owned: false,
    busy: false,
    canBuy: true,
    ...overrides,
  };
}

function view(overrides: Partial<CommerceView> = {}): CommerceView {
  return {
    visible: true,
    status: 'ready',
    purchasesAvailable: true,
    catalog: 'ready',
    products: [product()],
    rewarded: { amount: 15, busy: false, canWatch: true },
    notice: null,
    restoring: false,
    balance: 160,
    ...overrides,
  };
}

function structureTokens(html: string): string[] {
  return html.match(/(?:data-[a-z-]+|class|id)="[^"]*"/g) ?? [];
}

describe('commerce storefront localization', () => {
  it('keeps the Russian storefront texts, data-* hooks and classes by default', () => {
    const html = renderCommerceSection(view());
    expect(html).toContain('Премиум-валюта');
    expect(html).toContain('Кристаллы и косметические окраски. Не дают преимущества в бою.');
    expect(html).toContain('Starter Pack 80');
    expect(html).toContain('Купить');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).toContain('title="Баланс кристаллов"');
    expect(html).toContain('на счету');
    expect(html).toContain('data-commerce-product="crystals_80"');
    expect(html).toContain('data-commerce-buy="crystals_80"');
    expect(html).toContain('data-commerce-reward');
    expect(html).toContain('>USD<');
    expect(html).toContain('>1.99<');
  });

  it('renders the complete English storefront without Cyrillic while preserving structure, SKU and SDK price/currency', () => {
    setLocale('ru');
    const ru = renderCommerceSection(view());
    setLocale('en-US');
    const en = renderCommerceSection(view());
    expect(CYRILLIC.test(en)).toBe(false);
    expect(structureTokens(en)).toEqual(structureTokens(ru));
    expect(en).toContain('Premium currency');
    expect(en).toContain('Crystals and cosmetic paints. They provide no combat advantage.');
    expect(en).toContain('Starter Pack 80');
    expect(en).toContain('Crystals for cosmetics');
    expect(en).toContain('>Buy<');
    expect(en).toContain('Watch ad +15 ◆');
    expect(en).toContain('Free crystals for watching');
    expect(en).toContain(
      'The reward is credited only after watching the ad in full. Does not affect combat.',
    );
    expect(en).toContain('title="Crystal balance"');
    expect(en).toContain('on balance');
    expect(en).toContain('data-commerce-product="crystals_80"');
    expect(en).toContain('data-commerce-buy="crystals_80"');
    expect(en).toContain('aria-label="Buy “Starter Pack 80” for 1.99 USD"');
    expect(en).toContain('>USD<');
    expect(en).toContain('>1.99<');
    expect(en).toContain('aria-label="Catalog price: 1.99 USD"');
  });

  it('renders busy, owned and cosmetic product states in English', () => {
    setLocale('en');
    const busy = renderCommerceSection(
      view({
        products: [product({ busy: true, canBuy: true })],
        rewarded: { amount: 15, busy: true, canWatch: false },
      }),
    );
    expect(CYRILLIC.test(busy)).toBe(false);
    expect(busy).toContain('Processing…');
    expect(busy).toContain('Showing ad…');
    expect(busy).toContain('aria-label="“Starter Pack 80” — purchase in progress"');
    expect(busy).toContain('aria-busy="true"');

    const owned = renderCommerceSection(
      view({
        products: [
          product({
            id: 'paint_polar_night',
            title: 'Polar Night',
            description: 'Cosmetic paint',
            price: '199',
            currencyCode: 'RUB',
            kind: 'entitlement',
            benefit: 'Paint “Polar Night”',
            owned: true,
          }),
        ],
      }),
    );
    expect(CYRILLIC.test(owned)).toBe(false);
    expect(owned).toContain('Owned');
    expect(owned).toContain('OWNED');
    expect(owned).toContain('COSMETICS');
    expect(owned).toContain('Paint “Polar Night”');
    expect(owned).toContain('aria-label="“Polar Night” is already in your collection"');
    expect(owned).toMatch(/data-commerce-buy="paint_polar_night"[^>]*disabled/);
    expect(owned).toContain('data-commerce-product="paint_polar_night"');
    expect(owned).toContain('>RUB<');
  });

  it('renders catalog loading, empty, error and unavailable-purchases states in English', () => {
    setLocale('en');
    const loading = renderCommerceSection(view({ catalog: 'loading', products: [] }));
    expect(CYRILLIC.test(loading)).toBe(false);
    expect(loading).toContain('Loading the storefront…');
    const empty = renderCommerceSection(view({ catalog: 'empty', products: [] }));
    expect(CYRILLIC.test(empty)).toBe(false);
    expect(empty).toContain('Products are not configured yet. Check back later.');
    const error = renderCommerceSection(view({ catalog: 'error', products: [] }));
    expect(CYRILLIC.test(error)).toBe(false);
    expect(error).toContain('Could not load the storefront. Try opening the shop later.');
    expect(error).toContain('role="alert"');
    const unavailable = renderCommerceSection(
      view({ purchasesAvailable: false, products: [], catalog: 'unavailable' }),
    );
    expect(CYRILLIC.test(unavailable)).toBe(false);
    expect(unavailable).toContain('Buying crystal packs is not available on this platform.');
    expect(unavailable).not.toContain('data-commerce-buy');
  });

  it('renders English notices (success/info/error) supplied by the controller without translating SDK data', () => {
    setLocale('en');
    const html = renderCommerceSection(
      view({
        notice: { tone: 'success', message: 'Reward +15 ◆ credited.' },
        products: [product({ title: 'Crystals <b>& Co</b>', price: '$1.99', currencyCode: 'USD' })],
      }),
    );
    expect(CYRILLIC.test(html)).toBe(false);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Reward +15 ◆ credited.');
    expect(html).toContain('Crystals &lt;b&gt;&amp; Co&lt;/b&gt;');
    expect(html).toContain('aria-label="Buy “Crystals &lt;b&gt;&amp; Co&lt;/b&gt;” for $1.99 USD"');
  });

  it('renders the English ads-only rewarded block (VK) without catalog markup or Cyrillic', () => {
    setLocale('ru');
    const ru = renderCommerceSection(
      view({ adsOnly: true, purchasesAvailable: false, products: [], catalog: 'unavailable' }),
    );
    setLocale('en');
    const en = renderCommerceSection(
      view({ adsOnly: true, purchasesAvailable: false, products: [], catalog: 'unavailable' }),
    );
    expect(CYRILLIC.test(en)).toBe(false);
    expect(structureTokens(en)).toEqual(structureTokens(ru));
    expect(en).toContain(' commerce-panel-ads'.trim());
    expect(en).toContain('Ads for crystals');
    expect(en).toContain('Watch an ad voluntarily and get crystals added to your balance.');
    expect(en).toContain('Free crystals for watching');
    expect(en).toContain('The reward is credited after a confirmed ad view. Does not affect combat.');
    expect(en).toContain('Watch ad +15 ◆');
    expect(en).toContain('title="Crystal balance"');
    expect(en).not.toContain('data-commerce-buy');
    expect(en).not.toContain('data-commerce-product');
  });

  it('renders all English Android consent states without Cyrillic and keeps data attributes', () => {
    setLocale('ru');
    const ruPrompt = renderCommerceSection(
      view({
        adsOnly: true,
        purchasesAvailable: false,
        products: [],
        catalog: 'unavailable',
        consent: { state: 'prompt', error: null },
      }),
    );
    setLocale('en');
    const consent = (overrides: Partial<CommerceConsentView>): CommerceConsentView => ({
      state: 'prompt',
      error: null,
      ...overrides,
    });
    const adsOnly = (state: CommerceConsentView): CommerceView =>
      view({
        adsOnly: true,
        purchasesAvailable: false,
        products: [],
        catalog: 'unavailable',
        consent: state,
      });

    const prompt = renderCommerceSection(adsOnly(consent({})));
    expect(CYRILLIC.test(prompt)).toBe(false);
    expect(structureTokens(prompt)).toEqual(structureTokens(ruPrompt));
    expect(prompt).toContain('has-consent');
    expect(prompt).toContain('Ads and analytics');
    expect(prompt).toContain('Ads enable free crystals ◆: the reward is credited for watching a video.');
    expect(prompt).toContain('You can decline ads');
    expect(prompt).toContain('stored locally on the device');
    expect(prompt).toContain('aria-label="Consent to ads and analytics"');
    expect(prompt).toContain('data-commerce-consent-block="prompt"');
    expect(prompt).toContain('data-commerce-consent="granted">Allow</button>');
    expect(prompt).toContain('data-commerce-consent="denied">Decline</button>');
    expect(prompt).toContain('data-commerce-reward');

    const granted = renderCommerceSection(adsOnly(consent({ state: 'granted' })));
    expect(CYRILLIC.test(granted)).toBe(false);
    expect(granted).toContain('data-commerce-consent-block="granted"');
    expect(granted).toContain(
      'Consent to ads and analytics granted. You can change this decision at any time.',
    );
    expect(granted).toContain('data-commerce-consent-change>Change consent</button>');

    const denied = renderCommerceSection(
      view({
        adsOnly: true,
        purchasesAvailable: false,
        products: [],
        catalog: 'unavailable',
        rewarded: null,
        consent: consent({ state: 'denied' }),
      }),
    );
    expect(CYRILLIC.test(denied)).toBe(false);
    expect(denied).toContain('data-commerce-consent-block="denied"');
    expect(denied).toContain('You declined ads and analytics. Ads are disabled and ad offers are hidden.');
    expect(denied).toContain('data-commerce-consent-change>Change consent</button>');
    expect(denied).not.toContain('data-commerce-reward');

    const withError = renderCommerceSection(
      adsOnly(consent({ state: 'prompt', error: 'Could not read consent settings. Ads are disabled.' })),
    );
    expect(CYRILLIC.test(withError)).toBe(false);
    expect(withError).toContain('role="alert"');
    expect(withError).toContain('Could not read consent settings. Ads are disabled.');
  });

  it('keeps Russian consent wording and hooks by default', () => {
    const html = renderCommerceSection(
      view({
        adsOnly: true,
        purchasesAvailable: false,
        products: [],
        catalog: 'unavailable',
        consent: { state: 'prompt', error: null },
      }),
    );
    expect(html).toContain('Реклама и аналитика');
    expect(html).toContain('Реклама нужна для бесплатных кристаллов ◆');
    expect(html).toContain('data-commerce-consent="granted">Разрешить</button>');
    expect(html).toContain('data-commerce-consent="denied">Отказаться</button>');
    expect(html).toContain('data-commerce-consent-block="prompt"');
  });
});
