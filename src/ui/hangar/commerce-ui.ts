import type {
  CommerceConsentView,
  CommerceNoticeView,
  CommerceProductView,
  CommerceRewardedView,
  CommerceView,
  HangarCommerce,
} from '../components/ui.types';

export function escapeCommerceText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function noticeMarkup(notice: CommerceNoticeView | null): string {
  if (!notice) {
    return '<div class="commerce-notice" role="status" aria-live="polite" aria-atomic="true" hidden></div>';
  }
  const alert = notice.tone === 'error';
  const role = alert ? 'alert' : 'status';
  const live = alert ? 'assertive' : 'polite';
  return (
    '<div class="commerce-notice ' +
    notice.tone +
    '" role="' +
    role +
    '" aria-live="' +
    live +
    '" aria-atomic="true">' +
    escapeCommerceText(notice.message) +
    '</div>'
  );
}

function catalogMessage(view: CommerceView): string {
  if (view.catalog === 'loading') {
    return '<p class="commerce-state" role="status" aria-live="polite">Загружаем витрину…</p>';
  }
  if (view.catalog === 'empty') {
    return (
      '<p class="commerce-state" role="status" aria-live="polite">' +
      'Товары пока не настроены. Загляните позже.' +
      '</p>'
    );
  }
  if (view.catalog === 'error') {
    return (
      '<p class="commerce-state error" role="alert">' +
      'Не удалось загрузить витрину. Попробуйте открыть магазин позже.' +
      '</p>'
    );
  }
  return '';
}

function productMarkup(product: CommerceProductView): string {
  const entitlement = product.kind === 'entitlement';
  const busy = product.busy;
  const disabled = !product.canBuy || busy || product.owned;
  const buttonLabel = busy ? 'Обработка…' : product.owned ? 'В коллекции' : 'Купить';
  const ariaLabel = product.owned
    ? '«' + product.title + '» уже в коллекции'
    : busy
      ? '«' + product.title + '» — покупка обрабатывается'
      : 'Купить «' + product.title + '» за ' + product.price + ' ' + product.currencyCode;
  return (
    '<article class="commerce-card ' +
    (entitlement ? 'entitlement' : 'consumable') +
    '" data-commerce-product="' +
    escapeCommerceText(product.id) +
    '">' +
    '<div class="commerce-card-top"><span>' +
    (entitlement ? 'КОСМЕТИКА' : 'КРИСТАЛЛЫ') +
    '</span><small>' +
    (product.owned ? 'В КОЛЛЕКЦИИ' : entitlement ? 'НАВСЕГДА' : 'НА БАЛАНС') +
    '</small></div>' +
    '<div class="commerce-gem' +
    (entitlement ? ' paint' : '') +
    '" aria-hidden="true">' +
    (entitlement ? '✦' : '◆') +
    '</div>' +
    '<div class="commerce-card-body"><h4>' +
    escapeCommerceText(product.title) +
    '</h4><div class="commerce-benefit">' +
    escapeCommerceText(product.benefit) +
    '</div>' +
    (product.description.length > 0
      ? '<p class="commerce-desc">' + escapeCommerceText(product.description) + '</p>'
      : '') +
    '</div>' +
    '<div class="commerce-price" aria-label="Цена по каталогу: ' +
    escapeCommerceText(product.price + ' ' + product.currencyCode) +
    '"><b>' +
    escapeCommerceText(product.price) +
    '</b> <span>' +
    escapeCommerceText(product.currencyCode) +
    '</span></div>' +
    '<button type="button" class="commerce-buy' +
    (product.canBuy && !busy && !product.owned ? ' primary' : '') +
    '" data-commerce-buy="' +
    escapeCommerceText(product.id) +
    '" aria-label="' +
    escapeCommerceText(ariaLabel) +
    '" aria-busy="' +
    String(busy) +
    '"' +
    (disabled ? ' disabled' : '') +
    '>' +
    buttonLabel +
    '</button>' +
    '</article>'
  );
}

function rewardButtonMarkup(rewarded: CommerceRewardedView): string {
  return (
    '<button type="button" class="commerce-reward-button" data-commerce-reward' +
    (!rewarded.canWatch || rewarded.busy ? ' disabled' : '') +
    ' aria-busy="' +
    String(rewarded.busy) +
    '">' +
    (rewarded.busy ? 'Показ рекламы…' : 'Смотреть рекламу +' + rewarded.amount + ' ◆') +
    '</button>'
  );
}

