/**
 * Playgama-only online/rating UI messages (Playgama artifact only).
 *
 * Kept in a separate module so artifacts that never compose this platform do
 * not bundle its brand-specific strings (verified by platform build tests).
 * Shape mirrors src/i18n/catalog.ts: RU is the source of the key union and EN
 * is an exhaustive record checked by tsc.
 */
import { getLocale, translateIn, type MessageParams } from './core';
export const PLAYGAMA_RU_MESSAGES = {
  'online.result.playgama.annulled': 'Результат матча аннулирован: рейтинг не изменён.',
  'online.result.playgama.defeatForfeit': 'Матч завершён досрочно: поражение засчитано.',
  'online.notice.playgamaUnavailable':
    'Сетевое лобби Playgama недоступно (нет подключения/токена). Одиночная игра и карьера работают как обычно.',
  'online.notice.playgamaRatingUnavailable':
    'Рейтинг Playgama недоступен: не удалось прочитать сохранённый рейтинг. Дуэль доступна только как дружеская — без рейтинга и без записи в таблицу.',
  'online.notice.playgamaRatingLabel': 'Рейтинг Playgama',
  'online.notice.playgamaLeaderboardLabel': 'Таблица Playgama · Дуэль',
  'online.notice.hostMigrationUnsupported':
    'Хост покинул матч. Продолжение боя в этой версии невозможно: результат и рейтинг не начислены.',
  'online.notice.playgamaTransportLost':
    'Связь с сетевым лобби Playgama потеряна. Результат и рейтинг не начислены.',
  'online.notice.playgamaRoomClosed': 'Комната Playgama закрыта. Результат и рейтинг не начислены.',
  'online.notice.playgamaForfeit': 'Матч завершён досрочно. Результат и рейтинг не начислены.',
  'online.notice.playgamaAborted': 'Матч прерван. Результат и рейтинг не начислены.',
  'online.notice.playgamaAlreadyInRoom':
    'Вы уже находитесь в комнате Playgama. Закройте прошлую комнату и повторите попытку.',
  'online.notice.playgamaNotInRoom': 'Вы больше не находитесь в комнате Playgama. Начните поиск заново.',
  'online.notice.playgamaRoomNotFound': 'Комната Playgama не найдена. Начните поиск заново.',
  'online.notice.playgamaRoomFull': 'Комната Playgama уже заполнена. Попробуйте ещё раз.',
  'online.notice.playgamaRoomClosedNew': 'Комната Playgama закрыта для новых игроков. Начните поиск заново.',
  'online.notice.playgamaConnectFailed':
    'Не удалось подключиться к сетевому лобби Playgama. Проверьте подключение и повторите попытку.',
  'online.notice.playgamaInvalidResponse':
    'Сетевое лобби Playgama вернуло некорректный ответ. Повторите попытку.',
  'online.notice.playgamaSessionClosed': 'Сетевая сессия Playgama была закрыта. Повторите поиск.',
  'online.notice.playgamaActionFailed':
    'Не удалось выполнить действие в сетевом лобби Playgama. Повторите попытку.',
  'online.notice.playgamaNotHost': 'Это действие доступно только хосту комнаты.',
  'online.notice.playgamaNotActive': 'Матч уже не активен. Начните поиск заново.',
  'online.notice.playgamaInvalidState': 'Комната Playgama уже изменила состояние. Повторите действие.',
  'online.notice.playgamaInvalidRequest': 'Некорректные параметры сетевого боя. Повторите попытку.',
  'online.notice.playgamaRoomClosedRetry': 'Комната Playgama закрыта. Начните поиск заново.',
  'online.notice.playgamaPlaybackFailed': 'Не удалось инициализировать бой. Повторите поиск.',
  'online.notice.playgamaMatchStartFailed': 'Не удалось начать сетевой бой. Повторите поиск.',
  'online.notice.hostNotHost': 'Начать осаду может только хост комнаты.',
  'online.notice.hostNotLobby': 'Комната уже не находится в лобби.',
  'online.notice.hostNotReady': 'Сначала подтвердите готовность.',
  'online.notice.hostNotEnoughPlayers': 'Для старта осады нужен хотя бы один готовый игрок.',
  'online.notice.hostMissingOpponentRating': 'Соперник ещё не передал свой рейтинг. Повторите попытку.',
  'online.notice.hostRatingStartFailed':
    'Не удалось зафиксировать старт рейтинговой дуэли. Проверьте хранилище Playgama и повторите попытку.',
  'online.notice.hostInvalidConfiguration': 'Не удалось создать матч: некорректные параметры комнаты.',
  'online.rating.note.playgamaSiege': 'За совместную осаду рейтинг Playgama не начисляется.',
  'online.rating.note.friendly': 'Дружеский бой без рейтинга: рейтинг Playgama не начислялся.',
  'online.rating.note.ratingNotStarted':
    'Рейтинг за этот матч не начислен: не удалось подтвердить старт рейтингового матча.',
  'online.rating.note.publicUnavailable': 'Публичная таблица Playgama недоступна; личный рейтинг обновлён.',
  'online.rating.note.leaderboardFailed':
    'Личный рейтинг обновлён, но публикация в таблицу Playgama не удалась.',
  'online.rating.note.duplicate': 'Результат этого матча уже был учтён ранее.',
  'online.rating.note.storageFailed':
    'Рейтинг не изменён: не удалось сохранить результат в хранилище Playgama.',
  'online.rating.note.rejected': 'Рейтинг не изменён: предложение рейтинга отклонено проверкой.',
  'online.rating.note.unavailable': 'Рейтинг недоступен: дуэли идут как дружеские, без начисления рейтинга.',
  'online.rating.note.siegeUnrated': 'Осада — без рейтинга.',
  'online.status.playgamaUnavailable': 'Сетевое лобби Playgama недоступно',
  'online.status.playgamaPreparing': 'Подготовка сетевого лобби…',
  'online.status.playgamaRatingUnavailable': 'Рейтинг недоступен · доступны дружеские дуэли',
  'online.status.playgamaSearching': 'Поиск комнаты в Playgama…',
  'online.status.playgamaHostReady': 'Вы готовы. Нажмите «Начать осаду», когда будете готовы.',
  'online.status.playgamaWaitingOpponent': 'Вы готовы. Ожидаем соперника…',
  'online.status.playgamaWaitingHost': 'Вы готовы. Ожидаем хоста…',
  'online.status.playgamaSyncing': 'Синхронизация боя…',
  'online.status.playgamaSyncingHost': 'Синхронизация боя с хостом…',
  'online.status.playgamaPlaying': 'Бой идёт через Playgama.',
  'online.lead.playgamaPreparing': 'Проверяем доступность сетевого лобби Playgama и личного рейтинга…',
  'online.lead.playgamaUnavailable':
    'Сетевое лобби Playgama недоступно в этой среде. Одиночная игра и карьера работают как обычно.',
  'online.lead.playgamaRatingUnavailable':
    'Рейтинг Playgama недоступен. Доступны только дружеские дуэли без рейтинга и совместная осада.',
  'online.lead.playgamaReady':
    'Выберите режим и начните поиск. Дуэль 1×1 — рейтинговый поединок Playgama; совместная осада — кооператив до четырёх операторов.',
  'online.lead.playgamaSearching': 'Подбираем комнату через Playgama. Поиск можно отменить в любой момент.',
  'online.lead.playgamaWaitingDuel': 'Дуэль начнётся автоматически, когда оба игрока будут готовы.',
  'online.lead.playgamaWaitingSiegeHost':
    'Осада: отметьте готовность и нажмите «Начать осаду». Свободные места займут боты.',
  'online.lead.playgamaWaitingSiegeGuest': 'Осада: отметьте готовность. Хост начнёт бой, когда будет готов.',
  'online.lead.playgamaStarting': 'Хост запускает бой через Playgama…',
  'online.lead.playgamaSyncing': 'Загружаем боевые ресурсы и ждём первый снимок боя от хоста.',
  'online.lead.playgamaPlaying': 'Бой идёт. Ввод отправляется хосту через Playgama.',
  'online.lead.playgamaResult': 'Результат боя получен от Playgama.',
  'online.lead.playgamaError': 'Матч не запущен. Можно повторить поиск; офлайн-режимы доступны как обычно.',
} as const;

