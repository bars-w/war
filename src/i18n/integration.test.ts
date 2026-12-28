import { afterEach, describe, expect, it } from 'vitest';
import { resetLocale, setLocale } from './index';
import { CommerceController } from '../app/commerce-controller';
import { createAndroidCommerce } from '../app/commerce-android';
import {
  buildOnlineResult,
  noticeFromAuthError,
  noticeFromClientError,
  noticeFromCommandRejection,
  noticeFromPlaybackFault,
  noticeFromVkAuthFailure,
} from '../app/online-controller';
import { formatOnlineConnectionNotice } from '../app/online-connection';
import {
  PLAYGAMA_RATING_UNAVAILABLE_MESSAGE,
  PlaygamaOnlineDriver,
  buildPlaygamaResultView,
  noticeFromPlaygamaError,
} from '../app/playgama-online-driver';
import { OnlineAuthError, type OnlineAuthErrorCode } from '../features/online/auth-client';
import { PlaygamaMultiplayerError } from '../features/online/playgama-multiplayer-port';
import { PlaygamaRoomSessionError } from '../features/online/playgama-room-session';
import type { MatchEndMessage, MatchEndRating, MatchMode, MatchOutcome } from '../features/online/protocol';
import type { PlaygamaMatchEnd, PlaygamaMatchMode } from '../features/online/playgama-room-protocol';
import type { PlaygamaMatchRatingResult } from '../app/playgama-online-driver';
import { CareerStore } from '../features/career/career.store';
import type { CareerStorage } from '../features/career/career.store';
import type { CommerceGrantMap } from '../features/monetization/commerce-config';
import type {
  AdCapabilities,
  AdOutcome,
  AdsPort,
  BannerOutcome,
  ConsumeStatus,
  PurchaseCapabilities,
  PurchaseGrant,
  PurchaseOutcome,
  PurchasesPort,
  ServiceStatus,
  StoreProduct,
} from '../platform/contracts/commerce';
import { renderCommerceSection } from '../ui/hangar/commerce-ui';

const CYRILLIC = /[\u0400-\u04FF]/;
const NOW = Date.UTC(2026, 11, 29, 2, 0, 0);

afterEach(() => {
  resetLocale();
});

function expectNoCyrillic(value: unknown, label: string): void {
  expect(CYRILLIC.test(JSON.stringify(value)), label).toBe(false);
}

async function settle(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

class MemoryStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  failReads = false;
  getItem(key: string): string | null {
    if (this.failReads) throw new Error('RAW_STORAGE_SECRET');
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (value === '') this.data.delete(key);
    else this.data.set(key, value);
  }
}

class FakeAds implements AdsPort {
  status: ServiceStatus = 'ready';
  caps: AdCapabilities = { interstitial: true, rewarded: true, banner: false };
  nextOutcome: ((requestId: string) => AdOutcome) | null = null;
  readonly rewardedCalls: string[] = [];
  capabilities(): AdCapabilities {
    return this.caps;
  }
  showInterstitial(requestId: string): Promise<AdOutcome> {
    return Promise.resolve({ requestId, status: 'unavailable' });
  }
  showRewarded(requestId: string): Promise<AdOutcome> {
    this.rewardedCalls.push(requestId);
    return Promise.resolve(
      this.nextOutcome ? this.nextOutcome(requestId) : { requestId, status: 'completed' },
    );
  }
  showBanner(): Promise<BannerOutcome> {
    return Promise.resolve({ status: 'unavailable' });
  }
  hideBanner(): Promise<void> {
    return Promise.resolve();
  }
}

