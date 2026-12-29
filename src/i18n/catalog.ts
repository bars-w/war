import type { Locale } from './locale';

/**
 * Russian source catalog. Keys are flat dotted names grouped by namespace:
 * `common.*` (shared actions), `app.*` (app-level loading/tips),
 * `online.*` (lobby, server errors, results, rating, connection notice) and
 * `commerce.*` (storefront, rewarded ads, consent, cosmetic benefit labels).
 *
 * `ru` is the source of truth for the key set. The English catalog below is
 * typed as `Record<MessageKey, string>`, so a missing or extra key fails
export const RU_MESSAGES = {
  'common.retry': 'Повторить',
  'common.close': 'Закрыть',
  'common.back': 'Назад',
  'common.error': 'Ошибка',
  'common.loading': 'Загрузка…',
  'common.you': 'Вы',
  'common.player': 'Игрок {number}',
  'app.loading.combat': 'Подготовка боя',
  'app.loading.onlineCombat': 'Подготовка сетевого боя',
  'app.loading.hangar': 'Подготовка ангара',
  'app.tip.webglRequired': 'Для игры нужен WebGL 2. Проверьте аппаратное ускорение браузера.',
  'app.tip.contextLost': 'Графический контекст потерян. Ожидание восстановления…',
  'app.tip.graphicsError': 'Ошибка графики. Сохраните профиль в настройках и перезагрузите страницу.',
  'online.mode.duel': 'Дуэль 1×1',
  'online.mode.siege': 'Совместная осада',
  'online.mode.duel.hint': 'Рейтинговый поединок · 2 оператора',
  'online.mode.siege.hint': 'Кооператив · боты после 5,5 с',
  'online.mode.groupAria': 'Сетевой режим',
  'online.profile.aria': 'Личный рейтинг',
  'online.room.aria': 'Состав комнаты',
  'online.result.aria': 'Результат матча',
  'online.actions.find': 'Найти игру',
  'online.actions.retry': 'Повторить поиск',
  'online.actions.startDuel': 'Начать бой',
  'online.actions.startSiege': 'Начать осаду',
  'online.actions.ready': 'Готов',
  'online.actions.unready': 'Отменить готовность',
  'online.actions.leave': 'Покинуть комнату',
  'online.actions.cancelStart': 'Отменить запуск',
  'online.actions.toLobby': 'В лобби',
  'online.actions.toHangar': 'В ангар',
  'online.actions.returnToHangar': 'Вернуться в ангар',
  'online.actions.cancelSearch': 'Отменить поиск',
  'online.room.meta': '{mode} · {count} / {max} в комнате',
  'online.room.leader': 'лидер комнаты',
  'online.room.ready': 'Готов',
  'online.room.notReady': 'Не готов',
  'online.error.code': 'Код: {code}',
  'online.profile.matches': 'Матчей: {count}',
  'online.result.score.duel': 'Вы : соперник',
  'online.result.score.siege': 'Команда : враги',
  'online.result.reason.forfeit': 'Досрочное завершение',
  'online.result.reason.aborted': 'Прервано сервером',
  'online.result.reason.completed': 'Матч завершён',
  'online.result.rating.defaultLabel': 'Серверный рейтинг',
  'online.result.rating.statusTitle': 'Статус начисления рейтинга',
  'online.rating.failed': 'Сервер не смог обновить рейтинг. Результат боя не изменится, попробуйте позже.',
  'online.rating.notApplicable.siege': 'За совместную осаду рейтинг не начисляется.',
  'online.rating.notApplicable.default': 'Рейтинг за этот матч не начислен.',
  'online.rating.duplicate.withChange': 'Рейтинг уже учтён ранее: {before} → {after}.',
  'online.rating.duplicate.default': 'Рейтинг уже был учтён ранее.',
  'online.rating.applied.withChange': 'Рейтинг: {before} → {after}.',
  'online.rating.applied.default': 'Рейтинг обновлён сервером.',
  'online.result.title.annulled': 'Матч аннулирован',
  'online.result.title.draw': 'Ничья',
  'online.result.title.victory': 'Победа',
  'online.result.title.defeat': 'Поражение',
  'online.result.detail.annulled': 'Сервер аннулировал результат: рейтинг не изменён.',
  'online.result.detail.draw.duel': 'Счёт равный — победитель не определён.',
  'online.result.detail.draw.siege': 'Осада завершилась вничью: команда не смогла прорваться к ядру.',
  'online.result.detail.victory.siege': 'Осада отбита: команда удержала рубеж.',
  'online.result.detail.victory.duelForfeit': 'Соперник покинул матч — победа присуждена вам.',
  'online.result.detail.victory.duel': 'Вы победили соперника.',
  'online.result.detail.defeat.siege': 'Осада провалена: враг прорвался к ядру.',
  'online.result.detail.defeat.duelForfeit': 'Матч завершён досрочно: поражение засчитано сервером.',
  'online.result.detail.defeat.duel': 'Соперник оказался сильнее.',
  'online.result.detail.aborted': 'Матч прерван сервером. Итог зафиксирован без изменения рейтинга.',
  'online.notice.authNetwork': 'Нет связи с онлайн-сервером. Проверьте подключение и повторите попытку.',
  'online.notice.authTimeout': 'Сервер входа не ответил вовремя. Повторите попытку.',
  'online.notice.authUnavailable': 'Сервер входа временно недоступен. Попробуйте позже.',
  'online.notice.authStorage': 'Не удалось сохранить гостевой ключ входа в хранилище устройства.',
  'online.notice.authInvalidResponse': 'Сервер входа вернул некорректный ответ. Попробуйте позже.',
  'online.notice.authSessionExpired': 'Сессия истекла. Войдите заново.',
  'online.notice.authInvalidLaunchParams':
    'VK не подтвердил вход. Откройте игру через VK и повторите попытку.',
  'online.notice.authVkNotConfigured': 'Вход через VK временно недоступен на сервере. Попробуйте позже.',
  'online.notice.authInvalidRequest': 'Некорректные параметры входа.',
  'online.notice.authServer': 'Ошибка на сервере входа. Попробуйте позже.',
  'online.notice.authFailed': 'Не удалось войти в онлайн-режим. Повторите попытку.',
  'online.notice.vkLaunchUnavailable':
    'Не удалось получить данные входа VK. Откройте игру через VK и повторите попытку.',
  'online.notice.vkSignInUnavailable': 'Вход через VK недоступен. Обновите игру и повторите попытку.',
  'online.notice.vkSessionExpired': 'Сессия VK истекла. Повторите вход.',
  'online.notice.clientTimeout': 'Сервер не ответил вовремя. Повторите попытку.',
  'online.notice.connectionLost':
    'Соединение с сервером потеряно. Проверьте подключение и повторите попытку.',
  'online.notice.authRejected': 'Сервер отклонил вход. Повторите поиск, чтобы войти заново.',
  'online.notice.serverUnavailable': 'Сервер временно недоступен. Попробуйте позже.',
  'online.notice.roomFull': 'Комната уже заполнена. Попробуйте ещё раз.',
  'online.notice.roomNotFound': 'Комната не найдена. Начните поиск заново.',
  'online.notice.roomLimit': 'Сейчас слишком много комнат. Попробуйте позже.',
  'online.notice.roomStarted': 'Матч в комнате уже начался.',
  'online.notice.criteriaMismatch': 'Комната не подходит под выбранный режим.',
  'online.notice.alreadyInRoom': 'Вы уже находитесь в комнате.',
  'online.notice.notInRoom': 'Вы не находитесь в комнате.',
  'online.notice.rateLimited': 'Слишком много запросов. Подождите немного и повторите.',
  'online.notice.tooManyConnections':
    'Слишком много подключений. Закройте лишние вкладки и повторите попытку.',
  'online.notice.ticketScopeMismatch': 'Билет выдан для другого режима. Начните поиск заново.',
  'online.notice.alreadyConnected': 'Подключение уже активно.',
  'online.notice.sessionNotFound': 'Сессия не найдена. Повторите вход.',
  'online.notice.exchangeError': 'Ошибка обмена с сервером. Повторите попытку.',
  'online.notice.actionFailed': 'Не удалось выполнить действие. Повторите попытку.',
  'online.notice.transportNotReady': 'Соединение с сервером ещё не готово. Повторите попытку.',
  'online.notice.matchStarted': 'Матч уже запущен.',
  'online.notice.noActiveSession': 'Нет активной сессии. Повторите поиск.',
  'online.notice.invalidRequest': 'Некорректный запрос. Повторите попытку.',
  'online.notice.connectFailed': 'Не удалось подключиться к онлайн-серверу. Повторите попытку.',
  'online.notice.matchAbortedPlayerLeft':
    'Матч прерван: игрок покинул комнату. Результат и рейтинг не начислены.',
  'online.notice.matchAbortedByServer': 'Матч прерван сервером. Результат и рейтинг не начислены.',
  'online.notice.matchServerError': 'Матч завершился ошибкой сервера. Результат и рейтинг не начислены.',
  'online.notice.matchDisconnected':
    'Связь с сервером потеряна. Матч не завершён, результат и рейтинг не начислены.',
  'online.notice.matchClosed': 'Матч был закрыт до завершения. Результат и рейтинг не начислены.',
  'online.notice.matchCancelled': 'Матч отменён.',
  'online.notice.hangarNotReady': 'Не удалось запустить онлайн-бой: ангар ещё не готов. Повторите поиск.',
  'online.notice.snapshotTimeout':
    'Сервер не прислал состояние боя. Матч отменён, попробуйте найти игру снова.',
  'online.notice.matchInterrupted': 'Матч был прерван до начала боя. Попробуйте найти игру снова.',
  'online.notice.combatAssetsFailed':
    'Не удалось загрузить боевые ресурсы. Проверьте соединение и повторите попытку.',
  'online.notice.playbackFailed': 'Не удалось инициализировать бой. Повторите попытку.',
  'online.notice.matchStartFailed': 'Не удалось начать онлайн-бой.',
  'online.status.connecting': 'Подключение к серверу…',
  'online.status.notConfigured': 'Онлайн-сервер не настроен',
  'online.status.ready': 'Готово к поиску',
  'online.status.ticketing': 'Получение билета на матч…',
  'online.status.authenticating': 'Авторизация на сервере…',
  'online.status.enteringRoom': 'Вход в комнату…',
  'online.status.searchingRoom': 'Поиск комнаты…',
  'online.status.selfReadyWaiting': 'Вы готовы. Ожидаем остальных игроков…',
  'online.status.selfNotReady': 'Вы в комнате. Нажмите «Готов», когда будете готовы.',
  'online.status.allReadyStarting': 'Все готовы. Матч запускается…',
  'online.status.syncingServer': 'Синхронизация боя с сервером…',
  'online.status.playingServer': 'Бой идёт на сервере.',
  'online.status.matchFinished': 'Матч завершён.',
  'online.status.actionFailed': 'Не удалось выполнить действие',
  'online.lead.idle': 'Подготавливаем подключение к онлайн-серверу.',
  'online.lead.unavailable':
    'Онлайн-режим не настроен в этой сборке. Одиночная игра и карьера работают как обычно.',
  'online.lead.preparing': 'Проверяем гостевую сессию. Токен входа хранится только в памяти устройства.',
  'online.lead.ready':
    'Выберите режим и начните поиск. Дуэль 1×1 — рейтинговый поединок; совместная осада — кооператив до четырёх операторов.',
  'online.lead.searching': 'Подбираем комнату на сервере. Поиск можно отменить в любой момент.',
  'online.lead.waiting':
    'Дождитесь соперников или союзников. Матч начнётся, когда все в комнате будут готовы.',
  'online.lead.starting': 'Комната заполнена и все готовы. Сервер запускает бой.',
  'online.lead.syncing': 'Загружаем боевые ресурсы и ждём первый серверный снимок.',
  'online.lead.playing': 'Бой идёт на сервере. Управление отправляется на сервер.',
  'online.lead.result': 'Результат и рейтинг получены от сервера.',
  'online.lead.error':
    'Матч не запущен. Проверьте подключение и попробуйте снова; офлайн-режимы доступны как обычно.',
  'online.connection.selfReconnecting': 'Связь потеряна. Переподключаемся…',
  'online.connection.selfReconnectingAttempt': 'Связь потеряна. Переподключаемся… Попытка {attempt}',
  'online.connection.peerReconnecting': 'Соперник переподключается…',
  'commerce.shop': 'Магазин',
  'commerce.restore.action': 'Восстановить покупки',
  'commerce.title': 'Премиум-валюта',
  'commerce.subtitle': 'Кристаллы и косметические окраски. Не дают преимущества в бою.',
  'commerce.balance.title': 'Баланс кристаллов',
  'commerce.balance.onAccount': 'на счету',
  'commerce.catalog.loading': 'Загружаем витрину…',
  'commerce.catalog.empty': 'Товары пока не настроены. Загляните позже.',
  'commerce.catalog.error': 'Не удалось загрузить витрину. Попробуйте открыть магазин позже.',
  'commerce.product.busy': 'Обработка…',
  'commerce.product.owned': 'В коллекции',
  'commerce.product.buy': 'Купить',
  'commerce.product.ariaOwned': '«{title}» уже в коллекции',
  'commerce.product.ariaBusy': '«{title}» — покупка обрабатывается',
  'commerce.product.ariaBuy': 'Купить «{title}» за {price} {currency}',
  'commerce.card.cosmetics': 'КОСМЕТИКА',
  'commerce.card.crystals': 'КРИСТАЛЛЫ',
  'commerce.card.owned': 'В КОЛЛЕКЦИИ',
  'commerce.card.forever': 'НАВСЕГДА',
  'commerce.card.toBalance': 'НА БАЛАНС',
  'commerce.price.aria': 'Цена по каталогу: {price}',
  'commerce.reward.watch': 'Смотреть рекламу +{amount} ◆',
  'commerce.reward.showing': 'Показ рекламы…',
  'commerce.reward.title': 'Бесплатные кристаллы за просмотр',
  'commerce.reward.titleAdsOnly': 'Реклама за кристаллы',
  'commerce.reward.subtitleAdsOnly': 'Смотрите ролик по желанию и получайте кристаллы на баланс.',
  'commerce.reward.subtitle': 'Награда начисляется после подтверждённого показа рекламы. Не влияет на бой.',
  'commerce.reward.subtitleFull':
    'Награда начисляется только после полного просмотра рекламы. Не влияет на бой.',
  'commerce.unavailable.purchases': 'Покупка наборов кристаллов на этой площадке недоступна.',
  'commerce.consent.title': 'Реклама и аналитика',
  'commerce.consent.copy':
    'Реклама нужна для бесплатных кристаллов ◆: награда начисляется за просмотр ролика. Согласие также разрешает работу аналитики. От рекламы можно отказаться — бой и остальные функции игры от этого не зависят. Выбор хранится локально на устройстве, его можно изменить в любой момент.',
  'commerce.consent.actionsAria': 'Согласие на рекламу и аналитику',
  'commerce.consent.allow': 'Разрешить',
  'commerce.consent.decline': 'Отказаться',
  'commerce.consent.change': 'Изменить согласие',
  'commerce.consent.denied':
    'Вы отказались от рекламы и аналитики. Реклама отключена, рекламные предложения скрыты.',
  'commerce.consent.granted':
    'Согласие на рекламу и аналитику получено. Решение можно изменить в любой момент.',
  'commerce.consent.error.read': 'Не удалось прочитать настройки согласия. Реклама отключена.',
  'commerce.consent.error.unavailable': 'Хранилище настроек недоступно. Реклама отключена.',
  'commerce.consent.error.writeGrant': 'Не удалось сохранить согласие. Реклама не включена.',
  'commerce.consent.error.writeDeny': 'Не удалось сохранить отказ. Реклама отключена.',
  'commerce.consent.error.writeRejected': 'Не удалось сохранить согласие. Реклама отключена.',
  'commerce.notice.processing': 'Покупка обрабатывается…',
  'commerce.notice.purchaseUnconfirmed': 'Покупка не подтверждена. Баланс не изменён.',
  'commerce.notice.adStartFailed': 'Не удалось начать показ рекламы. Награда не начислена.',
  'commerce.notice.adShowing': 'Показ рекламы…',
  'commerce.notice.grantFailed': 'Не удалось начислить награду. Баланс не изменён.',
  'commerce.notice.adNotConfirmed': 'Не удалось подтвердить показ рекламы. Награда не начислена.',
  'commerce.notice.rewardGranted': 'Награда +{amount} ◆ начислена.',
  'commerce.notice.rewardGrantedNotSaved':
    'Награда +{amount} ◆ начислена, но сохранить прогресс не удалось. Скачайте профиль в настройках.',
  'commerce.notice.rewardAlreadyGranted': 'Награда за этот запрос уже начислена.',
  'commerce.notice.rewardNotSaved':
    'Не удалось сохранить награду. Решите проблему с сохранением и попробуйте снова.',
  'commerce.notice.adDismissed': 'Реклама закрыта досрочно. Награда не начислена.',
  'commerce.notice.adUnavailable': 'Реклама сейчас недоступна. Награда не начислена.',
  'commerce.notice.adFailed': 'Не удалось показать рекламу. Награда не начислена.',
  'commerce.notice.grantMismatch': 'Не удалось подтвердить состав покупки. Начисление не выполнено.',
  'commerce.notice.credited': 'Начислено +{amount} ◆.',
  'commerce.notice.creditedNotSaved':
    'Начислено +{amount} ◆, но сохранить прогресс не удалось. Скачайте профиль в настройках.',
  'commerce.notice.paintAddedNamed': 'Окраска «{name}» добавлена в коллекцию.',
  'commerce.notice.paintAdded': 'Окраска добавлена в коллекцию.',
  'commerce.notice.paintAddedNotSaved':
    'Окраска добавлена в коллекцию, но сохранить прогресс не удалось. Скачайте профиль в настройках.',
  'commerce.notice.purchaseAlreadyCounted': 'Покупка уже учтена. Повторного начисления нет.',
  'commerce.notice.alreadyOwned': 'Этот товар уже есть в профиле.',
  'commerce.notice.saveUnavailable':
    'Покупка подтверждена платформой, но профиль сейчас нельзя сохранить. Покупка восстановится после решения проблемы с сохранением.',
  'commerce.notice.cannotCredit': 'Покупка не может быть начислена. Баланс не изменён.',
  'commerce.notice.pending':
    'Оплата ещё обрабатывается. Если покупка завершится, она восстановится при следующем открытии магазина.',
  'commerce.notice.cancelled': 'Покупка отменена. Кристаллы не начислены.',
  'commerce.notice.purchasesUnavailable': 'Покупки сейчас недоступны. Баланс не изменён.',
  'commerce.notice.missingTransactionId':
    'Платформа не вернула идентификатор покупки. Начисление не выполнено — обратитесь в поддержку.',
  'commerce.notice.busyPrevious': 'Предыдущая операция ещё завершается. Повторите через несколько секунд.',
  'commerce.notice.restored': 'Восстановлено покупок: {count}.',
  'commerce.notice.restoreFailed':
    'Не удалось проверить ранее оформленные покупки. Попробуйте открыть магазин ещё раз.',
  'commerce.benefit.paintNamed': 'Окраска «{name}»',
  'commerce.benefit.paintGeneric': 'Косметическая окраска',
  'commerce.paint.polarNight': 'Полярная ночь',
  'commerce.paint.magma': 'Магма',
  'commerce.paint.quartz': 'Кварц',
  'commerce.paint.brass': 'Латунь',
  'campaign.mission.first-watch.title': 'Первая смена',
  'campaign.mission.first-watch.premise':
    '05:40. Метеостанция «Небесный рубеж» не выходит на связь. Стажёрская смена превращается в проверку на прочность.',
  'campaign.mission.first-watch.goal':
    'Захватите и удерживайте узлы, пока счёт отряда не достигнет 300 очков.',
  'campaign.mission.first-watch.opening.0.kicker': 'СЕКТОР 07 · НЕБЕСНЫЙ РУБЕЖ · 05:40',
  'campaign.mission.first-watch.opening.0.title': 'Первая смена',
  'campaign.mission.first-watch.opening.0.text':
    'Высотная обсерватория просыпается в тумане. На связь выходит Риф — оператор, который редко говорит лишнего.',
  'campaign.mission.first-watch.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.first-watch.opening.1.title': '«Сначала осмотрись»',
  'campaign.mission.first-watch.opening.1.text':
    '«Смена, это Риф. Метеостанция молчит, турбины гудят не в такт. Возьми узлы под контроль — и не геройствуй без нужды».',
  'campaign.mission.first-watch.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.first-watch.opening.2.title': 'Удержать рубеж',
  'campaign.mission.first-watch.opening.2.text':
    'Три узла — A, B и C. Чем больше точек под контролем, тем быстрее растёт счёт. 300 очков закроют смену.',
  'campaign.mission.first-watch.lesson.move.title': 'ДВИЖЕНИЕ',
  'campaign.mission.first-watch.lesson.move.keys': 'A / D',
  'campaign.mission.first-watch.lesson.move.body': 'Пройдите вправо к метеостанции.',
  'campaign.mission.first-watch.lesson.jump.title': 'МАНЁВР',
  'campaign.mission.first-watch.lesson.jump.keys': 'ПРОБЕЛ',
  'campaign.mission.first-watch.lesson.jump.body':
    'Прыжок и особое движение бойца. Удерживайте клавишу или нажмите её в воздухе.',
  'campaign.mission.first-watch.lesson.fire.title': 'ОГОНЬ',
  'campaign.mission.first-watch.lesson.fire.keys': 'ЛКМ',
  'campaign.mission.first-watch.lesson.fire.body': 'Наведите прицел мышью и откройте огонь.',
  'campaign.mission.first-watch.lesson.ability.title': 'КЛАССОВЫЙ ИМПУЛЬС',
  'campaign.mission.first-watch.lesson.ability.keys': 'Z',
  'campaign.mission.first-watch.lesson.ability.body': 'Форсаж расходует энергию и даёт преимущество в бою.',
  'campaign.mission.first-watch.lesson.zone.title': 'ЗАХВАТ',
  'campaign.mission.first-watch.lesson.zone.keys': 'A / D',
  'campaign.mission.first-watch.lesson.zone.body': 'Встаньте в круг узла и дождитесь, пока он станет синим.',
  'campaign.mission.first-watch.radio.welcome.speaker': 'Риф',
  'campaign.mission.first-watch.radio.welcome.text':
    'Смена, это Риф. Метка на узле A — твоя первая цель. Осмотрись и подойди к кругу.',
  'campaign.mission.first-watch.radio.moved.speaker': 'Риф',
  'campaign.mission.first-watch.radio.moved.text': 'Метеостанция молчит. Слишком тихо для обычной смены.',
  'campaign.mission.first-watch.radio.first-capture.speaker': 'Риф',
  'campaign.mission.first-watch.radio.first-capture.text':
    'Узел наш. В одиночку он берётся три секунды, вдвоём — быстрее. Не дай отбить его.',
  'campaign.mission.first-watch.radio.third.speaker': 'Риф',
  'campaign.mission.first-watch.radio.third.text': 'Треть счёта есть. Дальше будет шумнее.',
  'campaign.mission.first-watch.radio.final-push.speaker': 'Риф',
  'campaign.mission.first-watch.radio.final-push.text':
    'Сигнал с турбин усиливается. Заканчивай с узлами — и уходи с открытой линии.',
  'campaign.mission.first-watch.debrief.victoryTitle': 'СМЕНА ПРИНЯТА',
  'campaign.mission.first-watch.debrief.victoryText':
    'Узлы под контролем. Но когда выстрелы смолкают, с турбин приходит новый сигнал — низкий, ритмичный, будто кто-то стучит изнутри.',
  'campaign.mission.first-watch.debrief.defeatTitle': 'СМЕНА ПРЕРВАНА',
  'campaign.mission.first-watch.debrief.defeatText':
    'Периметр потерян. Риф вытаскивает тебя на восстановление: «Не принимай это на свой счёт. Соберись — у нас ещё есть время».',
  'campaign.mission.breach.title': 'Трещина',
  'campaign.mission.breach.premise':
    'Под турбинным залом обнаружен источник помех. Артефакт отзывается на него и двигается сам.',
  'campaign.mission.breach.goal':
    'Найдите метку ◆, удерживайте артефакт и прикрывайте носителя. Нужно 40 очков.',
  'campaign.mission.breach.opening.0.kicker': 'ТУРБИННЫЙ ЗАЛ · 22:15',
  'campaign.mission.breach.opening.0.title': 'Трещина',
  'campaign.mission.breach.opening.0.text':
    'Сигнал идёт снизу. Инженеры клянутся, что двери шахты заварены изнутри. Риф не верит ни дверям, ни инженерам.',
  'campaign.mission.breach.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.breach.opening.1.title': '«Что бы это ни было»',
  'campaign.mission.breach.opening.1.text':
    '«Реликвия двигается сама. Каждые шесть секунд владения — одно очко. Найди метку, прикрой носителя и не отдавай её».',
  'campaign.mission.breach.lesson.artifact.title': 'АРТЕФАКТ',
  'campaign.mission.breach.lesson.artifact.keys': 'M · КАРТА',
  'campaign.mission.breach.lesson.artifact.body':
    'Найдите метку ◆ и удерживайте реликвию. Перед сбросом давления — присядьте (S / C).',
  'campaign.mission.breach.radio.welcome.speaker': 'Риф',
  'campaign.mission.breach.radio.welcome.text':
    'Под турбинами кто-то есть. Реликвия отзывается на движение — и она уже не лежит на месте.',
  'campaign.mission.breach.radio.first-point.speaker': 'Риф',
  'campaign.mission.breach.radio.first-point.text':
    'Первый импульс наш. Держи коридор свободным и не подставляй носителя под огонь.',
  'campaign.mission.breach.radio.surge.speaker': 'Риф',
  'campaign.mission.breach.radio.surge.text':
    'Сигнал усиливается. Ещё немного — и метка снова сорвётся с места.',
  'campaign.mission.breach.debrief.victoryTitle': 'ТРЕЩИНА ЗАКРЫТА',
  'campaign.mission.breach.debrief.victoryText':
    'Сигнал стих, но пломба на турбине лопнула изнутри. В шахте что-то тяжёлое начало подниматься — медленно, уверенно, не обращая внимания на огонь.',
  'campaign.mission.breach.debrief.defeatTitle': 'МЕТКА УПУЩЕНА',
  'campaign.mission.breach.debrief.defeatText':
    'Артефакт ушёл к противнику. Риф сбрасывает координаты шахты: «Он всё ещё там. Перегруппируйся и забери метку».',
  'campaign.mission.colossus.title': 'Колосс',
  'campaign.mission.colossus.premise':
    'Из шахты поднимается «Колосс» — тяжёлая машина, ради которой обсерваторию и строили так высоко. Отряд должен выстоять пять волн и сбить его ядро.',
  'campaign.mission.colossus.goal':
    'Отбейте пять волн и уничтожьте «Колосс». Не дайте отряду погибнуть до конца штурма.',
  'campaign.mission.colossus.opening.0.kicker': 'ШАХТА · 23:48',
  'campaign.mission.colossus.opening.0.title': 'Он уже близко',
  'campaign.mission.colossus.opening.0.text':
    'Пол дрожит. На верхнем ярусе гаснут огни, а датчики показывают одну цель — ростом с башню.',
  'campaign.mission.colossus.opening.1.kicker': 'ЭФИР · ОБЩИЙ КАНАЛ',
  'campaign.mission.colossus.opening.1.title': 'Не дать ему выйти',
  'campaign.mission.colossus.opening.1.text':
    '«Пять волн. За четвёртой он полезет сам. В корпус — сколько сможешь, из красного круга — уходи. Последний удар по ядру закроет смену».',
  'campaign.mission.colossus.lesson.hold.title': 'ОБОРОНА',
  'campaign.mission.colossus.lesson.hold.keys': 'ПРОБЕЛ · S',
  'campaign.mission.colossus.lesson.hold.body':
    'Волны идут одна за другой. Не тратьте восстановление зря и держите высоту.',
  'campaign.mission.colossus.lesson.core.title': 'КОЛОСС',
  'campaign.mission.colossus.lesson.core.keys': 'ЛКМ · Z',
  'campaign.mission.colossus.lesson.core.body':
    'Цельтесь в корпус и уходите из красного круга. Последний удар по ядру закроет смену.',
  'campaign.mission.colossus.radio.welcome.speaker': 'Риф',
  'campaign.mission.colossus.radio.welcome.text':
    'Идут волнами. Держи строй и не встречай их грудью — «Колосс» выйдет последним.',
  'campaign.mission.colossus.radio.third-wave.speaker': 'Риф',
  'campaign.mission.colossus.radio.third-wave.text': 'Третья волна. Они злятся — значит, всё идёт по плану.',
  'campaign.mission.colossus.radio.last-wave.speaker': 'Риф',
  'campaign.mission.colossus.radio.last-wave.text': 'Он вышел! Целься в корпус и уходи с красных меток!',
  'campaign.mission.colossus.debrief.victoryTitle': 'СМЕНА ЗАКРЫТА',
  'campaign.mission.colossus.debrief.victoryText':
    '«Колосс» оседает на колено, и его ядро гаснет. Тишина длится ровно три секунды. Потом снизу, из глубины шахты, приходит ответный сигнал — и он гораздо ближе, чем должен быть.',
  'campaign.mission.colossus.debrief.defeatTitle': 'РУБЕЖ ПАЛ',
  'campaign.mission.colossus.debrief.defeatText':
    'Тяжёлый шаг сотрясает ярус. Риф выводит канал из помех: «Смена, отходи. Мы ещё не закончили — но сейчас нужно перевести дух».',
  'campaign.mission.quiet-hour.title': 'Тихий час',
  'campaign.mission.quiet-hour.premise':
    '06:20. Станция затихла. Пока куратор Восс поднимается на верхний ярус, Риф просит собрать кристальные ядра данных из грузовых ящиков и успеть до закрытия смены.',
  'campaign.mission.quiet-hour.goal':
    'Разбейте грузовые ящики, доставьте кристальные ядра на синюю базу и наберите 60 очков, пока Восс не закрыл смену.',
  'campaign.mission.quiet-hour.opening.0.kicker': 'НЕБЕСНЫЙ РУБЕЖ · 06:20',
  'campaign.mission.quiet-hour.opening.0.title': 'Тихий час',
  'campaign.mission.quiet-hour.opening.0.text':
    'Впервые за утро на станции не слышно сирен. На верхний ярус поднимается куратор Восс, а Риф переходит на закрытый канал.',
  'campaign.mission.quiet-hour.opening.1.kicker': 'ЭФИР · ЗАКРЫТЫЙ КАНАЛ',
  'campaign.mission.quiet-hour.opening.1.title': '«Успеть до ротации»',
  'campaign.mission.quiet-hour.opening.1.text':
    '«Смена, это Риф. Пока Восс подписывает бумаги, забери кристальные ядра из грузовых ящиков и отнеси на синюю базу. Шестьдесят очков — и у нас будет чем возразить».',
  'campaign.mission.quiet-hour.lesson.data.title': 'ЯДРА ДАННЫХ',
  'campaign.mission.quiet-hour.lesson.data.keys': 'ЛКМ · E',
  'campaign.mission.quiet-hour.lesson.data.body':
    'Разбейте ящик, подберите ядро и отнесите его на синюю базу.',
  'campaign.mission.quiet-hour.radio.welcome.speaker': 'Риф',
  'campaign.mission.quiet-hour.radio.welcome.text':
    'Пока Восс занят бумагами, займись делом: разбей ящики и доставь ядра на синюю базу.',
  'campaign.mission.quiet-hour.radio.first-core.speaker': 'Риф',
  'campaign.mission.quiet-hour.radio.first-core.text':
    'Первое ядро на базе. Не жадничай: крупные ядра лежат в глубине яруса.',
  'campaign.mission.quiet-hour.radio.half.speaker': 'Риф',
  'campaign.mission.quiet-hour.radio.half.text':
    'Половина есть. Восс уже спрашивает, почему смена не закрыта. Ускоряемся.',
  'campaign.mission.quiet-hour.radio.almost.speaker': 'Риф',
  'campaign.mission.quiet-hour.radio.almost.text':
    'Ещё немного. Когда закончим, я покажу тебе журнал первой смены.',
  'campaign.mission.quiet-hour.debrief.victoryTitle': 'СМЕНА ЗАКРЫТА?',
  'campaign.mission.quiet-hour.debrief.victoryText':
    'Ядра данных у нас. Восс уже стоит на верхнем ярусе и называет случившееся «плановой ротацией». Риф впервые не отвечает на шутку: в журнале стажёрской смены появилась запись, которой там быть не должно.',
  'campaign.mission.quiet-hour.debrief.defeatTitle': 'РОТАЦИЯ НАЧАЛАСЬ',
  'campaign.mission.quiet-hour.debrief.defeatText':
    'Восс закрывает смену досрочно. Риф успевает стереть часть следов и шепчет в эфир: «Уходим вниз. Там они не станут искать».',
  'campaign.path.aria': 'Прогресс смены',
  'campaign.progress.shift': 'Акт {roman} · Смена {index} / {total}',
  'campaign.progress.complete': 'ВСЕ СМЕНЫ ПРОЙДЕНЫ',
  'campaign.duration.minutes': '{minutes} мин',
  'campaign.mode.domination': 'Захват',
  'campaign.mode.artifact': 'Артефакт',
  'campaign.mode.survival': 'Осада',
  'campaign.mode.crystal': 'Сбор ресурсов',
  'campaign.launcher.continue': 'ПРОДОЛЖИТЬ СМЕНУ',
  'campaign.launcher.start': 'НАЧАТЬ СМЕНУ',
  'campaign.launcher.aria': '{act}, смена {index}: {title}. Открыть брифинг',
  'campaign.launcher.completeKicker': 'СЮЖЕТНАЯ АРКА · {done} / {total}',
  'campaign.launcher.completeTitle': 'СМЕНЫ ПРОЙДЕНЫ',
  'campaign.launcher.archive': 'Архив операций',
  'campaign.launcher.completeAria': 'Все смены пройдены. Открыть архив операций',
  'campaign.modal.shift': '{act} · Смена {index} / {total}',
  'campaign.modal.shiftTitle': '{act} · Смена {index} / {total} · {title}',
  'campaign.scene.skip': 'Пропустить',
  'campaign.scene.next': 'Далее',
  'campaign.scene.toBriefing': 'К брифингу',
  'campaign.briefing.kicker': 'ОПЕРАЦИЯ «ВАХТА» · {act} · НЕБЕСНЫЙ РУБЕЖ',
  'campaign.briefing.objective': 'ЗАДАЧА',
  'campaign.briefing.intel': 'ВХОДЯЩИЕ ДАННЫЕ',
  'campaign.briefing.tip': 'В бою подсказки появляются по одной. Полная справка — в паузе.',
  'campaign.briefing.replay': 'Повторить смену',
  'campaign.briefing.start': 'Начать смену',
  'campaign.debrief.reportAccepted': 'ОТЧЁТ ПРИНЯТ',
  'campaign.debrief.signalLost': 'СВЯЗЬ ПРЕРВАНА',
  'campaign.debrief.nextShift': 'Следующая смена',
  'campaign.debrief.reward': '+{xp} XP · +{credits} К',
  'campaign.archive.title': 'Архив операций',
  'campaign.archive.kicker': 'ОПЕРАЦИЯ «ВАХТА» · АКТЫ I–III · ИТОГИ',
  'campaign.archive.heading': 'Сектор 07',
  'campaign.archive.lead':
    'Все смены первого, второго и третьего актов пройдены. Вы можете перечитать входящие данные и повторить любую завершённую операцию.',
  'campaign.archive.cardKicker': '{act} · СМЕНА {index} · {mode}',
  'campaign.archive.done': 'ПРОЙДЕНО',
  'campaign.archive.locked': 'ЗАКРЫТО',
  'campaign.archive.replay': 'Брифинг и повтор',
  'common.difficulty.normal': 'Обычная',
  'common.difficulty.hard': 'Тяжёлая',
  'common.difficulty.nightmare': 'Кошмар',
  'common.toHangar': 'В ангар',
  'loading.failed': 'Загрузка не удалась. Проверьте подключение.',
  'reports.outcome.victory': 'Победа',
  'reports.outcome.draw': 'Ничья',
  'reports.outcome.defeat': 'Поражение',
  'reports.eliminations': 'Устранения',
  'reports.deaths': 'Гибели',
  'reports.damage': 'Урон',
  'reports.assists': 'Помощь',
  'reports.accuracy': 'Точность',
  'reports.captures': 'Захваты',
  'reports.archivedArena': 'Архивная арена',
  'reports.xpReward': '+{xp} опыта',
  'reports.level.raised': 'Новый уровень {level}',
  'reports.level.accountUp': 'Новый уровень аккаунта {count}',
  'reports.level.skillPoints': 'Очки навыков +{count}',
  'reports.level.bonusIncluded': 'В награду включено {bonus} кр.',
  'reports.level.current': 'Уровень {level}',
  'reports.level.matchReward': 'Награда за завершённый матч',
  'reports.bonus.assists': 'Содействие {count}',
  'reports.bonus.friendly': 'Урон своим {count}',
  'reports.bonus.waves': 'Волн {waves}/5',
  'reports.bonus.returns': 'Возвраты {count}',
  'reports.bonus.guard': 'Охрана {seconds} с',
  'reports.bonus.objectives': 'За цели +{xp} опыта до бонусов',
  'reports.bonus.tier': 'Тир {tier}',
  'reports.bonus.delivered': 'Доставлено {count}',
  'reports.bonus.carried': 'Владение {seconds} с',
  'reports.meta.masteryXp': 'XP мастерства',
  'reports.meta.ineligible': 'Нет награды: дуэль, недостаточно активного времени или боевого вклада.',
  'reports.rematch': 'Ещё бой',
  'reports.score': 'Счёт',
  'reports.reward': 'Награда',
  'meta.tab.armory': 'Арсенал',
  'meta.tab.catalog': 'Коллекция',
  'meta.tab.awards': 'Награды',
  'meta.tabs.aria': 'Разделы коллекции',
  'meta.armory.subtitle': '{role} · {count} разрешённых основных семейства.',
  'meta.slot.primary': 'Основное',
  'meta.slot.pistol': 'Пистолет',
  'meta.slot.melee': 'Ближний бой',
  'meta.slot.reserve1': 'Запас 1',
  'meta.slot.reserve2': 'Запас 2',
  'meta.armory.familyAria': 'Семейство оружия',
  'meta.armory.otherClass': ' · другой класс',
  'meta.weapon.starting': 'Стартовое',
  'meta.status.equipped': 'ЭКИПИРОВАНО',
  'meta.status.inCollection': 'В КОЛЛЕКЦИИ',
  'meta.status.locked': 'ЗАКРЫТО',
  'meta.status.unlocked': 'ОТКРЫТО',
  'meta.weapon.damage': 'Урон',
  'meta.weapon.rate': 'В сек.',
  'meta.equip.selected': 'Выбрано',
  'meta.equip.action': 'Выбрать',
  'meta.craft.action': 'Создать · К {cost}',
  'meta.weapon.startingVariant': 'Стартовый вариант',
  'meta.toast.equipped': 'Оружие выбрано',
  'meta.toast.crafted': 'Новое оружие в коллекции',
  'meta.catalog.subtitle': '{owned} / {total} оружия · мастерство растёт при использовании',
  'meta.mastery.progress': 'Мастерство {level} · {current}/{need}',
  'meta.price.credits': 'Цена · К {cost}',
  'meta.awards.subtitle': '{earned} / {total} получено · боевые и классовые достижения',
  'meta.awards.tabsAria': 'Тип наград',
  'meta.awards.earned': 'Получено',
  'meta.awards.tabCombat': 'В бою',
  'meta.awards.tabClasses': 'По классам',
  'meta.store.subtitle': 'Косметика за заработанные кредиты или премиальную валюту. Не влияет на бой.',
  'meta.store.unequip': 'Снять',
  'meta.store.equip': 'Надеть',
  'meta.store.creditPrice': 'К {price}',
  'meta.store.tryOn': 'Примерить',
  'meta.store.footnote': 'Окраска меняет цвета костюма и подсветки. Характеристики не меняются.',
  'meta.paint.polarNight.effect': 'Кобальтовые пластины, бирюзовая подсветка',
  'meta.paint.magma.effect': 'Графитовая отделка с оранжевой подсветкой',
  'meta.paint.quartz.effect': 'Белая керамика, фиолетовая подсветка',
  'meta.paint.brass.effect': 'Золотые пластины, тёмная ткань',
  'campaign.act.label': 'Акт {roman}',
  'campaign.mission.iron-tide.title': 'Железный прилив',
  'campaign.mission.iron-tide.premise':
    '06:45. Верхний ярус закрыт на карантин. В затопленном турбинном зале реликвия отзывается на металл «Колосса», и каждый прилив давления гонит её к шахте.',
  'campaign.mission.iron-tide.goal':
    'Найдите метку ◆, удерживайте реликвию и прикрывайте носителя. До закрытия смены нужно 45 очков.',
  'campaign.mission.iron-tide.opening.0.kicker': 'ЗАТОПЛЕННЫЙ ЯРУС · 06:45',
  'campaign.mission.iron-tide.opening.0.title': 'Железный прилив',
  'campaign.mission.iron-tide.opening.0.text':
    'Вода в турбинном зале стоит по колено. Реликвия больше не просто движется — она тянется к металлическому гулу под полом, а сирены давления не замолкают.',
  'campaign.mission.iron-tide.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.iron-tide.opening.1.title': '«Держи её на весу»',
  'campaign.mission.iron-tide.opening.1.text':
    '«Смена, это Риф. Реликвия стала тяжелее: каждые двенадцать секунд турбины дают сброс. Сорок пять очков — и уходим наверх, пока нас не отрезало».',
  'campaign.mission.iron-tide.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.iron-tide.opening.2.title': 'Сорок пять до закрытия',
  'campaign.mission.iron-tide.opening.2.text':
    'Реликвия приносит одно очко за каждые шесть секунд владения. Доступно только шесть минут, а сброс давления бьёт больнее прежнего.',
  'campaign.mission.iron-tide.lesson.wade.title': 'ПО КОЛЕНО В ВОДЕ',
  'campaign.mission.iron-tide.lesson.wade.keys': 'A / D',
  'campaign.mission.iron-tide.lesson.wade.body':
    'Пройдите вперёд по затопленному ярусу: прилив не должен застать вас на месте.',
  'campaign.mission.iron-tide.lesson.mark.title': 'МЕТКА В ВОДЕ',
  'campaign.mission.iron-tide.lesson.mark.keys': 'M · КАРТА',
  'campaign.mission.iron-tide.lesson.mark.body': 'Найдите метку ◆ и подхватите реликвию.',
  'campaign.mission.iron-tide.lesson.surge.title': 'ФОРСАЖ',
  'campaign.mission.iron-tide.lesson.surge.keys': 'Z',
  'campaign.mission.iron-tide.lesson.surge.body':
    'Прилив выбивает из укрытия. Форсаж помогает выйти из-под удара и не потерять носителя.',
  'campaign.mission.iron-tide.lesson.hold.title': 'УДЕРЖАНИЕ',
  'campaign.mission.iron-tide.lesson.hold.keys': 'M · КАРТА',
  'campaign.mission.iron-tide.lesson.hold.body':
    'Донесите счёт до сорока пяти очков. Потеряете реликвию — метка сменит место.',
  'campaign.mission.iron-tide.radio.welcome.speaker': 'Риф',
  'campaign.mission.iron-tide.radio.welcome.text':
    'Смена, это Риф. Внизу всё затоплено, а реликвия гудит в такт турбинам. Не задерживайся на месте.',
  'campaign.mission.iron-tide.radio.first-pulse.speaker': 'Риф',
  'campaign.mission.iron-tide.radio.first-pulse.text':
    'Десять очков есть. Сбросы идут чаще, чем в прошлый раз, — следи за таймером.',
  'campaign.mission.iron-tide.radio.pressure.speaker': 'Риф',
  'campaign.mission.iron-tide.radio.pressure.text':
    'Половина пути. Вода поднимается, турбины вот-вот сорвут пломбу. Держи реликвию любой ценой.',
  'campaign.mission.iron-tide.radio.tide.speaker': 'Риф',
  'campaign.mission.iron-tide.radio.tide.text': 'Осталось немного. Ещё один прилив — и мы уходим наверх.',
  'campaign.mission.iron-tide.debrief.victoryTitle': 'ПРИЛИВ ОТСТУПИЛ',
  'campaign.mission.iron-tide.debrief.victoryText':
    'Реликвия затихает в ваших руках, и вода медленно уходит из зала. Но на внутренней стороне пломбы проступает гравировка: схема ретранслятора, спрятанного в жилом ярусе станции. Риф долго молчит, прежде чем сказать: «Это не аварийный сигнал. Это приглашение».',
  'campaign.mission.iron-tide.debrief.defeatTitle': 'ПРИЛИВ НАКРЫЛ ЯРУС',
  'campaign.mission.iron-tide.debrief.defeatText':
    'Волна сбивает тебя с ног, и реликвия уходит в тёмную воду. Риф глушит канал: «Уходи от шахты. Мы потеряли её — но не потеряли шанс».',
  'campaign.mission.broken-signal.title': 'Сбитый сигнал',
  'campaign.mission.broken-signal.premise':
    '07:10. Ретранслятор на жилом ярусе оживает и глушит станционную связь. Пока Восс пытается вернуть управление, наверх снова поднимается «Колосс» — быстрее и упорнее прежнего.',
  'campaign.mission.broken-signal.goal':
    'Удержите ретранслятор пять волн и уничтожьте «Колосс». Времени меньше, подкреплений меньше, враг сильнее.',
  'campaign.mission.broken-signal.opening.0.kicker': 'ЖИЛОЙ ЯРУС · 07:10',
  'campaign.mission.broken-signal.opening.0.title': 'Сбитый сигнал',
  'campaign.mission.broken-signal.opening.0.text':
    'Из динамиков идёт ровный низкий гул. Экран связи показывает одну строку: «СМЕНА ЗАКРЫТА. ВЫХОД ЗАПРЕЩЁН». Восс в ярости, а Риф уже заряжает оружие.',
  'campaign.mission.broken-signal.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.broken-signal.opening.1.title': '«Он идёт снова»',
  'campaign.mission.broken-signal.opening.1.text':
    '«Смена, это Риф. Ретранслятор гонит помехи в систему наведения, а снизу уже поднимается „Колосс“. Пять волн. На этот раз у нас меньше времени и всего три восстановления».',
  'campaign.mission.broken-signal.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.broken-signal.opening.2.title': 'Удержать ретранслятор',
  'campaign.mission.broken-signal.opening.2.text':
    'Уничтожьте «Колосс» на пятой волне. Не дайте отряду погибнуть до конца штурма: резерв пополнения ограничен.',
  'campaign.mission.broken-signal.lesson.reposition.title': 'ПЕРЕДИСЛОКАЦИЯ',
  'campaign.mission.broken-signal.lesson.reposition.keys': 'A / D',
  'campaign.mission.broken-signal.lesson.reposition.body':
    'Смените позицию до подхода первой волны: ретранслятор не должен застать вас на месте.',
  'campaign.mission.broken-signal.lesson.suppress.title': 'ПОДАВЛЕНИЕ',
  'campaign.mission.broken-signal.lesson.suppress.keys': 'ЛКМ',
  'campaign.mission.broken-signal.lesson.suppress.body': 'Встретьте первую волну огнём.',
  'campaign.mission.broken-signal.lesson.overdrive.title': 'ФОРСАЖ',
  'campaign.mission.broken-signal.lesson.overdrive.keys': 'Z',
  'campaign.mission.broken-signal.lesson.overdrive.body':
    'Используйте классовый импульс, когда «Колосс» прижимает к краю яруса.',
  'campaign.mission.broken-signal.lesson.third-wave.title': 'ТРЕТЬЯ ВОЛНА',
  'campaign.mission.broken-signal.lesson.third-wave.keys': 'ПРОБЕЛ · S',
  'campaign.mission.broken-signal.lesson.third-wave.body':
    'Не тратьте восстановления зря и продержитесь до третьей волны.',
  'campaign.mission.broken-signal.lesson.core.title': 'ЯДРО «КОЛОССА»',
  'campaign.mission.broken-signal.lesson.core.keys': 'ЛКМ · Z',
  'campaign.mission.broken-signal.lesson.core.body': 'На пятой волне пробейте корпус и уничтожьте «Колосс».',
  'campaign.mission.broken-signal.radio.welcome.speaker': 'Риф',
  'campaign.mission.broken-signal.radio.welcome.text':
    'Смена, это Риф. Ретранслятор глушит нашу связь, но «Колосс» слышит его громче всех. Держи строй.',
  'campaign.mission.broken-signal.radio.second-wave.speaker': 'Восс',
  'campaign.mission.broken-signal.radio.second-wave.text':
    'Восс на связи: «Я отключу ретранслятор, как только найду код. Продержитесь до третьей волны».',
  'campaign.mission.broken-signal.radio.third-wave.speaker': 'Риф',
  'campaign.mission.broken-signal.radio.third-wave.text':
    'Третья волна. Помехи слабеют — значит, Восс добрался до кода. Не расслабляйся.',
  'campaign.mission.broken-signal.radio.last-wave.speaker': 'Риф',
  'campaign.mission.broken-signal.radio.last-wave.text':
    'Он вышел! «Колосс» идёт на ретранслятор. Целься в корпус и не дай ему добраться до ядра!',
  'campaign.mission.broken-signal.debrief.victoryTitle': 'СИГНАЛ ОБОРВАН',
  'campaign.mission.broken-signal.debrief.victoryText':
    '«Колосс» рушится на пол, и помехи стихают. Восс наконец получает доступ к ретранслятору, но на экране вспыхивают координаты: под станцией, глубже шахты, работает второй передатчик. Риф смотрит на тебя: «Наша вахта закончилась. Это уже война».',
  'campaign.mission.broken-signal.debrief.defeatTitle': 'СИГНАЛ ПОДАВЛЕН',
  'campaign.mission.broken-signal.debrief.defeatText':
    'Ретранслятор захлёбывается помехами, и «Колосс» уходит в шахту. Восс закрывает канал: «Смена, отходите. Мы ещё вернёмся за ним — но сначала нужно понять, кто говорит с нами из-под станции».',
  'campaign.mission.white-heat.title': 'Белое каление',
  'campaign.mission.white-heat.premise':
    '07:40. Второй передатчик ведёт в литейный двор. Восс уже здесь: котлы работают на пределе, а в формы заливают броню для нового «Колосса». Чтобы остановить выплавку, нужно удержать три узла на мезанине.',
  'campaign.mission.white-heat.goal':
    'Захватите и удерживайте узлы A, B и C на литейном дворе, пока счёт отряда не достигнет 240 очков. Берегитесь тепловых сбросов.',
  'campaign.mission.white-heat.opening.0.kicker': 'ЛИТЕЙНЫЙ ДВОР · 07:40',
  'campaign.mission.white-heat.opening.0.title': 'Белое каление',
  'campaign.mission.white-heat.opening.0.text':
    'Жар стоит стеной. По кранам и мостовым фермам бегут искры, а внизу, под металлическим мостом, котлы гудят на пределе. Литейный двор не спит — он отливает новую броню.',
  'campaign.mission.white-heat.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.white-heat.opening.1.title': '«Он плавит не металл»',
  'campaign.mission.white-heat.opening.1.text':
    '«Смена, это Риф. Восс переплавляет ядра данных в броню для „Колосса“. Три узла на мезанине питают котлы. Займи их — и выплавка встанет».',
  'campaign.mission.white-heat.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.white-heat.opening.2.title': 'Остудить котлы',
  'campaign.mission.white-heat.opening.2.text':
    'Удерживайте узлы A, B и C. Чем больше точек под контролем, тем быстрее растёт счёт. Каждые двадцать секунд котлы сбрасывают жар — приседайте (S / C).',
  'campaign.mission.white-heat.lesson.floor.title': 'ЛИТЕЙНЫЙ МОСТ',
  'campaign.mission.white-heat.lesson.floor.keys': 'A / D',
  'campaign.mission.white-heat.lesson.floor.body':
    'Пройдите на мезанин: узлы A, B и C расположены на террасах литейного двора.',
  'campaign.mission.white-heat.lesson.zone.title': 'ЗАХВАТ',
  'campaign.mission.white-heat.lesson.zone.keys': 'A / D',
  'campaign.mission.white-heat.lesson.zone.body': 'Встаньте в круг узла и дождитесь, пока он станет синим.',
  'campaign.mission.white-heat.lesson.hold.title': 'УДЕРЖАНИЕ',
  'campaign.mission.white-heat.lesson.hold.keys': 'A / D',
  'campaign.mission.white-heat.lesson.hold.body':
    'Оставайтесь в зоне: враг рядом останавливает захват и доход.',
  'campaign.mission.white-heat.lesson.heat.title': 'ФОРСАЖ',
  'campaign.mission.white-heat.lesson.heat.keys': 'Z',
  'campaign.mission.white-heat.lesson.heat.body':
    'Тепловой сброс обжигает стоящих. Форсаж помогает выйти из-под удара и вернуться в зону.',
  'campaign.mission.white-heat.radio.welcome.speaker': 'Риф',
  'campaign.mission.white-heat.radio.welcome.text':
    'Смена, это Риф. Мы на литейном дворе. Восс уже здесь — котлы раскалены добела, а на мезанине три узла питания.',
  'campaign.mission.white-heat.radio.first-point.speaker': 'Риф',
  'campaign.mission.white-heat.radio.first-point.text':
    'Первый узел наш. Не стойте на месте: двор широкий, а сброс жара накрывает всю площадку.',
  'campaign.mission.white-heat.radio.heat.speaker': 'Риф',
  'campaign.mission.white-heat.radio.heat.text':
    'Котлы перегреваются. Следите за таймером сброса и не отдавайте узлы.',
  'campaign.mission.white-heat.radio.final.speaker': 'Риф',
  'campaign.mission.white-heat.radio.final.text':
    'Ещё немного — и выплавка встанет. Держим узлы до конца смены.',
  'campaign.mission.white-heat.debrief.victoryTitle': 'ВЫПЛАВКА ОСТАНОВЛЕНА',
  'campaign.mission.white-heat.debrief.victoryText':
    'Котлы гаснут один за другим, и в литейных формах застывает незаконченная броня. Среди остывающих слитков Риф находит ядро данных с координатами реакторного контура: «Восс не строил нового „Колосса“. Он готовил ему новое сердце. Оно уже греется на реакторе».',
  'campaign.mission.white-heat.debrief.defeatTitle': 'ЛИТЕЙНЫЙ ДВОР ЗАХВАЧЕН',
  'campaign.mission.white-heat.debrief.defeatText':
    'Тепловой сброс выбивает тебя из зоны, и котлы продолжают гудеть. Риф уводит канал: «Отходим к реактору. Если броня остынет без нас — мы не успеем остановить сердце».',
  'campaign.mission.reactor-loop.title': 'Реакторный контур',
  'campaign.mission.reactor-loop.premise':
    '08:05. Второй передатчик находится в реакторном контуре. Восс загрузил в его ядро украденные данные и запустил обратный отсчёт: на выпуклой короне поднимается «Колосс» с новым сердцем, а контур каждые восемнадцать секунд выбрасывает перегрузку.',
  'campaign.mission.reactor-loop.goal':
    'Продержитесь пять волн, переживите перегрузки контура и уничтожьте «Колосс» на выпуклой короне. На этот раз у отряда только одно восстановление.',
  'campaign.mission.reactor-loop.opening.0.kicker': 'РЕАКТОРНЫЙ КОНТУР · 08:05',
  'campaign.mission.reactor-loop.opening.0.title': 'Реакторный контур',
  'campaign.mission.reactor-loop.opening.0.text':
    'Внутри реакторного контура светло как днём: плазменные кольца отражаются в выпуклой короне, а под ней гудит сердце нового «Колосса». Восс уже запустил загрузку ядра.',
  'campaign.mission.reactor-loop.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.reactor-loop.opening.1.title': '«Он уже просыпается»',
  'campaign.mission.reactor-loop.opening.1.text':
    '«Смена, это Риф. Восс залил ядро в реакторный контур. Пять волн охраны, потом поднимется сам „Колосс“. Времени больше, но на этот раз у нас одно восстановление и перегрузки каждые восемнадцать секунд».',
  'campaign.mission.reactor-loop.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.reactor-loop.opening.2.title': 'Пережить перегрузку',
  'campaign.mission.reactor-loop.opening.2.text':
    'Уничтожьте «Колосс» на пятой волне. Перегрузка контура бьёт по всей арене — приседайте (S / C), чтобы удержаться на ногах.',
  'campaign.mission.reactor-loop.lesson.crown.title': 'КОРОНА',
  'campaign.mission.reactor-loop.lesson.crown.keys': 'A / D',
  'campaign.mission.reactor-loop.lesson.crown.body':
    'Займите позицию на выпуклой короне до подхода первой волны.',
  'campaign.mission.reactor-loop.lesson.suppress.title': 'ПОДАВЛЕНИЕ',
  'campaign.mission.reactor-loop.lesson.suppress.keys': 'ЛКМ',
  'campaign.mission.reactor-loop.lesson.suppress.body': 'Встретьте первую волну огнём.',
  'campaign.mission.reactor-loop.lesson.pulse.title': 'ИМПУЛЬС',
  'campaign.mission.reactor-loop.lesson.pulse.keys': 'Z',
  'campaign.mission.reactor-loop.lesson.pulse.body':
    'Форсаж помогает уйти из-под перегрузки и не потерять темп.',
  'campaign.mission.reactor-loop.lesson.overload.title': 'ПЕРЕГРУЗКА',
  'campaign.mission.reactor-loop.lesson.overload.keys': 'ПРОБЕЛ · S',
  'campaign.mission.reactor-loop.lesson.overload.body':
    'Продержитесь до третьей волны, не тратя восстановление зря.',
  'campaign.mission.reactor-loop.lesson.heart.title': 'СЕРДЦЕ «КОЛОССА»',
  'campaign.mission.reactor-loop.lesson.heart.keys': 'ЛКМ · Z',
  'campaign.mission.reactor-loop.lesson.heart.body': 'На пятой волне пробейте корпус и уничтожьте ядро.',
  'campaign.mission.reactor-loop.radio.welcome.speaker': 'Риф',
  'campaign.mission.reactor-loop.radio.welcome.text':
    'Смена, это Риф. Мы внутри реакторного контура. Восс загружает ядро, а «Колосс» уже тянется к короне.',
  'campaign.mission.reactor-loop.radio.second-wave.speaker': 'Восс',
  'campaign.mission.reactor-loop.radio.second-wave.text':
    'Восс на связи: «Вы опоздали. Сердце „Колосса“ уже бьётся. Продержитесь до третьей волны — и увидите, что я создал».',
  'campaign.mission.reactor-loop.radio.third-wave.speaker': 'Риф',
  'campaign.mission.reactor-loop.radio.third-wave.text':
    'Третья волна. Перегрузки идут одна за другой — береги восстановление.',
  'campaign.mission.reactor-loop.radio.last-wave.speaker': 'Риф',
  'campaign.mission.reactor-loop.radio.last-wave.text':
    'Он вышел! «Колосс» на короне! Целься в корпус и не дай перегрузке сбить тебя с ног!',
  'campaign.mission.reactor-loop.debrief.victoryTitle': 'КОНТУР ЗАГЛУШЕН',
  'campaign.mission.reactor-loop.debrief.victoryText':
    '«Колосс» падает на выпуклую корону, и плазменные кольца гаснут одно за другим. Ядро в его груди трескается, но не гаснет: из трещины вырывается луч и уходит вниз, сквозь станцию, к тому самому второму передатчику. Риф сжимает оружие: «Он не управлял им. Он будил то, что под станцией».',
  'campaign.mission.reactor-loop.debrief.defeatTitle': 'ПЕРЕГРУЗКА',
  'campaign.mission.reactor-loop.debrief.defeatText':
    'Контур захлёбывается плазмой, и «Колосс» уходит вниз, к ядру. Восс глушит канал: «Смена, отходите. Реактор ещё не взорвался — но у вас больше нет права на ошибку».',
  'campaign.mission.casting-cores.title': 'Литейные ядра',
  'campaign.mission.casting-cores.premise':
    '07:55. Котлы литейного двора ещё дымятся, а под мостовым настилом остывают ядра данных, залитые Воссом в формы. Второй передатчик отзывается на них с частотой реакторного контура. Соберите уцелевшие ядра и доставьте их на синюю базу, пока перегрев не превратил двор в пепел.',
  'campaign.mission.casting-cores.goal':
    'Разбейте грузовые ящики, доставьте кристальные ядра на синюю базу и наберите 45 очков за шесть минут. Берегитесь тепловых сбросов.',
  'campaign.mission.casting-cores.opening.0.kicker': 'ЛИТЕЙНЫЙ ДВОР · 07:55',
  'campaign.mission.casting-cores.opening.0.title': 'Литейные ядра',
  'campaign.mission.casting-cores.opening.0.text':
    'В литейных формах остывают десятки светящихся ядер. Восс успел выплавить из данных ограничители для реактора, но партия не прошла закалку — и теперь каждое ядро отзывается на гул под станцией.',
  'campaign.mission.casting-cores.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.casting-cores.opening.1.title': '«Забрать до перегрева»',
  'campaign.mission.casting-cores.opening.1.text':
    '«Смена, это Риф. Ядра ещё тёплые, а котлы вот-вот сорвутся. Разбей ящики, отнеси ядра на синюю базу и уходим к реактору, пока контур не перегрелся».',
  'campaign.mission.casting-cores.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.casting-cores.opening.2.title': 'Остыть до срока',
  'campaign.mission.casting-cores.opening.2.text':
    'Большое ядро из центрального ящика даёт 10 очков, малое — 3. Тепловой сброс бьёт каждые пятнадцать секунд: приседайте (S / C), чтобы удержаться на ногах.',
  'campaign.mission.casting-cores.lesson.floor.title': 'ЛИТЕЙНЫЙ ПОДВАЛ',
  'campaign.mission.casting-cores.lesson.floor.keys': 'A / D',
  'campaign.mission.casting-cores.lesson.floor.body':
    'Спуститесь к ящикам: они стоят на террасах и под мостом.',
  'campaign.mission.casting-cores.lesson.crate.title': 'РАЗБИТЬ ЯЩИК',
  'campaign.mission.casting-cores.lesson.crate.keys': 'ЛКМ',
  'campaign.mission.casting-cores.lesson.crate.body':
    'Разбейте грузовой ящик: из него выпадет кристальное ядро.',
  'campaign.mission.casting-cores.lesson.deliver.title': 'СИНЯЯ БАЗА',
  'campaign.mission.casting-cores.lesson.deliver.keys': 'A / D',
  'campaign.mission.casting-cores.lesson.deliver.body':
    'Подберите ядро и отнесите его на синюю базу. Большое ядро даёт 10 очков.',
  'campaign.mission.casting-cores.lesson.heat.title': 'ФОРСАЖ',
  'campaign.mission.casting-cores.lesson.heat.keys': 'Z',
  'campaign.mission.casting-cores.lesson.heat.body':
    'Тепловой сброс бьёт по площади. Форсаж помогает уйти из-под удара и не выронить ядро.',
  'campaign.mission.casting-cores.radio.welcome.speaker': 'Риф',
  'campaign.mission.casting-cores.radio.welcome.text':
    'Смена, это Риф. Мы под литейным мостом — тут ящики с ядрами. Забери как можно больше, пока котлы не разнесло.',
  'campaign.mission.casting-cores.radio.first-core.speaker': 'Риф',
  'campaign.mission.casting-cores.radio.first-core.text':
    'Первое ядро на базе. Не жадничай: за большими ядрами придётся лезть в центр двора.',
  'campaign.mission.casting-cores.radio.half.speaker': 'Риф',
  'campaign.mission.casting-cores.radio.half.text':
    'Половина есть. Котлы перегреваются, сбросы идут один за другим — следи за таймером.',
  'campaign.mission.casting-cores.radio.almost.speaker': 'Риф',
  'campaign.mission.casting-cores.radio.almost.text':
    'Осталось немного. Ядра уже резонируют с реактором — быстрее на базу!',
  'campaign.mission.casting-cores.debrief.victoryTitle': 'ЯДРА СОБРАНЫ',
  'campaign.mission.casting-cores.debrief.victoryText':
    'Последнее ядро ложится на синюю базу, и на экране вспыхивает частота: она совпадает с ритмом реакторного контура. Реактор отвечает низким гулом, и Риф хватает тебя за плечо: «Они не просто светятся. Это ключи к тому, что под станцией. Нам нужно на корону — сейчас».',
  'campaign.mission.casting-cores.debrief.defeatTitle': 'ЯДРА ПОТЕРЯНЫ',
  'campaign.mission.casting-cores.debrief.defeatText':
    'Очередной сброс разбрасывает ядра по полу, и они плавятся в остывающем металле. Риф глушит канал: «Уходим. Даже без ядер мы знаем, где искать — реакторный контур».',
  'campaign.mission.core-echo.title': 'Эхо ядра',
  'campaign.mission.core-echo.premise':
    '08:20. Ядра указали на реакторный контур — но вместо того, чтобы заглушить его, Восс подключил эхо-ядро к выпуклой короне. Пока оно удерживается на месте, реактор транслирует сигнал вниз, к тому, что скрыто под станцией. Удержите эхо и не дайте контуру перегрузиться.',
  'campaign.mission.core-echo.goal':
    'Найдите метку ◆, удерживайте эхо-ядро и прикрывайте носителя. Нужно 32 очка за пять минут; перегрузки контура бьют каждые четырнадцать секунд.',
  'campaign.mission.core-echo.opening.0.kicker': 'РЕАКТОРНЫЙ КОНТУР · 08:20',
  'campaign.mission.core-echo.opening.0.title': 'Эхо ядра',
  'campaign.mission.core-echo.opening.0.text':
    'На выпуклой короне, там, где сходятся плазменные кольца, висит светящееся эхо-ядро. От него вниз уходит тонкий луч — прямо к скрытому под станцией передатчику. Стоит эху замереть на месте, и сигнал становится громче.',
  'campaign.mission.core-echo.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.core-echo.opening.1.title': '«Удержи его на себе»',
  'campaign.mission.core-echo.opening.1.text':
    '«Смена, это Риф. Эхо-ядро — ключ Восса к передатчику. Удержи его на себе: каждые шесть секунд оно настраивает контур — тридцать два очка, и мы заглушим сигнал».',
  'campaign.mission.core-echo.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.core-echo.opening.2.title': 'Тридцать два до тишины',
  'campaign.mission.core-echo.opening.2.text':
    'Каждые шесть секунд владения эхом дают очко. Метка ◆ сменит место, если уронить ядро. Перегрузка бьёт по всей арене — приседайте (S / C), чтобы удержаться на ногах.',
  'campaign.mission.core-echo.lesson.crown.title': 'КОРОНА',
  'campaign.mission.core-echo.lesson.crown.keys': 'A / D',
  'campaign.mission.core-echo.lesson.crown.body':
    'Займите позицию на выпуклой короне: метка ◆ появляется на одном из её секторов.',
  'campaign.mission.core-echo.lesson.echo.title': 'ЭХО',
  'campaign.mission.core-echo.lesson.echo.keys': 'M · КАРТА',
  'campaign.mission.core-echo.lesson.echo.body': 'Найдите метку ◆ и подхватите эхо-ядро.',
  'campaign.mission.core-echo.lesson.pulse.title': 'ИМПУЛЬС',
  'campaign.mission.core-echo.lesson.pulse.keys': 'Z',
  'campaign.mission.core-echo.lesson.pulse.body':
    'Перегрузка контура выбивает из укрытия. Форсаж помогает удержать эхо-ядро.',
  'campaign.mission.core-echo.lesson.hold.title': 'УДЕРЖАНИЕ',
  'campaign.mission.core-echo.lesson.hold.keys': 'M · КАРТА',
  'campaign.mission.core-echo.lesson.hold.body':
    'Донесите счёт до тридцати двух очков: каждые шесть секунд владения дают одно очко.',
  'campaign.mission.core-echo.radio.welcome.speaker': 'Риф',
  'campaign.mission.core-echo.radio.welcome.text':
    'Смена, это Риф. Эхо-ядро на короне. Восс использует его как ретранслятор — удержи его на себе, пока контур не замолчит.',
  'campaign.mission.core-echo.radio.first-pulse.speaker': 'Риф',
  'campaign.mission.core-echo.radio.first-pulse.text':
    'Эхо отзывается. Восемь очков есть — контур уже начинает сбиваться с ритма.',
  'campaign.mission.core-echo.radio.pressure.speaker': 'Риф',
  'campaign.mission.core-echo.radio.pressure.text':
    'Половина пути. Перегрузки идут одна за другой, металл гудит — не отпускай ядро.',
  'campaign.mission.core-echo.radio.final.speaker': 'Риф',
  'campaign.mission.core-echo.radio.final.text':
    'Осталось несколько секунд. Ещё немного — и передатчик замолчит.',
  'campaign.mission.core-echo.debrief.victoryTitle': 'ТИШИНА В ЭФИРЕ',
  'campaign.mission.core-echo.debrief.victoryText':
    'Эхо-ядро гаснет, и луч уходит в пол. Реакторный контур стихает, но на нижнем ярусе что-то отвечает ему глубоким гулом — теперь уже без помех. Риф смотрит на датчики: «Мы заглушили передатчик. Но то, что под станцией, только что открыло глаза».',
  'campaign.mission.core-echo.debrief.defeatTitle': 'СИГНАЛ УШЁЛ ПОД ЗЕМЛЮ',
  'campaign.mission.core-echo.debrief.defeatText':
    'Эхо-ядро срывается с короны и падает в шахту. Восс довольно смеётся в эфир: «Спасибо за настройку. Передатчик и так справился». Риф сжимает зубы: «Вниз. Пока оно не закончило просыпаться».',
  'campaign.mission.foundry-warden.title': 'Страж горна',
  'campaign.mission.foundry-warden.premise':
    '07:40. Восс не собирался отдавать литейный двор. Из форм поднимается «Страж» — бронированный голем, выкованный из тех же ядер, что вы не успели вывезти. Пока он держит горн, второй передатчик получает питание. Продержитесь пять волн и уничтожьте Стража.',
  'campaign.mission.foundry-warden.goal':
    'Удержите литейный двор пять волн и уничтожьте Стража на пятой. Перегрузки горна идут каждые шестнадцать секунд; у отряда одно восстановление.',
  'campaign.mission.foundry-warden.opening.0.kicker': 'ЛИТЕЙНЫЙ ДВОР · 07:40',
  'campaign.mission.foundry-warden.opening.0.title': 'Страж горна',
  'campaign.mission.foundry-warden.opening.0.text':
    'Раскалённые створки печей разъезжаются, и из дыма выходит фигура в тяжёлом панцире. Глазницы Стража горят тем же холодным светом, что и ядра данных. Он не спешит — ему незачем.',
  'campaign.mission.foundry-warden.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.foundry-warden.opening.1.title': '«Он держит горн»',
  'campaign.mission.foundry-warden.opening.1.text':
    '«Смена, это Риф. Восс назвал его Стражем. Пока эта махина стоит у горна, передатчик под станцией получает питание. Пять волн — и он выйдет на пятой сам. У нас одно восстановление, так что не трать его зря».',
  'campaign.mission.foundry-warden.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.foundry-warden.opening.2.title': 'Пять волн до Стража',
  'campaign.mission.foundry-warden.opening.2.text':
    'Уничтожьте Стража на пятой волне. Его энергетический щит поглощает урон — пробейте его и стреляйте в корпус. Горн сбрасывает жар каждые шестнадцать секунд: приседайте (S / C).',
  'campaign.mission.foundry-warden.lesson.line.title': 'ЛИНИЯ ОБОРОНЫ',
  'campaign.mission.foundry-warden.lesson.line.keys': 'A / D',
  'campaign.mission.foundry-warden.lesson.line.body': 'Займите позицию у горна до первой волны.',
  'campaign.mission.foundry-warden.lesson.suppress.title': 'ПОДАВЛЕНИЕ',
  'campaign.mission.foundry-warden.lesson.suppress.keys': 'ЛКМ',
  'campaign.mission.foundry-warden.lesson.suppress.body': 'Встретьте первую волну огнём.',
  'campaign.mission.foundry-warden.lesson.overdrive.title': 'ФОРСАЖ',
  'campaign.mission.foundry-warden.lesson.overdrive.keys': 'Z',
  'campaign.mission.foundry-warden.lesson.overdrive.body':
    'Форсаж помогает выйти из-под залпа Стража и вернуться в бой.',
  'campaign.mission.foundry-warden.lesson.third-wave.title': 'ТРЕТЬЯ ВОЛНА',
  'campaign.mission.foundry-warden.lesson.third-wave.keys': 'ПРОБЕЛ · S',
  'campaign.mission.foundry-warden.lesson.third-wave.body':
    'Продержитесь до третьей волны, не тратя восстановление.',
  'campaign.mission.foundry-warden.lesson.warden.title': 'СТРАЖ',
  'campaign.mission.foundry-warden.lesson.warden.keys': 'ЛКМ · Z',
  'campaign.mission.foundry-warden.lesson.warden.body':
    'На пятой волне пробейте энергетический щит и уничтожьте Стража.',
  'campaign.mission.foundry-warden.radio.welcome.speaker': 'Риф',
  'campaign.mission.foundry-warden.radio.welcome.text':
    'Смена, это Риф. Из печей лезет что-то тяжелее «Колосса». Держи строй и не дай Страже снести наш рубеж.',
  'campaign.mission.foundry-warden.radio.second-wave.speaker': 'Восс',
  'campaign.mission.foundry-warden.radio.second-wave.text':
    'Восс на связи: «Вы всё ещё здесь? Страж уже держит горн. Пока он стоит, передатчик будет петь».',
  'campaign.mission.foundry-warden.radio.third-wave.speaker': 'Риф',
  'campaign.mission.foundry-warden.radio.third-wave.text':
    'Третья волна. Держись: впереди ещё две, а потом из печей выйдет Страж.',
  'campaign.mission.foundry-warden.radio.last-wave.speaker': 'Риф',
  'campaign.mission.foundry-warden.radio.last-wave.text':
    'Страж вышел! Пробей его энергетический щит и целься в корпус!',
  'campaign.mission.foundry-warden.debrief.victoryTitle': 'СТРАЖ ПОВЕРЖЕН',
  'campaign.mission.foundry-warden.debrief.victoryText':
    'Энергетический щит Стража лопается, и сам он грузно оседает у горна. В треснувшем панцире Риф находит плату с координатами: под реакторным контуром, глубже шахты, спрятан второй передатчик, и его питание всё ещё идёт от реактора. «Он был не стражем сокровища, — говорит Риф. — Он был замком на двери. И дверь всё ещё заперта изнутри».',
  'campaign.mission.foundry-warden.debrief.defeatTitle': 'ГОРН ВЗЯТ',
  'campaign.mission.foundry-warden.debrief.defeatText':
    'Страж сминает последний рубеж, и огни литейного двора гаснут один за другим. Риф уводит тебя в вентиляционный коридор: «Уходим к реактору. Если Стража не остановить здесь — придётся выключать весь контур».',
  'campaign.mission.three-loops.title': 'Три контура',
  'campaign.mission.three-loops.premise':
    '08:45. Плата Стража указывает на три узла сопряжения на выпуклой короне реактора. Восс пытается замкнуть их на второй передатчик: если все три контура окажутся под его контролем, станция откроет шахту изнутри. Захватите и удерживайте узлы, пока контур не перегрелся.',
  'campaign.mission.three-loops.goal':
    'Захватите и удерживайте узлы A, B и C на короне реактора, пока счёт отряда не достигнет 220 очков. Перегрузки контура бьют каждые тринадцать секунд.',
  'campaign.mission.three-loops.opening.0.kicker': 'РЕАКТОРНЫЙ КОНТУР · 08:45',
  'campaign.mission.three-loops.opening.0.title': 'Три контура',
  'campaign.mission.three-loops.opening.0.text':
    'Корона реактора разделена на три сектора. Над каждым пульсирует кольцо связи — стоит удержать все три, и Восс сможет отпереть шахту под станцией. Металл под ногами гудит всё громче.',
  'campaign.mission.three-loops.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.three-loops.opening.1.title': '«Не дай ему замкнуть цепь»',
  'campaign.mission.three-loops.opening.1.text':
    '«Смена, это Риф. Восс уже тянется к узлам короны. Если он заберёт все три — передатчик получит ключ. Держи хотя бы два и не дай сбить себя с короны перегрузками».',
  'campaign.mission.three-loops.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.three-loops.opening.2.title': 'Удержать сопряжение',
  'campaign.mission.three-loops.opening.2.text':
    'Удерживайте узлы A, B и C. Каждый занятый узел приносит очки; враг в зоне останавливает доход. Перегрузка бьёт по всей арене — приседайте (S / C).',
  'campaign.mission.three-loops.lesson.crown.title': 'КОРОНА',
  'campaign.mission.three-loops.lesson.crown.keys': 'A / D',
  'campaign.mission.three-loops.lesson.crown.body':
    'Поднимитесь на выпуклую корону: узлы A, B и C расположены на её секторах.',
  'campaign.mission.three-loops.lesson.zone.title': 'ЗАХВАТ',
  'campaign.mission.three-loops.lesson.zone.keys': 'A / D',
  'campaign.mission.three-loops.lesson.zone.body': 'Встаньте в круг узла и дождитесь, пока он станет синим.',
  'campaign.mission.three-loops.lesson.hold.title': 'УДЕРЖАНИЕ',
  'campaign.mission.three-loops.lesson.hold.keys': 'A / D',
  'campaign.mission.three-loops.lesson.hold.body':
    'Оставайтесь в зоне: враг рядом останавливает захват и доход.',
  'campaign.mission.three-loops.lesson.pulse.title': 'ИМПУЛЬС',
  'campaign.mission.three-loops.lesson.pulse.keys': 'Z',
  'campaign.mission.three-loops.lesson.pulse.body':
    'Перегрузка контура бьёт по всей арене. Форсаж помогает уйти из-под удара и вернуться в зону.',
  'campaign.mission.three-loops.radio.welcome.speaker': 'Риф',
  'campaign.mission.three-loops.radio.welcome.text':
    'Смена, это Риф. Три узла короны — это три замка. Восс уже рядом, так что займите точки первыми.',
  'campaign.mission.three-loops.radio.first-point.speaker': 'Риф',
  'campaign.mission.three-loops.radio.first-point.text':
    'Первый контур наш. Удерживай его и забирай остальные, пока Восс не перестроил защиту.',
  'campaign.mission.three-loops.radio.half.speaker': 'Риф',
  'campaign.mission.three-loops.radio.half.text':
    'Почти половина. Перегрузки идут одна за другой — следи за таймером и приседай под ударом.',
  'campaign.mission.three-loops.radio.final.speaker': 'Риф',
  'campaign.mission.three-loops.radio.final.text':
    'Осталось немного. Ещё чуть-чуть — и цепь Восса не замкнётся.',
  'campaign.mission.three-loops.debrief.victoryTitle': 'ЦЕПЬ НЕ ЗАМКНУТА',
  'campaign.mission.three-loops.debrief.victoryText':
    'Последний узел загорается синим, и кольца связи на короне гаснут. Реакторный контур вздрагивает, но выдерживает. В наушниках впервые слышен не Восс, а ровный механический голос из-под станции: «Сопряжение отклонено. Перехожу к прямому запуску». Риф бледнеет: «Оно учится. Нам нужно в центр контура — сейчас».',
  'campaign.mission.three-loops.debrief.defeatTitle': 'ЦЕПЬ ЗАМКНУТА',
  'campaign.mission.three-loops.debrief.defeatText':
    'Узлы вспыхивают красным один за другим, и где-то под полом открывается шахта. Восс смеётся в эфир: «Спасибо, что помогли. Он идёт». Риф тянет тебя к лифту: «В центр. Пока ещё можно всё отменить».',
  'campaign.mission.heart-mold.title': 'Сердце в форме',
  'campaign.mission.heart-mold.premise':
    '09:05. В литейном дворе осталась последняя форма — та, что Восс так и не успел залить. Теперь в ней пульсирует сердце второго передатчика. Удерживайте эхо-сердце: каждые шесть секунд владения дают очко, а при потере метка сменит место. Тридцать очков — и Риф соберёт код глушения.',
  'campaign.mission.heart-mold.goal':
    'Найдите метку ◆, удерживайте эхо-сердце и прикрывайте носителя. Нужно 30 очков за пять минут; тепловые сбросы бьют каждые одиннадцать секунд.',
  'campaign.mission.heart-mold.opening.0.kicker': 'ЛИТЕЙНЫЙ ДВОР · 09:05',
  'campaign.mission.heart-mold.opening.0.title': 'Сердце в форме',
  'campaign.mission.heart-mold.opening.0.text':
    'В центре пустого литейного двора стоит последняя опока. Внутри неё медленно пульсирует багровое сердце — не металл и не пламя, а сгусток сигнала, который Страж охранял до последнего.',
  'campaign.mission.heart-mold.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.heart-mold.opening.1.title': '«Не дай ему остыть»',
  'campaign.mission.heart-mold.opening.1.text':
    '«Смена, это Риф. Это сердце второго передатчика. Удерживай его — каждые шесть секунд оно отдаёт частоту, а тридцать очков дадут мне собрать код глушения. Только не роняй: опока сразу перетянет его на новое место».',
  'campaign.mission.heart-mold.opening.2.kicker': 'ЗАДАЧА СМЕНЫ',
  'campaign.mission.heart-mold.opening.2.title': 'Тридцать очков до тишины',
  'campaign.mission.heart-mold.opening.2.text':
    'Каждые шесть секунд владения сердцем дают очко. Тепловой сброс бьёт по всему двору каждые одиннадцать секунд — приседайте (S / C), чтобы удержать сердце в руках.',
  'campaign.mission.heart-mold.lesson.floor.title': 'ПОСЛЕДНЯЯ ОПОКА',
  'campaign.mission.heart-mold.lesson.floor.keys': 'A / D',
  'campaign.mission.heart-mold.lesson.floor.body': 'Пройдите к последней опоке в центре литейного двора.',
  'campaign.mission.heart-mold.lesson.mark.title': 'ЭХО-СЕРДЦЕ',
  'campaign.mission.heart-mold.lesson.mark.keys': 'M · КАРТА',
  'campaign.mission.heart-mold.lesson.mark.body': 'Найдите метку ◆ и подхватите эхо-сердце.',
  'campaign.mission.heart-mold.lesson.pulse.title': 'ФОРСАЖ',
  'campaign.mission.heart-mold.lesson.pulse.keys': 'Z',
  'campaign.mission.heart-mold.lesson.pulse.body':
    'Тепловой сброс выбивает из укрытия. Форсаж помогает удержать сердце.',
  'campaign.mission.heart-mold.lesson.hold.title': 'УДЕРЖАНИЕ',
  'campaign.mission.heart-mold.lesson.hold.keys': 'M · КАРТА',
  'campaign.mission.heart-mold.lesson.hold.body':
    'Донесите счёт до тридцати очков: каждые шесть секунд владения дают одно очко.',
  'campaign.mission.heart-mold.radio.welcome.speaker': 'Риф',
  'campaign.mission.heart-mold.radio.welcome.text':
    'Смена, это Риф. Сердце в последней опоке. Держи его на себе — и не дай котлам выбить его из рук.',
  'campaign.mission.heart-mold.radio.first-pulse.speaker': 'Риф',
  'campaign.mission.heart-mold.radio.first-pulse.text':
    'Шесть очков есть. Частота уже пишется — не отпускай сердце.',
  'campaign.mission.heart-mold.radio.half.speaker': 'Риф',
  'campaign.mission.heart-mold.radio.half.text':
    'Половина пути. Котлы перегреваются, сбросы идут один за другим — береги сердце.',
  'campaign.mission.heart-mold.radio.almost.speaker': 'Риф',
  'campaign.mission.heart-mold.radio.almost.text':
    'Осталось немного. Ещё несколько секунд — и код глушения будет у нас.',
  'campaign.mission.heart-mold.debrief.victoryTitle': 'КОД СОБРАН',
  'campaign.mission.heart-mold.debrief.victoryText':
    'Эхо-сердце затихает в руках, и Риф поднимает считыватель: «Есть. Полная частота передатчика. Осталось подать её на реакторный контур — и он замолчит». Но на другом конце станции, в реакторном зале, уже начинают гудеть аварийные сирены.',
  'campaign.mission.heart-mold.debrief.defeatTitle': 'ОПОКА ЗАПЕЧАТАНА',
  'campaign.mission.heart-mold.debrief.defeatText':
    'Тепловой сброс выбивает сердце из рук, и опока смыкается с глухим лязгом. Риф бьёт по считывателю: «Частота потеряна. Остаётся одно — заглушить весь контур вручную. Уходим к реактору».',
  'campaign.mission.cold-shutdown.title': 'Холодный останов',
  'campaign.mission.cold-shutdown.premise':
    '09:20. Восс запустил прямой запуск передатчика. Реакторный контур выходит из-под контроля: ещё немного — и он уйдёт в разгон, открыв шахту под станцией. Последний шанс — собрать управляющие кристаллы из реакторных ящиков и доставить их на синюю базу: семьдесят очков переведут контур в холодный останов.',
  'campaign.mission.cold-shutdown.goal':
    'Разбейте реакторные ящики, доставьте управляющие кристаллы на синюю базу и наберите 70 очков за восемь минут. Перегрузки контура бьют каждые двенадцать секунд. Это финальная смена «Вахты».',
  'campaign.mission.cold-shutdown.opening.0.kicker': 'РЕАКТОРНЫЙ КОНТУР · 09:20',
  'campaign.mission.cold-shutdown.opening.0.title': 'Холодный останов',
  'campaign.mission.cold-shutdown.opening.0.text':
    'Плазменные кольца на короне вращаются всё быстрее. По станции идёт низкий вой сирен, а где-то под полом просыпается шахта. Восса нигде не видно — только его смех в открытом эфире.',
  'campaign.mission.cold-shutdown.opening.1.kicker': 'ЭФИР · КАНАЛ 03',
  'campaign.mission.cold-shutdown.opening.1.title': '«Заглушить вручную»',
  'campaign.mission.cold-shutdown.opening.1.text':
    '«Смена, это Риф. Частота у нас есть, но контур уже не слушается кода. Собирай управляющие кристаллы из ящиков и неси на синюю базу. Семьдесят очков — и реактор уйдёт в холодный останов. Восемь минут. Больше времени у нас нет».',
  'campaign.mission.cold-shutdown.opening.2.kicker': 'ПОСЛЕДНЯЯ СМЕНА',
  'campaign.mission.cold-shutdown.opening.2.title': 'Восемь минут до тишины',
  'campaign.mission.cold-shutdown.opening.2.text':
    'Большое ядро из центрального ящика даёт 10 очков, малое — 3. Перегрузки бьют по всей арене каждые двенадцать секунд. Приседайте (S / C) и не останавливайтесь: от этого зависит вся станция.',
  'campaign.mission.cold-shutdown.lesson.base.title': 'СИНИЕ БАЗЫ',
  'campaign.mission.cold-shutdown.lesson.base.keys': 'A / D',
  'campaign.mission.cold-shutdown.lesson.base.body':
    'Спуститесь к ящикам: управляющие кристаллы лежат на террасах и у боковых карманов.',
  'campaign.mission.cold-shutdown.lesson.crate.title': 'РАЗБИТЬ ЯЩИК',
  'campaign.mission.cold-shutdown.lesson.crate.keys': 'ЛКМ',
  'campaign.mission.cold-shutdown.lesson.crate.body':
    'Разбейте реакторный ящик и подберите управляющий кристалл.',
  'campaign.mission.cold-shutdown.lesson.deliver.title': 'ДОСТАВКА',
  'campaign.mission.cold-shutdown.lesson.deliver.keys': 'A / D',
  'campaign.mission.cold-shutdown.lesson.deliver.body':
    'Отнесите кристалл на синюю базу: большой даёт 10 очков, малый — 3.',
  'campaign.mission.cold-shutdown.lesson.overheat.title': 'ФОРСАЖ',
  'campaign.mission.cold-shutdown.lesson.overheat.keys': 'Z',
  'campaign.mission.cold-shutdown.lesson.overheat.body':
    'Перегрузка выбивает из укрытия. Форсаж помогает уйти из-под удара и не выронить кристалл.',
  'campaign.mission.cold-shutdown.lesson.last-shift.title': 'ПОСЛЕДНИЙ РЫВОК',
  'campaign.mission.cold-shutdown.lesson.last-shift.keys': 'A / D',
  'campaign.mission.cold-shutdown.lesson.last-shift.body':
    'Донесите счёт до семидесяти очков и переведите контур в холодный останов.',
  'campaign.mission.cold-shutdown.radio.welcome.speaker': 'Риф',
  'campaign.mission.cold-shutdown.radio.welcome.text':
    'Смена, это Риф. Последний заход. Разбивай ящики, тащи кристаллы на синюю базу. Семьдесят очков — и реактор уснёт.',
  'campaign.mission.cold-shutdown.radio.first-core.speaker': 'Риф',
  'campaign.mission.cold-shutdown.radio.first-core.text':
    'Первые кристаллы на базе. Контур ещё держится, но с каждой секундой ему всё хуже.',
  'campaign.mission.cold-shutdown.radio.half.speaker': 'Восс',
  'campaign.mission.cold-shutdown.radio.half.text':
    'Восс на связи: «Вы правда думаете, что холодный останов что-то изменит? Оно уже почти проснулось».',
  'campaign.mission.cold-shutdown.radio.almost.speaker': 'Риф',
  'campaign.mission.cold-shutdown.radio.almost.text':
    'Шестьдесят очков! Ещё немного — и контур уйдёт в холодный останов. Не останавливайся!',
  'campaign.mission.cold-shutdown.debrief.victoryTitle': 'ВАХТА ОКОНЧЕНА',
  'campaign.mission.cold-shutdown.debrief.victoryText':
    'Семьдесят очков. Последний кристалл ложится на синюю базу, плазменные кольца на короне замедляются и гаснут. Реакторный контур уходит в холодный останов, и сигнал второго передатчика обрывается на полуслове. В наступившей тишине из-под станции доносится три медленных удара — а затем спокойный голос, не похожий ни на Восса, ни на человека: «Сектор 07, спасибо, что открыли дверь». Риф опускает оружие: «Наша вахта окончена. Но, кажется, чужая только начинается».',
  'campaign.mission.cold-shutdown.debrief.defeatTitle': 'КОНТУР УШЁЛ В РАЗГОН',
  'campaign.mission.cold-shutdown.debrief.defeatText':
    'Перегрузка накрывает корону, и контур срывается в разгон. Реакторный зал заливает белый свет, а под станцией открывается шахта. Восс успевает крикнуть в эфир: «Оно проснулось!» — и связь обрывается. «Вахта» провалена. Но у тебя ещё есть шанс переиграть эту смену.',
  // --- localized boss HUD ---
  'boss.name.boss': 'Колосс',
  'boss.name.warden': 'Страж',
  'boss.name.hydra': 'Гидра',
  'boss.name.titan': 'Титан',
  'boss.title': '{name}   ·   ФАЗА {phase} / {max}',
  'boss.hp': '{hp} HP',
  'boss.boss.core': 'ЯДРО ОТКРЫТО · УХОДИТЕ ИЗ КРАСНЫХ КРУГОВ',
  'boss.boss.armor': 'ЦЕЛЬТЕСЬ В КОРПУС · СЛЕДИТЕ ЗА КРАСНЫМ КРУГОМ',
  'boss.warden.aegis': 'АЭГИДА {percent}% · ОБОЙДИТЕ С ФЛАНГА',
  'boss.warden.broken': 'АЭГИДА РАЗБИТА · ДОБИВАЙТЕ КОРПУС',
  'boss.warden.sweep': 'СЛЕДИТЕ ЗА ВЕЕРОМ ПЛАЗМЫ · ЦЕЛЬТЕСЬ В КОРПУС',
  'boss.hydra.fallback': 'ТРИ ГОЛОВЫ · БЕЙТЕ ПО АКТИВНОЙ ГОЛОВЕ',
  'boss.hydra.exposed': 'ЯДРО ОТКРЫТО · АТАКУЙТЕ КОРПУС',
  'boss.hydra.head': 'ГОЛОВА {head} · ПАНЦИРЬ {carapace} / {max}',
  'boss.hydra.head.alpha': 'АЛЬФА',
  'boss.hydra.head.beta': 'БЕТА',
  'boss.hydra.head.gamma': 'ГАММА',
  'boss.titan.fallback': 'БРОНЯ · УКЛОНЯЙТЕСЬ ОТ РЕЛЬСЫ И СЕЙСМИКИ',
  'boss.titan.overheated': 'ПЕРЕГРЕВ {seconds}с · ОКНО УЯЗВИМОСТИ',
  'boss.titan.seismic': 'БРОНЯ · ПРЫГАЙТЕ ЧЕРЕЗ СЕЙСМИЧЕСКУЮ ВОЛНУ',
  'boss.titan.rail': 'БРОНЯ · УХОДИТЕ С ЛИНИИ РЕЛЬСОТРОНА',

  // --- localized arena metadata ---
  'arena.ridge.name': 'Небесный рубеж',
  'arena.ridge.route':
    'A — метеостанция, B — турбинный зал, C — грузовой терминал. Перепрыгните шахту и идите по лестницам.',
  'arena.ridge.team': 'По крышам можно зайти сверху. В тоннеле под вентиляцией пригнитесь (S или C).',
  'arena.foundry.name': 'Литейный двор',
  'arena.foundry.route':
    'A — левая вагранка, B — литейный мост, C — правая вагранка. Трапы ведут через литейный двор к чаше подачи, крановые фермы дают обзор сверху.',
  'arena.foundry.team':
    'Под литейным мостом проложены дымовые короба: пригнитесь (S или C). Трамплин на старте забрасывает на угольный балкон, а с террас можно запрыгнуть на верхние крановые фермы.',
  'arena.reactor.name': 'Реакторный контур',
  'arena.reactor.route':
    'A — левый реакторный бокс, B — центральная корона, C — правый бокс. Трапы поднимаются от стартов к короне, а под ней контур простреливается насквозь.',
  'arena.reactor.team':
    'Трамплины на старте забрасывают в боковые карманы, а с боксов — на верхние кольца. Под вентиляцией у трапов пригнитесь (S или C).',

  'commerce.notice.refundsApplied': 'Возврат покупок учтён: {count}.',
  'commerce.notice.restoredAndRefunded': 'Восстановлено покупок: {restored}, возвратов учтено: {revoked}.',
  'commerce.notice.refundNotSaved':
    'Возврат покупок подтверждён, но профиль сейчас нельзя сохранить. Возврат применится при следующем открытии магазина.',
  // --- localized role names and perks ---
  'role.assault.name': 'Штурмовик',
  'role.assault.perk': 'Ракета и турель для огневой поддержки',
  'role.infiltrator.name': 'Диверсант',
  'role.infiltrator.perk': 'Дротик отравляет, ловушка обездвиживает',
  'role.destroyer.name': 'Разрушитель',
  'role.destroyer.perk': 'Граната и мина с уроном по площади',
  'role.defender.name': 'Защитник',
  'role.defender.perk': 'Направленный щит и защитный купол',
  'role.medic.name': 'Медик',
  'role.medic.perk': 'Граната и станция восстанавливают щиты',
  'role.free.name': 'Без класса (архив)',
  'role.free.perk': 'Архивный комплект старой версии',

  // --- localized game mode rules and control orders ---
  'mode.siege.name': 'Осада',
  'mode.siege.goal': '5 волн',
  'mode.siege.detail':
    'Уничтожьте «Колосс» на пятой волне. Общий резерв на волну — 5, 3 или 1. Гибель всех или конец времени — поражение.',
  'mode.elim.name': 'Истребление',
  'mode.elim.goal': '3 раунда',
  'mode.elim.detail':
    'В раунде у каждого одна жизнь. Устраните весь отряд соперника. Побеждает команда, выигравшая три раунда.',
  'mode.team3.name': 'Три отряда',
  'mode.team3.goal': 'Устранения',
  'mode.team3.detail':
    'Противостояние трёх пар. Вражеские отряды отмечены красным и зелёным. Побеждает лидер по устранениям.',
  'mode.crystal3.name': 'Три базы',
  'mode.crystal3.goal': '100 очков',
  'mode.crystal3.detail':
    'Три отряда по два бойца. Разбивайте ящики, сдавайте кристаллы и крадите груз с неохраняемых баз.',
  'mode.team.name': 'Противостояние',
  'mode.team.goal': 'Наибольшее число устранений',
  'mode.team.detail': 'До конца матча наберите больше устранений, чем противник. Лимита убийств нет.',
  'mode.domination.name': 'Захват',
  'mode.domination.goal': '1000 очков',
  'mode.domination.detail':
    'Стойте в зоне 3 секунды или 2 секунды вдвоём. Число точек и доход зависят от карты. Враг в зоне останавливает доход. Q — приказ Рифу.',
  'mode.crystal.name': 'Сбор ресурсов',
  'mode.crystal.goal': '100 очков',
  'mode.crystal.detail':
    'Стреляйте по ящикам. Отнесите кристалл на синюю базу за 3 или 10 очков. С базы без живой охраны можно украсть 10 очков.',
  'mode.artifact.name': 'Артефакт',
  'mode.artifact.goal': 'Удержание до 100 очков',
  'mode.artifact.detail':
    'Найдите метку ◆ и прикрывайте носителя. Каждые 6 секунд владения дают 1 очко. Через 5 секунд после потери реликвия сменит место.',
  'mode.duel.name': 'Дуэль',
  'mode.duel.goal': 'Один на один',
  'mode.duel.detail':
    'Сразитесь с одним противником за три минуты. Побеждает боец с большим числом устранений. Опыт в дуэли не начисляется.',
  'order.auto': 'Авто',
  // --- localized hero abilities, wrist gadgets and stations ---
  'hero.selin.title': 'Крылья',
  'hero.selin.description': 'Удерживай прыжок для полёта. Отпусти, чтобы восстановить тягу.',
  'hero.noel.title': 'Двойной прыжок',
  'hero.noel.description':
    'Нажми прыжок повторно в воздухе. Прижмись к боковой стене, чтобы зацепиться и оттолкнуться.',
  'hero.aira.title': 'Рывок',
  'hero.aira.description': 'Повторный прыжок в воздухе — рывок по направлению движения или прицела.',
  'hero.ren.title': 'Антигравитация',
  'hero.ren.description': 'Удерживай прыжок для подъёма. Зажми S во время полёта, чтобы зависнуть.',
  'wrist.rocket': 'Ракета',
  'wrist.dart': 'Дротик',
  'wrist.grenade': 'Граната',
  'wrist.shield': 'Щит',
  'wrist.heal': 'Леч. граната',
  'station.turret': 'Турель',
  'station.trap': 'Ловушка',
  'station.mine': 'Мина',
  'station.dome': 'Купол',
  'station.med': 'Медстанция',

  // --- localized weapon family labels ---
  'weapon.family.assault': 'Автомат',
  'weapon.family.rifle': 'Винтовка',
  'weapon.family.shotgun': 'Дробовик',
  'weapon.family.machinegun': 'Пулемёт',
  'weapon.family.pistol': 'Пистолет',
  'weapon.family.charger': 'Зарядник',
  'weapon.family.launcher': 'Ракетница',
  'weapon.family.flamethrower': 'Огнемёт',
  'weapon.family.smg': 'ПП',
  'weapon.family.melee': 'Ближний бой',

  // --- localized hero display names ---
  'hero.selin.name': 'Селин',
  'hero.noel.name': 'Ноэль',
  'hero.aira.name': 'Айра',
  'hero.ren.name': 'Рен',

} as const;

export type MessageKey = keyof typeof RU_MESSAGES;

/**
 * English catalog. Typed as an exhaustive record so `tsc` rejects both missing
 * and unknown keys relative to the Russian source catalog.
 */
