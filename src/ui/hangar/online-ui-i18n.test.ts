import { afterEach, describe, expect, it } from 'vitest';
import { resetLocale, setLocale } from '../../i18n';
import { onlineSkeletonMarkup, renderOnlineResultMarkup } from './online-ui';
import type { OnlineResultView } from '../components/ui.types';

const CYRILLIC = /[\u0400-\u04FF]/;

afterEach(() => {
  resetLocale();
});

function result(overrides: Partial<OnlineResultView> = {}): OnlineResultView {
  return {
    mode: 'duel',
    outcome: 'victory',
    serverOutcome: 'A',
    reason: 'completed',
    title: 'Победа',
    detail: 'Вы победили соперника.',
    score: [3, 1],
    ownScore: 3,
    opponentScore: 1,
    rating: {
      status: 'applied',
      delta: 24,
      ratingBefore: 1000,
      ratingAfter: 1024,
      tierName: null,
    },
    ...overrides,
  };
}

function structureTokens(html: string): string[] {
  return html.match(/(?:data-[a-z-]+|class|id)="[^"]*"/g) ?? [];
}

describe('online dialog markup localization', () => {
  it('keeps the Russian skeleton and all DOM hooks unchanged by default', () => {
    const html = onlineSkeletonMarkup();
    expect(html).toContain('Дуэль 1×1');
    expect(html).toContain('Совместная осада');
    expect(html).toContain('Рейтинговый поединок · 2 оператора');
    expect(html).toContain('Кооператив · боты после 5,5 с');
    expect(html).toContain('Найти игру');
    expect(html).toContain('Повторить поиск');
    expect(html).toContain('Начать бой');
    expect(html).toContain('>Готов<');
    expect(html).toContain('Покинуть комнату');
    expect(html).toContain('В лобби');
    expect(html).toContain('>В ангар<');
    expect(html).toContain('aria-label="Сетевой режим"');
    expect(html).toContain('aria-label="Личный рейтинг"');
    expect(html).toContain('aria-label="Состав комнаты"');
    expect(html).toContain('aria-label="Результат матча"');
    for (const id of [
      'onlinePanel',
      'onlineLead',
      'onlineProfile',
      'onlineProfileLabel',
      'onlineProfileRating',
      'onlineProfileMatches',
      'onlineProfileNote',
      'onlineLeaderboard',
      'onlineLeaderboardLabel',
      'onlineLeaderboardRows',
      'onlineModes',
      'onlineDuel',
      'onlineSiege',
      'onlineStatus',
      'onlineStatusText',
      'onlineRoom',
      'onlineRoomMeta',
      'onlinePlayers',
      'onlineError',
      'onlineErrorText',
      'onlineErrorCode',
      'onlineResult',
      'onlineActions',
      'onlineFind',
      'onlineRetry',
      'onlineStart',
      'onlineReady',
      'onlineLeaveRoom',
      'onlineRequeue',
      'onlineClose',
    ]) {
      expect(html, id).toContain(`id="${id}"`);
    }
  });

  it('renders the complete English skeleton without Cyrillic and with identical classes/data hooks', () => {
    const ru = onlineSkeletonMarkup();
    setLocale('en-GB');
    const en = onlineSkeletonMarkup();
    expect(CYRILLIC.test(en)).toBe(false);
    expect(structureTokens(en)).toEqual(structureTokens(ru));
    expect(en).toContain('Duel 1×1');
    expect(en).toContain('Co-op Siege');
    expect(en).toContain('Ranked duel · 2 operators');
    expect(en).toContain('Co-op · bots after 5.5 s');
    expect(en).toContain('Find match');
    expect(en).toContain('Search again');
    expect(en).toContain('Start match');
    expect(en).toContain('>Ready<');
    expect(en).toContain('Leave room');
    expect(en).toContain('Back to lobby');
    expect(en).toContain('>To hangar<');
    expect(en).toContain('aria-label="Online mode"');
    expect(en).toContain('aria-label="Personal rating"');
    expect(en).toContain('aria-label="Room roster"');
    expect(en).toContain('aria-label="Match result"');
  });

  it('renders Russian result cards with the previous wording', () => {
    const html = renderOnlineResultMarkup(result());
    expect(html).toContain('Дуэль 1×1 · Матч завершён');
    expect(html).toContain('Победа');
    expect(html).toContain('Вы : соперник');
    expect(html).toContain('Серверный рейтинг');
    expect(html).toContain('Рейтинг: 1000 → 1024.');
    expect(html).toContain('title="Статус начисления рейтинга"');
    expect(html).toContain('id="onlineRatingValue">+24<');
    expect(html).toContain('data-rating-status="applied"');
  });

  it('renders English result cards, rating details and labels without Cyrillic', () => {
    setLocale('en');
    const englishBase: Partial<OnlineResultView> = {
      title: 'Victory',
      detail: 'You defeated the opponent.',
    };
    const applied = renderOnlineResultMarkup(result(englishBase));
    expect(CYRILLIC.test(applied)).toBe(false);
    expect(applied).toContain('Duel 1×1 · Match completed');
    expect(applied).toContain('Victory');
    expect(applied).toContain('You : opponent');
    expect(applied).toContain('Server rating');
    expect(applied).toContain('Rating: 1000 → 1024.');
    expect(applied).toContain('title="Rating award status"');
    expect(applied).toContain('id="onlineRatingValue">+24<');
    expect(applied).toContain('data-outcome="victory"');
    expect(applied).toContain('data-rating-status="applied"');

    const siege = renderOnlineResultMarkup(
      result({
        mode: 'siege',
        outcome: 'defeat',
        serverOutcome: 'B',
        title: 'Defeat',
        detail: 'Siege failed: the enemy broke through to the core.',
        rating: {
          status: 'not_applicable',
          delta: null,
          ratingBefore: null,
          ratingAfter: null,
          tierName: null,
        },
        ratingLabel: 'Playgama rating',
      }),
    );
    expect(CYRILLIC.test(siege)).toBe(false);
    expect(siege).toContain('Co-op Siege · Match completed');
    expect(siege).toContain('Team : enemies');
    expect(siege).toContain('No rating is awarded for co-op siege.');
    expect(siege).toContain('Playgama rating');
    expect(siege).toContain('data-rating-status="not_applicable"');

    const failed = renderOnlineResultMarkup(
      result({
        ...englishBase,
        rating: {
          status: 'failed',
          delta: null,
          ratingBefore: null,
          ratingAfter: null,
          tierName: null,
          note: 'Custom platform note',
        },
      }),
    );
    expect(CYRILLIC.test(failed)).toBe(false);
    expect(failed).toContain('Custom platform note');
    expect(failed).toContain('id="onlineRatingValue">—<');

    const duplicate = renderOnlineResultMarkup(
      result({
        ...englishBase,
        rating: {
          status: 'duplicate',
          delta: 12,
          ratingBefore: 1000,
          ratingAfter: 1012,
          tierName: null,
          note: 'Already counted',
        },
      }),
    );
    expect(CYRILLIC.test(duplicate)).toBe(false);
    expect(duplicate).toContain('Rating was already applied earlier: 1000 → 1012. Already counted');
  });

  it('escapes result title/detail/score text in the UI layer for both locales', () => {
    setLocale('en');
    const html = renderOnlineResultMarkup(
      result({
        title: '<img src=x onerror=alert(1)>',
        detail: '<script>alert(2)</script>',
        reason: 'forfeit',
      }),
    );
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
    expect(html).toContain('Ended early');
    resetLocale();
    const ru = renderOnlineResultMarkup(
      result({ title: '<b>Победа</b>', detail: '<i>деталь</i>', reason: 'aborted' }),
    );
    expect(ru).not.toContain('<b>Победа');
    expect(ru).toContain('&lt;b&gt;Победа&lt;/b&gt;');
    expect(ru).toContain('&lt;i&gt;деталь&lt;/i&gt;');
    expect(ru).toContain('Прервано сервером');
  });
});