class FakePurchases implements PurchasesPort {
  status: ServiceStatus = 'ready';
  caps: PurchaseCapabilities = { catalog: true, purchase: true, restore: true, consume: true };
  readonly products: readonly StoreProduct[] = [
    {
      id: 'crystals_80',
      title: 'Starter Pack 80',
      description: 'Crystals for cosmetics',
      price: '1.99',
      currencyCode: 'USD',
    },
    {
      id: 'paint_polar_night',
      title: 'Polar Night',
      description: 'Cosmetic paint',
      price: '4.99',
      currencyCode: 'USD',
    },
  ];
  nextOutcome: (productId: string) => PurchaseOutcome = () => ({ status: 'failed' });
  restoreGrants: readonly PurchaseGrant[] = [];
  readonly consumed: PurchaseGrant[] = [];
  capabilities(): PurchaseCapabilities {
    return this.caps;
  }
  listProducts(): Promise<readonly StoreProduct[]> {
    return Promise.resolve(this.products);
  }
  purchase(productId: string): Promise<PurchaseOutcome> {
    return Promise.resolve(this.nextOutcome(productId));
  }
  restore(): Promise<readonly PurchaseGrant[]> {
    return Promise.resolve(this.restoreGrants);
  }
  consume(grant: PurchaseGrant): Promise<ConsumeStatus> {
    this.consumed.push(grant);
    return Promise.resolve('consumed');
  }
}

const grantMap: CommerceGrantMap = {
  crystals_80: { kind: 'consumable', currency: 'premium', amount: 80 },
  paint_polar_night: { kind: 'entitlement', entitlementId: 'paint:polar_night' },
};

function setupCommerce() {
  const storage = new MemoryStorage();
  const career = new CareerStore(storage, { now: () => NOW });
  const ads = new FakeAds();
  const purchases = new FakePurchases();
  let requests = 0;
  const controller = new CommerceController({
    ads,
    purchases,
    career,
    grantMap,
    rewarded: { productId: 'rewarded_ad', amount: 15 },
    createRequestId: () => 'req-' + String(++requests),
  });
  return { career, ads, purchases, controller };
}