function consentMarkup(consent: CommerceConsentView): string {
  const error =
    consent.error !== null && consent.error.length > 0
      ? '<p class="commerce-consent-error" role="alert">' + escapeCommerceText(consent.error) + '</p>'
      : '';
  const heading = '<h4 id="commerceConsentTitle">Реклама и аналитика</h4>';
  if (consent.state === 'prompt') {
    return (
      '<section class="commerce-consent" data-commerce-consent-block="prompt" aria-labelledby="commerceConsentTitle">' +
      heading +
      '<p class="commerce-consent-copy">Реклама нужна для бесплатных кристаллов ◆: награда начисляется за просмотр ролика. ' +
      'Согласие также разрешает работу аналитики. От рекламы можно отказаться — бой и остальные функции игры от этого не зависят. ' +
      'Выбор хранится локально на устройстве, его можно изменить в любой момент.</p>' +
      error +
      '<div class="commerce-consent-actions" role="group" aria-label="Согласие на рекламу и аналитику">' +
      '<button type="button" class="commerce-consent-button primary" data-commerce-consent="granted">Разрешить</button>' +
      '<button type="button" class="commerce-consent-button" data-commerce-consent="denied">Отказаться</button>' +
      '</div></section>'
    );
  }
  if (consent.state === 'denied') {
    return (
      '<section class="commerce-consent" data-commerce-consent-block="denied" aria-labelledby="commerceConsentTitle">' +
      heading +
      '<p class="commerce-consent-status" role="status">Вы отказались от рекламы и аналитики. Реклама отключена, рекламные предложения скрыты.</p>' +
      error +
      '<button type="button" class="commerce-consent-change" data-commerce-consent-change>Изменить согласие</button>' +
      '</section>'
    );
  }
  return (
    '<section class="commerce-consent compact" data-commerce-consent-block="granted" aria-labelledby="commerceConsentTitle">' +
    heading +
    '<p class="commerce-consent-status" role="status">Согласие на рекламу и аналитику получено. Решение можно изменить в любой момент.</p>' +
    error +
    '<button type="button" class="commerce-consent-change" data-commerce-consent-change>Изменить согласие</button>' +
    '</section>'
  );
}

/**
 * Ads-only storefront (VK without VK Payments, Android without billing): no
 * catalog, product cards, prices or buy buttons exist because there is no
 * purchases port. Android additionally renders its explicit consent block;
 * VK/Playgama views have no `consent` slice and keep the exact same markup.
 */
function adsOnlyMarkup(view: CommerceView, rewarded: CommerceRewardedView | null): string {
  const consent = view.consent ? consentMarkup(view.consent) : '';
  const reward =
    rewarded !== null
      ? '<div class="commerce-reward"><div><b>Реклама за кристаллы</b>' +
        '<small>Смотрите ролик по желанию и получайте кристаллы на баланс.</small></div>' +
        rewardButtonMarkup(rewarded) +
        '</div>'
      : '';
  return (
    '<section class="commerce-panel commerce-panel-ads' +
    (consent ? ' has-consent' : '') +
    '" aria-labelledby="commerceTitle">' +
    '<div class="commerce-head"><div><h3 id="commerceTitle">Бесплатные кристаллы за просмотр</h3>' +
    '<p>Награда начисляется после подтверждённого показа рекламы. Не влияет на бой.</p></div>' +
    '<div class="commerce-balance" title="Баланс кристаллов"><span aria-hidden="true">◆</span> <b>' +
    String(view.balance) +
    '</b><small>на счету</small></div></div>' +
    noticeMarkup(view.notice) +
    consent +
    reward +
    '</section>'
  );
}

/**
 * Pure HTML for the optional premium section of the store. Returns an empty
 * string when commerce is unsupported/unavailable, so web and previews without
 * payments/ads keep the original storefront untouched.
 */
export function renderCommerceSection(view: CommerceView): string {
  if (!view.visible) return '';
  if (view.adsOnly === true) {
    const hasConsent = view.consent !== undefined && view.consent !== null;
    if (view.rewarded === null && !hasConsent) return '';
    return adsOnlyMarkup(view, view.rewarded);
  }
  const products =
    view.products.length > 0
      ? '<div class="commerce-grid">' + view.products.map(productMarkup).join('') + '</div>'
      : '';
  const rewarded = view.rewarded
    ? '<div class="commerce-reward">' +
      '<div><b>Бесплатные кристаллы за просмотр</b><small>Награда начисляется только после полного просмотра рекламы. Не влияет на бой.</small></div>' +
      rewardButtonMarkup(view.rewarded) +
      '</div>'
    : '';
  const unavailableProducts =
    !view.purchasesAvailable && view.rewarded !== null
      ? '<p class="commerce-state">Покупка наборов кристаллов на этой площадке недоступна.</p>'
      : '';
  return (
    '<section class="commerce-panel" aria-labelledby="commerceTitle">' +
    '<div class="commerce-head"><div><h3 id="commerceTitle">Премиум-валюта</h3>' +
    '<p>Кристаллы и косметические окраски. Не дают преимущества в бою.</p></div>' +
    '<div class="commerce-balance" title="Баланс кристаллов"><span aria-hidden="true">◆</span> <b>' +
    String(view.balance) +
    '</b><small>на счету</small></div></div>' +
    noticeMarkup(view.notice) +
    catalogMessage(view) +
    unavailableProducts +
    products +
    rewarded +
    '</section>'
  );
}

/** Binds storefront clicks to the controller commands (no SDK access in UI). */
export function bindCommerceActions(root: HTMLElement, commerce: HangarCommerce): void {
  root.querySelectorAll<HTMLElement>('[data-commerce-buy]').forEach((element) => {
    element.onclick = () => {
      const productId = element.dataset.commerceBuy;
      if (productId) commerce.buy(productId);
    };
  });
  root.querySelectorAll<HTMLElement>('[data-commerce-reward]').forEach((element) => {
    element.onclick = () => {
      commerce.watchRewarded();
    };
  });
  root.querySelectorAll<HTMLElement>('[data-commerce-consent]').forEach((element) => {
    element.onclick = () => {
      const decision = element.dataset.commerceConsent;
      if (decision === 'granted' || decision === 'denied') commerce.decideConsent?.(decision);
    };
  });
  root.querySelectorAll<HTMLElement>('[data-commerce-consent-change]').forEach((element) => {
    element.onclick = () => {
      commerce.changeConsent?.();
    };
  });
}