export type PlaygamaMessageKey = keyof typeof PLAYGAMA_RU_MESSAGES;

export const PLAYGAMA_EN_MESSAGES: Readonly<Record<PlaygamaMessageKey, string>> = {
  'online.result.playgama.annulled': 'The match result was annulled: rating unchanged.',
  'online.result.playgama.defeatForfeit': 'The match ended early: defeat awarded.',
  'online.notice.playgamaUnavailable':
    'Playgama online lobby is unavailable (no connection/token). Single-player and career work as usual.',
  'online.notice.playgamaRatingUnavailable':
    'Playgama rating is unavailable: the saved rating could not be read. Duel is available only as a friendly match — no rating and no leaderboard entry.',
  'online.notice.playgamaRatingLabel': 'Playgama rating',
  'online.notice.playgamaLeaderboardLabel': 'Playgama leaderboard · Duel',
  'online.notice.hostMigrationUnsupported':
    'The host left the match. Continuing the fight is not possible in this version: no result or rating awarded.',
  'online.notice.playgamaTransportLost':
    'Connection to the Playgama online lobby was lost. No result or rating awarded.',
  'online.notice.playgamaRoomClosed': 'The Playgama room is closed. No result or rating awarded.',
  'online.notice.playgamaForfeit': 'The match ended early. No result or rating awarded.',
  'online.notice.playgamaAborted': 'The match was aborted. No result or rating awarded.',
  'online.notice.playgamaAlreadyInRoom':
    'You are already in a Playgama room. Close the previous room and try again.',
  'online.notice.playgamaNotInRoom': 'You are no longer in the Playgama room. Start the search again.',
  'online.notice.playgamaRoomNotFound': 'Playgama room not found. Start the search again.',
  'online.notice.playgamaRoomFull': 'The Playgama room is already full. Try again.',
  'online.notice.playgamaRoomClosedNew':
    'The Playgama room is closed to new players. Start the search again.',
  'online.notice.playgamaConnectFailed':
    'Could not connect to the Playgama online lobby. Check your connection and try again.',
  'online.notice.playgamaInvalidResponse':
    'The Playgama online lobby returned an invalid response. Try again.',
  'online.notice.playgamaSessionClosed': 'The Playgama online session was closed. Search again.',
  'online.notice.playgamaActionFailed':
    'Could not complete the action in the Playgama online lobby. Try again.',
  'online.notice.playgamaNotHost': 'Only the room host can do this.',
  'online.notice.playgamaNotActive': 'The match is no longer active. Start the search again.',
  'online.notice.playgamaInvalidState': 'The Playgama room has already changed state. Repeat the action.',
  'online.notice.playgamaInvalidRequest': 'Invalid online match parameters. Try again.',
  'online.notice.playgamaRoomClosedRetry': 'The Playgama room is closed. Start the search again.',
  'online.notice.playgamaPlaybackFailed': 'Could not initialize the match. Search again.',
  'online.notice.playgamaMatchStartFailed': 'Could not start the online match. Search again.',
  'online.notice.hostNotHost': 'Only the room host can start the siege.',
  'online.notice.hostNotLobby': 'The room is no longer in the lobby.',
  'online.notice.hostNotReady': 'Confirm you are ready first.',
  'online.notice.hostNotEnoughPlayers': 'At least one ready player is required to start the siege.',
  'online.notice.hostMissingOpponentRating': 'The opponent has not submitted their rating yet. Try again.',
  'online.notice.hostRatingStartFailed':
    'Could not record the start of the ranked duel. Check Playgama storage and try again.',
  'online.notice.hostInvalidConfiguration': 'Could not create the match: invalid room parameters.',
  'online.rating.note.playgamaSiege': 'No Playgama rating is awarded for co-op siege.',
  'online.rating.note.friendly': 'Friendly unrated match: no Playgama rating was awarded.',
  'online.rating.note.ratingNotStarted':
    'No rating was awarded for this match: the ranked match start could not be confirmed.',
  'online.rating.note.publicUnavailable':
    'The public Playgama leaderboard is unavailable; your personal rating was updated.',
  'online.rating.note.leaderboardFailed':
    'Your personal rating was updated, but publishing to the Playgama leaderboard failed.',
  'online.rating.note.duplicate': 'This match result was already counted earlier.',
  'online.rating.note.storageFailed': 'Rating unchanged: the result could not be saved to Playgama storage.',
  'online.rating.note.rejected': 'Rating unchanged: the rating proposal was rejected by validation.',
  'online.rating.note.unavailable': 'Rating unavailable: duels run as friendly matches with no rating.',
  'online.rating.note.siegeUnrated': 'Siege is unrated.',
  'online.status.playgamaUnavailable': 'Playgama online lobby is unavailable',
  'online.status.playgamaPreparing': 'Preparing the online lobby…',
  'online.status.playgamaRatingUnavailable': 'Rating unavailable · friendly duels available',
  'online.status.playgamaSearching': 'Searching for a Playgama room…',
  'online.status.playgamaHostReady': 'You are ready. Press “Start siege” when you are set.',
  'online.status.playgamaWaitingOpponent': 'You are ready. Waiting for an opponent…',
  'online.status.playgamaWaitingHost': 'You are ready. Waiting for the host…',
  'online.status.playgamaSyncing': 'Syncing the match…',
  'online.status.playgamaSyncingHost': 'Syncing the match with the host…',
  'online.status.playgamaPlaying': 'The match is running through Playgama.',
  'online.lead.playgamaPreparing': 'Checking the Playgama online lobby and personal rating…',
  'online.lead.playgamaUnavailable':
    'The Playgama online lobby is unavailable in this environment. Single-player and career work as usual.',
  'online.lead.playgamaRatingUnavailable':
    'Playgama rating is unavailable. Only friendly unrated duels and co-op siege are available.',
  'online.lead.playgamaReady':
    'Choose a mode and start searching. Duel 1×1 is a ranked Playgama match; co-op siege is a cooperative mode for up to four operators.',
  'online.lead.playgamaSearching': 'Finding a room through Playgama. You can cancel the search at any time.',
  'online.lead.playgamaWaitingDuel': 'The duel starts automatically when both players are ready.',
  'online.lead.playgamaWaitingSiegeHost':
    'Siege: mark yourself ready and press “Start siege”. Bots fill open slots.',
  'online.lead.playgamaWaitingSiegeGuest':
    'Siege: mark yourself ready. The host starts the match when ready.',
  'online.lead.playgamaStarting': 'The host is starting the match through Playgama…',
  'online.lead.playgamaSyncing':
    'Loading combat assets and waiting for the first match snapshot from the host.',
  'online.lead.playgamaPlaying': 'The match is running. Input is sent to the host through Playgama.',
  'online.lead.playgamaResult': 'The match result was received from Playgama.',
  'online.lead.playgamaError':
    'The match did not start. You can search again; offline modes remain available.',
};

const PLAYGAMA_MESSAGES = Object.freeze({
  ru: PLAYGAMA_RU_MESSAGES,
  en: PLAYGAMA_EN_MESSAGES,
});

/** Pure overlay translator: requested locale → the other overlay locale → key. */
export function translatePlaygama(locale: unknown, key: PlaygamaMessageKey, params?: MessageParams): string {
  return translateIn(PLAYGAMA_MESSAGES, locale, key, params);
}

/** Typed Playgama overlay translator using the active app locale unless one is given. */
export function playgamaT(key: PlaygamaMessageKey, params?: MessageParams, locale?: string): string {
  return translatePlaygama(locale === undefined ? getLocale() : locale, key, params);
}
