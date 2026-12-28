import type {
  CommerceConsentView,
  CommerceNoticeView,
  CommerceProductView,
  CommerceRewardedView,
  CommerceView,
  HangarCommerce,
} from '../components/ui.types';
import { t } from '../../i18n';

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
    return (
      '<p class="commerce-state" role="status" aria-live="polite">' + t('commerce.catalog.loading') + '</p>'
    );
  }
  if (view.catalog === 'empty') {
    return (
      '<p class="commerce-state" role="status" aria-live="polite">' + t('commerce.catalog.empty') + '</p>'
    );
  }
  if (view.catalog === 'error') {
    return '<p class="commerce-state error" role="alert">' + t('commerce.catalog.error') + '</p>';
  }
  return '';
}

function productMarkup(product: CommerceProductView): string {
  const entitlement = product.kind === 'entitlement';
  const busy = product.busy;
  const disabled = !product.canBuy || busy || product.owned;
  const buttonLabel = busy
    ? t('commerce.product.busy')
    : product.owned
      ? t('commerce.product.owned')
      : t('commerce.product.buy');
  const ariaLabel = product.owned
    ? t('commerce.product.ariaOwned', { title: product.title })
    : busy
      ? t('commerce.product.ariaBusy', { title: product.title })
      : t('commerce.product.ariaBuy', {
          title: product.title,
          price: product.price,
          currency: product.currencyCode,
        });
  const priceText = product.price + ' ' + product.currencyCode;
  return (
    '<article class="commerce-card ' +
    (entitlement ? 'entitlement' : 'consumable') +
    '" data-commerce-product="' +
    escapeCommerceText(product.id) +
    '">' +
    '<div class="commerce-card-top"><span>' +
    (entitlement ? t('commerce.card.cosmetics') : t('commerce.card.crystals')) +
    '</span><small>' +
    (product.owned
      ? t('commerce.card.owned')
      : entitlement
        ? t('commerce.card.forever')
        : t('commerce.card.toBalance')) +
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
    '<div class="commerce-price" aria-label="' +
    escapeCommerceText(t('commerce.price.aria', { price: priceText })) +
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
    (rewarded.busy ? t('commerce.reward.showing') : t('commerce.reward.watch', { amount: rewarded.amount })) +
    '</button>'
  );
}

function consentMarkup(consent: CommerceConsentView): string {
  const error =
    consent.error !== null && consent.error.length > 0
      ? '<p class="commerce-consent-error" role="alert">' + escapeCommerceText(consent.error) + '</p>'
      : '';
  const heading = '<h4 id="commerceConsentTitle">' + t('commerce.consent.title') + '</h4>';
  if (consent.state === 'prompt') {
    return (
      '<section class="commerce-consent" data-commerce-consent-block="prompt" aria-labelledby="commerceConsentTitle">' +
      heading +
      '<p class="commerce-consent-copy">' +
      t('commerce.consent.copy') +
      '</p>' +
      error +
      '<div class="commerce-consent-actions" role="group" aria-label="' +
      t('commerce.consent.actionsAria') +
      '">' +
      '<button type="button" class="commerce-consent-button primary" data-commerce-consent="granted">' +
      t('commerce.consent.allow') +
      '</button>' +
      '<button type="button" class="commerce-consent-button" data-commerce-consent="denied">' +
      t('commerce.consent.decline') +
      '</button>' +
      '</div></section>'
    );
  }
  if (consent.state === 'denied') {
    return (
      '<section class="commerce-consent" data-commerce-consent-block="denied" aria-labelledby="commerceConsentTitle">' +
      heading +
      '<p class="commerce-consent-status" role="status">' +
      t('commerce.consent.denied') +
      '</p>' +
      error +
      '<button type="button" class="commerce-consent-change" data-commerce-consent-change>' +
      t('commerce.consent.change') +
      '</button>' +
      '</section>'
    );
  }
  return (
    '<section class="commerce-consent compact" data-commerce-consent-block="granted" aria-labelledby="commerceConsentTitle">' +
    heading +
    '<p class="commerce-consent-status" role="status">' +
    t('commerce.consent.granted') +
    '</p>' +
    error +
    '<button type="button" class="commerce-consent-change" data-commerce-consent-change>' +
    t('commerce.consent.change') +
    '</button>' +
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
      ? '<div class="commerce-reward"><div><b>' +
        t('commerce.reward.titleAdsOnly') +
        '</b>' +
        '<small>' +
        t('commerce.reward.subtitleAdsOnly') +
        '</small></div>' +
        rewardButtonMarkup(rewarded) +
        '</div>'
      : '';
  return (
    '<section class="commerce-panel commerce-panel-ads' +
    (consent ? ' has-consent' : '') +
    '" aria-labelledby="commerceTitle">' +
    '<div class="commerce-head"><div><h3 id="commerceTitle">' +
    t('commerce.reward.title') +
    '</h3>' +
    '<p>' +
    t('commerce.reward.subtitle') +
    '</p></div>' +
    '<div class="commerce-balance" title="' +
    t('commerce.balance.title') +
    '"><span aria-hidden="true">◆</span> <b>' +
    String(view.balance) +
    '</b><small>' +
    t('commerce.balance.onAccount') +
    '</small></div></div>' +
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
      '<div><b>' +
      t('commerce.reward.title') +
      '</b><small>' +
      t('commerce.reward.subtitleFull') +
      '</small></div>' +
      rewardButtonMarkup(view.rewarded) +
      '</div>'
    : '';
  const unavailableProducts =
    !view.purchasesAvailable && view.rewarded !== null
      ? '<p class="commerce-state">' + t('commerce.unavailable.purchases') + '</p>'
      : '';
  return (
    '<section class="commerce-panel" aria-labelledby="commerceTitle">' +
    '<div class="commerce-head"><div><h3 id="commerceTitle">' +
    t('commerce.title') +
    '</h3>' +
    '<p>' +
    t('commerce.subtitle') +
    '</p></div>' +
    '<div class="commerce-balance" title="' +
    t('commerce.balance.title') +
    '"><span aria-hidden="true">◆</span> <b>' +
    String(view.balance) +
    '</b><small>' +
    t('commerce.balance.onAccount') +
    '</small></div></div>' +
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
