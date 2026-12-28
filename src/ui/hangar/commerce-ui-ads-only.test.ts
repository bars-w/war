import { describe, expect, it } from 'vitest';
import type { CommerceView } from '../components/ui.types';
import { renderCommerceSection } from './commerce-ui';

function adsOnlyView(overrides: Partial<CommerceView> = {}): CommerceView {
  return {
    visible: true,
    status: 'ready',
    adsOnly: true,
    purchasesAvailable: false,
    catalog: 'unavailable',
    products: [],
    rewarded: { amount: 15, busy: false, canWatch: true },
    notice: null,
    restoring: false,
    balance: 30,
    ...overrides,
  };
}

describe('ads-only storefront renderer (VK without payments)', () => {
  it('renders only the rewarded block, balance and notice with no catalog, cards, prices or buy buttons', () => {
    const html = renderCommerceSection(adsOnlyView());
    expect(html).toContain('commerce-panel-ads');
    expect(html).toContain('Бесплатные кристаллы за просмотр');
    expect(html).toContain('◆</span> <b>30</b>');
    expect(html).toContain('data-commerce-reward');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).toContain('Награда начисляется после подтверждённого показа рекламы.');
    for (const forbidden of [
      'data-commerce-buy',
      'commerce-card',
      'commerce-grid',
      'commerce-price',
      'Купить',
      'Премиум-валюта',
      'Покупка наборов',
      'Загружаем витрину',
      'Товары пока не настроены',
    ]) {
      expect(html).not.toContain(forbidden);
    }
  });

  it('hides the whole section when not visible or when no rewarded ad is ready', () => {
    expect(renderCommerceSection(adsOnlyView({ visible: false }))).toBe('');
    expect(renderCommerceSection(adsOnlyView({ rewarded: null }))).toBe('');
  });

  it('disables the rewarded button while busy and shows status/alert notices', () => {
    const busy = renderCommerceSection(
      adsOnlyView({ rewarded: { amount: 15, busy: true, canWatch: false } }),
    );
    expect(busy).toContain('Показ рекламы…');
    expect(busy).toMatch(/data-commerce-reward[^>]*disabled/);
    expect(busy).toContain('aria-busy="true"');

    const success = renderCommerceSection(
      adsOnlyView({ notice: { tone: 'success', message: 'Награда +15 ◆ начислена.' } }),
    );
    expect(success).toContain('role="status"');
    expect(success).toContain('Награда +15 ◆ начислена.');

    const failure = renderCommerceSection(
      adsOnlyView({
        notice: { tone: 'error', message: 'Не удалось показать рекламу. Награда не начислена.' },
      }),
    );
    expect(failure).toContain('role="alert"');
    expect(failure).toContain('Награда не начислена.');

    const gated = renderCommerceSection(
      adsOnlyView({ rewarded: { amount: 15, busy: false, canWatch: false } }),
    );
    expect(gated).toMatch(/data-commerce-reward[^>]*disabled/);
  });

  it('keeps the Playgama/full storefront branch unchanged when adsOnly is absent', () => {
    const full = renderCommerceSection({
      visible: true,
      status: 'ready',
      purchasesAvailable: false,
      catalog: 'unavailable',
      products: [],
      rewarded: { amount: 15, busy: false, canWatch: true },
      notice: null,
      restoring: false,
      balance: 0,
    });
    expect(full).toContain('Премиум-валюта');
    expect(full).toContain('Покупка наборов кристаллов на этой площадке недоступна.');
    expect(full).toContain('Смотреть рекламу +15 ◆');
    expect(full).not.toContain('data-commerce-buy');
  });
});