describe('English commerce runtime messages', () => {
  it('renders EN storefront products with localized benefits/paint names while keeping SKU, prices and currency', async () => {
    setLocale('en-US');
    const { controller } = setupCommerce();
    await controller.start();
    const view = controller.view();
    expectNoCyrillic(view, 'commerce view');
    expect(view.products.map((item) => item.id)).toEqual(['crystals_80', 'paint_polar_night']);
    expect(view.products[0]).toMatchObject({
      title: 'Starter Pack 80',
      description: 'Crystals for cosmetics',
      price: '1.99',
      currencyCode: 'USD',
      kind: 'consumable',
      benefit: '+80 ◆',
    });
    expect(view.products[1]).toMatchObject({
      title: 'Polar Night',
      description: 'Cosmetic paint',
      price: '4.99',
      currencyCode: 'USD',
      kind: 'entitlement',
      benefit: 'Paint “Polar Night”',
      owned: false,
    });
    const html = renderCommerceSection(view);
    expect(CYRILLIC.test(html)).toBe(false);
    expect(html).toContain('Premium currency');
    expect(html).toContain('Paint “Polar Night”');
    expect(html).toContain('Watch ad +15 ◆');
    expect(html).toContain('>Buy<');
  });

  it('credits purchases/rewards and reports every outcome notice in English without Cyrillic', async () => {
    setLocale('en');
    const { controller, purchases, ads, career } = setupCommerce();
    await controller.start();

    purchases.nextOutcome = () => ({
      status: 'purchased',
      grant: {
        kind: 'consumable',
        productId: 'crystals_80',
        currency: 'premium',
        amount: 80,
        transactionId: 'tx-1',
      },
    });
    controller.buy('crystals_80');
    expect(controller.view().notice).toEqual({ tone: 'busy', message: 'Processing purchase…' });
    await settle();
    expect(controller.view().notice).toEqual({ tone: 'success', message: 'Credited +80 ◆.' });
    expect(career.view.meta.crystals).toBe(80);
    expect(purchases.consumed).toHaveLength(1);
    expectNoCyrillic(controller.view(), 'credited consumable notice');

    purchases.nextOutcome = () => ({
      status: 'purchased',
      grant: {
        kind: 'entitlement',
        productId: 'paint_polar_night',
        entitlementId: 'paint:polar_night',
        transactionId: 'tx-2',
      },
    });
    controller.buy('paint_polar_night');
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'success',
      message: 'Paint “Polar Night” added to your collection.',
    });
    expect(career.view.owned).toContain(10);
    expectNoCyrillic(controller.view(), 'credited entitlement notice');

    purchases.nextOutcome = () => ({ status: 'failed' });
    controller.buy('crystals_80');
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'error',
      message: 'Purchase not confirmed. Balance unchanged.',
    });
    expectNoCyrillic(controller.view(), 'failed purchase notice');

    purchases.nextOutcome = () => ({ status: 'pending' });
    controller.buy('crystals_80');
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message:
        'Payment is still being processed. If the purchase completes, it will be restored the next time you open the shop.',
    });
    expectNoCyrillic(controller.view(), 'pending purchase notice');

    purchases.nextOutcome = () => ({ status: 'cancelled' });
    controller.buy('crystals_80');
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Purchase canceled. No crystals were credited.',
    });
    expectNoCyrillic(controller.view(), 'cancelled purchase notice');

    purchases.nextOutcome = () => ({ status: 'unavailable' });
    controller.buy('crystals_80');
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Purchases are currently unavailable. Balance unchanged.',
    });
    expectNoCyrillic(controller.view(), 'unavailable purchase notice');

    purchases.nextOutcome = () => ({ status: 'failed', errorCode: 'missing_transaction_id' });
    controller.buy('crystals_80');
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'error',
      message: 'The platform did not return a purchase ID. Nothing was credited — contact support.',
    });
    expectNoCyrillic(controller.view(), 'missing transaction notice');

    controller.watchRewarded();
    expect(controller.view().notice).toEqual({ tone: 'busy', message: 'Showing ad…' });
    await settle();
    expect(controller.view().notice).toEqual({ tone: 'success', message: 'Reward +15 ◆ credited.' });
    expectNoCyrillic(controller.view(), 'reward notice');

    ads.nextOutcome = (requestId) => ({ requestId, status: 'dismissed' });
    controller.watchRewarded();
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'The ad was closed early. No reward credited.',
    });
    expectNoCyrillic(controller.view(), 'dismissed ad notice');

    ads.nextOutcome = (requestId) => ({ requestId, status: 'unavailable' });
    controller.watchRewarded();
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'info',
      message: 'Ads are currently unavailable. No reward credited.',
    });
    expectNoCyrillic(controller.view(), 'unavailable ad notice');

    ads.nextOutcome = (requestId) => ({ requestId, status: 'failed', errorCode: 'x' });
    controller.watchRewarded();
    await settle();
    expect(controller.view().notice).toEqual({
      tone: 'error',
      message: 'Could not show the ad. No reward credited.',
    });
    expectNoCyrillic(controller.view(), 'failed ad notice');
    controller.dispose();
  });

  it('reports EN restore notices for restored purchases and restore failures', async () => {
    setLocale('en');
    const { controller, purchases } = setupCommerce();
    purchases.restoreGrants = [
      {
        kind: 'consumable',
        productId: 'crystals_80',
        currency: 'premium',
        amount: 80,
        transactionId: 'restore-1',
      },
    ];
    await controller.start();
    expect(controller.view().notice).toEqual({ tone: 'success', message: 'Restored purchases: 1.' });
    expectNoCyrillic(controller.view(), 'restored notice');
    controller.dispose();

    const failing = setupCommerce();
    let calls = 0;
    const originalRestore = failing.purchases.restore.bind(failing.purchases);
    failing.purchases.restore = () => {
      calls += 1;
      if (calls > 1) return Promise.reject(new Error('restore failed'));
      return originalRestore();
    };
    await failing.controller.start();
    failing.controller.open();
    await settle();
    expect(failing.controller.view().notice).toEqual({
      tone: 'error',
      message: 'Could not check previous purchases. Try opening the shop again.',
    });
    expectNoCyrillic(failing.controller.view(), 'restore failed notice');
    failing.controller.dispose();
  });

  it('renders Android consent prompt/granted/denied/error in English through the runtime view', async () => {
    setLocale('en-GB');
    const storage = new MemoryStorage();
    const career = new CareerStore(storage, { now: () => NOW });
    const runtime = createAndroidCommerce(
      { career, storage },
      { native: null, env: { VITE_ANDROID_REWARDED_AD_UNIT_ID: 'R-UNIT' } },
    );
    await runtime.start();
    expect(runtime.ui.view().consent).toEqual({ state: 'prompt', error: null });
    expectNoCyrillic(runtime.ui.view(), 'android prompt view');
    const prompt = renderCommerceSection(runtime.ui.view());
    expect(CYRILLIC.test(prompt)).toBe(false);
    expect(prompt).toContain('Ads and analytics');
    expect(prompt).toContain('Allow');
    expect(prompt).toContain('Decline');

    runtime.ui.decideConsent?.('granted');
    await settle();
    expect(runtime.ui.view().consent).toEqual({ state: 'granted', error: null });
    let html = renderCommerceSection(runtime.ui.view());
    expect(CYRILLIC.test(html)).toBe(false);
    expect(html).toContain('Consent to ads and analytics granted. You can change this decision at any time.');
    expect(html).toContain('Change consent');

    runtime.ui.changeConsent?.();
    expect(runtime.ui.view().consent).toEqual({ state: 'prompt', error: null });
    runtime.ui.decideConsent?.('denied');
    await settle();
    expect(runtime.ui.view().consent).toEqual({ state: 'denied', error: null });
    html = renderCommerceSection(runtime.ui.view());
    expect(CYRILLIC.test(html)).toBe(false);
    expect(html).toContain('You declined ads and analytics. Ads are disabled and ad offers are hidden.');
    runtime.dispose();

    const broken = new MemoryStorage();
    const brokenCareer = new CareerStore(broken, { now: () => NOW });
    broken.failReads = true;
    const brokenRuntime = createAndroidCommerce(
      { career: brokenCareer, storage: broken },
      { native: null, env: { VITE_ANDROID_REWARDED_AD_UNIT_ID: 'R-UNIT' } },
    );
    await brokenRuntime.start();
    expect(brokenRuntime.ui.view().consent).toEqual({
      state: 'prompt',
      error: 'Could not read consent settings. Ads are disabled.',
    });
    expectNoCyrillic(brokenRuntime.ui.view(), 'android consent read error view');
    const errorHtml = renderCommerceSection(brokenRuntime.ui.view());
    expect(CYRILLIC.test(errorHtml)).toBe(false);
    expect(errorHtml).toContain('Could not read consent settings. Ads are disabled.');
    expect(errorHtml).not.toContain('RAW_STORAGE_SECRET');
    brokenRuntime.dispose();
  });
});

