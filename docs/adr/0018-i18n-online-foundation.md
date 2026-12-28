# ADR 0018 — Строго типизированная i18n-основа и RU/EN для изолированного пласта онлайна, магазина и рекламы

- **Статус:** реализовано в срезе для `src/i18n/**`, платформенных адаптеров языка и пользовательских строк онлайна/коммерции/consent; остальная оболочка игры остаётся на русском (см. «Границы и оставшаяся работа»). Реальные значения языка VK/Playgama в живом SDK не проверялись — только контрактные fake-тесты.
- **Дата:** 29.12.2026.
- **База:** HEAD `90e75ed`; в рабочем дереве присутствовали чужие незакоммиченные изменения, они не затрагивались. Номер ADR 0017 занят параллельной работой по VK Payments, поэтому использован 0018.
- **Связанные документы:** [ADR 0002](0002-commerce-boundaries.md), [ADR 0009](0009-playgama-commerce-adapters.md), [ADR 0012](0012-vk-ads-adapter.md), [ADR 0015](0015-android-commerce-composition.md), [i18n core](../../src/i18n/index.ts), [каталог](../../src/i18n/catalog.ts).

## Контекст

Playgama требует поддержку как минимум русского и английского языков. До этого среза весь UI, включая онлайн-лобби, магазин, rewarded-рекламу и Android-согласие на рекламу/аналитику, был на русском, а платформенные адаптеры только сохраняли сырой язык хоста (`platform.language`, `vk_language`) без применения к интерфейсу. Полный перевод `index.html`, HUD, меню, ангара, кампании и внешних незакоммиченных файлов в одном срезе невозможен, поэтому цель — заложить основание и полностью перевести изолированный пласт онлайна/коммерции, не выдавая частичный английский за полный перевод игры.

## Решение

### 1. Политика локалей

- Поддерживаемые локали: `'ru' | 'en'`; `DEFAULT_LOCALE = 'ru'` — основная аудитория русскоязычная, поэтому неизвестный, пустой, некорректный или неподдерживаемый тег не приводит к ошибке и не показывает полупереведённую оболочку, а даёт `ru`.
- `normalizeLocale(tag)` (pure, `src/i18n/locale.ts`): регистронезависимо смотрит только первичный subtag (до `-`/`_`): `en*` → `'en'`; `ru*`, `uk*`, `ua`, `be*` → `'ru'` (восточнославянские языки обслуживаются русским каталогом); всё остальное (`de`, `fr`, `kk`, `''`, `null`, числа, объекты) → `'ru'`.
- `detectLocale(candidates)`: перебирает кандидатов по порядку, пропускает неподдерживаемые/нестроковые и возвращает первую поддержанную семью (`en*` → `en`, `ru/uk/ua/be*` → `ru`); при отсутствии подходящих — `'ru'`. Пример: `['de-DE', 'en-GB']` → `'en'`, `['uk', 'en']` → `'ru'`.

### 2. API i18n (`src/i18n/**`, без DOM/SDK/Three)

- Тип ключа `MessageKey = keyof typeof RU_MESSAGES`; English-каталог объявлен как `Readonly<Record<MessageKey, string>>`, поэтому пропуск или лишний ключ ловится `tsc`.
- `t(key, params?, locale?)` — типобезопасный ключ; без третьего аргумента читает активную локаль приложения; явный `locale` нормализуется (неизвестный → `ru`).
- `translate(locale, key, params?)` — чистая функция с явной локалью; `createTranslator(locale?)` возвращает `{ locale, t }`; `translateIn(catalogs, locale, key, params?)` — низкоуровневый перевод по переданному каталогу (используется ленивыми overlay-каталогами платформ).
- `getLocale()` / `setLocale(locale)` / `resetLocale()` — чистое модульное состояние активной локали (не DOM). `setLocale` нормализует вход и возвращает итоговую локаль. `WarApp` вызывает `setLocale(deps.platform.locale)` один раз после `await platform.init()` и до создания commerce/online/UI; дочерние UI-модули и контроллеры вызывают `t()` и читают актуальную локаль при каждом рендере/формировании сообщения. Тесты, вызывающие UI/контроллеры без `WarApp`, получают `ru` по умолчанию (прежние русские ожидания сохранены).
- Интерполяция `{name}`: параметры только `string | number`; подстановка однопроходная (вставленное значение не раскрывается повторно), числа конечные; отсутствующий/нестроковый/нечисловой параметр оставляет плейсхолдер `{name}` видимым; лишние параметры игнорируются. `eval`/`new Function` не используются. Экранирования HTML в ядре нет — UI-слой экранирует через имеющиеся `escapeHtml`/`escapeCommerceText` (проверено тестами с `<img>`, `<script>`, кавычками).
- Fallback: каталог запрошенной локали → второй поддержанный каталог (для `en` это `ru`, для `ru` — `en`) → сам ключ для неизвестного ключа. Пустая строка в каталоге трактуется как отсутствие и тоже уходит в fallback.
- Плюрализация намеренно не вводится: русские формы не ломаются, потому что готовые фразы/счётчики передаются через параметры (`Восстановлено покупок: {count}.`, `Матчей: {count}`); отдельного plural-движка в этом срезе нет.