export const EN_MESSAGES: Readonly<Record<MessageKey, string>> = {
  'common.retry': 'Retry',
  'common.close': 'Close',
  'common.back': 'Back',
  'common.error': 'Error',
  'common.loading': 'Loading…',
  'common.you': 'You',
  'common.player': 'Player {number}',
  'app.loading.combat': 'Preparing the match',
  'app.loading.onlineCombat': 'Preparing the online match',
  'app.loading.hangar': 'Preparing the hangar',
  'app.tip.webglRequired': 'WebGL 2 is required to play. Check hardware acceleration in your browser.',
  'app.tip.contextLost': 'Graphics context lost. Waiting for recovery…',
  'app.tip.graphicsError': 'Graphics error. Save your profile in settings and reload the page.',
  'online.mode.duel': 'Duel 1×1',
  'online.mode.siege': 'Co-op Siege',
  'online.mode.duel.hint': 'Ranked duel · 2 operators',
  'online.mode.siege.hint': 'Co-op · bots after 5.5 s',
  'online.mode.groupAria': 'Online mode',
  'online.profile.aria': 'Personal rating',
  'online.room.aria': 'Room roster',
  'online.result.aria': 'Match result',
  'online.actions.find': 'Find match',
  'online.actions.retry': 'Search again',
  'online.actions.startDuel': 'Start match',
  'online.actions.startSiege': 'Start siege',
  'online.actions.ready': 'Ready',
  'online.actions.unready': 'Cancel ready',
  'online.actions.leave': 'Leave room',
  'online.actions.cancelStart': 'Cancel launch',
  'online.actions.toLobby': 'Back to lobby',
  'online.actions.toHangar': 'To hangar',
  'online.actions.returnToHangar': 'Return to hangar',
  'online.actions.cancelSearch': 'Cancel search',
  'online.room.meta': '{mode} · {count} / {max} in the room',
  'online.room.leader': 'room leader',
  'online.room.ready': 'Ready',
  'online.room.notReady': 'Not ready',
  'online.error.code': 'Code: {code}',
  'online.profile.matches': 'Matches: {count}',
  'online.result.score.duel': 'You : opponent',
  'online.result.score.siege': 'Team : enemies',
  'online.result.reason.forfeit': 'Ended early',
  'online.result.reason.aborted': 'Aborted by server',
  'online.result.reason.completed': 'Match completed',
  'online.result.rating.defaultLabel': 'Server rating',
  'online.result.rating.statusTitle': 'Rating award status',
  'online.rating.failed':
    'The server could not update the rating. The match result will not change; try again later.',
  'online.rating.notApplicable.siege': 'No rating is awarded for co-op siege.',
  'online.rating.notApplicable.default': 'No rating was awarded for this match.',
  'online.rating.duplicate.withChange': 'Rating was already applied earlier: {before} → {after}.',
  'online.rating.duplicate.default': 'Rating was already applied earlier.',
  'online.rating.applied.withChange': 'Rating: {before} → {after}.',
  'online.rating.applied.default': 'Rating updated by the server.',
  'online.result.title.annulled': 'Match annulled',
  'online.result.title.draw': 'Draw',
  'online.result.title.victory': 'Victory',
  'online.result.title.defeat': 'Defeat',
  'online.result.detail.annulled': 'The server annulled the result: rating unchanged.',
  'online.result.detail.draw.duel': 'The score is tied — no winner.',
  'online.result.detail.draw.siege':
    'The siege ended in a draw: the team could not break through to the core.',
  'online.result.detail.victory.siege': 'Siege repelled: the team held the line.',
  'online.result.detail.victory.duelForfeit': 'The opponent left the match — victory awarded to you.',
  'online.result.detail.victory.duel': 'You defeated the opponent.',
  'online.result.detail.defeat.siege': 'Siege failed: the enemy broke through to the core.',
  'online.result.detail.defeat.duelForfeit': 'The match ended early: defeat awarded by the server.',
  'online.result.detail.defeat.duel': 'The opponent was stronger.',
  'online.result.detail.aborted':
    'The match was aborted by the server. The result stands with no rating change.',
  'online.notice.authNetwork': 'No connection to the online server. Check your connection and try again.',
  'online.notice.authTimeout': 'The sign-in server did not respond in time. Try again.',
  'online.notice.authUnavailable': 'The sign-in server is temporarily unavailable. Try again later.',
  'online.notice.authStorage': 'Could not save the guest sign-in key to device storage.',
  'online.notice.authInvalidResponse': 'The sign-in server returned an invalid response. Try again later.',
  'online.notice.authSessionExpired': 'The session has expired. Sign in again.',
  'online.notice.authInvalidLaunchParams':
    'VK did not confirm sign-in. Open the game through VK and try again.',
  'online.notice.authVkNotConfigured':
    'VK sign-in is temporarily unavailable on the server. Try again later.',
  'online.notice.authInvalidRequest': 'Invalid sign-in parameters.',
  'online.notice.authServer': 'Sign-in server error. Try again later.',
  'online.notice.authFailed': 'Could not sign in to online mode. Try again.',
  'online.notice.vkLaunchUnavailable':
    'Could not get VK sign-in data. Open the game through VK and try again.',
  'online.notice.vkSignInUnavailable': 'VK sign-in is unavailable. Update the game and try again.',
  'online.notice.vkSessionExpired': 'Your VK session has expired. Sign in again.',
  'online.notice.clientTimeout': 'The server did not respond in time. Try again.',
  'online.notice.connectionLost': 'Connection to the server was lost. Check your connection and try again.',
  'online.notice.authRejected': 'The server rejected sign-in. Search again to sign in anew.',
  'online.notice.serverUnavailable': 'The server is temporarily unavailable. Try again later.',
  'online.notice.roomFull': 'The room is already full. Try again.',
  'online.notice.roomNotFound': 'Room not found. Start the search again.',
  'online.notice.roomLimit': 'Too many rooms right now. Try again later.',
  'online.notice.roomStarted': 'The match in this room has already started.',
  'online.notice.criteriaMismatch': 'The room does not match the selected mode.',
  'online.notice.alreadyInRoom': 'You are already in a room.',
  'online.notice.notInRoom': 'You are not in a room.',
  'online.notice.rateLimited': 'Too many requests. Wait a moment and try again.',
  'online.notice.tooManyConnections': 'Too many connections. Close extra tabs and try again.',
  'online.notice.ticketScopeMismatch': 'The ticket was issued for another mode. Start the search again.',
  'online.notice.alreadyConnected': 'The connection is already active.',
  'online.notice.sessionNotFound': 'Session not found. Sign in again.',
  'online.notice.exchangeError': 'Server communication error. Try again.',
  'online.notice.actionFailed': 'Could not complete the action. Try again.',
  'online.notice.transportNotReady': 'The server connection is not ready yet. Try again.',
  'online.notice.matchStarted': 'The match has already started.',
  'online.notice.noActiveSession': 'No active session. Search again.',
  'online.notice.invalidRequest': 'Invalid request. Try again.',
  'online.notice.connectFailed': 'Could not connect to the online server. Try again.',
  'online.notice.matchAbortedPlayerLeft':
    'Match aborted: a player left the room. No result or rating awarded.',
  'online.notice.matchAbortedByServer': 'Match aborted by the server. No result or rating awarded.',
  'online.notice.matchServerError': 'The match ended with a server error. No result or rating awarded.',
  'online.notice.matchDisconnected':
    'Connection to the server was lost. The match did not finish; no result or rating awarded.',
  'online.notice.matchClosed': 'The match was closed before completion. No result or rating awarded.',
  'online.notice.matchCancelled': 'Match canceled.',
  'online.notice.hangarNotReady':
    'Could not start the online match: the hangar is not ready yet. Search again.',
  'online.notice.snapshotTimeout':
    'The server did not send the match state. The match was canceled; try finding a game again.',
  'online.notice.matchInterrupted': 'The match was interrupted before it began. Try finding a game again.',
  'online.notice.combatAssetsFailed': 'Could not load combat assets. Check your connection and try again.',
  'online.notice.playbackFailed': 'Could not initialize the match. Try again.',
  'online.notice.matchStartFailed': 'Could not start the online match.',
  'online.status.connecting': 'Connecting to the server…',
  'online.status.notConfigured': 'Online server is not configured',
  'online.status.ready': 'Ready to search',
  'online.status.ticketing': 'Getting a match ticket…',
  'online.status.authenticating': 'Signing in on the server…',
  'online.status.enteringRoom': 'Entering the room…',
  'online.status.searchingRoom': 'Searching for a room…',
  'online.status.selfReadyWaiting': 'You are ready. Waiting for the other players…',
  'online.status.selfNotReady': 'You are in the room. Press “Ready” when you are set.',
  'online.status.allReadyStarting': 'Everyone is ready. The match is starting…',
  'online.status.syncingServer': 'Syncing the match with the server…',
  'online.status.playingServer': 'The match is running on the server.',
  'online.status.matchFinished': 'Match finished.',
  'online.status.actionFailed': 'Could not complete the action',
  'online.lead.idle': 'Preparing the connection to the online server.',
  'online.lead.unavailable':
    'Online mode is not configured in this build. Single-player and career work as usual.',
  'online.lead.preparing': 'Checking the guest session. The sign-in token is kept in memory only.',
  'online.lead.ready':
    'Choose a mode and start searching. Duel 1×1 is a ranked match; co-op siege is a cooperative mode for up to four operators.',
  'online.lead.searching': 'Finding a room on the server. You can cancel the search at any time.',
  'online.lead.waiting': 'Wait for opponents or allies. The match starts when everyone in the room is ready.',
  'online.lead.starting': 'The room is filled and everyone is ready. The server is starting the match.',
  'online.lead.syncing': 'Loading combat assets and waiting for the first server snapshot.',
  'online.lead.playing': 'The match is running on the server. Controls are sent to the server.',
  'online.lead.result': 'The result and rating were received from the server.',
  'online.lead.error':
    'The match did not start. Check your connection and try again; offline modes remain available.',
  'online.connection.selfReconnecting': 'Connection lost. Reconnecting…',
  'online.connection.selfReconnectingAttempt': 'Connection lost. Reconnecting… Attempt {attempt}',
  'online.connection.peerReconnecting': 'Opponent is reconnecting…',
  'commerce.shop': 'Shop',
  'commerce.restore.action': 'Restore purchases',
  'commerce.title': 'Premium currency',
  'commerce.subtitle': 'Crystals and cosmetic paints. They provide no combat advantage.',
  'commerce.balance.title': 'Crystal balance',
  'commerce.balance.onAccount': 'on balance',
  'commerce.catalog.loading': 'Loading the storefront…',
  'commerce.catalog.empty': 'Products are not configured yet. Check back later.',
  'commerce.catalog.error': 'Could not load the storefront. Try opening the shop later.',
  'commerce.product.busy': 'Processing…',
  'commerce.product.owned': 'Owned',
  'commerce.product.buy': 'Buy',
  'commerce.product.ariaOwned': '“{title}” is already in your collection',
  'commerce.product.ariaBusy': '“{title}” — purchase in progress',
  'commerce.product.ariaBuy': 'Buy “{title}” for {price} {currency}',
  'commerce.card.cosmetics': 'COSMETICS',
  'commerce.card.crystals': 'CRYSTALS',
  'commerce.card.owned': 'OWNED',
  'commerce.card.forever': 'PERMANENT',
  'commerce.card.toBalance': 'TO BALANCE',
  'commerce.price.aria': 'Catalog price: {price}',
  'commerce.reward.watch': 'Watch ad +{amount} ◆',
  'commerce.reward.showing': 'Showing ad…',
  'commerce.reward.title': 'Free crystals for watching',
  'commerce.reward.titleAdsOnly': 'Ads for crystals',
  'commerce.reward.subtitleAdsOnly': 'Watch an ad voluntarily and get crystals added to your balance.',
  'commerce.reward.subtitle': 'The reward is credited after a confirmed ad view. Does not affect combat.',
  'commerce.reward.subtitleFull':
    'The reward is credited only after watching the ad in full. Does not affect combat.',
  'commerce.unavailable.purchases': 'Buying crystal packs is not available on this platform.',
  'commerce.consent.title': 'Ads and analytics',
  'commerce.consent.copy':
    'Ads enable free crystals ◆: the reward is credited for watching a video. Consent also allows analytics. You can decline ads — combat and other game features do not depend on them. Your choice is stored locally on the device and can be changed at any time.',
  'commerce.consent.actionsAria': 'Consent to ads and analytics',
  'commerce.consent.allow': 'Allow',
  'commerce.consent.decline': 'Decline',
  'commerce.consent.change': 'Change consent',
  'commerce.consent.denied': 'You declined ads and analytics. Ads are disabled and ad offers are hidden.',
  'commerce.consent.granted':
    'Consent to ads and analytics granted. You can change this decision at any time.',
  'commerce.consent.error.read': 'Could not read consent settings. Ads are disabled.',
  'commerce.consent.error.unavailable': 'Settings storage is unavailable. Ads are disabled.',
  'commerce.consent.error.writeGrant': 'Could not save consent. Ads are not enabled.',
  'commerce.consent.error.writeDeny': 'Could not save the refusal. Ads are disabled.',
  'commerce.consent.error.writeRejected': 'Could not save consent. Ads are disabled.',
  'commerce.notice.processing': 'Processing purchase…',
  'commerce.notice.purchaseUnconfirmed': 'Purchase not confirmed. Balance unchanged.',
  'commerce.notice.adStartFailed': 'Could not start the ad. No reward credited.',
  'commerce.notice.adShowing': 'Showing ad…',
  'commerce.notice.grantFailed': 'Could not credit the reward. Balance unchanged.',
  'commerce.notice.adNotConfirmed': 'Could not confirm the ad view. No reward credited.',
  'commerce.notice.rewardGranted': 'Reward +{amount} ◆ credited.',
  'commerce.notice.rewardGrantedNotSaved':
    'Reward +{amount} ◆ credited, but progress could not be saved. Download your profile in settings.',
  'commerce.notice.rewardAlreadyGranted': 'The reward for this request was already credited.',
  'commerce.notice.rewardNotSaved': 'Could not save the reward. Resolve the saving issue and try again.',
  'commerce.notice.adDismissed': 'The ad was closed early. No reward credited.',
  'commerce.notice.adUnavailable': 'Ads are currently unavailable. No reward credited.',
  'commerce.notice.adFailed': 'Could not show the ad. No reward credited.',
  'commerce.notice.grantMismatch': 'Could not verify the purchase contents. Nothing was credited.',
  'commerce.notice.credited': 'Credited +{amount} ◆.',
  'commerce.notice.creditedNotSaved':
    'Credited +{amount} ◆, but progress could not be saved. Download your profile in settings.',
  'commerce.notice.paintAddedNamed': 'Paint “{name}” added to your collection.',
  'commerce.notice.paintAdded': 'Paint added to your collection.',
  'commerce.notice.paintAddedNotSaved':
    'Paint added to your collection, but progress could not be saved. Download your profile in settings.',
  'commerce.notice.purchaseAlreadyCounted': 'Purchase already recorded. Nothing was credited again.',
  'commerce.notice.alreadyOwned': 'This item is already in your profile.',
  'commerce.notice.saveUnavailable':
    'The purchase was confirmed by the platform, but the profile cannot be saved right now. The purchase will be restored once the saving issue is resolved.',
  'commerce.notice.cannotCredit': 'The purchase could not be credited. Balance unchanged.',
  'commerce.notice.pending':
    'Payment is still being processed. If the purchase completes, it will be restored the next time you open the shop.',
  'commerce.notice.cancelled': 'Purchase canceled. No crystals were credited.',
  'commerce.notice.purchasesUnavailable': 'Purchases are currently unavailable. Balance unchanged.',
  'commerce.notice.missingTransactionId':
    'The platform did not return a purchase ID. Nothing was credited — contact support.',
  'commerce.notice.busyPrevious': 'The previous operation is still finishing. Try again in a few seconds.',
  'commerce.notice.restored': 'Restored purchases: {count}.',
  'commerce.notice.restoreFailed': 'Could not check previous purchases. Try opening the shop again.',
  'commerce.benefit.paintNamed': 'Paint “{name}”',
  'commerce.benefit.paintGeneric': 'Cosmetic paint',
  'commerce.paint.polarNight': 'Polar Night',
  'commerce.paint.magma': 'Magma',
  'commerce.paint.quartz': 'Quartz',
  'commerce.paint.brass': 'Brass',
  'campaign.mission.first-watch.title': 'First Shift',
  'campaign.mission.first-watch.premise':
    '05:40. Skyline Station is off the air. The trainee shift turns into a test of endurance.',
  'campaign.mission.first-watch.goal':
    "Capture and hold the nodes until the squad's score reaches 300 points.",
  'campaign.mission.first-watch.opening.0.kicker': 'SECTOR 07 · SKYLINE · 05:40',
  'campaign.mission.first-watch.opening.0.title': 'First Shift',
  'campaign.mission.first-watch.opening.0.text':
    'The high-altitude observatory wakes in fog. Reef comes on the line — an operator who rarely says more than he must.',
  'campaign.mission.first-watch.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.first-watch.opening.1.title': '“Look Around First”',
  'campaign.mission.first-watch.opening.1.text':
    '“Shift, this is Reef. The weather station is silent, the turbines hum out of sync. Take control of the nodes — and don’t play hero without need.”',
  'campaign.mission.first-watch.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.first-watch.opening.2.title': 'Hold the Line',
  'campaign.mission.first-watch.opening.2.text':
    'Three nodes — A, B and C. The more points you control, the faster the score climbs. 300 points will close the shift.',
  'campaign.mission.first-watch.lesson.move.title': 'MOVEMENT',
  'campaign.mission.first-watch.lesson.move.keys': 'A / D',
  'campaign.mission.first-watch.lesson.move.body': 'Move right toward the weather station.',
  'campaign.mission.first-watch.lesson.jump.title': 'MANEUVER',
  'campaign.mission.first-watch.lesson.jump.keys': 'SPACE',
  'campaign.mission.first-watch.lesson.jump.body':
    "Jump and the fighter's special move. Hold the key or press it in mid-air.",
  'campaign.mission.first-watch.lesson.fire.title': 'FIRE',
  'campaign.mission.first-watch.lesson.fire.keys': 'LMB',
  'campaign.mission.first-watch.lesson.fire.body': 'Aim with the mouse and open fire.',
  'campaign.mission.first-watch.lesson.ability.title': 'CLASS IMPULSE',
  'campaign.mission.first-watch.lesson.ability.keys': 'Z',
  'campaign.mission.first-watch.lesson.ability.body':
    'Overdrive spends energy and gives you an edge in combat.',
  'campaign.mission.first-watch.lesson.zone.title': 'CAPTURE',
  'campaign.mission.first-watch.lesson.zone.keys': 'A / D',
  'campaign.mission.first-watch.lesson.zone.body': 'Stand inside the node ring and wait until it turns blue.',
  'campaign.mission.first-watch.radio.welcome.speaker': 'Reef',
  'campaign.mission.first-watch.radio.welcome.text':
    'Shift, this is Reef. The marker at node A is your first target. Look around and approach the ring.',
  'campaign.mission.first-watch.radio.moved.speaker': 'Reef',
  'campaign.mission.first-watch.radio.moved.text':
    'The weather station is silent. Too quiet for a normal shift.',
  'campaign.mission.first-watch.radio.first-capture.speaker': 'Reef',
  'campaign.mission.first-watch.radio.first-capture.text':
    'The node is ours. Solo it takes three seconds, with two — faster. Don’t let them take it back.',
  'campaign.mission.first-watch.radio.third.speaker': 'Reef',
  'campaign.mission.first-watch.radio.third.text': 'A third of the score is in. It gets louder from here.',
  'campaign.mission.first-watch.radio.final-push.speaker': 'Reef',
  'campaign.mission.first-watch.radio.final-push.text':
    'The turbine signal is growing stronger. Finish with the nodes — and get off the open line.',
  'campaign.mission.first-watch.debrief.victoryTitle': 'SHIFT ACCEPTED',
  'campaign.mission.first-watch.debrief.victoryText':
    'The nodes are under control. But as the shooting dies down, a new signal comes from the turbines — low, rhythmic, as if something is knocking from inside.',
  'campaign.mission.first-watch.debrief.defeatTitle': 'SHIFT INTERRUPTED',
  'campaign.mission.first-watch.debrief.defeatText':
    'The perimeter is lost. Reef pulls you out to recover: “Don’t take it personally. Pull yourself together — we still have time.”',
  'campaign.mission.breach.title': 'The Breach',
  'campaign.mission.breach.premise':
    'A source of interference has been found beneath the turbine hall. The artifact responds to it and moves on its own.',
  'campaign.mission.breach.goal':
    'Find the ◆ marker, hold the artifact and cover the carrier. 40 points are needed.',
  'campaign.mission.breach.opening.0.kicker': 'TURBINE HALL · 22:15',
  'campaign.mission.breach.opening.0.title': 'The Breach',
  'campaign.mission.breach.opening.0.text':
    'The signal comes from below. The engineers swear the shaft doors are welded shut from the inside. Reef trusts neither the doors nor the engineers.',
  'campaign.mission.breach.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.breach.opening.1.title': '“Whatever It Is”',
  'campaign.mission.breach.opening.1.text':
    '“The relic moves by itself. Every six seconds of control — one point. Find the marker, cover the carrier and don’t give it up.”',
  'campaign.mission.breach.lesson.artifact.title': 'ARTIFACT',
  'campaign.mission.breach.lesson.artifact.keys': 'M · MAP',
  'campaign.mission.breach.lesson.artifact.body':
    'Find the ◆ marker and hold the relic. Before the pressure release — crouch (S / C).',
  'campaign.mission.breach.radio.welcome.speaker': 'Reef',
  'campaign.mission.breach.radio.welcome.text':
    'There’s something under the turbines. The relic responds to movement — and it’s no longer staying put.',
  'campaign.mission.breach.radio.first-point.speaker': 'Reef',
  'campaign.mission.breach.radio.first-point.text':
    'First pulse is ours. Keep the corridor clear and don’t expose the carrier to fire.',
  'campaign.mission.breach.radio.surge.speaker': 'Reef',
  'campaign.mission.breach.radio.surge.text':
    'The signal is getting stronger. A little more — and the marker will move again.',
  'campaign.mission.breach.debrief.victoryTitle': 'BREACH SEALED',
  'campaign.mission.breach.debrief.victoryText':
    'The signal faded, but the seal on the turbine burst from within. Something heavy has started to rise in the shaft — slow, steady, ignoring the gunfire.',
  'campaign.mission.breach.debrief.defeatTitle': 'MARKER LOST',
  'campaign.mission.breach.debrief.defeatText':
    'The artifact went over to the enemy. Reef sends the shaft coordinates: “It’s still there. Regroup and take the marker back.”',
  'campaign.mission.colossus.title': 'Colossus',
  'campaign.mission.colossus.premise':
    'The “Colossus” is rising from the shaft — a heavy machine that is the reason the observatory was built so high. The squad must withstand five waves and knock out its core.',
  'campaign.mission.colossus.goal':
    'Repel five waves and destroy the “Colossus”. Don’t let the squad fall before the assault is over.',
  'campaign.mission.colossus.opening.0.kicker': 'SHAFT · 23:48',
  'campaign.mission.colossus.opening.0.title': 'It’s Close',
  'campaign.mission.colossus.opening.0.text':
    'The floor is trembling. Lights are going out on the upper tier, and the sensors show a single target — as tall as a tower.',
  'campaign.mission.colossus.opening.1.kicker': 'ON AIR · OPEN CHANNEL',
  'campaign.mission.colossus.opening.1.title': 'Don’t Let It Through',
  'campaign.mission.colossus.opening.1.text':
    '“Five waves. After the fourth, it will climb out on its own. Hit the hull as much as you can, and get out of the red circle. The final blow to the core will close the shift.”',
  'campaign.mission.colossus.lesson.hold.title': 'DEFENSE',
  'campaign.mission.colossus.lesson.hold.keys': 'SPACE · S',
  'campaign.mission.colossus.lesson.hold.body':
    'The waves come one after another. Don’t waste your recovery and hold your altitude.',
  'campaign.mission.colossus.lesson.core.title': 'COLOSSUS',
  'campaign.mission.colossus.lesson.core.keys': 'LMB · Z',
  'campaign.mission.colossus.lesson.core.body':
    'Aim for the hull and get out of the red circle. The final blow to the core will close the shift.',
  'campaign.mission.colossus.radio.welcome.speaker': 'Reef',
  'campaign.mission.colossus.radio.welcome.text':
    'They’re coming in waves. Hold formation and don’t meet them head-on — the “Colossus” comes out last.',
  'campaign.mission.colossus.radio.third-wave.speaker': 'Reef',
  'campaign.mission.colossus.radio.third-wave.text':
    'Third wave. They’re angry — which means everything is going to plan.',
  'campaign.mission.colossus.radio.last-wave.speaker': 'Reef',
  'campaign.mission.colossus.radio.last-wave.text': 'It’s out! Aim for the hull and get off the red markers!',
  'campaign.mission.colossus.debrief.victoryTitle': 'SHIFT CLOSED',
  'campaign.mission.colossus.debrief.victoryText':
    'The “Colossus” sinks to one knee and its core goes dark. The silence lasts exactly three seconds. Then an answering signal comes from below, from deep in the shaft — and it is much closer than it should be.',
  'campaign.mission.colossus.debrief.defeatTitle': 'THE LINE HAS FALLEN',
  'campaign.mission.colossus.debrief.defeatText':
    'A heavy footstep shakes the tier. Reef pulls the channel clear of static: “Shift, fall back. We’re not done yet — but you need to catch your breath.”',
  'campaign.mission.quiet-hour.title': 'Quiet Hour',
  'campaign.mission.quiet-hour.premise':
    '06:20. The station has gone quiet. While Curator Voss heads up to the upper tier, Reef asks you to gather crystal data cores from the cargo crates and make it back before the shift closes.',
  'campaign.mission.quiet-hour.goal':
    'Smash the cargo crates, deliver the crystal cores to the blue base and score 60 points before Voss closes the shift.',
  'campaign.mission.quiet-hour.opening.0.kicker': 'SKYLINE · 06:20',
  'campaign.mission.quiet-hour.opening.0.title': 'Quiet Hour',
  'campaign.mission.quiet-hour.opening.0.text':
    'For the first time this morning, no sirens sound on the station. Curator Voss goes up to the upper tier, and Reef switches to a closed channel.',
  'campaign.mission.quiet-hour.opening.1.kicker': 'ON AIR · CLOSED CHANNEL',
  'campaign.mission.quiet-hour.opening.1.title': '“Beat the Rotation”',
  'campaign.mission.quiet-hour.opening.1.text':
    '“Shift, this is Reef. While Voss signs the paperwork, take the crystal cores from the cargo crates and bring them to the blue base. Sixty points — and we’ll have something to answer with.”',
  'campaign.mission.quiet-hour.lesson.data.title': 'DATA CORES',
  'campaign.mission.quiet-hour.lesson.data.keys': 'LMB · E',
  'campaign.mission.quiet-hour.lesson.data.body':
    'Break a crate, pick up the core and carry it to the blue base.',
  'campaign.mission.quiet-hour.radio.welcome.speaker': 'Reef',
  'campaign.mission.quiet-hour.radio.welcome.text':
    'While Voss is busy with paperwork, get to work: smash the crates and deliver the cores to the blue base.',
  'campaign.mission.quiet-hour.radio.first-core.speaker': 'Reef',
  'campaign.mission.quiet-hour.radio.first-core.text':
    'First core at the base. Don’t get greedy: the big cores lie deeper in the tier.',
  'campaign.mission.quiet-hour.radio.half.speaker': 'Reef',
  'campaign.mission.quiet-hour.radio.half.text':
    'Halfway there. Voss is already asking why the shift isn’t closed. Speed it up.',
  'campaign.mission.quiet-hour.radio.almost.speaker': 'Reef',
  'campaign.mission.quiet-hour.radio.almost.text':
    'Almost there. When we’re done, I’ll show you the log from the first shift.',
  'campaign.mission.quiet-hour.debrief.victoryTitle': 'SHIFT CLOSED?',
  'campaign.mission.quiet-hour.debrief.victoryText':
    'The data cores are ours. Voss is already on the upper tier, calling what happened a “scheduled rotation”. For the first time, Reef doesn’t answer the joke: an entry has appeared in the trainee shift log that should not be there.',
  'campaign.mission.quiet-hour.debrief.defeatTitle': 'ROTATION STARTED',
  'campaign.mission.quiet-hour.debrief.defeatText':
    'Voss closes the shift early. Reef manages to erase some of the traces and whispers over the air: “We’re going down. They won’t look for us there.”',
  'campaign.path.aria': 'Shift progress',
  'campaign.progress.shift': 'ACT {roman} · Shift {index} / {total}',
  'campaign.progress.complete': 'ALL SHIFTS COMPLETE',
  'campaign.duration.minutes': '{minutes} min',
  'campaign.mode.domination': 'Capture',
  'campaign.mode.artifact': 'Artifact',
  'campaign.mode.survival': 'Siege',
  'campaign.mode.crystal': 'Resource Run',
  'campaign.launcher.continue': 'CONTINUE SHIFT',
  'campaign.launcher.start': 'START SHIFT',
  'campaign.launcher.aria': '{act}, shift {index}: {title}. Open briefing',
  'campaign.launcher.completeKicker': 'STORY ARC · {done} / {total}',
  'campaign.launcher.completeTitle': 'ALL SHIFTS COMPLETE',
  'campaign.launcher.archive': 'Operations archive',
  'campaign.launcher.completeAria': 'All shifts complete. Open the operations archive',
  'campaign.modal.shift': '{act} · Shift {index} / {total}',
  'campaign.modal.shiftTitle': '{act} · Shift {index} / {total} · {title}',
  'campaign.scene.skip': 'Skip',
  'campaign.scene.next': 'Next',
  'campaign.scene.toBriefing': 'To briefing',
  'campaign.briefing.kicker': 'OPERATION WATCH · {act} · SKYLINE',
  'campaign.briefing.objective': 'OBJECTIVE',
  'campaign.briefing.intel': 'INCOMING DATA',
  'campaign.briefing.tip':
    'During combat, hints appear one at a time. The full reference is in the pause menu.',
  'campaign.briefing.replay': 'Replay shift',
  'campaign.briefing.start': 'Start shift',
  'campaign.debrief.reportAccepted': 'REPORT ACCEPTED',
  'campaign.debrief.signalLost': 'SIGNAL LOST',
  'campaign.debrief.nextShift': 'Next shift',
  'campaign.debrief.reward': '+{xp} XP · +{credits} cr',
  'campaign.archive.title': 'Operations archive',
  'campaign.archive.kicker': 'OPERATION WATCH · ACTS I–III · RESULTS',
  'campaign.archive.heading': 'Sector 07',
  'campaign.archive.lead':
    'All shifts of the first, second and third acts are complete. You can reread the incoming data and replay any completed operation.',
  'campaign.archive.cardKicker': '{act} · SHIFT {index} · {mode}',
  'campaign.archive.done': 'COMPLETED',
  'campaign.archive.locked': 'LOCKED',
  'campaign.archive.replay': 'Briefing & replay',
  'common.difficulty.normal': 'Normal',
  'common.difficulty.hard': 'Hard',
  'common.difficulty.nightmare': 'Nightmare',
  'common.toHangar': 'To hangar',
  'loading.failed': 'Loading failed. Check your connection.',
  'reports.outcome.victory': 'Victory',
  'reports.outcome.draw': 'Draw',
  'reports.outcome.defeat': 'Defeat',
  'reports.eliminations': 'Eliminations',
  'reports.deaths': 'Deaths',
  'reports.damage': 'Damage',
  'reports.assists': 'Assists',
  'reports.accuracy': 'Accuracy',
  'reports.captures': 'Captures',
  'reports.archivedArena': 'Archived arena',
  'reports.xpReward': '+{xp} XP',
  'reports.level.raised': 'New level {level}',
  'reports.level.accountUp': 'New account level {count}',
  'reports.level.skillPoints': 'Skill points +{count}',
  'reports.level.bonusIncluded': 'Reward includes {bonus} cr',
  'reports.level.current': 'Level {level}',
  'reports.level.matchReward': 'Reward for a completed match',
  'reports.bonus.assists': 'Assists {count}',
  'reports.bonus.friendly': 'Friendly fire {count}',
  'reports.bonus.waves': 'Waves {waves}/5',
  'reports.bonus.returns': 'Returns {count}',
  'reports.bonus.guard': 'Guard {seconds} s',
  'reports.bonus.objectives': 'Objectives +{xp} XP before bonuses',
  'reports.bonus.tier': 'Tier {tier}',
  'reports.bonus.delivered': 'Delivered {count}',
  'reports.bonus.carried': 'Controlled {seconds} s',
  'reports.meta.masteryXp': 'Mastery XP',
  'reports.meta.ineligible': 'No reward: duel, not enough active time or combat contribution.',
  'reports.rematch': 'Rematch',
  'reports.score': 'Score',
  'reports.reward': 'Reward',
  'meta.tab.armory': 'Armory',
  'meta.tab.catalog': 'Collection',
  'meta.tab.awards': 'Awards',
  'meta.tabs.aria': 'Collection sections',
  'meta.armory.subtitle': '{role} · {count} allowed primary families.',
  'meta.slot.primary': 'Primary',
  'meta.slot.pistol': 'Pistol',
  'meta.slot.melee': 'Melee',
  'meta.slot.reserve1': 'Reserve 1',
  'meta.slot.reserve2': 'Reserve 2',
  'meta.armory.familyAria': 'Weapon family',
  'meta.armory.otherClass': ' · other class',
  'meta.weapon.starting': 'Starting',
  'meta.status.equipped': 'EQUIPPED',
  'meta.status.inCollection': 'IN COLLECTION',
  'meta.status.locked': 'LOCKED',
  'meta.status.unlocked': 'UNLOCKED',
  'meta.weapon.damage': 'Damage',
  'meta.weapon.rate': 'Per sec',
  'meta.equip.selected': 'Equipped',
  'meta.equip.action': 'Equip',
  'meta.craft.action': 'Craft · {cost} cr',
  'meta.weapon.startingVariant': 'Starting variant',
  'meta.toast.equipped': 'Weapon equipped',
  'meta.toast.crafted': 'New weapon added to your collection',
  'meta.catalog.subtitle': '{owned} / {total} weapons · mastery grows with use',
  'meta.mastery.progress': 'Mastery {level} · {current}/{need}',
  'meta.price.credits': 'Price · {cost} cr',
  'meta.awards.subtitle': '{earned} / {total} earned · combat and class achievements',
  'meta.awards.tabsAria': 'Award type',
  'meta.awards.earned': 'Earned',
  'meta.awards.tabCombat': 'In combat',
  'meta.awards.tabClasses': 'By class',
  'meta.store.subtitle': 'Cosmetics for earned credits or premium currency. Does not affect combat.',
  'meta.store.unequip': 'Remove',
  'meta.store.equip': 'Equip',
  'meta.store.creditPrice': '{price} cr',
  'meta.store.tryOn': 'Try on',
  'meta.store.footnote': 'Paint changes costume and glow colors. Stats are unchanged.',
  'meta.paint.polarNight.effect': 'Cobalt plates, turquoise glow',
  'meta.paint.magma.effect': 'Graphite finish with orange glow',
  'meta.paint.quartz.effect': 'White ceramic, violet glow',
  'meta.paint.brass.effect': 'Gold plates, dark fabric',
  'campaign.act.label': 'ACT {roman}',
  'campaign.mission.iron-tide.title': 'Iron Tide',
  'campaign.mission.iron-tide.premise':
    "06:45. The upper tier is under quarantine. In the flooded turbine hall, the relic answers to the Colossus's metal, and every pressure surge drives it toward the shaft.",
  'campaign.mission.iron-tide.goal':
    'Find the ◆ marker, hold the relic and cover the carrier. You need 45 points before the shift closes.',
  'campaign.mission.iron-tide.opening.0.kicker': 'FLOODED TIER · 06:45',
  'campaign.mission.iron-tide.opening.0.title': 'Iron Tide',
  'campaign.mission.iron-tide.opening.0.text':
    'Water stands knee-deep in the turbine hall. The relic no longer merely moves — it pulls toward the metallic hum beneath the floor, and the pressure sirens never stop.',
  'campaign.mission.iron-tide.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.iron-tide.opening.1.title': '“Keep It Above the Water”',
  'campaign.mission.iron-tide.opening.1.text':
    '“Shift, this is Reef. The relic has gotten heavier: every twelve seconds the turbines vent pressure. Forty-five points — then we go up before we are cut off.”',
  'campaign.mission.iron-tide.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.iron-tide.opening.2.title': 'Forty-Five Before Lockdown',
  'campaign.mission.iron-tide.opening.2.text':
    'The relic yields one point for every six seconds held. Only six minutes are available, and the pressure vent hits harder than before.',
  'campaign.mission.iron-tide.lesson.wade.title': 'KNEE-DEEP',
  'campaign.mission.iron-tide.lesson.wade.keys': 'A / D',
  'campaign.mission.iron-tide.lesson.wade.body':
    'Advance through the flooded tier: the surge must not catch you standing still.',
  'campaign.mission.iron-tide.lesson.mark.title': 'MARKER IN THE WATER',
  'campaign.mission.iron-tide.lesson.mark.keys': 'M · MAP',
  'campaign.mission.iron-tide.lesson.mark.body': 'Find the ◆ marker and pick up the relic.',
  'campaign.mission.iron-tide.lesson.surge.title': 'OVERDRIVE',
  'campaign.mission.iron-tide.lesson.surge.keys': 'Z',
  'campaign.mission.iron-tide.lesson.surge.body':
    'The surge drives you out of cover. Overdrive helps you dodge the blow and keep the carrier alive.',
  'campaign.mission.iron-tide.lesson.hold.title': 'HOLD THE LINE',
  'campaign.mission.iron-tide.lesson.hold.keys': 'M · MAP',
  'campaign.mission.iron-tide.lesson.hold.body':
    'Carry the score to forty-five points. If you lose the relic, the marker will move.',
  'campaign.mission.iron-tide.radio.welcome.speaker': 'Reef',
  'campaign.mission.iron-tide.radio.welcome.text':
    "Shift, this is Reef. The lower tier is flooded, and the relic hums in time with the turbines. Don't stay in one spot.",
  'campaign.mission.iron-tide.radio.first-pulse.speaker': 'Reef',
  'campaign.mission.iron-tide.radio.first-pulse.text':
    'Ten points are in. The vents come faster than last time — watch the timer.',
  'campaign.mission.iron-tide.radio.pressure.speaker': 'Reef',
  'campaign.mission.iron-tide.radio.pressure.text':
    'Halfway there. The water is rising and the turbines are about to blow the seal. Hold the relic at any cost.',
  'campaign.mission.iron-tide.radio.tide.speaker': 'Reef',
  'campaign.mission.iron-tide.radio.tide.text': 'Almost there. One more surge — and we head back up.',
  'campaign.mission.iron-tide.debrief.victoryTitle': 'THE TIDE RECEDES',
  'campaign.mission.iron-tide.debrief.victoryText':
    "The relic falls quiet in your hands, and the water slowly drains from the hall. But an engraving appears on the inner side of the seal: a diagram of a relay hidden in the station's habitation tier. Reef is silent for a long moment before he says: “That's not a distress signal. It's an invitation.”",
  'campaign.mission.iron-tide.debrief.defeatTitle': 'THE TIDE TOOK THE TIER',
  'campaign.mission.iron-tide.debrief.defeatText':
    "The wave sweeps you off your feet, and the relic vanishes into the dark water. Reef cuts the channel: “Get away from the shaft. We lost it — but we haven't lost our chance.”",
  'campaign.mission.broken-signal.title': 'Broken Signal',
  'campaign.mission.broken-signal.premise':
    '07:10. The relay in the habitation tier wakes up and jams the station comms. While Voss tries to regain control, the Colossus rises again — faster and more stubborn than before.',
  'campaign.mission.broken-signal.goal':
    'Hold the relay for five waves and destroy the Colossus. Less time, fewer reserves, stronger enemies.',
  'campaign.mission.broken-signal.opening.0.kicker': 'HABITATION TIER · 07:10',
  'campaign.mission.broken-signal.opening.0.title': 'Broken Signal',
  'campaign.mission.broken-signal.opening.0.text':
    'A steady low hum pours from the speakers. The comms screen shows a single line: “SHIFT CLOSED. EXIT DENIED.” Voss is furious, and Reef is already loading his weapon.',
  'campaign.mission.broken-signal.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.broken-signal.opening.1.title': '“It’s Coming Again”',
  'campaign.mission.broken-signal.opening.1.text':
    '“Shift, this is Reef. The relay is flooding the targeting system with noise, and the Colossus is already climbing from below. Five waves. This time we have less time and only three revives.”',
  'campaign.mission.broken-signal.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.broken-signal.opening.2.title': 'Hold the Relay',
  'campaign.mission.broken-signal.opening.2.text':
    "Destroy the Colossus on the fifth wave. Don't let the squad fall before the assault ends: reserves are limited.",
  'campaign.mission.broken-signal.lesson.reposition.title': 'REPOSITION',
  'campaign.mission.broken-signal.lesson.reposition.keys': 'A / D',
  'campaign.mission.broken-signal.lesson.reposition.body':
    'Change position before the first wave arrives: the relay must not catch you standing still.',
  'campaign.mission.broken-signal.lesson.suppress.title': 'SUPPRESSION',
  'campaign.mission.broken-signal.lesson.suppress.keys': 'LMB',
  'campaign.mission.broken-signal.lesson.suppress.body': 'Meet the first wave with fire.',
  'campaign.mission.broken-signal.lesson.overdrive.title': 'OVERDRIVE',
  'campaign.mission.broken-signal.lesson.overdrive.keys': 'Z',
  'campaign.mission.broken-signal.lesson.overdrive.body':
    'Use your class impulse when the Colossus pins you to the edge of the tier.',
  'campaign.mission.broken-signal.lesson.third-wave.title': 'THIRD WAVE',
  'campaign.mission.broken-signal.lesson.third-wave.keys': 'SPACE · S',
  'campaign.mission.broken-signal.lesson.third-wave.body':
    "Don't waste your revives and hold out until the third wave.",
  'campaign.mission.broken-signal.lesson.core.title': 'THE COLOSSUS CORE',
  'campaign.mission.broken-signal.lesson.core.keys': 'LMB · Z',
  'campaign.mission.broken-signal.lesson.core.body':
    'On the fifth wave, break the hull and destroy the Colossus.',
  'campaign.mission.broken-signal.radio.welcome.speaker': 'Reef',
  'campaign.mission.broken-signal.radio.welcome.text':
    'Shift, this is Reef. The relay is jamming our comms, but the Colossus hears it loudest of all. Hold formation.',
  'campaign.mission.broken-signal.radio.second-wave.speaker': 'Voss',
  'campaign.mission.broken-signal.radio.second-wave.text':
    "Voss on the line: “I'll shut down the relay as soon as I find the code. Hold out until the third wave.”",
  'campaign.mission.broken-signal.radio.third-wave.speaker': 'Reef',
  'campaign.mission.broken-signal.radio.third-wave.text':
    'Third wave. The jamming is weakening — which means Voss has reached the code. Stay sharp.',
  'campaign.mission.broken-signal.radio.last-wave.speaker': 'Reef',
  'campaign.mission.broken-signal.radio.last-wave.text':
    "It's out! The Colossus is heading for the relay. Aim for the hull and don't let it reach the core!",
  'campaign.mission.broken-signal.debrief.victoryTitle': 'SIGNAL CUT',
  'campaign.mission.broken-signal.debrief.victoryText':
    'The Colossus crashes to the floor and the interference dies. Voss finally gets access to the relay, but coordinates flash on the screen: a second transmitter is running beneath the station, deeper than the shaft. Reef looks at you: “Our watch is over. This is war now.”',
  'campaign.mission.broken-signal.debrief.defeatTitle': 'SIGNAL LOST',
  'campaign.mission.broken-signal.debrief.defeatText':
    "The relay drowns in static, and the Colossus retreats into the shaft. Voss closes the channel: “Shift, fall back. We'll come back for it — but first we need to understand who is speaking to us from beneath the station.”",
  'campaign.mission.white-heat.title': 'White Heat',
  'campaign.mission.white-heat.premise':
    '07:40. The second transmitter leads to the foundry. Voss is already here: the boilers are running at their limit, and armor for a new Colossus is being poured into the molds. To stop the casting, you must hold the three nodes on the mezzanine.',
  'campaign.mission.white-heat.goal':
    "Capture and hold nodes A, B and C in the foundry until the squad's score reaches 240 points. Beware of heat vents.",
  'campaign.mission.white-heat.opening.0.kicker': 'FOUNDRY FLOOR · 07:40',
  'campaign.mission.white-heat.opening.0.title': 'White Heat',
  'campaign.mission.white-heat.opening.0.text':
    'Heat stands like a wall. Sparks run along the cranes and gantry trusses, and below the metal bridge the boilers roar at their limit. The foundry is awake — it is casting new armor.',
  'campaign.mission.white-heat.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.white-heat.opening.1.title': '“It’s Not Metal He’s Melting”',
  'campaign.mission.white-heat.opening.1.text':
    '“Shift, this is Reef. Voss is melting the data cores into armor for the Colossus. Three nodes on the mezzanine feed the boilers. Take them — and the casting stops.”',
  'campaign.mission.white-heat.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.white-heat.opening.2.title': 'Cool the Boilers',
  'campaign.mission.white-heat.opening.2.text':
    'Hold nodes A, B and C. The more points you control, the faster the score climbs. Every twenty seconds the boilers vent heat — crouch (S / C).',
  'campaign.mission.white-heat.lesson.floor.title': 'FOUNDRY BRIDGE',
  'campaign.mission.white-heat.lesson.floor.keys': 'A / D',
  'campaign.mission.white-heat.lesson.floor.body':
    'Move onto the mezzanine: nodes A, B and C sit on the foundry terraces.',
  'campaign.mission.white-heat.lesson.zone.title': 'CAPTURE',
  'campaign.mission.white-heat.lesson.zone.keys': 'A / D',
  'campaign.mission.white-heat.lesson.zone.body': 'Stand in the node ring and wait until it turns blue.',
  'campaign.mission.white-heat.lesson.hold.title': 'HOLD',
  'campaign.mission.white-heat.lesson.hold.keys': 'A / D',
  'campaign.mission.white-heat.lesson.hold.body':
    'Stay in the zone: an enemy nearby stops capture and income.',
  'campaign.mission.white-heat.lesson.heat.title': 'OVERDRIVE',
  'campaign.mission.white-heat.lesson.heat.keys': 'Z',
  'campaign.mission.white-heat.lesson.heat.body':
    'The heat vent scorches anyone standing. Overdrive helps you dodge the blow and get back into the zone.',
  'campaign.mission.white-heat.radio.welcome.speaker': 'Reef',
  'campaign.mission.white-heat.radio.welcome.text':
    "Shift, this is Reef. We're in the foundry. Voss is already here — the boilers are white-hot, and three power nodes sit on the mezzanine.",
  'campaign.mission.white-heat.radio.first-point.speaker': 'Reef',
  'campaign.mission.white-heat.radio.first-point.text':
    'First node is ours. Keep moving: the floor is wide, and the heat vent covers the whole platform.',
  'campaign.mission.white-heat.radio.heat.speaker': 'Reef',
  'campaign.mission.white-heat.radio.heat.text':
    "The boilers are overheating. Watch the vent timer and don't give up the nodes.",
  'campaign.mission.white-heat.radio.final.speaker': 'Reef',
  'campaign.mission.white-heat.radio.final.text':
    'A little more — and the casting will stop. Hold the nodes until the shift ends.',
  'campaign.mission.white-heat.debrief.victoryTitle': 'CASTING STOPPED',
  'campaign.mission.white-heat.debrief.victoryText':
    'The boilers go out one by one, and unfinished armor hardens in the molds. Among the cooling ingots Reef finds a data core with coordinates to the reactor loop: “Voss wasn’t building a new Colossus. He was preparing a new heart for it. It’s already warming up in the reactor.”',
  'campaign.mission.white-heat.debrief.defeatTitle': 'THE FOUNDRY IS LOST',
  'campaign.mission.white-heat.debrief.defeatText':
    "The heat vent knocks you out of the zone, and the boilers keep roaring. Reef pulls the channel back: “Fall back to the reactor. If the armor cools without us, we won't stop the heart in time.”",
  'campaign.mission.reactor-loop.title': 'Reactor Loop',
  'campaign.mission.reactor-loop.premise':
    '08:05. The second transmitter is inside the reactor loop. Voss has loaded the stolen data into its core and started a countdown: a Colossus with a new heart is rising onto the convex crown, and the loop discharges an overload every eighteen seconds.',
  'campaign.mission.reactor-loop.goal':
    'Endure five waves, survive the loop overloads and destroy the Colossus on the convex crown. This time the squad has only one revive.',
  'campaign.mission.reactor-loop.opening.0.kicker': 'REACTOR LOOP · 08:05',
  'campaign.mission.reactor-loop.opening.0.title': 'Reactor Loop',
  'campaign.mission.reactor-loop.opening.0.text':
    'Inside the reactor loop it is bright as day: plasma rings reflect off the convex crown, and beneath it hums the heart of a new Colossus. Voss has already started the core load.',
  'campaign.mission.reactor-loop.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.reactor-loop.opening.1.title': '“It’s Already Waking”',
  'campaign.mission.reactor-loop.opening.1.text':
    '“Shift, this is Reef. Voss has loaded the core into the reactor loop. Five waves of guards, then the Colossus rises itself. We have more time, but this time we have one revive and overloads every eighteen seconds.”',
  'campaign.mission.reactor-loop.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.reactor-loop.opening.2.title': 'Survive the Overload',
  'campaign.mission.reactor-loop.opening.2.text':
    'Destroy the Colossus on the fifth wave. The loop overload hits the whole arena — crouch (S / C) to stay on your feet.',
  'campaign.mission.reactor-loop.lesson.crown.title': 'THE CROWN',
  'campaign.mission.reactor-loop.lesson.crown.keys': 'A / D',
  'campaign.mission.reactor-loop.lesson.crown.body':
    'Move along the convex crown before the first wave arrives.',
  'campaign.mission.reactor-loop.lesson.suppress.title': 'SUPPRESSION',
  'campaign.mission.reactor-loop.lesson.suppress.keys': 'LMB',
  'campaign.mission.reactor-loop.lesson.suppress.body': 'Meet the first wave with fire.',
  'campaign.mission.reactor-loop.lesson.pulse.title': 'IMPULSE',
  'campaign.mission.reactor-loop.lesson.pulse.keys': 'Z',
  'campaign.mission.reactor-loop.lesson.pulse.body':
    'Overdrive helps you slip out from under an overload and keep your momentum.',
  'campaign.mission.reactor-loop.lesson.overload.title': 'OVERLOAD',
  'campaign.mission.reactor-loop.lesson.overload.keys': 'SPACE · S',
  'campaign.mission.reactor-loop.lesson.overload.body':
    "Don't waste your revive and hold out until the third wave.",
  'campaign.mission.reactor-loop.lesson.heart.title': 'THE COLOSSUS HEART',
  'campaign.mission.reactor-loop.lesson.heart.keys': 'LMB · Z',
  'campaign.mission.reactor-loop.lesson.heart.body':
    'On the fifth wave, break the hull and destroy the core.',
  'campaign.mission.reactor-loop.radio.welcome.speaker': 'Reef',
  'campaign.mission.reactor-loop.radio.welcome.text':
    "Shift, this is Reef. We're inside the reactor loop. Voss is loading the core, and the Colossus is already reaching for the crown.",
  'campaign.mission.reactor-loop.radio.second-wave.speaker': 'Voss',
  'campaign.mission.reactor-loop.radio.second-wave.text':
    'Voss on the line: “You’re too late. The Colossus’s heart is already beating. Hold out until the third wave — and you’ll see what I’ve made.”',
  'campaign.mission.reactor-loop.radio.third-wave.speaker': 'Reef',
  'campaign.mission.reactor-loop.radio.third-wave.text':
    'Third wave. The overloads keep coming — save your revive.',
  'campaign.mission.reactor-loop.radio.last-wave.speaker': 'Reef',
  'campaign.mission.reactor-loop.radio.last-wave.text':
    "It's out! The Colossus is on the crown! Aim for the hull and don't let the overload knock you down!",
  'campaign.mission.reactor-loop.debrief.victoryTitle': 'LOOP SHUT DOWN',
  'campaign.mission.reactor-loop.debrief.victoryText':
    'The Colossus collapses onto the convex crown, and the plasma rings go dark one by one. The core in its chest cracks but does not die: a beam bursts from the crack and plunges down through the station to the second transmitter. Reef tightens his grip on his weapon: “He wasn’t controlling it. He was waking what’s beneath the station.”',
  'campaign.mission.reactor-loop.debrief.defeatTitle': 'MELTDOWN',
  'campaign.mission.reactor-loop.debrief.defeatText':
    "The loop drowns in plasma, and the Colossus descends toward the core. Voss cuts the channel: “Shift, fall back. The reactor hasn't blown yet — but you no longer have room to fail.”",
  'campaign.mission.casting-cores.title': 'Casting Cores',
  'campaign.mission.casting-cores.premise':
  'campaign.mission.casting-cores.goal':
    'Break the cargo crates, deliver the crystal cores to the blue base and score 45 points in six minutes. Beware of heat vents.',
  'campaign.mission.casting-cores.opening.0.kicker': 'FOUNDRY FLOOR · 07:55',
  'campaign.mission.casting-cores.opening.0.title': 'Casting Cores',
  'campaign.mission.casting-cores.opening.0.text':
    'Dozens of glowing cores are cooling in the casting molds. Voss managed to cast limiters for the reactor from the data, but the batch never finished tempering — and now every core answers the hum beneath the station.',
  'campaign.mission.casting-cores.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.casting-cores.opening.1.title': '“Grab Them Before the Overheat”',
  'campaign.mission.casting-cores.opening.1.text':
    '“Shift, this is Reef. The cores are still warm, and the boilers are about to blow. Break the crates, carry the cores to the blue base and we head for the reactor before the loop overheats.”',
  'campaign.mission.casting-cores.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.casting-cores.opening.2.title': 'Cool Before the Deadline',
  'campaign.mission.casting-cores.opening.2.text':
    'A large core from the central crate is worth 10 points, a small one — 3. A heat vent strikes every fifteen seconds: crouch (S / C) to stay on your feet.',
  'campaign.mission.casting-cores.lesson.floor.title': 'CASTING FLOOR',
  'campaign.mission.casting-cores.lesson.floor.keys': 'A / D',
  'campaign.mission.casting-cores.lesson.floor.body':
    'Move toward the crates: they sit on the terraces and under the bridge.',
  'campaign.mission.casting-cores.lesson.crate.title': 'BREAK THE CRATE',
  'campaign.mission.casting-cores.lesson.crate.keys': 'LMB',
  'campaign.mission.casting-cores.lesson.crate.body': 'Break a cargo crate: a crystal core will drop out.',
  'campaign.mission.casting-cores.lesson.deliver.title': 'BLUE BASE',
  'campaign.mission.casting-cores.lesson.deliver.keys': 'A / D',
  'campaign.mission.casting-cores.lesson.deliver.body':
    'Pick up a core and carry it to the blue base. A large core is worth 10 points.',
  'campaign.mission.casting-cores.lesson.heat.title': 'OVERDRIVE',
  'campaign.mission.casting-cores.lesson.heat.keys': 'Z',
  'campaign.mission.casting-cores.lesson.heat.body':
    'The heat vent hits the whole floor. Overdrive helps you dodge the blow and keep hold of your core.',
  'campaign.mission.casting-cores.radio.welcome.speaker': 'Reef',
  'campaign.mission.casting-cores.radio.welcome.text':
  'campaign.mission.casting-cores.radio.first-core.speaker': 'Reef',
  'campaign.mission.casting-cores.radio.first-core.text':
  'campaign.mission.casting-cores.radio.half.speaker': 'Reef',
  'campaign.mission.casting-cores.radio.half.text':
    'Halfway there. The boilers are overheating, and the vents keep coming — watch the timer.',
  'campaign.mission.casting-cores.radio.almost.speaker': 'Reef',
  'campaign.mission.casting-cores.radio.almost.text':
    'Almost there. The cores are already resonating with the reactor — get them to the base!',
  'campaign.mission.casting-cores.debrief.victoryTitle': 'CORES RECOVERED',
  'campaign.mission.casting-cores.debrief.victoryText':
  'campaign.mission.casting-cores.debrief.defeatTitle': 'CORES LOST',
  'campaign.mission.casting-cores.debrief.defeatText':
  'campaign.mission.core-echo.title': 'Core Echo',
  'campaign.mission.core-echo.premise':
    '08:20. The cores pointed to the reactor loop — but instead of shutting it down, Voss connected an echo core to the convex crown. While it stays in place, the reactor broadcasts a signal down to what lies hidden beneath the station. Hold the echo and keep the loop from overloading.',
  'campaign.mission.core-echo.goal':
    'Find the ◆ marker, hold the echo core and cover the carrier. 32 points are needed in five minutes; the loop overloads every fourteen seconds.',
  'campaign.mission.core-echo.opening.0.kicker': 'REACTOR LOOP · 08:20',
  'campaign.mission.core-echo.opening.0.title': 'Core Echo',
  'campaign.mission.core-echo.opening.0.text':
    'On the convex crown, where the plasma rings meet, hangs a glowing echo core. A thin beam runs down from it — straight to the transmitter hidden beneath the station. The moment the echo settles in place, the signal grows louder.',
  'campaign.mission.core-echo.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.core-echo.opening.1.title': '“Hold It on Yourself”',
  'campaign.mission.core-echo.opening.1.text':
  'campaign.mission.core-echo.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.core-echo.opening.2.title': 'Thirty-Two to Silence',
  'campaign.mission.core-echo.opening.2.text':
    'Every six seconds of holding the echo yields a point. The ◆ marker moves if you drop the core. The overload hits the whole arena — crouch (S / C) to stay on your feet.',
  'campaign.mission.core-echo.lesson.crown.title': 'THE CROWN',
  'campaign.mission.core-echo.lesson.crown.keys': 'A / D',
  'campaign.mission.core-echo.lesson.crown.body':
    'Move onto the convex crown: the ◆ marker appears on one of its sectors.',
  'campaign.mission.core-echo.lesson.echo.title': 'THE ECHO',
  'campaign.mission.core-echo.lesson.echo.keys': 'M · MAP',
  'campaign.mission.core-echo.lesson.echo.body': 'Find the ◆ marker and pick up the echo core.',
  'campaign.mission.core-echo.lesson.pulse.title': 'IMPULSE',
  'campaign.mission.core-echo.lesson.pulse.keys': 'Z',
  'campaign.mission.core-echo.lesson.pulse.body':
    'The loop overload drives you out of cover. Overdrive helps you keep hold of the echo core.',
  'campaign.mission.core-echo.lesson.hold.title': 'HOLD THE LINE',
  'campaign.mission.core-echo.lesson.hold.keys': 'M · MAP',
  'campaign.mission.core-echo.lesson.hold.body':
    'Carry the score to thirty-two points: every six seconds of holding yields one point.',
  'campaign.mission.core-echo.radio.welcome.speaker': 'Reef',
  'campaign.mission.core-echo.radio.welcome.text':
    'Shift, this is Reef. The echo core is on the crown. Voss is using it as a relay — hold it on yourself until the loop goes quiet.',
  'campaign.mission.core-echo.radio.first-pulse.speaker': 'Reef',
  'campaign.mission.core-echo.radio.first-pulse.text':
    'The echo is answering. Eight points are in — the loop is already losing its rhythm.',
  'campaign.mission.core-echo.radio.pressure.speaker': 'Reef',
  'campaign.mission.core-echo.radio.pressure.text':
  'campaign.mission.core-echo.radio.final.speaker': 'Reef',
  'campaign.mission.core-echo.radio.final.text':
    'Just a few more seconds. A little more — and the transmitter goes silent.',
  'campaign.mission.core-echo.debrief.victoryTitle': 'SILENCE ON AIR',
  'campaign.mission.core-echo.debrief.victoryText':
    'The echo core dims, and the beam sinks into the floor. The reactor loop falls quiet, but something on the lower tier answers with a deep rumble — now without interference. Reef looks at the sensors: “We jammed the transmitter. But whatever is beneath the station just opened its eyes.”',
  'campaign.mission.core-echo.debrief.defeatTitle': 'SIGNAL WENT DEEP',
  'campaign.mission.core-echo.debrief.defeatText':
    'The echo core slips from the crown and falls into the shaft. Voss laughs into the channel: “Thanks for the tuning. The transmitter managed on its own.” Reef grits his teeth: “Down. Before it finishes waking up.”',
  'campaign.mission.foundry-warden.title': 'Furnace Warden',
  'campaign.mission.foundry-warden.premise':
    '07:40. Voss had no intention of giving up the foundry. A Warden rises from the molds — an armored golem forged from the same cores you failed to haul away. While it holds the furnace, the second transmitter stays powered. Hold out for five waves and destroy the Warden.',
  'campaign.mission.foundry-warden.goal':
    'Hold the foundry for five waves and destroy the Warden on the fifth. Furnace surges hit every sixteen seconds; the squad has one revive.',
  'campaign.mission.foundry-warden.opening.0.kicker': 'FOUNDRY FLOOR · 07:40',
  'campaign.mission.foundry-warden.opening.0.title': 'Furnace Warden',
  'campaign.mission.foundry-warden.opening.0.text':
  'campaign.mission.foundry-warden.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.foundry-warden.opening.1.title': '“It Holds the Furnace”',
  'campaign.mission.foundry-warden.opening.1.text':
    '“Shift, this is Reef. Voss calls it the Warden. As long as that thing holds the furnace, the transmitter beneath the station stays powered. Five waves — and it comes out on the fifth. We have one revive, so don’t waste it.”',
  'campaign.mission.foundry-warden.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.foundry-warden.opening.2.title': 'Five Waves to the Warden',
  'campaign.mission.foundry-warden.opening.2.text':
    'Destroy the Warden on the fifth wave. Its energy aegis absorbs damage — break it and hit the hull. The furnace vents heat every sixteen seconds: crouch (S / C).',
  'campaign.mission.foundry-warden.lesson.line.title': 'DEFENSE LINE',
  'campaign.mission.foundry-warden.lesson.line.keys': 'A / D',
  'campaign.mission.foundry-warden.lesson.line.body': 'Move to the furnace line before the first wave.',
  'campaign.mission.foundry-warden.lesson.suppress.title': 'SUPPRESSION',
  'campaign.mission.foundry-warden.lesson.suppress.keys': 'LMB',
  'campaign.mission.foundry-warden.lesson.suppress.body': 'Meet the first wave with fire.',
  'campaign.mission.foundry-warden.lesson.overdrive.title': 'OVERDRIVE',
  'campaign.mission.foundry-warden.lesson.overdrive.keys': 'Z',
  'campaign.mission.foundry-warden.lesson.overdrive.body':
    'Overdrive helps you slip out of the Warden’s volley and get back into the fight.',
  'campaign.mission.foundry-warden.lesson.third-wave.title': 'THIRD WAVE',
  'campaign.mission.foundry-warden.lesson.third-wave.keys': 'SPACE · S',
  'campaign.mission.foundry-warden.lesson.third-wave.body':
  'campaign.mission.foundry-warden.lesson.warden.title': 'THE WARDEN',
  'campaign.mission.foundry-warden.lesson.warden.keys': 'LMB · Z',
  'campaign.mission.foundry-warden.lesson.warden.body':
    'On the fifth wave, break the energy aegis and destroy the Warden.',
  'campaign.mission.foundry-warden.radio.welcome.speaker': 'Reef',
  'campaign.mission.foundry-warden.radio.welcome.text':
  'campaign.mission.foundry-warden.radio.second-wave.speaker': 'Voss',
  'campaign.mission.foundry-warden.radio.second-wave.text':
    'Voss on the line: “Still here? The Warden already holds the furnace. As long as it stands, the transmitter will sing.”',
  'campaign.mission.foundry-warden.radio.third-wave.speaker': 'Reef',
  'campaign.mission.foundry-warden.radio.third-wave.text':
    'Third wave. Hold on: two more to go, and then the Warden comes out of the furnaces.',
  'campaign.mission.foundry-warden.radio.last-wave.speaker': 'Reef',
  'campaign.mission.foundry-warden.radio.last-wave.text':
    'The Warden is out! Break its energy aegis and aim for the hull!',
  'campaign.mission.foundry-warden.debrief.victoryTitle': 'WARDEN FELLED',
  'campaign.mission.foundry-warden.debrief.victoryText':
  'campaign.mission.foundry-warden.debrief.defeatTitle': 'THE FURNACE FALLS',
  'campaign.mission.foundry-warden.debrief.defeatText':
  'campaign.mission.three-loops.title': 'Three Loops',
  'campaign.mission.three-loops.premise':
  'campaign.mission.three-loops.goal':
    'Capture and hold nodes A, B and C on the reactor crown until the squad’s score reaches 220 points. The loop overloads every thirteen seconds.',
  'campaign.mission.three-loops.opening.0.kicker': 'REACTOR LOOP · 08:45',
  'campaign.mission.three-loops.opening.0.title': 'Three Loops',
  'campaign.mission.three-loops.opening.0.text':
    'The reactor crown is split into three sectors. A link ring pulses above each — hold all three, and Voss can unlock the shaft beneath the station. The metal underfoot hums louder by the minute.',
  'campaign.mission.three-loops.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.three-loops.opening.1.title': '“Don’t Let It Close the Circuit”',
  'campaign.mission.three-loops.opening.1.text':
    '“Shift, this is Reef. Voss is already reaching for the crown nodes. If he takes all three, the transmitter gets its key. Hold at least two and don’t let the overloads knock you off the crown.”',
  'campaign.mission.three-loops.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.three-loops.opening.2.title': 'Hold the Coupling',
  'campaign.mission.three-loops.opening.2.text':
    'Hold nodes A, B and C. Every controlled node scores; an enemy in the zone stops income. The overload hits the whole arena — crouch (S / C).',
  'campaign.mission.three-loops.lesson.crown.title': 'THE CROWN',
  'campaign.mission.three-loops.lesson.crown.keys': 'A / D',
  'campaign.mission.three-loops.lesson.crown.body':
    'Move onto the convex crown: nodes A, B and C sit on its sectors.',
  'campaign.mission.three-loops.lesson.zone.title': 'CAPTURE',
  'campaign.mission.three-loops.lesson.zone.keys': 'A / D',
  'campaign.mission.three-loops.lesson.zone.body': 'Stand in the node ring and wait until it turns blue.',
  'campaign.mission.three-loops.lesson.hold.title': 'HOLD',
  'campaign.mission.three-loops.lesson.hold.keys': 'A / D',
  'campaign.mission.three-loops.lesson.hold.body':
    'Stay in the zone: an enemy nearby stops capture and income.',
  'campaign.mission.three-loops.lesson.pulse.title': 'IMPULSE',
  'campaign.mission.three-loops.lesson.pulse.keys': 'Z',
  'campaign.mission.three-loops.lesson.pulse.body':
    'The loop overload hits the whole arena. Overdrive helps you dodge the blow and get back into the zone.',
  'campaign.mission.three-loops.radio.welcome.speaker': 'Reef',
  'campaign.mission.three-loops.radio.welcome.text':
    'Shift, this is Reef. The three crown nodes are three locks. Voss is already close, so take the points first.',
  'campaign.mission.three-loops.radio.first-point.speaker': 'Reef',
  'campaign.mission.three-loops.radio.first-point.text':
    'First loop is ours. Hold it and take the rest before Voss reroutes his defense.',
  'campaign.mission.three-loops.radio.half.speaker': 'Reef',
  'campaign.mission.three-loops.radio.half.text':
    'Nearly half. The overloads keep coming — watch the timer and crouch when it hits.',
  'campaign.mission.three-loops.radio.final.speaker': 'Reef',
  'campaign.mission.three-loops.radio.final.text':
  'campaign.mission.three-loops.debrief.victoryTitle': 'CIRCUIT BROKEN',
  'campaign.mission.three-loops.debrief.victoryText':
    'The last node glows blue, and the link rings on the crown go dark. The reactor loop shudders but holds. For the first time there is no Voss on the radio, only a level mechanical voice from beneath the station: “Coupling rejected. Proceeding to direct startup.” Reef pales: “It’s learning. We need to get to the center of the loop — now.”',
  'campaign.mission.three-loops.debrief.defeatTitle': 'CIRCUIT CLOSED',
  'campaign.mission.three-loops.debrief.defeatText':
    'The nodes flash red one by one, and somewhere below the floor a shaft opens. Voss laughs over the radio: “Thanks for the help. It’s coming.” Reef pulls you toward the lift: “To the center. While we can still undo this.”',
  'campaign.mission.heart-mold.title': 'Heart in the Mold',
  'campaign.mission.heart-mold.premise':
  'campaign.mission.heart-mold.goal':
    'Find the ◆ marker, hold the echo heart and cover the carrier. 30 points are needed in five minutes; heat vents strike every eleven seconds.',
  'campaign.mission.heart-mold.opening.0.kicker': 'FOUNDRY FLOOR · 09:05',
  'campaign.mission.heart-mold.opening.0.title': 'Heart in the Mold',
  'campaign.mission.heart-mold.opening.0.text':
    'At the center of the empty foundry stands the last mold. Inside it a crimson heart pulses slowly — neither metal nor flame, but a knot of signal the Warden guarded to the last.',
  'campaign.mission.heart-mold.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.heart-mold.opening.1.title': '“Don’t Let It Cool”',
  'campaign.mission.heart-mold.opening.1.text':
    '“Shift, this is Reef. That’s the second transmitter’s heart. Hold it — every six seconds it gives up a frequency, and thirty points will let me assemble the jamming code. Just don’t drop it: the mold will pull it to a new spot at once.”',
  'campaign.mission.heart-mold.opening.2.kicker': 'SHIFT OBJECTIVE',
  'campaign.mission.heart-mold.opening.2.title': 'Thirty Points to Silence',
  'campaign.mission.heart-mold.opening.2.text':
    'Every six seconds of holding the heart yields a point. A heat vent hits the whole foundry every eleven seconds — crouch (S / C) to keep hold of the heart.',
  'campaign.mission.heart-mold.lesson.floor.title': 'THE LAST MOLD',
  'campaign.mission.heart-mold.lesson.floor.keys': 'A / D',
  'campaign.mission.heart-mold.lesson.floor.body': 'Move to the last mold at the center of the foundry.',
  'campaign.mission.heart-mold.lesson.mark.title': 'THE ECHO HEART',
  'campaign.mission.heart-mold.lesson.mark.keys': 'M · MAP',
  'campaign.mission.heart-mold.lesson.mark.body': 'Find the ◆ marker and pick up the echo heart.',
  'campaign.mission.heart-mold.lesson.pulse.title': 'OVERDRIVE',
  'campaign.mission.heart-mold.lesson.pulse.keys': 'Z',
  'campaign.mission.heart-mold.lesson.pulse.body':
    'The heat vent drives you out of cover. Overdrive helps you keep hold of the heart.',
  'campaign.mission.heart-mold.lesson.hold.title': 'HOLD THE LINE',
  'campaign.mission.heart-mold.lesson.hold.keys': 'M · MAP',
  'campaign.mission.heart-mold.lesson.hold.body':
    'Carry the score to thirty points: every six seconds of holding yields one point.',
  'campaign.mission.heart-mold.radio.welcome.speaker': 'Reef',
  'campaign.mission.heart-mold.radio.welcome.text':
  'campaign.mission.heart-mold.radio.first-pulse.speaker': 'Reef',
  'campaign.mission.heart-mold.radio.first-pulse.text':
  'campaign.mission.heart-mold.radio.half.speaker': 'Reef',
  'campaign.mission.heart-mold.radio.half.text':
    'Halfway there. The boilers are overheating, and the vents keep coming — protect the heart.',
  'campaign.mission.heart-mold.radio.almost.speaker': 'Reef',
  'campaign.mission.heart-mold.radio.almost.text':
    'Almost there. A few more seconds — and the jamming code is ours.',
  'campaign.mission.heart-mold.debrief.victoryTitle': 'CODE ASSEMBLED',
  'campaign.mission.heart-mold.debrief.victoryText':
    'The echo heart quiets in your hands, and Reef raises the reader: “Got it. The transmitter’s full frequency. Now we feed it into the reactor loop — and it goes silent.” But across the station, in the reactor hall, emergency sirens are already starting to howl.',
  'campaign.mission.heart-mold.debrief.defeatTitle': 'THE MOLD SEALS',
  'campaign.mission.heart-mold.debrief.defeatText':
  'campaign.mission.cold-shutdown.title': 'Cold Shutdown',
  'campaign.mission.cold-shutdown.premise':
  'campaign.mission.cold-shutdown.goal':
    'Break the reactor crates, deliver the control crystals to the blue base and score 70 points in eight minutes. The loop overloads every twelve seconds. This is the final shift of the Watch.',
  'campaign.mission.cold-shutdown.opening.0.kicker': 'REACTOR LOOP · 09:20',
  'campaign.mission.cold-shutdown.opening.0.title': 'Cold Shutdown',
  'campaign.mission.cold-shutdown.opening.0.text':
    'The plasma rings on the crown spin faster and faster. A low siren wails through the station, and somewhere below the floor the shaft is waking. Voss is nowhere to be seen — only his laugh on the open channel.',
  'campaign.mission.cold-shutdown.opening.1.kicker': 'ON AIR · CHANNEL 03',
  'campaign.mission.cold-shutdown.opening.1.title': '“Shut It Down by Hand”',
  'campaign.mission.cold-shutdown.opening.1.text':
    '“Shift, this is Reef. We have the frequency, but the loop won’t listen to code anymore. Gather the control crystals from the crates and carry them to the blue base. Seventy points — and the reactor goes into cold shutdown. Eight minutes. We have no more time than that.”',
  'campaign.mission.cold-shutdown.opening.2.kicker': 'FINAL SHIFT',
  'campaign.mission.cold-shutdown.opening.2.title': 'Eight Minutes to Silence',
  'campaign.mission.cold-shutdown.opening.2.text':
    'A large core from the central crate is worth 10 points, a small one — 3. Overloads hit the whole arena every twelve seconds. Crouch (S / C) and keep moving: the whole station depends on it.',
  'campaign.mission.cold-shutdown.lesson.base.title': 'BLUE BASES',
  'campaign.mission.cold-shutdown.lesson.base.keys': 'A / D',
  'campaign.mission.cold-shutdown.lesson.base.body':
    'Move toward the crates: the control crystals sit on the terraces and by the side pockets.',
  'campaign.mission.cold-shutdown.lesson.crate.title': 'BREAK THE CRATE',
  'campaign.mission.cold-shutdown.lesson.crate.keys': 'LMB',
  'campaign.mission.cold-shutdown.lesson.crate.body': 'Break a reactor crate and pick up a control crystal.',
  'campaign.mission.cold-shutdown.lesson.deliver.title': 'DELIVERY',
  'campaign.mission.cold-shutdown.lesson.deliver.keys': 'A / D',
  'campaign.mission.cold-shutdown.lesson.deliver.body':
    'Carry the crystal to the blue base: a large one is worth 10 points, a small one — 3.',
  'campaign.mission.cold-shutdown.lesson.overheat.title': 'OVERDRIVE',
  'campaign.mission.cold-shutdown.lesson.overheat.keys': 'Z',
  'campaign.mission.cold-shutdown.lesson.overheat.body':
    'The overload drives you out of cover. Overdrive helps you dodge the blow and keep hold of your crystal.',
  'campaign.mission.cold-shutdown.lesson.last-shift.title': 'FINAL PUSH',
  'campaign.mission.cold-shutdown.lesson.last-shift.keys': 'A / D',
  'campaign.mission.cold-shutdown.lesson.last-shift.body':
    'Carry the score to seventy points and force the loop into cold shutdown.',
  'campaign.mission.cold-shutdown.radio.welcome.speaker': 'Reef',
  'campaign.mission.cold-shutdown.radio.welcome.text':
    'Shift, this is Reef. Last run. Break the crates and haul the crystals to the blue base. Seventy points — and the reactor goes to sleep.',
  'campaign.mission.cold-shutdown.radio.first-core.speaker': 'Reef',
  'campaign.mission.cold-shutdown.radio.first-core.text':
    'First crystals are at the base. The loop is still holding, but it gets worse every second.',
  'campaign.mission.cold-shutdown.radio.half.speaker': 'Voss',
  'campaign.mission.cold-shutdown.radio.half.text':
    'Voss on the line: “Do you really think cold shutdown will change anything? It’s almost awake.”',
  'campaign.mission.cold-shutdown.radio.almost.speaker': 'Reef',
  'campaign.mission.cold-shutdown.radio.almost.text':
  'campaign.mission.cold-shutdown.debrief.victoryTitle': 'THE WATCH IS OVER',
  'campaign.mission.cold-shutdown.debrief.victoryText':
  'campaign.mission.cold-shutdown.debrief.defeatTitle': 'THE LOOP RUNS AWAY',
  'campaign.mission.cold-shutdown.debrief.defeatText':
  // --- localized boss HUD ---
  'boss.name.boss': 'Colossus',
  'boss.name.warden': 'Warden',
  'boss.name.hydra': 'Hydra',
  'boss.name.titan': 'Titan',
  'boss.title': '{name}   ·   PHASE {phase} / {max}',
  'boss.hp': '{hp} HP',
  'boss.boss.core': 'CORE EXPOSED · LEAVE THE RED CIRCLES',
  'boss.boss.armor': 'AIM FOR THE HULL · WATCH THE RED CIRCLE',
  'boss.warden.aegis': 'AEGIS {percent}% · FLANK IT',
  'boss.warden.broken': 'AEGIS BROKEN · FINISH THE HULL',
  'boss.warden.sweep': 'WATCH THE PLASMA FAN · AIM FOR THE HULL',
  'boss.hydra.fallback': 'THREE HEADS · HIT THE ACTIVE HEAD',
  'boss.hydra.exposed': 'CORE EXPOSED · ATTACK THE HULL',
  'boss.hydra.head': 'HEAD {head} · CARAPACE {carapace} / {max}',
  'boss.hydra.head.alpha': 'ALPHA',
  'boss.hydra.head.beta': 'BETA',
  'boss.hydra.head.gamma': 'GAMMA',
  'boss.titan.fallback': 'ARMORED · DODGE THE RAIL AND SEISMIC WAVES',
  'boss.titan.overheated': 'OVERHEATED {seconds}s · VULNERABLE WINDOW',
  'boss.titan.seismic': 'ARMORED · JUMP OVER THE SEISMIC WAVE',
  'boss.titan.rail': 'ARMORED · CLEAR THE RAILGUN LINE',

  // --- localized arena metadata ---
  'arena.ridge.name': 'Skyline Ridge',
  'arena.ridge.route':
    'A — weather station, B — turbine hall, C — cargo terminal. Leap the shaft and take the stairs.',
  'arena.ridge.team':
    'You can enter from above across the roofs. Crouch under the ventilation duct (S or C).',
  'arena.foundry.name': 'Foundry',
  'arena.foundry.route':
    'A — left cupola, B — casting bridge, C — right cupola. Stairs lead through the foundry yard to the pouring basin; crane gantries give a view from above.',
  'arena.foundry.team':
    'Flue ducts run beneath the casting bridge: crouch (S or C). The starting launch pad throws you onto the coal balcony, and from the terraces you can jump up to the upper crane gantries.',
  'arena.reactor.name': 'Reactor Ring',
  'arena.reactor.route':
    'A — left reactor bay, B — central crown, C — right bay. Stairs rise from the start decks to the crown, and the lane beneath it can be shot straight through.',
  'arena.reactor.team':
    'Launch pads at the start throw you into the side pockets, and pads on the bays reach the upper rings. Crouch under the ventilation ducts by the stairs (S or C).',

  'commerce.notice.refundsApplied': 'Refunds applied: {count}.',
  'commerce.notice.restoredAndRefunded': 'Restored purchases: {restored}; refunds applied: {revoked}.',
  'commerce.notice.refundNotSaved':
    'Refunds are confirmed, but the profile cannot be saved right now. They will be applied the next time you open the shop.',
  // --- localized role names and perks ---
  'role.assault.name': 'Assault',
  'role.assault.perk': 'Rocket and turret for fire support',
  'role.infiltrator.name': 'Infiltrator',
  'role.infiltrator.perk': 'Dart poisons; trap immobilizes',
  'role.destroyer.name': 'Destroyer',
  'role.destroyer.perk': 'Grenade and mine deal area damage',
  'role.defender.name': 'Defender',
  'role.defender.perk': 'Directional shield and protective dome',
  'role.medic.name': 'Medic',
  'role.medic.perk': 'Grenade and station restore shields',
  'role.free.name': 'No class (archive)',
  'role.free.perk': 'Archived legacy loadout',

  // --- localized game mode rules and control orders ---
  'mode.siege.name': 'Siege',
  'mode.siege.goal': '5 waves',
  'mode.siege.detail':
    'Destroy the Colossus on the fifth wave. Shared reserve per wave: 5, 3 or 1. The loss of the whole squad or the end of time is defeat.',
  'mode.elim.name': 'Annihilation',
  'mode.elim.goal': '3 rounds',
  'mode.elim.detail':
    'Each fighter has one life per round. Eliminate the entire enemy squad. The first team to win three rounds takes the match.',
  'mode.team3.name': 'Three squads',
  'mode.team3.goal': 'Eliminations',
  'mode.team3.detail':
    'Three pairs face off. Enemy squads are marked red and green. The leader in eliminations wins.',
  'mode.crystal3.name': 'Three bases',
  'mode.crystal3.goal': '100 points',
  'mode.crystal3.detail':
    'Three squads of two fighters. Break crates, deposit crystals and steal cargo from unguarded bases.',
  'mode.team.name': 'Skirmish',
  'mode.team.goal': 'Most eliminations',
  'mode.team.detail': 'Score more eliminations than the enemy before the match ends. There is no kill limit.',
  'mode.domination.name': 'Domination',
  'mode.domination.goal': '1000 points',
  'mode.domination.detail':
    'Stand in a zone for 3 seconds, or 2 seconds with a teammate. The number of points and income depend on the map. An enemy inside the zone stops the income. Q orders Reef.',
  'mode.crystal.name': 'Resource Run',
  'mode.crystal.goal': '100 points',
  'mode.crystal.detail':
    'Shoot crates. Carry the crystal to the blue base for 3 or 10 points. Steal 10 points from a base with no living guard.',
  'mode.artifact.name': 'Artifact',
  'mode.artifact.goal': 'Hold for up to 100 points',
  'mode.artifact.detail':
    'Find the ◆ marker and protect the carrier. Every 6 seconds of possession award 1 point. Five seconds after the relic is dropped, it relocates.',
  'mode.duel.name': 'Duel',
  'mode.duel.goal': 'One on one',
  'mode.duel.detail':
    'Face one opponent for three minutes. The fighter with more eliminations wins. Duel awards no experience.',
  'order.auto': 'Auto',
  // --- localized hero abilities, wrist gadgets and stations ---
  'hero.selin.title': 'Wings',
  'hero.selin.description': 'Hold jump to fly. Release to recover thrust.',
  'hero.noel.title': 'Double Jump',
  'hero.noel.description':
    'Press jump again in mid-air. Press against a side wall to cling and kick off.',
  'hero.aira.title': 'Dash',
  'hero.aira.description': 'A second jump in mid-air is a dash in the direction of movement or aim.',
  'hero.ren.title': 'Antigravity',
  'hero.ren.description': 'Hold jump to rise. Hold S while airborne to hover.',
  'wrist.rocket': 'Rocket',
  'wrist.dart': 'Dart',
  'wrist.grenade': 'Grenade',
  'wrist.shield': 'Shield',
  'wrist.heal': 'Heal Grenade',
  'station.turret': 'Turret',
  'station.trap': 'Trap',
  'station.mine': 'Mine',
  'station.dome': 'Dome',
  'station.med': 'Med Station',

  // --- localized weapon family labels ---
  'weapon.family.assault': 'Assault Rifle',
  'weapon.family.rifle': 'Rifle',
  'weapon.family.shotgun': 'Shotgun',
  'weapon.family.machinegun': 'Machine Gun',
  'weapon.family.pistol': 'Pistol',
  'weapon.family.charger': 'Charger',
  'weapon.family.launcher': 'Launcher',
  'weapon.family.flamethrower': 'Flamethrower',
  'weapon.family.smg': 'SMG',
  'weapon.family.melee': 'Melee',

  // --- localized hero display names ---
  'hero.selin.name': 'Selin',
  'hero.noel.name': 'Noel',
  'hero.aira.name': 'Aira',
  'hero.ren.name': 'Ren',

};

/** Both runtime catalogs keyed by supported locale. */
export const MESSAGES: Readonly<Record<Locale, Readonly<Record<string, string>>>> = Object.freeze({
  ru: RU_MESSAGES,
  en: EN_MESSAGES,
});