describe('English online runtime messages', () => {
  const authCodes: readonly OnlineAuthErrorCode[] = [
    'network_error',
    'timeout',
    'auth_unavailable',
    'storage_error',
    'invalid_response',
    'reauth_required',
    'invalid_launch_params',
    'vk_auth_not_configured',
    'invalid_request',
    'internal_error',
    'http_error',
    'bad_request',
  ];

  it('maps every auth error to an English notice without Cyrillic', () => {
    setLocale('en');
    for (const code of authCodes) {
      const notice = noticeFromAuthError(new OnlineAuthError(code));
      expectNoCyrillic(notice, `auth ${code}`);
      expect(notice.message).not.toBe('');
    }
    expect(noticeFromAuthError(new OnlineAuthError('timeout')).message).toBe(
      'The sign-in server did not respond in time. Try again.',
    );
    expect(noticeFromAuthError(new OnlineAuthError('reauth_required')).message).toBe(
      'The session has expired. Sign in again.',
    );

    const vkExpired = noticeFromVkAuthFailure(new OnlineAuthError('unauthorized'));
    expect(vkExpired.message).toBe('Your VK session has expired. Sign in again.');
    expectNoCyrillic(vkExpired, 'vk expired');
    const vkUnavailable = noticeFromVkAuthFailure(new Error('launch params blocked'));
    expect(vkUnavailable.message).toBe(
      'Could not get VK sign-in data. Open the game through VK and try again.',
    );
    expectNoCyrillic(vkUnavailable, 'vk launch unavailable');
  });

  it('maps client, command and playback errors to English notices without Cyrillic', () => {
    setLocale('en');
    const clientCodes = [
      'network_error',
      'ticket_provider_failed',
      'auth_timeout',
      'socket_error',
      'socket_closed',
      'disconnected',
      'transport_send_failed',
      'unauthorized',
      'authentication_required',
      'auth_failed',
      'auth_unavailable',
      'tickets_unavailable',
      'internal_error',
      'http_error',
      'invalid_response',
      'bad_request',
      'invalid_json',
      'payload_too_large',
      'unsupported_media_type',
      'room_full',
      'room_not_found',
      'room_limit_reached',
      'room_started',
      'criteria_mismatch',
      'already_in_room',
      'not_in_room',
      'rate_limited',
      'too_many_connections',
      'ticket_scope_mismatch',
      'already_connected',
      'missing_session_token',
      'invalid_input',
      'stale_input_seq',
      'match_not_active',
      'invalid_message',
      'unknown_message_type',
      'binary_not_supported',
      'already_authenticated',
      'unexpected_message',
      'invalid_request',
      'something_else',
    ];
    for (const code of clientCodes) {
      const notice = noticeFromClientError({
        code: code as Parameters<typeof noticeFromClientError>[0]['code'],
        source: 'transport',
        message: 'internal',
        httpStatus: null,
        retryable: false,
        closeCode: null,
        closeReason: null,
      });
      expect(notice.code).toBe(code);
      expectNoCyrillic(notice, `client ${code}`);
    }
    expect(
      noticeFromClientError({
        code: 'room_full',
        source: 'transport',
        message: 'internal',
        httpStatus: null,
        retryable: false,
        closeCode: null,
        closeReason: null,
      }).message,
    ).toBe('The room is already full. Try again.');

    const reasons = [
      'transport_not_open',
      'already_in_room',
      'not_in_room',
      'match_started',
      'not_authenticated',
      'ticket_scope_mismatch',
      'invalid_request',
    ] as const;
    for (const reason of reasons) {
      const notice = noticeFromCommandRejection(reason);
      expectNoCyrillic(notice, `command ${reason}`);
      expect(notice.message.length).toBeGreaterThan(0);
    }
    for (const [status, error, reason] of [
      ['aborted', null, 'participant_left'],
      ['aborted', null, 'host_migration_unsupported'],
      ['failed', null, null],
      ['disconnected', null, null],
      ['disposed', null, null],
    ] as const) {
      const notice = noticeFromPlaybackFault(status, error, reason);
      expectNoCyrillic(notice, `fault ${status}`);
    }
    expect(noticeFromPlaybackFault('aborted', null, 'participant_left').message).toBe(
      'Match aborted: a player left the room. No result or rating awarded.',
    );
  });

  it('formats EN connection notices (self attempt and peer) and preserves RU defaults', () => {
    setLocale('en');
    expect(formatOnlineConnectionNotice({ kind: 'self_reconnecting', attempt: 3, deadlineAt: null })).toBe(
      'Connection lost. Reconnecting… Attempt 3',
    );
    expect(formatOnlineConnectionNotice({ kind: 'self_reconnecting', attempt: 0, deadlineAt: null })).toBe(
      'Connection lost. Reconnecting…',
    );
    expect(formatOnlineConnectionNotice({ kind: 'peer_reconnecting', playerIds: ['p'] })).toBe(
      'Opponent is reconnecting…',
    );
    expect(
      formatOnlineConnectionNotice({ kind: 'self_reconnecting', attempt: 3, deadlineAt: null }, 'ru'),
    ).toBe('Связь потеряна. Переподключаемся… Попытка 3');
    resetLocale();
    expect(formatOnlineConnectionNotice({ kind: 'self_reconnecting', attempt: 3, deadlineAt: null })).toBe(
      'Связь потеряна. Переподключаемся… Попытка 3',
    );
    expect(formatOnlineConnectionNotice({ kind: 'peer_reconnecting', playerIds: ['p'] })).toBe(
      'Соперник переподключается…',
    );
  });

  it('builds EN own-server results (all outcomes) without Cyrillic', () => {
    setLocale('en');
    const cases: Array<{
      mode: MatchMode;
      outcome: MatchOutcome;
      reason: MatchEndMessage['reason'];
      expectedTitle: string;
    }> = [
      { mode: 'duel', outcome: 'annulled', reason: 'completed', expectedTitle: 'Match annulled' },
      { mode: 'duel', outcome: 'draw', reason: 'completed', expectedTitle: 'Draw' },
      { mode: 'siege', outcome: 'draw', reason: 'completed', expectedTitle: 'Draw' },
      { mode: 'duel', outcome: 'A', reason: 'completed', expectedTitle: 'Victory' },
      { mode: 'duel', outcome: 'A', reason: 'forfeit', expectedTitle: 'Victory' },
      { mode: 'siege', outcome: 'A', reason: 'completed', expectedTitle: 'Victory' },
      { mode: 'duel', outcome: 'B', reason: 'completed', expectedTitle: 'Defeat' },
      { mode: 'duel', outcome: 'B', reason: 'forfeit', expectedTitle: 'Defeat' },
      { mode: 'siege', outcome: 'B', reason: 'completed', expectedTitle: 'Defeat' },
    ];
    for (const item of cases) {
      const end = {
        type: 'match_end',
        protocolVersion: 1,
        roomId: 'room-1',
        matchId: 'match-1',
        mode: item.mode,
        rulesetVersion: '1',
        reason: item.reason,
        outcome: item.outcome,
        winnerPlayerIds: [],
        score: [2, 1],
        tick: 1,
        rating: { status: 'not_applicable' },
      } as unknown as MatchEndMessage;
      const view = buildOnlineResult(end, 'self', 0);
      expectNoCyrillic(view, `result ${item.mode} ${item.outcome} ${item.reason}`);
      expect(view.title).toBe(item.expectedTitle);
      expect(view.detail.length).toBeGreaterThan(0);
      expect(CYRILLIC.test(view.detail)).toBe(false);
    }
    const abortedEnd = {
      type: 'match_end',
      protocolVersion: 1,
      roomId: 'room-1',
      matchId: 'match-1',
      mode: 'duel',
      rulesetVersion: '1',
      reason: 'aborted',
      outcome: 'B',
      winnerPlayerIds: [],
      score: [2, 1],
      tick: 1,
      rating: { status: 'not_applicable' } satisfies MatchEndRating,
    } as unknown as MatchEndMessage;
    expect(buildOnlineResult(abortedEnd, 'self', 0).detail).toBe(
      'The match was aborted by the server. The result stands with no rating change.',
    );
  });

  it('builds EN Playgama results, rating notes and leaderboard labels without Cyrillic', () => {
    setLocale('en');
    const contextBase = {
      selfPlayerId: 'self',
      selfSeat: 0,
      selfPerspective: 'A' as const,
      startWasRated: false,
      currentRating: 1000,
    };
    const end = (mode: PlaygamaMatchMode, outcome: MatchOutcome, reason: 'completed' | 'forfeit') =>
      ({ mode, outcome, reason, score: [1, 0] }) as unknown as PlaygamaMatchEnd;

    const siege = buildPlaygamaResultView(end('siege', 'A', 'completed'), null, {
      ...contextBase,
      startWasRated: false,
    });
    expectNoCyrillic(siege, 'playgama siege result');
    expect(siege.ratingLabel).toBe('Playgama rating');
    expect(siege.rating.note).toBe('No Playgama rating is awarded for co-op siege.');

    const friendly = buildPlaygamaResultView(end('duel', 'A', 'completed'), null, contextBase);
    expect(friendly.rating.note).toBe('Friendly unrated match: no Playgama rating was awarded.');
    expectNoCyrillic(friendly, 'playgama friendly result');

    const notStarted = buildPlaygamaResultView(end('duel', 'B', 'forfeit'), null, {
      ...contextBase,
      startWasRated: true,
    });
    expectNoCyrillic(notStarted, 'playgama unconfirmed rating result');
    expect(notStarted.title).toBe('Defeat');
    expect(notStarted.detail).toBe('The match ended early: defeat awarded.');
    expect(notStarted.rating.note).toBe(
      'No rating was awarded for this match: the ranked match start could not be confirmed.',
    );

    const annulled = buildPlaygamaResultView(end('duel', 'annulled', 'completed'), null, contextBase);
    expect(annulled.title).toBe('Match annulled');
    expect(annulled.detail).toBe('The match result was annulled: rating unchanged.');

    const outcomes: Array<[PlaygamaMatchRatingResult, string]> = [
      [
        {
          status: 'applied',
          delta: 24,
          newRating: 1024,
          matchesPlayed: 1,
          rated: true,
          leaderboard: 'unavailable',
        } as unknown as PlaygamaMatchRatingResult,
        'The public Playgama leaderboard is unavailable; your personal rating was updated.',
      ],
      [
        {
          status: 'leaderboard-failed',
          delta: 24,
          newRating: 1024,
          matchesPlayed: 1,
          rated: true,
        } as unknown as PlaygamaMatchRatingResult,
        'Your personal rating was updated, but publishing to the Playgama leaderboard failed.',
      ],
      [
        { status: 'duplicate', snapshot: { rating: 1000 } } as unknown as PlaygamaMatchRatingResult,
        'This match result was already counted earlier.',
      ],
      [
        { status: 'storage-failed', snapshot: { rating: 1024 } } as unknown as PlaygamaMatchRatingResult,
        'Rating unchanged: the result could not be saved to Playgama storage.',
      ],
      [
        { status: 'rejected', snapshot: { rating: 1024 } } as unknown as PlaygamaMatchRatingResult,
        'Rating unchanged: the rating proposal was rejected by validation.',
      ],
    ];
    for (const [ratingResult, expectedNote] of outcomes) {
      const rated = buildPlaygamaResultView(end('duel', 'A', 'completed'), ratingResult, {
        ...contextBase,
        startWasRated: true,
      });
      expectNoCyrillic(rated, `playgama rating ${ratingResult.status}`);
      expect(rated.rating.note).toBe(expectedNote);
      expect(rated.ratingLabel).toBe('Playgama rating');
    }
    expect(PLAYGAMA_RATING_UNAVAILABLE_MESSAGE).toContain('Рейтинг Playgama');
  });

  it('maps Playgama multiplayer/session errors to EN notices without Cyrillic', () => {
    setLocale('en');
    const multiplayerCodes = [
      'not_supported',
      'not_initialized',
      'sdk_unavailable',
      'already_in_room',
      'not_in_room',
      'room_not_found',
      'room_full',
      'room_closed',
      'connection_failed',
      'invalid_request',
      'invalid_response',
      'disposed',
    ] as const;
    for (const code of multiplayerCodes) {
      const notice = noticeFromPlaygamaError(new PlaygamaMultiplayerError(code, 'session'));
      expectNoCyrillic(notice, `playgama multiplayer ${code}`);
      expect(notice.message.length).toBeGreaterThan(0);
    }
    const sessionCodes = [
      'session_closed',
      'not_host',
      'not_active',
      'invalid_state',
      'invalid_argument',
      'internal',
    ] as const;
    for (const code of sessionCodes) {
      const notice = noticeFromPlaygamaError(new PlaygamaRoomSessionError(code));
      expectNoCyrillic(notice, `playgama session ${code}`);
      expect(notice.message.length).toBeGreaterThan(0);
    }
    expect(noticeFromPlaygamaError(new Error('raw secret SDK payload')).message).toBe(
      'Could not complete the action in the Playgama online lobby. Try again.',
    );
    expect(JSON.stringify(noticeFromPlaygamaError(new PlaygamaRoomSessionError('not_host')))).not.toContain(
      'raw secret',
    );
  });

  it('renders the Playgama dialog fallback state in English without Cyrillic', async () => {
    setLocale('en');
    const driver = new PlaygamaOnlineDriver({
      host: { onMatchStart: () => {}, onMatchTerminal: () => {} },
      createPort: () => {
        throw new Error('sdk offline');
      },
      openRating: () => Promise.reject(new Error('unused')),
      readLeaderboard: () => Promise.reject(new Error('unused')),
    });
    driver.open();
    await settle();
    const view = driver.view();
    expect(view.phase).toBe('unavailable');
    expectNoCyrillic(view, 'playgama unavailable view');
    expect(view.error?.message).toBe(
      'Playgama online lobby is unavailable (no connection/token). Single-player and career work as usual.',
    );
    expect(view.statusText).toBe('Playgama online lobby is unavailable');
    expect(view.leadText).toBe(
      'The Playgama online lobby is unavailable in this environment. Single-player and career work as usual.',
    );
    driver.dispose();
  });
});