### 3. Каталоги и изоляция артефактов

Всего 290 ключей в каждой локали, плоские dotted-ключи, сгруппированные по namespace:

- `common.*` — 7 общих действий/слов (retry, close, back, error, loading, you, player).
- `app.*` — 6 строк уровня приложения из `WarApp` (подготовка боя/сетевого боя/ангара, WebGL/контекст/графика).
- `online.*` — 199 строк: заголовки/режимы, кнопки, комната/лобби, готовность, рейтинг, результаты (own-server и Playgama), статусы/лиды, ошибки авторизации/клиента/команд/playback, причины host migration, заметки рейтинга, reconnect-баннер.
- `commerce.*` — 78 строк: витрина, премиум-валюта, карточки/цены (price/currency из SDK не переводятся), rewarded, каталожные состояния, consent Android, ошибки consent, все notice контроллера, названия окрашений и benefit-подписи.

Каталоги разделены на три модуля по причине артефактной изоляции (тесты `platform-build` запрещают строку `playgama` в web/VK бандлах, а `VITE_ONLINE_SERVER_URL` — в Playgama бандле):

- `src/i18n/catalog.ts` — общий базовый каталог (222 ключа), импортируется везде через `t`.
- `src/i18n/playgama-catalog.ts` — 67 Playgama-специфичных ключей (`online.notice.playgama*`, `host*`, `online.rating.note.*`, `online.status.playgama*`, `online.lead.playgama*`, `online.result.playgama.*`); импортируется только `src/app/playgama-online-driver.ts` через `playgamaT`/`translatePlaygama`.
- `src/i18n/own-server-catalog.ts` — 1 own-server-специфичный ключ (`online.notice.serverNotConfigured` с именем env-переменной); импортируется только `src/app/online-controller.ts` через `ownServerT`/`translateOwnServer`.

Overlay-каталоги имеют ту же типизацию (`EN: Record<OverlayKey, string>`) и тот же fallback; их ключи не пересекаются с базовыми. Это позволяет следующим раундам добавлять платформенные строки без утечки в чужие артефакты.

RU-строки перенесены дословно из текущих пользовательских текстов (включая «…», «→», «◆», кавычки-ёлочки и формулировки), поэтому существующие тесты и UX на русском не менялись. EN — краткий игровой английский: `Duel 1×1`, `Co-op Siege`, `Ready`, `Find match`, `Leave room`, `Back to hangar`, `Buy`, `Owned`, `Premium currency`, `Watch ad +15 ◆`, `Allow`/`Decline`, `Change consent`, `Restore purchases`, `Shop` и т.д. SDK-названия товаров/описания/цены/валютные коды приходят из каталога платформы и не переводятся; локализуются только наши подписи (`+80 ◆`, `Paint “Polar Night”`, `COSMETICS`, `PERMANENT`, …).

### 4. Определение локали платформами

