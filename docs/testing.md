# Проверки

```powershell
npm ci
npm run check          # typecheck, lint, format, 247 Vitest, arch, data, assets
npm run test:coverage  # V8 coverage + thresholds (artifacts/coverage)
npm run verify         # check + production build + Chromium Playwright
npm run verify:full    # check + coverage + build + Playwright во всех 3 движках + visual diff + perf budgets
npm run test:visual -- --update-baselines   # явное обновление UI-эталонов
```

## Unit / contract

- 29 файлов, **247 тестов**; все поведенческие наборы теперь strict TypeScript, JS-тестов в `tests/` не осталось.
- V8 coverage (`@vitest/coverage-v8`): пороги statements 40%, branches 45%, functions 45%, lines 40%. Текущий срез ~45.5% statements / 52.1% branches / 49.0% functions / 45.7% lines; UI/WebGL-отрисовка по природе слабо покрыта Node-тестами.
- `CareerStore` покрывает загрузку/миграции, команды, backup/quarantine, повреждённый primary, отказ записи/quota, внешний конфликт, restore/reload/import/reset.
- `BattleSystem` проверяет живой getter snapshot (время, камера), заморозку top-level записи, summary, dispose.

## Production Playwright

11 спецификаций, 90 конфигураций с учётом проектов браузеров (Chromium/Firefox/WebKit). Локальный `verify:full`: **86 passed, 4 intentionally skipped** (Chromium-only девятирежимная матрица и WebGL lose-context в Firefox/WebKit), 24.3 мин. Остальные идут во всех движках.

- `smoke.spec.ts` — загрузка WebGL2, отсутствие test bridge, старт/пауза/возврат, HUD меняется во времени.
- `loading.spec.ts` — холодный ангар ≤15 МБ, 3 GLB, без боевых ассетов, сбой/повтор, смена героя.
- `layout.spec.ts` — пять desktop-размеров и диалоги.
- `career.spec.ts` — ящик, покупка, reload; `career-advanced.spec.ts` — герои, роли, тренировки/возвраты, пресеты, награды, сезон, позывной.
- `recovery.spec.ts` — повреждённый профиль, backup, download/quarantine, import/reset, конфликт вкладок, storage unavailable.
- `transfer.spec.ts` — экспорт, отклонение невалидного импорта без изменения данных, импорт старого v4 с миграцией.
- `modes.spec.ts` — все 9 режимов; `trial.spec.ts` — забег; `errors.spec.ts` — context loss и quota failure.
- `a11y.spec.ts` — axe-core serious/critical на ангаре, диалогах и паузе при reduced-motion.

## Visual и производительность

- `test:visual` сохраняет 6 кадров для ревью (1440×900) и сравнивает 5 детерминированных UI-only кадров с `tests/visual/baselines`: максимум 1% пикселей с канальной дельтой >24. Эталоны обновляются только явным флагом.
- `test:perf` гейтит размеры JS/CSS/HTML и холодной загрузки; frame-time p50/p95 и draw calls в SwiftShader — диагностика. Отчёт: `artifacts/perf/report.json`.
- CI workflow `.github/workflows/verification.yml` запускает `npm run verify:full` и загружает visual/Playwright артефакты.

## Шрифт для Firefox

Runtime-копия `OpenSans-ExtraBoldItalic.ttf` собрана из архивного оригинала удалением слишком большой legacy-таблицы `kern` (`art/studio/repair-font.py`). После изменения шрифта нужны `assets:sync`/`assets:check`.

## Ограничения

Физические мобильные устройства, touch-ввод, реальные GPU-FPS и ручная сертификация WCAG не проверялись. CI workflow не исполнялся на GitHub-hosted runner в этой сессии. См. [hardening.md](hardening.md).
