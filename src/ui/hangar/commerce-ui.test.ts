import { describe, expect, it } from 'vitest';
import { renderCommerceSection } from './commerce-ui';
import type { CommerceProductView, CommerceView } from '../components/ui.types';

function product(overrides: Partial<CommerceProductView> = {}): CommerceProductView {
  return {
    id: 'crystals_80',
    title: 'Набор кристаллов 80',
    description: 'Для косметики в магазине',
    price: '1,99',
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

describe('premium storefront renderer', () => {
  it('renders nothing when commerce is unavailable or hidden', () => {
    expect(
      renderCommerceSection(view({ visible: false, products: [], rewarded: null, catalog: 'unavailable' })),
    ).toBe('');
  });

  it('renders SDK price, currency, title, description and explicit buy/reward buttons', () => {
    const html = renderCommerceSection(view());
    expect(html).toContain('Премиум-валюта');
    expect(html).toContain('Набор кристаллов 80');
    expect(html).toContain('Для косметики в магазине');
    expect(html).toContain('>1,99<');
    expect(html).toContain('>USD<');
    expect(html).toContain('data-commerce-buy="crystals_80"');
    expect(html).toContain('>Купить<');
    expect(html).toContain('+80 ◆');
    expect(html).toContain('data-commerce-reward');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).toContain('◆</span> <b>160</b>');
    expect(html).toContain('aria-labelledby="commerceTitle"');
    expect(html).toContain('id="commerceTitle"');
    expect(html).toContain('type="button"');
  });

  it('uses status and alert live regions for notices and catalog errors', () => {
    const success = renderCommerceSection(view({ notice: { tone: 'success', message: 'Начислено +80 ◆.' } }));
    expect(success).toContain('role="status"');
    expect(success).toContain('aria-live="polite"');
    expect(success).toContain('Начислено +80 ◆.');

    const failure = renderCommerceSection(
      view({ notice: { tone: 'error', message: 'Покупка не подтверждена.' } }),
    );
    expect(failure).toContain('role="alert"');
    expect(failure).toContain('aria-live="assertive"');
    expect(failure).toContain('Покупка не подтверждена.');

    const catalogError = renderCommerceSection(view({ catalog: 'error', products: [], notice: null }));
    expect(catalogError).toContain('Не удалось загрузить витрину');
    expect(catalogError).toContain('role="alert"');
    expect(catalogError).not.toContain('data-commerce-buy');
  });

  it('shows loading and empty catalog messages instead of fake products', () => {
    const loading = renderCommerceSection(view({ catalog: 'loading', products: [], rewarded: null }));
    expect(loading).toContain('Загружаем витрину');
    expect(loading).toContain('role="status"');
    expect(loading).not.toContain('data-commerce-buy');
    expect(loading).not.toContain('data-commerce-reward');

    const empty = renderCommerceSection(view({ catalog: 'empty', products: [], rewarded: null }));
    expect(empty).toContain('Товары пока не настроены');
    expect(empty).not.toContain('data-commerce-buy');

    const noCommerce = renderCommerceSection(
      view({
        visible: false,
        catalog: 'unavailable',
        purchasesAvailable: false,
        products: [],
        rewarded: null,
      }),
    );
    expect(noCommerce).toBe('');
  });

  it('disables buy buttons while busy, unavailable or already owned', () => {
    const busy = renderCommerceSection(view({ products: [product({ busy: true, canBuy: false })] }));
    expect(busy).toContain('Обработка…');
    expect(busy).toMatch(/data-commerce-buy="crystals_80"[^>]*disabled/);
    expect(busy).toMatch(/aria-busy="true"/);

    const owned = renderCommerceSection(
      view({
        products: [
          product({
            id: 'paint_polar_night',
            kind: 'entitlement',
            title: 'Полярная ночь',
            owned: true,
            canBuy: false,
            benefit: 'Окраска «Полярная ночь»',
          }),
        ],
      }),
    );
    expect(owned).toContain('В коллекции');
    expect(owned).toContain('КОСМЕТИКА');
    expect(owned).toMatch(/data-commerce-buy="paint_polar_night"[^>]*disabled/);
  });

  it('adds a disabled attribute for busy/unavailable rewarded buttons and hides unsupported ones', () => {
    const busy = renderCommerceSection(view({ rewarded: { amount: 15, busy: true, canWatch: false } }));
    expect(busy).toContain('Показ рекламы…');
    expect(busy).toMatch(/data-commerce-reward[^>]*disabled/);
    const noAds = renderCommerceSection(view({ rewarded: null }));
    expect(noAds).not.toContain('data-commerce-reward');
    expect(noAds).not.toContain('Смотреть рекламу');
  });

  it('shows the rewarded-only section with an honest note when purchases are unsupported', () => {
    const html = renderCommerceSection(
      view({
        purchasesAvailable: false,
        catalog: 'unavailable',
        products: [],
        rewarded: { amount: 15, busy: false, canWatch: true },
      }),
    );
    expect(html).toContain('Премиум-валюта');
    expect(html).toContain('Покупка наборов кристаллов на этой площадке недоступна.');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).not.toContain('data-commerce-buy');
  });

  it('escapes SDK-provided catalog text and product ids', () => {
    const html = renderCommerceSection(
      view({
        products: [
          product({
            id: 'x" onmouseover="evil',
            title: '<img src=x onerror=alert(1)>',
            description: '<script>alert(2)</script>',
            price: '<b>free</b>',
            currencyCode: '"USD"',
          }),
        ],
      }),
    );
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
    expect(html).toContain('data-commerce-buy="x&quot; onmouseover=&quot;evil"');
    expect(html).toContain('&lt;b&gt;free&lt;/b&gt;');
    expect(html).toContain('&quot;USD&quot;');
  });
});
