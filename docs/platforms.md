# Платформы

Поддерживается standalone desktop web: `npm run build` → `dist/web`, относительные URL, Chromium/Firefox/WebKit.

`@platform` указывает на `src/platform/web/index.ts`; минимальный контракт — `src/platform/contracts/web-platform.ts`: синхронный localStorage, visibility/pagehide pause и fullscreen. `main.ts` передаёт адаптер в `WarApp` и UI.

Mobile/touch, нативные оболочки, реклама, платежи, авторизация и внешние SDK не входят в продукт. Неиспользуемые шаблонные сервисы удалены, чтобы не создавать ложного впечатления поддержки.
