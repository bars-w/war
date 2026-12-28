import { describe, expect, it } from 'vitest';
import type { CommerceView, HangarCommerce } from '../components/ui.types';
import { bindCommerceActions, renderCommerceSection } from './commerce-ui';

function androidView(overrides: Partial<CommerceView> = {}): CommerceView {
  return {
    visible: true,
    status: 'ready',
    adsOnly: true,
    purchasesAvailable: false,
    catalog: 'unavailable',
    products: [],
    rewarded: null,
    notice: null,
    restoring: false,
    balance: 20,
    consent: { state: 'prompt', error: null },
    ...overrides,
  };
}

describe('Android ads-only consent storefront renderer', () => {
  it('renders the explicit «Реклама и аналитика» prompt without any ad or purchase button', () => {
    const html = renderCommerceSection(androidView());
    expect(html).toContain('commerce-panel-ads');
    expect(html).toContain('has-consent');
    expect(html).toContain('Реклама и аналитика');
    expect(html).toContain('data-commerce-consent-block="prompt"');
    expect(html).toContain('бесплатных кристаллов');
    expect(html).toContain('можно отказаться');
    expect(html).toContain('хранится локально');
    expect(html).toContain('изменить');
    expect(html).toContain('data-commerce-consent="granted"');
    expect(html).toContain('data-commerce-consent="denied"');
    expect(html).toContain('>Разрешить<');
    expect(html).toContain('>Отказаться<');
    expect(html).toContain('aria-labelledby="commerceConsentTitle"');
    expect(html).toContain('id="commerceConsentTitle"');
    expect(html).toContain('role="group"');
    expect(html).toContain('type="button"');
    expect(html).toContain('◆</span> <b>20</b>');
    for (const forbidden of [
      'data-commerce-reward',
      'Смотреть рекламу',
      'data-commerce-buy',
      'commerce-card',
      'commerce-grid',
      'commerce-price',
      'Купить',
      'data-commerce-consent-change',
    ]) {
      expect(html).not.toContain(forbidden);
    }
  });

  it('shows granted status together with the rewarded button and a change-consent action', () => {
    const html = renderCommerceSection(
      androidView({
        consent: { state: 'granted', error: null },
        rewarded: { amount: 15, busy: false, canWatch: true },
      }),
    );
    expect(html).toContain('data-commerce-consent-block="granted"');
    expect(html).toContain('Согласие на рекламу и аналитику получено');
    expect(html).toContain('role="status"');
    expect(html).toContain('data-commerce-consent-change');
    expect(html).toContain('Изменить согласие');
    expect(html).toContain('data-commerce-reward');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).not.toContain('data-commerce-consent="granted"');
    expect(html).not.toContain('data-commerce-consent="denied"');
    expect(html).not.toContain('data-commerce-buy');
  });

  it('shows a neutral denied status with change action and hides every ad button', () => {
    const html = renderCommerceSection(
      androidView({ consent: { state: 'denied', error: null }, rewarded: null }),
    );
    expect(html).toContain('data-commerce-consent-block="denied"');
    expect(html).toContain('Вы отказались от рекламы и аналитики');
    expect(html).toContain('Реклама отключена');
    expect(html).toContain('role="status"');
    expect(html).toContain('data-commerce-consent-change');
    expect(html).toContain('Изменить согласие');
    expect(html).not.toContain('data-commerce-consent="granted"');
    expect(html).not.toContain('data-commerce-consent="denied"');
    expect(html).not.toContain('data-commerce-reward');
    expect(html).not.toContain('Смотреть рекламу');
    expect(html).not.toContain('data-commerce-buy');
  });

  it('renders a granted consent block without rewarded when the rewarded id is not configured', () => {
    const html = renderCommerceSection(
      androidView({ consent: { state: 'granted', error: null }, rewarded: null }),
    );
    expect(html).toContain('data-commerce-consent-block="granted"');
    expect(html).not.toContain('data-commerce-reward');
    expect(html).not.toContain('Смотреть рекламу');
  });

  it('renders storage errors as an escaped alert without raw markup', () => {
    const html = renderCommerceSection(
      androidView({
        consent: { state: 'prompt', error: 'Не удалось сохранить согласие. <b>Реклама не включена.</b>' },
      }),
    );
    expect(html).toContain('class="commerce-consent-error" role="alert"');
    expect(html).toContain('&lt;b&gt;Реклама не включена.&lt;/b&gt;');
    expect(html).not.toContain('<b>Реклама не включена.</b>');
    expect(html).toContain('data-commerce-consent="granted"');

    const deniedError = renderCommerceSection(
      androidView({
        consent: { state: 'denied', error: 'Не удалось сохранить отказ. Реклама отключена.' },
      }),
    );
    expect(deniedError).toContain('role="alert"');
    expect(deniedError).toContain('Не удалось сохранить отказ');
    expect(deniedError).toContain('data-commerce-consent-change');
  });

  it('keeps VK/Playgama ads-only markup unchanged when no consent slice is present', () => {
    const html = renderCommerceSection({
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
    });
    expect(html).toContain('Бесплатные кристаллы за просмотр');
    expect(html).toContain('data-commerce-reward');
    expect(html).toContain('Смотреть рекламу +15 ◆');
    expect(html).not.toContain('has-consent');
    expect(html).not.toContain('Реклама и аналитика');
    expect(html).not.toContain('data-commerce-consent');
    expect(renderCommerceSection(androidView({ visible: false }))).toBe('');
    expect(renderCommerceSection(androidView({ consent: undefined, rewarded: null }))).toBe('');
  });

  it('binds consent allow/deny/change buttons to the optional commerce actions', () => {
    type FakeElement = { dataset: Record<string, string>; onclick: (() => void) | null };
    const buy: FakeElement = { dataset: { commerceBuy: 'crystals_80' }, onclick: null };
    const reward: FakeElement = { dataset: {}, onclick: null };
    const allow: FakeElement = { dataset: { commerceConsent: 'granted' }, onclick: null };
    const deny: FakeElement = { dataset: { commerceConsent: 'denied' }, onclick: null };
    const invalid: FakeElement = { dataset: { commerceConsent: 'invalid' }, onclick: null };
    const change: FakeElement = { dataset: {}, onclick: null };
    const root = {
      querySelectorAll(selector: string) {
        if (selector === '[data-commerce-buy]') return [buy];
        if (selector === '[data-commerce-reward]') return [reward];
        if (selector === '[data-commerce-consent]') return [allow, deny, invalid];
        if (selector === '[data-commerce-consent-change]') return [change];
        return [];
      },
    } as unknown as HTMLElement;
    const calls: string[] = [];
    const commerce: HangarCommerce = {
      view: () => androidView(),
      subscribe: () => () => {},
      open: () => {},
      buy: (productId) => {
        calls.push('buy:' + productId);
      },
      watchRewarded: () => {
        calls.push('watch');
      },
      decideConsent: (decision) => {
        calls.push('consent:' + decision);
      },
      changeConsent: () => {
        calls.push('change');
      },
    };
    bindCommerceActions(root, commerce);
    buy.onclick?.();
    reward.onclick?.();
    allow?.onclick?.();
    deny.onclick?.();
    invalid.onclick?.();
    change.onclick?.();
    expect(calls).toEqual(['buy:crystals_80', 'watch', 'consent:granted', 'consent:denied', 'change']);
  });
});
