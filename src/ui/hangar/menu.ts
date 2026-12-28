import { familyNames } from '../../features/arsenal/arsenal';
import { bindModes, formatMode } from './modes';
import { bindInventory } from '../inventory/dialogs';
import { bindTransfer, downloadCorruptSave, downloadProfile } from '../settings/transfer';
import { metaViews } from './meta-ui';
import { campaignViews } from './campaign-ui';
import { OnlineView } from './online-ui';
import { requireCampaignMission } from '../../features/campaign/campaign';
import { accountRank, heroRank } from '../../features/career/meta';
import { training } from './training';
import { reports } from './reports';
import { must as $, meter, button, input } from '../components/dom';
import { cast, slots, weaponItem } from '../../features/roster/cast';
import { studioImage } from '../../resources/images';
import { keyFor, timeLabel } from '../../features/battle/modes/trial';
import { preview } from '../components/previews';
import { difficulties } from '../../features/battle/modes/rounds';
import { bindAudio } from '../../audio/audio';
import { model, modelName, rack } from '../../features/arsenal/arsenal';
import { schools, points as classPoints } from '../../features/roster/schools';
import { getLevel } from '../../features/arena/config';
import { info, stations, wrists } from '../../data/data';
import { spec, weaponDamage } from '../../features/career/career';
import { icon } from '../components/icons';
import { rules } from '../../features/battle/modes/domination';
import { FREE, roles, roleInfo, allowed } from '../../features/roster/classes';
import { required } from '../../features/battle/match/model';
import type { GameMode, MatchState, TrialRun } from '../../features/battle/match/model';
import type { CampaignMission } from '../../features/campaign/campaign.types';
import type {
  HangarActions,
  HangarDeps,
  HangarUI,
  PauseCampaignContext,
  PlayHandler,
  ShopState,
} from '../components/ui.types';

const portrait: readonly string[] = slots.map(studioImage);
const pages: readonly string[] = ['hangar', 'train', 'store', 'collection'];
const controls: readonly (readonly [string, string])[] = [
  ['A / D', 'Движение'],
  ['ЛКМ', 'Огонь или удар'],
  ['W / Пробел', 'Прыжок и манёвр'],
  ['ПКМ / F', 'Наручное устройство'],
  ['S / C', 'Присесть и пройти под вентиляцией'],
  ['G', 'Установить устройство'],
  ['M', 'Удерживать для карты'],
  ['R', 'Перезарядить'],
  ['1–5', 'Сменить оружие'],
  ['[ / ]', 'Предыдущее / следующее'],
  ['Z / X', 'Форсаж / восстановление'],
  ['B', 'Комплект у базы'],
  ['1–3', 'Выбор точки после гибели'],
  ['Колесо', 'Масштаб'],
  ['M + ЛКМ', 'Выбрать точку на карте'],
  ['H', 'Скрыть интерфейс'],
  ['E', 'Пополнение на базе'],
  ['Home / End', 'Дальше / ближе'],
  ['Tab', 'Счёт и классы команд'],
  ['Q', 'Приказ в режиме «Захват»'],
  ['Esc', 'Пауза'],
  ['V', 'Звук вкл. / выкл.'],
];
const hints: string =
  '<div class="bindings">' +
  controls.map(([k, a]) => '<div><kbd>' + k + '</kbd>' + a + '</div>').join('') +
  '</div>';
