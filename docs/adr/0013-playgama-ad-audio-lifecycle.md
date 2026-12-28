# ADR 0013 — Playgama: interstitial на естественных паузах и временное приглушение звука

- **Статус:** принято; реализовано и покрыто unit/композиционными тестами. Реальный Playgama Sandbox/QA Tool, показ рекламы и host-события в живом плеере не проверялись.
- **Дата:** 28.12.2026.
- **Связанные документы:** [ADR 0011](0011-playgama-commerce-composition.md), [ADR 0009](0009-playgama-commerce-adapters.md).

## 1. Interstitial только на естественном break

- Единственная точка запуска автоматического interstitial — `CommerceController.notifyNaturalBreak()`. Наружу через `WarCommerce.notifyNaturalBreak?()` её вызывает только `WarApp`:
  - офлайн-матч/забег/карьерная миссия: в `frame()` после `active.finished`, уже после `state.enterMenu()`, `ui.finish(snapshot)` и `active.dispose()`;
  - авторитетный онлайн-матч: в `finishOnlineMatch()` после `ui.lobby()` и `ui.showOnline()` (только терминал `ended`, не abort/disconnect/fail).
- Хук **не** вызывается при boot, `start()`/`open()` магазина, загрузке боя, входе в бой, активной симуляции, паузе, выходе из боя/меню (`leave()`), ошибках загрузки/графики и потере контекста. `leave()` обслуживает отмену загрузки, ошибки и выход из незавершённой кампании, поэтому не является триггером рекламы.
- Условия показа в `CommerceController`:
  1. контроллер не disposed, `start()` выполнен и фаза `ready`;
  2. `ads.status === 'ready'` и `ads.capabilities().interstitial === true`;
  3. нет активного rewarded/interstitial (`adBusy`), покупки (`paymentBusy`) или restore (`restoring`); взаимные блокировки распространены и на `buy()`/`watchRewarded()`;
  4. app-gate `isSafeToShowInterstitial()` из `WarApp` (`mode === 'menu' && !pause.isPaused && !disposed`) не бросает и возвращает `true`;
  5. с момента завершения предыдущей **отправленной** попытки прошло не меньше `interstitialCooldownMs` (по умолчанию `DEFAULT_INTERSTITIAL_COOLDOWN_MS = 180_000` мс; настраивается, невалидное значение откатывается к дефолту). Часы инъектируются опцией `now` (`Date.now` по умолчанию); исключение/нечисловое время трактуется как «нельзя показывать».
- Уникальный `requestId` генерируется тем же генератором, что и для rewarded (UUID по умолчанию), валидируется по длине/управляющим символам. Playgama-композиция не задаёт interstitial placement: адаптер вызывает `bridge.advertisement.showInterstitial()` без аргумента (частота/плейсменты — на стороне кабинета и SDK).
- Вызов `ads.showInterstitial(requestId)` изолирован: синхронное исключение и rejection проглатываются, outcome не влияет на UI магазина (никаких `notice`/ошибок поверх игры). После завершения любой отправленной попытки (`completed`/`dismissed`/`failed`/`unavailable`) выставляется отметка cooldown и снимается `adBusy`; проверки, отклонённые до вызова порта (capability/gate/cooldown/busy/время/id), cooldown не расходуют. Повторный break во время показа игнорируется.
- `dispose()` очищает таймеры/слушателей, игнорирует поздние outcome и ровно один раз завершает активность рекламы.

## 2. Временное приглушение звука (без изменения mute пользователя)

- В `src/audio/audio.ts` добавлен независимый набор причин `AudioSuppressionReason = 'ad' | 'host'` и `setSuppressed(reason, suppressed)`:
  - `silent() = mute || document.hidden || suppressed.ad || suppressed.host`;
  - причины идемпотентны и не затирают друг друга: снятие `ad` не вернёт звук, пока активен `host` (и наоборот);
  - `mute` (пользовательский флаг) и уровни каналов не изменяются; после снятия рекламы звук возвращается к прежнему состоянию, а при выключенном пользователем звуке остаётся выключенным;
  - `apply()` пересчитывает шины/score/boss/ambience, `snd()`/`movement()`/`loadEffects()` уважают `silent()`; при снятии подавления эффекты догружаются;
  - `dispose()` сбрасывает оба флага вместе с mute (финальный teardown/HMR).
- `WarAudio.setSuppressed?()` — опциональный метод: старые/упрощённые фасады и тесты без него продолжают работать. `main.ts` прокидывает `setSuppressed` из аудио-модуля.
- `CommerceController` вызывает `onAdActivity(true)` при старте каждого rewarded/interstitial и ровно один раз `onAdActivity(false)` при завершении (любой outcome, синхронная/асинхронная ошибка, `dispose()` во время показа). Ошибка самого callback'а не ломает показ/начисление.
- `WarApp` передаёт `onAdActivity` в `CommerceCreateOptions`; сам дедуплицирует события и маппит их в `audio.setSuppressed('ad', …)`. `WarApp.leave()` и `dispose()` аварийно снимают `ad`-подавление, `dispose()` — также `host`-подавление до `audio.dispose()`.