- `WebPlatformContract` (`src/platform/contracts/web-platform.ts`) и `WarPlatform` (`src/app/WarApp.types.ts`): добавлено опциональное `readonly locale?: string`. Существующие fake-платформы в тестах не ломаются — поле необязательно.
- **Playgama** (`src/platform/playgama/index.ts`): после `bridge.initialize()` язык читается отдельно и безопасно из `bridge.platform.language` (фактический тип в установленном `@playgama/bridge@2.5.3`: `get language(): string`). `adapter.locale` возвращает нормализованную локаль (`'ru'|'en'`); `adapter.language`/`status.language` сохраняют сырое значение как раньше (`'unknown'` при отсутствии). Отсутствующее, пустое, нестроковое или бросающее исключение свойство даёт безопасный default `'ru'` и **не** валит `init()`. Перед `init()` `locale === 'ru'`. Дополнительных подписок/dispose не требуется.
- **VK** (`src/platform/vk/index.ts`): `vk_language` читается из launch metadata (`parseURLSearchParamsForGetLaunchParams(location.search)`) после `VKWebAppInit` + preload, как и раньше; `adapter.locale` нормализует его (`en` → `en`, `ru`/`uk`/… → `ru`, отсутствие → `ru`). Лишний вызов `VKWebAppGetLaunchParams` при инициализации не делается; `getOnlineLaunchParams()` остаётся прежним API для входа. `status.language`/`getter language` по-прежнему отдают сырое значение или `null`.
- **Web**: адаптер не читает DOM/`navigator.language`; `WebPlatformContract.locale` не задан, `WarApp` нормализует `undefined` → `'ru'`.
- **Android**: системная локаль без плагина не читается; `WarApp` получает `undefined`/отсутствующее поле → `'ru'`. Consent-ошибки в `commerce-android.ts` хранятся как ключи и разрешаются через `t()` в `consentView()`, поэтому следуют активной локали.
- `WarApp` хранит нормализованную локаль в `this.locale`, использует её для строк загрузки/подсказок и для `formatOnlineConnectionNotice(notice, locale)`, а также устанавливает глобальную активную локаль до создания UI/commerce/online.

### 5. Что переведено полностью (в границах файлов)

- UI: `src/ui/hangar/online-ui.ts` (скелет, aria-label, режимы, кнопки, комната, статусы, результаты, рейтинг, коды ошибок, подписи участников), `src/ui/hangar/commerce-ui.ts` (полная витрина, карточки, цены/скины, rewarded, consent Android, статусы, кнопки; data-атрибуты/классы/id и структура сохранены).
- Приложение: `src/app/WarApp.ts` (загрузочные сообщения, online-загрузка, подсказки, сетевой баннер), `src/app/online-controller.ts` (все notice/статусы/лиды/результаты/рейтинг), `src/app/online-connection.ts`, `src/app/commerce-controller.ts` (все notice/benefit/окраски), `src/app/commerce-android.ts` (consent-ошибки), `src/app/playgama-online-driver.ts` (notice/статусы/лиды/результаты/рейтинг/подписи таблицы/игроки).
- Платформы: `src/platform/contracts/web-platform.ts`, `src/platform/playgama/index.ts`, `src/platform/vk/index.ts` (additive locale).
- `src/features/monetization/commerce-config.ts` и `cosmetics.ts` не менялись: в них только типы/маппинг грантов и id красок, пользовательских строк нет; отображаемые названия окрашений (`commerce.paint.*`, `commerce.benefit.*`) вынесены в каталог и применяются в `commerce-controller.ts` по `entitlementId`, ID/SKU/награды не затронуты. `src/app/commerce-playgama.ts`, `commerce-vk.ts`, `online-playgama.ts`, `online-own-server.ts` своих пользовательских строк не формируют; протоколы, HTTP-статусы, ключи хранения, enum-значения, логи и developer-ошибки (`OnlineAuthError`, `PlaygamaMultiplayerError` и т.п.) не переводились.

### 6. Тесты