export function hangar({
  play,
  leave,
  resume,
  audio,
  platform,
  career,
  onPreview,
  online,
  commerce,
}: HangarDeps): HangarUI {
  let tab = 0;
  let slot = 1;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let dialog = '';
  let disposed = false;
  let storageNoticeDismissed = false;
  let unbindCareer: (() => void) | undefined;
  let campaignAttempt: CampaignMission | null = null;
  let onlineView: OnlineView | undefined;
  let unbindOnline: (() => void) | undefined;
  let unbindCommerce: (() => void) | undefined;
  const launch: PlayHandler = (kind, missionId) => {
    campaignAttempt = kind === 'campaign' && missionId ? requireCampaignMission(missionId) : null;
    play(kind, missionId);
  };
  const panel = $('body');
  const shopState: ShopState = { tryDye: null };
  const actions: HangarActions = {
    career,
    get slot() {
      return slot;
    },
    panel,
    pop,
    syncStorage,
    refresh,
    close,
    switchTab,
    toast,
    portrait,
    play: launch,
    shopState,
    ...(commerce !== undefined ? { commerce } : {}),
    showReport: (r) => reports(actions).report(r, false),
    previewDye(id) {
      switchTab(0);
      shopState.tryDye = id;
      refresh();
    },
  };
  const meta = metaViews(actions);
  const campaigns = campaignViews(actions);

  const inspect = (): void => {
    const active = $('base').classList.toggle('inspecting');
    $('inspect').innerHTML = icon(active ? 'left' : 'aim') + (active ? 'Вернуться' : 'Осмотр');
    $('inspect').setAttribute('aria-expanded', String(active));
    if (!active) {
      const first = $('framing').firstElementChild;
      if (first instanceof HTMLElement) first.click();
    }
  };
  $('inspect').onclick = inspect;
  $('inspect').innerHTML = icon('aim') + 'Осмотр';
  function syncStorage(): void {
    const status = career.status;
    let text: string;
    if (status === 'saved') {
      text =
        career.lastError?.code === 'backup-failed'
          ? 'Прогресс сохранён, но резервную копию обновить не удалось. Скачайте профиль для переноса.'
          : 'Прогресс сохраняется в этом браузере. Для переноса скачайте профиль.';
    } else if (status === 'conflict') {
      text =
        'Профиль изменён в другой вкладке. Изменения не записаны — загрузите новую версию или скачайте свой профиль.';
    } else if (status === 'recovery-required') {
      text =
        'Сохранение повреждено. Текущий прогресс не записывается до восстановления. Скачайте повреждённые данные.';
    } else if (status === 'storage-unavailable') {
      text =
        'Хранилище браузера недоступно. Игра идёт без сохранения. Скачайте профиль в настройках перед выходом.';
    } else {
      text =
        'Не удалось сохранить прогресс: хранилище переполнено или недоступно. Скачайте профиль в настройках.';
    }
    $('storage').textContent = text;
  }
  function toast(msg: string): void {
    $('toast').textContent = msg;
    $('toast').hidden = false;
    clearTimeout(timeout);
    timeout = setTimeout(() => ($('toast').hidden = true), 2600);
  }
  function blurActive(): void {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }
  function closeNow(): void {
    onlineView?.dispose();
    onlineView = undefined;
    $('base').hidden = false;
    $('base').inert = false;
    $('overlay').hidden = true;
    $('options').hidden = true;
    $('close').hidden = false;
    dialog = '';
    panel.replaceChildren();
    blurActive();
  }
  function requiresResolution(): boolean {
    const status = career.status;
    if (status === 'recovery-required' || status === 'conflict') return true;
    return status === 'storage-unavailable' && !storageNoticeDismissed;
  }
  function close(): void {
    if (requiresResolution()) {
      syncPersistenceDialog(true);
      return;
    }
    const wasOnline = dialog === 'online';
    closeNow();
    if (wasOnline) online?.close();
  }
  function pop(type: string, title: string, html = ''): void {
    if (type !== 'online') {
      onlineView?.dispose();
      onlineView = undefined;
    }
    dialog = type;
    $('backDialog').hidden = true;
    $('backDialog').onclick = null;
    $('box').dataset.screen = type;
    $('base').inert = true;
    $('toast').hidden = true;
    $('overlay').hidden = false;
    $('options').hidden = type !== 'settings';
    $('close').hidden = type === 'recovery' || type === 'conflict' || type === 'storageUnavailable';
    $('modalTitle').textContent = title;
    panel.innerHTML = html;
    $('box').scrollTop = 0;
    $('close').onclick = type === 'pause' ? resume : () => close();
    blurActive();
  }
  function syncOnline(): void {
    if (!online || !onlineView || dialog !== 'online') return;
    onlineView.render(online.view());
  }
  function mountOnlineView(): void {
    onlineView?.dispose();
    onlineView = undefined;
    if (!online) return;
    onlineView = new OnlineView(panel, {
      selectMode: (mode) => online.selectMode(mode),
      find: () => online.find(),
      retry: () => online.retry(),
      setReady: (ready) => online.setReady(ready),
      startMatch: () => online.startMatch?.(),
      leaveRoom: () => online.leave(),
      returnToLobby: () => online.returnToLobby(),
      close: () => close(),
    });
  }
  function openOnlineDialog(): void {
    pop('online', 'Сетевой бой');
    mountOnlineView();
    if (!online) {
      onlineView?.dispose();
      onlineView = undefined;
      panel.innerHTML = '<p>Онлайн-сервер не настроен. Одиночные режимы и карьера доступны как обычно.</p>';
      $('close').focus({ preventScroll: true });
      return;
    }
    onlineView?.render(online.view());
    online.open();
    onlineView?.render(online.view());
    onlineView?.focusPrimary();
  }
  function hide(): void {
    closeNow();
    $('menu').hidden = true;
    $('toast').hidden = true;
  }
  function switchTab(n: number): void {
    if ($('base').classList.contains('inspecting')) inspect();
    tab = n;
    shopState.tryDye = null;
    pages.forEach((name, i) => {
      $(name).hidden = i !== n;
      required($('nav').children[i], 'navigation button').classList.toggle('on', i === n);
    });
    $('viewer').hidden = n !== 0;
    $('inspect').hidden = n !== 0;
    $('turntable').hidden = n > 1;
    $('base').className = required(pages[tab], 'page name');
    if (n === 2) commerce?.open();
    refresh();
  }
  function setSlot(n: number): void {
    slot = n;
    refresh();
  }
  for (const [i] of pages.entries()) {
    const item = $('nav').children[i];
    if (item instanceof HTMLElement) item.onclick = () => (i === 3 ? meta.collection() : switchTab(i));
  }
  $('brand').onclick = () => switchTab(0);
  $('dyePreview').onclick = () => switchTab(2);
  $('level').onclick = () => switchTab(1);
  $('wallet').onclick = () => switchTab(2);
  $('settings').innerHTML = icon('settings');
  function settings(): void {
    pop('settings', 'Настройки');
    panel.append(button('showHelp', icon('key') + 'Как играть и управление', () => guide(true)));
  }
  function guide(fromSettings = false): void {
    const p = career.view;
    const rule = rules[p.gameType],
      h = p.hero;
    const heroInfo = required(info[h], 'hero info');
    pop(
      'help',
      'Как играть',
      '<div id="briefHelp"><section><b>' +
        heroInfo[0] +
        '\u3000·\u3000' +
        roleInfo(p.role).name +
        '</b><p>' +
        heroInfo[2] +
        '</p><p>Смена класса и бойца слева. Для замены оружия нажмите его изображение справа.</p></section>' +
        '<section><b>' +
        rule.name +
        '\u3000·\u3000' +
        getLevel(p.levelId).name +
        '</b><p>' +
        rule.detail +
        '</p><p>«Начать смену» или Enter — сюжетный брифинг. «Свободный бой» — выбранные режим и карта.</p></section></div>' +
        '<h3>Управление в бою</h3>' +
        hints,
    );
    if (fromSettings) backTo(settings);
  }
  $('settings').onclick = settings;
  $('help').innerHTML = icon('key') + 'Как играть';
  $('help').onclick = () => guide();
  function describeStoreError(): string | null {
    const error = career.lastError;
    if (!error) return null;
    switch (error.code) {
      case 'archive-failed':
        return 'Не удалось сохранить повреждённые данные в карантин. Основной профиль не перезаписан: освободите место в хранилище и повторите действие или скачайте повреждённые данные.';
      case 'write-failed':
        return 'Не удалось записать профиль: хранилище переполнено или недоступно. Повторите действие или скачайте профиль из настроек.';
      case 'invalid-backup':
        return 'Резервная копия отсутствует или повреждена. Повреждённые данные не изменены — скачайте их, импортируйте другой профиль или начните заново.';
      case 'read-failed':
        return 'Не удалось прочитать хранилище браузера. Проверьте доступ к хранилищу и повторите попытку.';
      case 'conflict':
        return 'Основной профиль уже изменён в другой вкладке. Его данные не перезаписаны.';
      case 'backup-failed':
        return 'Прогресс сохранён, но резервную копию обновить не удалось. Скачайте профиль в настройках.';
      case 'not-in-recovery':
        return null;
    }
  }
  function setDialogError(id: string, message: string | null): void {
    const node = document.getElementById(id);
    if (!node) return;
    node.textContent = message ?? '';
    node.hidden = message === null;
  }
  function showRecoveryDialog(): void {
    const info = career.recovery;
    if (!info) return;
    const missing = info.reason === 'missing-primary';
    const corrupt = info.corruptRaw;
    const title = missing ? 'Найдена резервная копия профиля' : 'Сохранение профиля повреждено';
    const intro = missing
      ? 'Основной профиль не найден, но в хранилище есть проверенная резервная копия. Автоматически она не применяется.'
      : 'Запись «' +
        info.sourceKey +
        '» повреждена или имеет несовместимый формат. Игра запущена во временном профиле, повреждённые данные не изменены.';
    const backupNote = info.backupAvailable
      ? 'Доступна проверенная резервная копия. Её можно восстановить: повреждённые данные будут сначала сохранены в карантине.'
      : 'Действительной резервной копии нет. Можно скачать повреждённые данные, импортировать другой профиль или явно начать новую карьеру.';
    pop(
      'recovery',
      title,
      '<div id="recoveryDialog" data-reason="' +
        info.reason +
        '">' +
        '<p>' +
        intro +
        '</p>' +
        '<p>' +
        backupNote +
        '</p>' +
        '<p class="guide">Пока восстановление не завершено, автоматическое сохранение отключено. Повреждённые данные остаются в хранилище без изменений.</p>' +
        '<p id="recoveryError" role="alert" hidden style="color:#ffc27a;margin-bottom:1.2cqw"></p>' +
        '</div>',
    );
    if (corrupt !== null) {
      panel.append(
        button('recoveryDownload', 'Скачать повреждённые данные', () => {
          downloadCorruptSave(info.sourceKey, corrupt);
        }),
      );
    }
    if (info.backupAvailable) {
      panel.append(
        button(
          'recoveryRestore',
          'Восстановить из резервной копии',
          () => {
            if (career.restoreBackup()) {
              toast('Резервная копия восстановлена');
              return;
            }
            syncPersistenceDialog(true);
          },
          'primary',
        ),
      );
    }
    panel.append(
      button('recoveryImport', 'Импортировать другой профиль', () => {
        transfer.chooseProfile();
      }),
      button('recoveryReset', 'Начать новую карьеру', () => {
        career.resetProfile();
        if (career.status === 'saved') toast('Создана новая карьера');
        else syncPersistenceDialog(true);
      }),
    );
    setDialogError('recoveryError', describeStoreError());
  }
  function showConflictDialog(): void {
    pop(
      'conflict',
      'Профиль изменён в другой вкладке',
      '<div id="conflictDialog">' +
        '<p>Сохранение в этом браузере уже обновлено другим окном или вкладкой. Чтобы не потерять чужой прогресс, действие не записано в основной профиль.</p>' +
        '<p>Ваши последние изменения остались в памяти этой вкладки. Скачайте свою версию, если хотите их сохранить, или загрузите более новую версию из хранилища.</p>' +
        '<p class="guide">Загрузка новой версии заменит несохранённые изменения этой вкладки.</p>' +
        '<p id="conflictError" role="alert" hidden style="color:#ffc27a;margin-bottom:1.2cqw"></p>' +
        '</div>',
    );
    panel.append(
      button('conflictDownload', 'Скачать мою версию', () => {
        downloadProfile(career.view);
      }),
      button(
        'conflictReload',
        'Загрузить новую версию',
        () => {
          if (career.reloadFromStorage()) {
            toast('Загружена версия из хранилища');
            return;
          }
          syncPersistenceDialog(true);
        },
        'primary',
      ),
    );
    const error = career.lastError;
    setDialogError('conflictError', error && error.code !== 'conflict' ? describeStoreError() : null);
  }
  function showStorageUnavailableDialog(): void {
    pop(
      'storageUnavailable',
      'Хранилище браузера недоступно',
      '<div id="storageDialog">' +
        '<p>Не удалось прочитать сохранение из хранилища браузера. Игра запущена во временном профиле; данные в хранилище не изменяются.</p>' +
        '<p>Проверьте настройки приватности браузера или освободите место и повторите попытку. Пока хранилище недоступно, прогресс не сохраняется.</p>' +
        '<p id="storageError" role="alert" hidden style="color:#ffc27a;margin-bottom:1.2cqw"></p>' +
        '</div>',
    );
    panel.append(
      button(
        'storageRetry',
        'Повторить',
        () => {
          if (career.reloadFromStorage()) {
            toast('Хранилище доступно. Профиль загружен.');
            return;
          }
          syncPersistenceDialog(true);
        },
        'primary',
      ),
      button('storageDownload', 'Скачать профиль из памяти', () => {
        downloadProfile(career.view);
      }),
      button('storageContinue', 'Играть без сохранения', () => {
        storageNoticeDismissed = true;
        close();
      }),
    );
    setDialogError('storageError', describeStoreError() ?? 'Хранилище браузера недоступно.');
  }
  function syncPersistenceDialog(force = false): void {
    if (disposed) return;
    syncStorage();
    const status = career.status;
    if (status === 'recovery-required') {
      storageNoticeDismissed = false;
      if (force || dialog !== 'recovery') showRecoveryDialog();
      else setDialogError('recoveryError', describeStoreError());
      return;
    }
    if (status === 'conflict') {
      storageNoticeDismissed = false;
      if (force || dialog !== 'conflict') showConflictDialog();
      else
        setDialogError('conflictError', career.lastError?.code === 'conflict' ? null : describeStoreError());
      return;
    }
    if (status === 'storage-unavailable') {
      if (!storageNoticeDismissed && (force || dialog !== 'storageUnavailable')) {
        showStorageUnavailableDialog();
      } else if (dialog === 'storageUnavailable') {
        setDialogError('storageError', describeStoreError() ?? 'Хранилище браузера недоступно.');
      }
      return;
    }
    storageNoticeDismissed = false;
    if (dialog === 'recovery' || dialog === 'conflict' || dialog === 'storageUnavailable') {
      closeNow();
      slot = 1;
      switchTab(0);
    }
    if (status === 'write-failed') {
      toast('Не удалось сохранить прогресс. Скачайте профиль в настройках.');
    } else if (career.lastError?.code === 'backup-failed') {
      toast('Прогресс сохранён, но резервную копию обновить не удалось.');
    }
  }
  const unbindAudio = bindAudio(platform.storage);
  const selected = (): number => required(rack(career.view.kit)[slot - 1], 'selected weapon family');
  function backTo(fn: () => void): void {
    $('backDialog').hidden = false;
    $('backDialog').onclick = fn;
  }
  bindInventory(actions);
  const trialReport = bindModes(actions);
  $('medals').onclick = () => meta.awards();
  $('go').onclick = () => launch();
  $('online').innerHTML = icon('pulse') + 'Онлайн';
  $('online').onclick = () => openOnlineDialog();
  $('sound').onclick = audio;
  const transfer = bindTransfer({
    platform,
    toast,
    panel,
    pop,
    close,
    profile: () => career.view,
    preview: (raw) => career.inspectProfile(raw),
    replace(raw) {
      if (!career.replaceProfile(raw)) return false;
      slot = 1;
      close();
      switchTab(0);
      return true;
    },
    persisted: () => career.saved,
  });
  function iconNode(id: string): HTMLSpanElement {
    const el = document.createElement('span');
    el.innerHTML = icon(id);
    return el;
  }
  $('roleChange').onclick = () => {
    const p = career.view;
    const heroInfo = required(info[p.hero], 'hero info');
    pop(
      'roles',
      'Боевой класс',
      '<p>' +
        heroInfo[0] +
        '\u3000 /\u3000 Класс задаёт гаджеты, школы и доступные семейства всех трёх основных оружейных слотов. Пистолет и ближний бой доступны всем.</p><div id="roleGrid"></div>',
    );
    for (const id of roles.keys()) {
      const r = roleInfo(id),
        locked = !allowed(p.hero, id);
      const schoolNames = (r.schools ?? []).map((i) => required(schools[i], 'school')[0]).join(' · ');
      const gadgets =
        required(wrists[id], 'wrist gadget') + '\u3000·\u3000' + required(stations[id], 'station gadget');
      const card = button(
        'role' + id,
        '<span class="roleTitle">' +
          icon(r.icon) +
          r.name +
          (locked ? icon('lock') : id === p.role ? icon('check') : '') +
          '</span><b>' +
          schoolNames +
          '</b><span>' +
          gadgets +
          '</span><small>' +
          r.weapons.map((w) => familyNames[w] ?? '').join(' · ') +
          '<br>' +
          (locked ? 'Недоступно для бойца «' + heroInfo[0] + '»' : r.perk) +
          '</small>',
        () => {
          const result = career.setRole(id);
          if (!result.ok) return;
          slot = 1;
          refresh();
          close();
          if (result.kitChanged) toast('Комплект адаптирован к классу');
        },
      );
      card.style.setProperty('--tint', r.tint);
      card.setAttribute('aria-pressed', String(id === p.role));
      card.disabled = locked;
      $('roleGrid').append(card);
    }
    const currentRole = required($('roleGrid').querySelector('[aria-pressed=true]'), 'active role');
    if (currentRole instanceof HTMLElement) currentRole.focus({ preventScroll: true });
  };
  for (const [i, [name, trait]] of info.entries()) {
    const btn = button(
      'hero' + i,
      '<img alt="" src="' + (portrait[i] ?? '') + '"><b>' + name + '</b>',
      () => {
        const result = career.setHero(i);
        if (!result.ok) return;
        if (result.adapted) toast('Выбран штурмовик • Комплект адаптирован к бойцу');
        refresh();
      },
    );
    btn.title = trait;
    btn.style.order = String(required([0, 3, 1, 2][i], 'hero order'));
    $('kit').append(btn);
  }
  try {
    cast.skin = platform.storage.getItem('sector07.skin') === 'named';
  } catch {
    /* local files may have no persistent storage */
  }
  const basicToggle = input('basic');
  basicToggle.onchange = () => {
    cast.skin = basicToggle.checked;
    try {
      platform.storage.setItem('sector07.skin', cast.skin ? 'named' : 'base');
    } catch {
      /* Storage may be unavailable; the skin still applies for this session. */
    }
    refresh();
  };
  const shakeToggle = document.getElementById('shake');
  if (shakeToggle instanceof HTMLInputElement) {
    try {
      shakeToggle.checked = platform.storage.getItem('sector07.shake') !== 'off';
    } catch {
      shakeToggle.checked = true;
    }
    shakeToggle.onchange = () => {
      try {
        platform.storage.setItem('sector07.shake', shakeToggle.checked ? 'on' : 'off');
      } catch {
        /* The current-session toggle still applies if storage is unavailable. */
      }
    };
  }
  for (const [j, el] of [...$('sidearms').children].entries()) {
    if (!(el instanceof HTMLElement)) continue;
    el.title = 'Выбрать слот ' + (j + 1);
    el.onclick = () => {
      setSlot(j + 1);
      meta.armory(j + 1);
    };
  }
  $('arsenal').innerHTML = icon('bag') + 'Весь арсенал';
  $('arsenal').onclick = () => meta.armory(slot);
  $('presets').prepend(iconNode('slots'));
  $('presets').onclick = presets;
  function presets(): void {
    const p = career.view;
    pop('kits', 'Комплекты', '<p>Комплект можно надеть только бойцом, которому доступен его класс.</p>');
    p.presets.forEach((entry, i) => {
      const row = document.createElement('div');
      row.className = 'preset row';
      const k = entry?.kit;
      const presetTitle = k && entry ? roleInfo(entry.role).name : 'Пустой слот';
      row.innerHTML =
        '<div><b>0' +
        (i + 1) +
        '\u3000 ' +
        presetTitle +
        '</b><small>' +
        (k ? [modelName(k, k.main), k.wrist, k.device].join(' · ') : 'Сохраните текущий комплект') +
        '</small></div>';
      row.append(
        button('save' + i, k ? 'Обновить' : 'Сохранить', () => {
          career.savePreset(i);
          syncStorage();
          presets();
          toast('Комплект сохранён');
        }),
      );
      const use = button(
        'apply' + i,
        'Надеть',
        () => {
          if (!career.applyPreset(i)) {
            toast('Этот класс недоступен выбранному бойцу');
            return;
          }
          slot = 1;
          refresh();
          close();
        },
        'primary',
      );
      use.disabled = !entry || !k || !allowed(p.hero, entry.role);
      row.append(use);
      panel.append(row);
    });
  }
  function refresh(): void {
    const p = career.view;
    syncStorage();
    campaigns.drawLauncher();
    $('dyePreview').hidden = shopState.tryDye === null;
    if (shopState.tryDye !== null) $('dyePreview').textContent = 'Примерка · Вернуться в магазин';
    queueMicrotask(onPreview);
    const level = getLevel(p.levelId),
      rule = rules[p.gameType];
    $('rules').innerHTML =
      icon('map') + '<span><small>Карта</small><b>' + level.name + '</b></span>' + icon('down');
    $('modePicker').innerHTML =
      icon(rule.icon) + '<span><small>Режим боя</small><b>' + rule.name + '</b></span>' + icon('down');
    const goals: Readonly<Record<GameMode, string>> = {
      team: 'Наберите больше устранений',
      duel: 'Устраните соперника больше раз',
      team3: 'Наберите больше устранений',
      domination: 'Займите точки и наберите 1 000 очков',
      crystal: 'Доставьте кристаллы на 100 очков',
      crystal3: 'Доставьте кристаллы на 100 очков',
      artifact: 'Удерживайте артефакт до 100 очков',
      survival: 'Отбейте 5 волн и уничтожьте «Колосс»',
      annihilation: 'Выиграйте 3 раунда без возрождений',
    };
    $('briefing').innerHTML =
      '<b>' +
      formatMode(p.gameType) +
      '\u3000·\u3000' +
      (p.gameType === 'survival' ? difficulties[p.difficulty] : 'С ботами') +
      '</b><span>' +
      goals[p.gameType] +
      '</span>';
    $('editName').innerHTML = '<span></span>' + icon('pencil');
    const callsignSlot = $('editName').firstElementChild;
    if (callsignSlot) callsignSlot.textContent = p.callsign || 'Позывной';
    $('learnNow').innerHTML =
      icon('bolt') +
      'Навыки бойца' +
      (career.available() + (p.role === FREE ? 0 : classPoints(p, p.role)) ? '\u3000·\u3000Есть очки' : '') +
      icon('next');
    const h = p.hero,
      r = accountRank(p),
      s = spec(p);
    const heroInfo = required(info[h], 'hero info');
    $('level').innerHTML =
      '<b>' +
      r.level +
      '</b><div>' +
      (r.level === 60 ? 'Макс. уровень' : r.current + ' / ' + r.need + ' опыта') +
      meter(r.current, r.need) +
      '</div>';
    $('wallet').innerHTML =
      '<span class="wallet-unit">К <b>' +
      p.credits +
      '</b></span><span class="wallet-unit gem">◆ <b>' +
      p.meta.crystals +
      '</b></span>';
    const skillPoints = career.available() + (p.role === FREE ? 0 : classPoints(p, p.role));
    $('skillBadge').textContent = String(skillPoints || '');
    basicToggle.checked = cast.skin;
    $('title').textContent = heroInfo[0];
    $('title').dataset.level = 'УР. ' + heroRank(p).level;
    $('title').setAttribute('aria-label', heroInfo[0] + ', уровень ' + heroRank(p).level);
    $('trait').innerHTML =
      icon(required(['jet', 'leap', 'dart', 'shield'][h], 'trait icon')) +
      required(['Механические крылья', 'Двойной прыжок', 'Рывок', 'Антигравитация'][h], 'hero trait');
    $('tip').textContent = heroInfo[2];
    const role = roleInfo(p.role);
    $('roleChange').style.setProperty('--tint', role.tint);
    $('roleChange').innerHTML =
      icon(role.icon) +
      '<span><small>Класс</small><b>' +
      role.name +
      '</b></span><span>' +
      role.perk +
      '</span>' +
      icon('next');
    const w = selected();
    rack(p.kit).forEach((weapon, j) => {
      const btn = required($('sidearms').children[j], 'sidearm button');
      if (!(btn instanceof HTMLElement)) return;
      const name = modelName(p.kit, weapon);
      const gun = model(p.kit, weapon);
      const roleLabels: readonly string[] = ['Основное', 'Пистолет', 'Ближний бой', 'Запасное', 'Запасное'];
      btn.innerHTML =
        '<i>' +
        (j + 1) +
        '</i><small>' +
        (roleLabels[j] ?? '') +
        "</small><img alt=''><b></b>" +
        icon('next');
      required(btn.querySelector<HTMLImageElement>('img'), 'sidearm image').src = preview(weapon, gun);
      required(btn.querySelector('b'), 'sidearm name').textContent = name;
      btn.title = 'Сменить оружие · ' + name;
      const item = required(weaponItem(weapon, gun), 'weapon catalog item');
      btn.title += ' • ' + item.id + ' «' + item.title + '»' + (cast.skin ? ' • ' + item.skin : '');
      btn.setAttribute('aria-label', 'Сменить оружие в слоте ' + (j + 1) + ' · ' + name);
    });
    for (const [key, g, id] of [
      ['wristId', 'wrist', 'ПКМ'],
      ['deviceId', 'device', 'G'],
    ] as const) {
      const btn = $(key);
      const role = required(roles[p.kit[key]], 'role');
      btn.innerHTML =
        icon(role.icon) +
        '<span><small>' +
        id +
        '\u3000' +
        (g === 'wrist' ? 'Наручное' : 'Установка') +
        '</small><b></b></span>' +
        icon('next');
      required(btn.querySelector('b'), 'device name').textContent = p.kit[g];
      btn.title = p.kit[g];
    }
    const stats: readonly (readonly [string, string | number, string])[] = [
      ['Здоровье', s.max, 'heart'],
      ['Щит', s.shieldCap, 'shield'],
      [
        w === 5 ? 'Заряд щита' : 'Урон',
        Math.abs(weaponDamage(h, w, s)).toLocaleString('ru', {
          maximumFractionDigits: 1,
        }),
        'aim',
      ],
      ['Скорость', s.pace, 'speed'],
    ];
    $('stats').innerHTML = stats
      .map(([n, val, id]) => '<div><small>' + n + '</small><strong>' + icon(id) + val + '</strong></div>')
      .join('');
    [$('kit'), $('sidearms')].forEach((list, k) =>
      [...list.children].forEach((el, i) => {
        const yes = i === (k ? slot - 1 : h);
        el.classList.toggle('on', yes);
        el.setAttribute('aria-pressed', String(yes));
      }),
    );
    if (tab === 1) training(actions);
    meta.draw(tab);
  }
  function pause(trial: TrialRun | null, campaign?: PauseCampaignContext, onlineMatch = false): void {
    const p = career.view;
    const radioLog =
      campaign?.log && campaign.log.length
        ? '<details class="pause-log"><summary>Журнал эфира · ' +
          campaign.log.length +
          '</summary>' +
          campaign.log.map((line) => '<p><b>' + line.speaker + '</b>' + line.text + '</p>').join('') +
          '</details>'
        : '';
    $('menu').hidden = false;
    $('base').hidden = true;
    pop(
      'pause',
      onlineMatch ? 'Сетевой бой на паузе' : campaign ? 'Смена на паузе' : trial ? 'Забег на паузе' : 'Пауза',
      onlineMatch
        ? '<p>Матч идёт на сервере: пауза не останавливает бой.</p>' +
            hints +
            '<p class="guide">Выход прервёт матч. Награды локальной карьеры за онлайн не начисляются.</p>'
        : trial
          ? `<p>Пройдите точки по порядку. Текущее время\u3000<b>${timeLabel(Math.round(trial.elapsed * 1000))}</b></p>
      <div class="guide"><kbd>A / D</kbd> Бег\u3000<kbd>Пробел</kbd> Прыжок\u3000<kbd>S</kbd> Пригнуться</div><p>Удерживайте M для просмотра карты. Нажмите T во время забега, чтобы начать заново.</p>`
          : campaign
            ? '<div class="campaign-pause"><p><b>' +
              campaign.title +
              '</b></p><p>' +
              campaign.goal +
              '</p>' +
              hints +
              radioLog +
              '<p class="guide">Выход до завершения смены не сохраняет её прохождение. Награды за бой не начисляются.</p></div>'
            : hints +
              '<p>' +
              rules[p.gameType].detail +
              '</p>' +
              '<p class="guide">При выходе до конца матча награды не начисляются.</p>',
    );
    panel.append(
      button('resume', 'Продолжить', resume, 'primary'),
      button('leave', campaign ? 'Выйти из смены' : trial ? 'В ангар' : 'Выйти из матча', leave),
    );
  }
  // A mouse click should not consume the next Enter shortcut.
  const blurClickedControl = (event: MouseEvent): void => {
    if (event.detail <= 0) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const focusable = target.closest('button,input[type=checkbox]');
    if (focusable instanceof HTMLElement) focusable.blur();
  };
  document.addEventListener('click', blurClickedControl);
  unbindCareer = career.subscribe(() => {
    if (disposed) return;
    queueMicrotask(() => {
      if (!disposed) syncPersistenceDialog();
    });
  });
  unbindOnline = online?.subscribe(() => {
    if (!disposed) syncOnline();
  });
  unbindCommerce = commerce?.subscribe(() => {
    if (!disposed) refresh();
  });
  syncStorage();
  switchTab(0);
  syncPersistenceDialog(true);
  campaigns.maybeShowEntry();
  return {
    hide,
    pause,
    lobby() {
      campaignAttempt = null;
      close();
      $('menu').hidden = false;
      switchTab(0);
    },
    showOnline(): void {
      if (disposed || !online) return;
      if (requiresResolution()) {
        syncPersistenceDialog(true);
        return;
      }
      pop('online', 'Сетевой бой');
      mountOnlineView();
      onlineView?.render(online.view());
      online.open();
      onlineView?.render(online.view());
      onlineView?.focusPrimary();
    },
    get trialBest() {
      const p = career.view;
      return p.trials[keyFor(getLevel(p.levelId), p.hero)];
    },
    finish(state: MatchState): void {
      if (state.trial) {
        trialReport(state);
        return;
      }
      const mission = campaignAttempt;
      campaignAttempt = null;
      const result = career.settleMatch(state);
      if (mission) {
        const victory = (state.score[0] ?? 0) > Math.max(...state.score.slice(1));
        if (victory) career.completeCampaignMission(mission.id);
        $('menu').hidden = false;
        switchTab(0);
        campaigns.debrief(mission.id, result, victory);
        if (!career.saved) toast('Скачайте профиль в настройках, чтобы не потерять прогресс');
        return;
      }
      if (!result) {
        close();
        $('menu').hidden = false;
        switchTab(0);
        return;
      }
      $('menu').hidden = false;
      switchTab(0);
      reports(actions).report(result, true);
      if (!career.saved) toast('Скачайте профиль в настройках, чтобы не потерять прогресс');
    },
    setMute(mute: boolean): void {
      $('sound').textContent = mute ? 'Звук выключен' : 'Звук включён';
    },
    get hero() {
      return career.view.hero;
    },
    get levelId() {
      return career.view.levelId;
    },
    get gameType() {
      return career.view.gameType;
    },
    get history() {
      return career.view.history;
    },
    get kit() {
      return career.view.kit;
    },
    get bonus() {
      return career.bonus();
    },
    get options() {
      const p = career.view;
      const bonus = spec(p);
      if (shopState.tryDye !== null) bonus.style = shopState.tryDye;
      return {
        ...p.kit,
        center: tab === 0,
        shopping: tab === 1,
        previewSlot: slot,
        bonus,
        reloadFactor: bonus.reloadFactor,
      };
    },
    key(code: string): void {
      if (!$('staging').hidden) {
        if (code === 'Escape') $('stagingSkip').click();
        else if (code === 'Enter') $('stagingBegin').click();
        return;
      }
      if (dialog) {
        const locked = dialog === 'recovery' || dialog === 'conflict' || dialog === 'storageUnavailable';
        if (code === 'Escape' && !locked) {
          if ($('backDialog').hidden) close();
          else $('backDialog').click();
        }
        return;
      }
      if (code === 'Escape') switchTab(0);
      if (code === 'Enter') $('campaignStart').click();
      if (/^Digit[12345]$/.test(code) && tab === 0) setSlot(Number(code.at(-1)));
    },
    dispose(): void {
      disposed = true;
      unbindCareer?.();
      unbindCareer = undefined;
      unbindOnline?.();
      unbindOnline = undefined;
      unbindCommerce?.();
      unbindCommerce = undefined;
      onlineView?.dispose();
      onlineView = undefined;
      clearTimeout(timeout);
      document.removeEventListener('click', blurClickedControl);
      if (shakeToggle instanceof HTMLInputElement) shakeToggle.onchange = null;
      unbindAudio();
    },
  };
}