## 3. Host audio state (Playgama)

- В платформенном контракте `src/platform/contracts/web-platform.ts` появился необязательный узкий порт `WebPlatformAudioState { isEnabled(): boolean; subscribe(listener): () => void }` и `WebPlatformContract.audioState?`; `WarPlatform.audioState?` пробрасывает его в `WarApp`. SDK в `audio/`, `features/` и `WarApp` не импортируется.
- `PlaygamaPlatformAdapter`:
  - после `await bridge.initialize()` читает `bridge.platform.isAudioEnabled` (boolean; иначе безопасный default `enabled = true`);
  - подписывается на `bridge.EVENT_NAME.AUDIO_STATE_CHANGED` (Bridge 2.5.3: `"audio_state_changed"`, payload — `boolean` агрегированного «audio enabled», учитывающий host mute, видимость страницы и полноэкранную рекламу); небулевы payload игнорируются, подписчики уведомляются только при изменении значения, исключение подписчика не ломает остальных;
  - если событие/свойство отсутствует, getter бросает или `platform.on` для события не работает — `init()` не падает, остаётся прочитанное начальное значение либо `true`; ошибка подписки логируется фиксированным warn без SDK-деталей;
  - `audioState.subscribe()` возвращает идемпотентный unsubscribe; `adapter.dispose()` (вызывается из `WarApp.dispose()` через `platform.dispose?.()`) снимает Bridge-listener, очищает подписчиков и сбрасывает состояние в `true`; повторный dispose безопасен.
- `WarApp` после `await platform.init()` читает начальное значение, применяет `host`-подавление, затем подписывается и хранит unsubscribe в общем списке подписок. При `false` звук временно замолкает без изменения пользовательского mute; при `true` — восстанавливается, если пользователь не выключал звук (и не идёт реклама).
- Web/VK/Android адаптеры порт не предоставляют — поведение остаётся прежним (звук включён).

## 4. Изоляция сборок

- Изменения в `audio.ts`, `WarApp.ts`, `WarApp.types.ts`, `commerce-types.ts`, `main.ts` платформенно-нейтральны; `@commerce` для web/VK по-прежнему указывает на `commerce-none.ts`. В `dist/web` и `dist/vk` не попадают Playgama SDK, адаптеры, контроллер, `commerce-playgama`, `audioState`/`AUDIO_STATE_CHANGED`.
- Playgama-артефакт сохраняет `commerce-playgama.ts`, `commerce-controller.ts`, адаптеры и содержит новые маркеры `AUDIO_STATE_CHANGED`/`audioState`.

## 5. Тесты и ограничения

- `src/app/commerce-controller.test.ts`: первый показ только после natural break; cooldown 180 с и кастомный/невалидный; dismissed/failed/unavailable/reject; unsupported/not-ready/gate/invalid id/bad clock; busy во время покупки/rewarded и взаимные блокировки; dispose/поздние outcome; ровно одна пара `onAdActivity` для rewarded/interstitial (включая ошибки и dispose); исключение в callback'е.
- `src/app/commerce-playgama.test.ts`: fake bridge + реальные адаптеры: interstitial по `notifyNaturalBreak`, cooldown, отсутствие placement, rewarded и interstitial activity, failed-исход без notice, gate/callback из `CommerceCreateOptions`, null-bridge.
- `src/audio/audio.test.ts`: подавление гасит шины и немедленный tone; снятие возвращает громкость с учётом mute/`document.hidden`; независимость `ad`/`host`; подавление до `enable()`; сброс в `dispose()`.
- `src/platform/playgama/index.test.ts`: чтение `isAudioEnabled` после init; `AUDIO_STATE_CHANGED` false/true; одинаковые/невалидные payload; ошибка подписчика; unsubscribe; dispose снимает Bridge-listener; отсутствие события/свойства; бросающий getter/`platform.on`.
- `src/app/WarApp.test.ts`: natural-break только после завершения матча в меню (не в loading/активном бою/паузе/кампании с выходом/потере контекста); ad activity доходит до `audio.setSuppressed`; leave/dispose чистят; host audio initial/changes/mute не трогает/dispose; независимость host и ad; legacy `WarAudio` без метода и отсутствующий/бросающий порт.
- `src/platform/playgama/platform-build.test.ts`: Playgama-артефакт содержит commerce/ads и audio-state маркеры, web/VK — нет.
- **Не проверялось вживую:** реальные показы Playgama interstitial/rewarded, фактическая частота и плейсменты в кабинете Playgama, `game_ready`/SDK-правила частоты, host-события в QA Tool/Sandbox, поведение в Android WebView. Частота SDK может дополнительно отклонять показы (`failed`), наш cooldown при этом всё равно выдерживается. Cooldown хранится в памяти runtime и сбрасывается при перезагрузке страницы (SDK-частота остаётся вторым контуром). Реальная проверка требует токена/кабинета Playgama и QA-прогона.
