# Платформы

Поддерживается production-сборка для standalone web: `npm run build` → `dist/web`, относительные URL. Vite-алиас `@platform` указывает на `src/platform/web/index.ts`; типизированные контракты, `initializePlatform`, `SaveService`, `MemoryStorage` и тестовый адаптер взяты из GameKit-шаблона.

Старый рантайм пока использует совместимый экспорт `platform` из того же файла (localStorage, lifecycle, fullscreen). Он будет удалён после перехода `src/app/main.js` на `WarApp.ts`. Сборки android, отдельный web-test и фиктивные SDK не поддерживаются. Реклама, платежи и авторизация выключены.

Физические мобильные устройства и сенсорное управление не проверялись и не добавлялись.