- `src/i18n/locale.test.ts` — нормализация и детект (ru/en/uk/be/en-US/мусор).
- `src/i18n/core.test.ts` — интерполяция (строки/числа/повтор/пропуск/лишние/NaN/HTML не экранируется), compile-time типы ключей, RU/EN, createTranslator, активная локаль, fallback en↔ru→key через частичные каталоги, неизвестный ключ возвращается как есть.
- `src/i18n/catalog.test.ts` — равенство наборов ключей RU/EN, отсутствие дублей/пустых строк, совпадение `{placeholder}`, отсутствие кириллицы в EN, namespace-группировка, обязательные ключи; статический обход owned-модулей через TypeScript AST: нет кириллических строковых литералов вне каталогов, все ключи в `t()/playgamaT()/ownServerT()/translate*()` существуют, все ключи каталогов используются (кроме явного списка зарезервированных общих действий), overlay-ключи используются только своими платформенными модулями; измеренное покрытие = 283 использованных ключа из 290 + 7 зарезервированных = 100% каталога, EN присутствует для всех.
- `src/i18n/integration.test.ts` — EN-рендер/сообщения контроллеров коммерции (покупки, restore, rewarded все статусы), Android consent (prompt/granted/denied/error), online (все auth/client/command/playback ошибки, reconnect, результаты всех исходов, Playgama rating notes/results, ошибки Playgama, fallback-состояние драйвера), без кириллицы.
- `src/ui/hangar/online-ui-i18n.test.ts`, `src/ui/hangar/commerce-ui-i18n.test.ts` — pure HTML скелета/результатов/витрины/consent/rewarded на EN (без кириллицы), совпадение классов/id/data-атрибутов RU↔EN, сохранение SDK title/price/currency, экранирование, RU-строки по умолчанию.
- Расширены существующие: `src/platform/playgama/index.test.ts` (en/en-US/ru/uk/de/undefined/пусто/throw → locale и устойчивость init), `src/platform/vk/index.test.ts` (en/uk/нет языка, нормализация, отсутствие лишнего VK-вызова), `src/app/WarApp.test.ts` (локаль читается после init, `en-US`→`en`, неизвестная/отсутствующая→`ru`, строки загрузки следуют локали). Остальные существующие online/commerce/WarApp/platform тесты прошли без ослабления.

### 7. Проверки (результаты этого среза)

- `npx vitest run` — 100 файлов, 1720 тестов пройдено (включая все прежние online/commerce/WarApp/platform и новые i18n/UI).
- `npx tsc --noEmit` — чисто; `eslint` по изменённым файлам `--max-warnings=0` — чисто; `prettier --check` по изменённым файлам — чисто.
- `npm run arch:check` — 280 модулей, нарушений нет.
- `npm run build`, `npm run build:playgama` (preview без токена; release-токен не задавался), `npm run build:vk`, `npm run build:android` — успешно; `platform-build` тесты (Playgama/VK/Android изоляция) — 30/30.
- Playwright (chromium, уже собранный `dist/web`): `smoke.spec.ts`, `online.spec.ts`, `a11y.spec.ts` — 5/5 тестов пройдено. Полный e2e/визуальный набор и остальные браузеры не запускались; реальные SDK-локали не проверялись.

## Границы и оставшаяся работа

- **Английский Playgama пока неполный:** переведён только изолированный пласт online/commerce/consent/rewarded и строки `WarApp`, которые он формирует. Не переведены: `index.html`, загрузочный экран (`src/app/loading.ts`), HUD (`src/ui/hud/hud.ts`), меню/ангар (`menu.ts`, `modes.ts`, `training.ts`, `meta-ui.ts`, `reports.ts`, `campaign-ui.ts`, `hangar.css`, `menu.css`, `meta.css`, `campaign.css`), кампания/диалоги, настройки и `keybinds-ui.ts`, отчёты, витрина красок/карьеры за пределами premium-секции, боевые подсказки, а также любые внешние незакоммиченные файлы. Их строки по-прежнему русские.
- `features/rating/rating.ts` содержит русские названия рангов (`Стажёр`, `Оператор`, …) как доменные/персистентные значения; в этом срезе они не менялись, чтобы не ломать протокол/хранение рейтинга. При подключении UI рангов потребуется отдельный слой отображения (id → ключ), а не перевод модели.
- Названия/описания/цены товаров и валюта приходят из SDK-каталога Playgama/VK и не переводятся игрой; за контент каталога отвечает кабинет платформы. Названия окрашений и подписи грантов локализованы в нашем UI.
- Живые значения `platform.language` Playgama 2.5.3 и `vk_language` в реальных SDK/QA-средах не проверялись; соответствие контракту проверено fake-адаптерами. VK берёт язык из launch URL-метаданных; если в каком-то рантайме `vk_language` доступен только через `VKWebAppGetLaunchParams`, потребуется отдельное безопасное чтение (сейчас лишний вызов на init намеренно не делается).
- Смена языка на лету в UI не реализована: локаль фиксируется после `platform.init()`; `setLocale()` — внутренняя точка для тестов/следующих раундов. Сообщения-снимки в `notice` контроллеров формируются в активной локали в момент события, статические шаблоны UI читают локаль при каждом рендере.
- Web/Android без плагина/system-locale используют `ru`; выбор языка пользователем (настройки) и определение системной локали Android — следующие шаги.
