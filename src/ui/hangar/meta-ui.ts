import { permitsSlot, rangedForRole } from '../../features/arsenal/access';
import { roleInfo } from '../../features/roster/classes';
import { must as $, meter, button, select } from '../components/dom';
import { preview } from '../components/previews';
import { byId, itemIndex, familyNames, rack } from '../../features/arsenal/arsenal';
import { variantIds, variantLabels } from '../../features/arsenal/variants';
import { catalog, crystalPrice } from '../../features/career/career';
import {
  allVariants,
  pools,
  crateCount,
  CRATE_SECONDS,
  craftCost,
  daily,
  weekly,
  seasonTier,
  tierReward,
  SEASON_DAYS,
  SEASON_START,
  TIER_XP,
  masteryRank,
} from '../../features/career/meta';
import { icon } from '../components/icons';
import { required } from '../../features/battle/match/model';
import type { BoardType, MatchReport } from '../../features/career/career.types';
import type { TrainingActions } from '../components/ui.types';

export interface MetaActions extends TrainingActions {
  readonly showReport: (report: MatchReport) => void;
  readonly previewDye: (id: number) => void;
}

export interface MetaViews {
  armory(slot?: number): void;
  draw(tab: number): void;
}

interface MetaViewState {
  family: number;
  slot: number;
  collection: number;
  season: number;
  shop: number;
  job: BoardType;
}

const fmt = (n: number): string => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
const name = (id: number): string => required(itemIndex.get(id), 'catalog item').NAME_RU;
const accents: readonly string[] = ['#9ab4c9', '#64ebac', '#a99aff', '#ff955a', '#64ebac', '#64ebac'];
const title = (heading: string, sub: string, extras = ''): string =>
  '<div class="meta-head"><div><h2>' +
  heading +
  '</h2><p>' +
  sub +
  '</p></div><div class="meta-actions">' +
  extras +
  '</div></div>';
const pageNav = (page: number, pages: number): string =>
  '<div class="meta-pager"><button data-page="-1" ' +
  (page === 0 ? 'disabled' : '') +
  '>‹</button><span>' +
  (page + 1) +
  ' / ' +
  pages +
  '</span><button data-page="1" ' +
  (page === pages - 1 ? 'disabled' : '') +
  '>›</button></div>';
function image(id: number, family: number): string {
  const weapon = required(byId.get(id), 'arsenal weapon');
  return (
    '<img class="meta-weapon" data-tech="' +
    weapon.Technology +
    '" src="' +
    preview(family, weapon) +
    '" alt="">'
  );
}
function bind(root: HTMLElement, selector: string, fn: (el: HTMLElement) => void): void {
  root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
    el.onclick = () => fn(el);
  });
}

export function metaViews(actions: MetaActions): MetaViews {
  const view: MetaViewState = {
    family: 0,
    slot: 1,
    collection: 0,
    season: 0,
    shop: 0,
    job: 'daily',
  };
  function changed(msg?: string): void {
    actions.refresh();
    if (msg) actions.toast(msg);
  }
  function armory(slot = 1): void {
    const p = actions.career.view;
    view.slot = slot;
    view.family = required(rack(p.kit)[slot - 1], 'weapon family');
    actions.switchTab(4);
  }
  function drawArmory(): void {
    const p = actions.career.view,
      root = $('armory');
    if (!permitsSlot(p.role, view.family, view.slot))
      view.family = required(rack(p.kit)[view.slot - 1], 'weapon family');
    const f = view.family;
    const ids = required(variantIds[f], 'variant family'),
      slot = view.slot;
    root.innerHTML =
      title(
        'Арсенал',
        roleInfo(p.role).name + ' · ' + rangedForRole(p.role).length + ' разрешённых основных семейства.',
        '<button id="armLoot">Контейнеры →</button>',
      ) +
      '<div class="meta-toolbar"><div class="slot-choices">' +
      ['Основное', 'Пистолет', 'Ближний бой', 'Запас 1', 'Запас 2']
        .map(
          (n, i) =>
            '<button data-slot="' +
            (i + 1) +
            '" class="' +
            (slot === i + 1 ? 'on' : '') +
            '">' +
            n +
            '</button>',
        )
        .join('') +
      '</div><select id="weaponFamily" aria-label="Семейство оружия">' +
      familyNames
        .map((n, i) =>
          (slot === 2 && i === 4) ||
          (slot === 3 && i === 9) ||
          (![2, 3].includes(slot) && ![4, 9].includes(i))
            ? '<option value="' +
              i +
              '" ' +
              (f === i ? 'selected' : '') +
              (permitsSlot(p.role, i, slot) ? '' : ' disabled') +
              '>' +
              n +
              (permitsSlot(p.role, i, slot) ? '' : ' · другой класс') +
              '</option>'
            : '',
        )
        .join('') +
      '</select></div>' +
      '<div class="meta-grid weapon-grid ' +
      (ids.length === 6 ? 'six' : '') +
      '">' +
      ids
        .map((id, i) => {
          const g = required(byId.get(id), 'arsenal weapon'),
            owned = p.meta.owned.includes(id),
            active = rack(p.kit)[slot - 1] === f && p.kit.models[f] === id,
            cost = craftCost(id);
          const label =
            f === 9 ? (i ? 'Ближний бой' : 'Стартовое') : required(variantLabels[i], 'variant label');
          return (
            '<article class="meta-card weapon-card" style="--accent:' +
            (accents[i] ?? '') +
            '"><div class="card-top"><span>' +
            label +
            '</span><small>' +
            (active ? 'ЭКИПИРОВАНО' : owned ? 'В КОЛЛЕКЦИИ' : 'ЗАКРЫТО') +
            '</small></div>' +
            image(id, f) +
            '<h3>' +
            name(id) +
            '</h3><div class="weapon-data"><span>Урон <b>' +
            fmt(Math.abs(g.Damage)) +
            '</b></span><span>В сек. <b>' +
            fmt(1 / g.FireRate) +
            '</b></span></div><div class="card-foot">' +
            (owned
              ? '<button data-equip="' +
                id +
                '" ' +
                (active ? 'disabled' : '') +
                ' class="meta-primary">' +
                (active ? 'Выбрано' : 'Экипировать') +
                '</button>'
              : cost !== null
                ? '<button data-craft="' +
                  id +
                  '" ' +
                  (p.meta.components < cost ? 'disabled' : '') +
                  '>Создать · Т ' +
                  cost +
                  '</button><button data-focus="' +
                  f +
                  '" title="Выбрать контейнер">→</button>'
                : '<button data-focus="' + f + '">Где получить →</button>') +
            '</div></article>'
          );
        })
        .join('') +
      '</div>';
    bind(root, '[data-slot]', (el) => {
      view.slot = Number(el.dataset.slot);
      view.family = required(rack(p.kit)[view.slot - 1], 'weapon family');
      drawArmory();
    });
    const familySelect = select('weaponFamily');
    familySelect.onchange = () => {
      view.family = Number(familySelect.value);
      drawArmory();
    };
    $('armLoot').onclick = () => actions.switchTab(5);
    bind(root, '[data-equip]', (el) => {
      if (actions.career.equipWeapon(Number(el.dataset.equip), slot)) changed('Оружие экипировано');
    });
    bind(root, '[data-craft]', (el) => {
      if (actions.career.craftVariant(Number(el.dataset.craft))) changed('Новое оружие в коллекции');
    });
    bind(root, '[data-focus]', (el) => {
      actions.career.setFocus(Number(el.dataset.focus));
      actions.switchTab(5);
    });
  }
  function drawLoot() {
    const p = actions.career.view,
      m = p.meta,
      root = $('loot'),
      f = m.focus,
      n = crateCount(p),
      progress = m.seconds % CRATE_SECONDS;
    const familyVariants = required(variantIds[f], 'variant family');
    const fire = familyVariants[3];
    const hasFire = fire !== undefined && m.owned.includes(fire);
    const pity = m.pity[f] ?? 0;
    root.innerHTML =
      title(
        'Контейнеры',
        'Только за активное участие в боях. Без покупок случайных наград.',
        '<button id="lootOdds">Шансы и правила</button>',
      ) +
      '<div class="loot-layout"><section class="crate-panel"><div class="crate-count"><b>' +
      n +
      '</b> доступно</div><div class="crate-visual"><div class="crate-box"><span>07</span><i></i><i></i><i></i></div></div><div class="crate-details"><h3>' +
      (familyNames[f] ?? '') +
      '</h3><p>' +
      (f === 9
        ? 'Новый клинок до заполнения набора'
        : 'Огненный гарантирован: ' + (hasFire ? 'уже получен' : 12 - pity + ' открытий максимум')) +
      '</p>' +
      meter(progress, CRATE_SECONDS) +
      '<small>' +
      fmt(progress / 60) +
      ' / 18 активных мин. до следующего</small></div><button id="openCrate" class="meta-primary" ' +
      (n ? '' : 'disabled') +
      '>' +
      (n ? 'Открыть контейнер' : 'Нужны активные бои') +
      '</button></section><section class="pool-panel"><h3>Выбери направление добычи</h3><div class="pool-grid">' +
      pools
        .map((i) => {
          const ids = required(variantIds[i], 'variant family');
          const first = required(ids[0], 'starter variant');
          return (
            '<button data-pool="' +
            i +
            '" class="' +
            (i === f ? 'on' : '') +
            '">' +
            image(first, i) +
            '<b>' +
            (familyNames[i] ?? '') +
            '</b><small>' +
            ids.filter((id) => m.owned.includes(id)).length +
            ' / ' +
            ids.length +
            '</small></button>'
          );
        })
        .join('') +
      '</div></section></div>';
    bind(root, '[data-pool]', (el) => {
      actions.career.setFocus(Number(el.dataset.pool));
      changed();
    });
    $('lootOdds').onclick = () =>
      actions.pop(
        'lootOdds',
        'Правила контейнеров',
        '<p>18 активных минут в завершённых боях — один контейнер. Дуэль, тренировка, выход и неактивный бой не дают наград.</p><p>Химическое 48%, энергетическое 48%, огненное 4%. Повтор обычного перенаправляется на отсутствующий обычный вариант. Если огненное ещё не получено, 12-е открытие гарантировано. Счётчик отдельный для каждого семейства.</p><p>Ближний бой: равный шанс среди ещё не полученных предметов; после заполнения — равный шанс среди всех пяти.</p><p>Дубликаты: 40 Т, огненный 100 Т. Создание обычного 160 Т, ближнего 200 Т. Огненный не создаётся.</p>',
      );
    $('openCrate').onclick = () => {
      const drop = actions.career.openCrate();
      if (!drop) return;
      changed();
      const f = variantIds.findIndex((row) => row.includes(drop.id));
      const accent = accents[required(variantIds[f], 'variant family').indexOf(drop.id)] ?? '';
      actions.pop(
        'drop',
        'Контейнер открыт',
        '<div class="drop-card" style="--accent:' +
          accent +
          '">' +
          image(drop.id, f) +
          '<h2>' +
          name(drop.id) +
          '</h2><p>' +
          (drop.duplicate ? 'Дубликат · +' + drop.components + ' Т' : 'Новый предмет добавлен в коллекцию') +
          '</p></div>',
      );
      actions.panel.append(button('dropDone', 'Продолжить', actions.close, 'primary'));
    };
  }
  function drawCollection() {
    const p = actions.career.view,
      root = $('collection'),
      m = p.meta;
    const pages = Math.ceil(allVariants.length / 6);
    view.collection = Math.min(view.collection, pages - 1);
    root.innerHTML =
      title(
        'Коллекция',
        m.owned.length + ' / ' + allVariants.length + ' оружия · мастерство растёт при использовании',
        pageNav(view.collection, pages),
      ) +
      '<div class="meta-grid collection-grid">' +
      allVariants
        .slice(view.collection * 6, view.collection * 6 + 6)
        .map((id) => {
          const f = variantIds.findIndex((row) => row.includes(id)),
            i = required(variantIds[f], 'variant family').indexOf(id),
            have = m.owned.includes(id),
            r = masteryRank(m.mastery[id] ?? 0);
          return (
            '<article class="meta-card collection-card" style="--accent:' +
            (accents[i] ?? '') +
            '"><div class="card-top"><span>' +
            (familyNames[f] ?? '') +
            '</span><small>' +
            (have ? 'ОТКРЫТО' : 'ЗАКРЫТО') +
            '</small></div>' +
            image(id, f) +
            '<h3>' +
            name(id) +
            '</h3>' +
            (have
              ? '<small>Мастерство ' +
                r.level +
                ' · ' +
                r.current +
                '/' +
                r.need +
                '</small>' +
                meter(r.current, r.need)
              : '<small>Добыча или изготовление</small>') +
            '</article>'
          );
        })
        .join('') +
      '</div>';
    bind(root, '[data-page]', (el) => {
      view.collection += Number(el.dataset.page);
      drawCollection();
    });
  }
  function drawSeason() {
    const p = actions.career.view,
      root = $('season'),
      s = p.meta.season,
      tier = seasonTier(p),
      pages = 10;
    const remaining = Math.max(
      0,
      Math.ceil((SEASON_START + (s.id + 1) * SEASON_DAYS * 86400000 - actions.career.now()) / 86400000),
    );
    root.innerHTML =
      title(
        'Боевой пропуск',
        'Небесный рубеж · ' + remaining + ' дн. до окончания',
        pageNav(view.season, pages),
      ) +
      '<div class="season-summary"><div><small>УРОВЕНЬ СЕЗОНА</small><strong>' +
      tier +
      ' <small>/ 50</small></strong></div><div>' +
      meter(tier === 50 ? TIER_XP : s.xp % TIER_XP, TIER_XP) +
      '<small>' +
      (tier === 50 ? 'Максимум' : (s.xp % TIER_XP) + ' / ' + TIER_XP + ' XP') +
      '</small></div><div><b>Премиум</b><small>Косметическая линия · после подключения платежей</small></div></div><div class="season-track">' +
      Array.from({ length: 5 }, (_, i) => view.season * 5 + i + 1)
        .map((t) => {
          const r = required(tierReward(t), 'tier reward'),
            got = s.claimed.includes(t),
            ready = t <= tier && !got;
          return (
            '<article class="meta-card tier-card ' +
            (ready ? 'ready' : '') +
            '"><div class="card-top">Уровень ' +
            t +
            '</div><div class="tier-symbol">' +
            (r.kind === 'credits' ? 'К' : r.kind === 'components' ? 'Т' : '◆') +
            '</div><h3>' +
            r.amount +
            '</h3><small>Бесплатно</small><button data-tier="' +
            t +
            '" ' +
            (ready ? '' : 'disabled') +
            ' class="' +
            (ready ? 'meta-primary' : '') +
            '">' +
            (got ? 'Получено' : ready ? 'Забрать' : 'Закрыто') +
            '</button><div class="tier-premium">Премиум · косметика</div></article>'
          );
        })
        .join('') +
      '</div>';
    bind(root, '[data-page]', (el) => {
      view.season += Number(el.dataset.page);
      drawSeason();
    });
    bind(root, '[data-tier]', (el) => {
      if (actions.career.claimSeasonTier(Number(el.dataset.tier))) changed('Награда сезона получена');
    });
  }
  function drawJobs() {
    const p = actions.career.view,
      root = $('jobs'),
      type = view.job,
      defs = type === 'daily' ? daily : weekly,
      b = p.meta[type];
    root.innerHTML =
      title(
        'Контракты',
        'Награды за игру · ежедневное и еженедельное обновление',
        '<button id="serviceRecord">Личное дело</button>',
      ) +
      '<div class="meta-toolbar"><div class="slot-choices"><button data-job="daily" class="' +
      (type === 'daily' ? 'on' : '') +
      '">Ежедневные</button><button data-job="weekly" class="' +
      (type === 'weekly' ? 'on' : '') +
      '">Еженедельные</button></div><small>Сброс по UTC</small></div>' +
      '<div class="contract-list">' +
      defs
        .map((d, i) => {
          const progress = b.progress[i] ?? 0;
          const claimed = b.claimed[i] ?? false;
          return (
            '<article class="meta-card contract-card"><div class="contract-icon">' +
            icon(required(['flag', 'aim', 'medal'][i], 'contract icon')) +
            '</div><div><h3>' +
            d[0] +
            '</h3><p>' +
            d[1] +
            '</p>' +
            meter(progress, d[3]) +
            '<small>' +
            fmt(progress) +
            ' / ' +
            fmt(d[3]) +
            '</small></div><div class="contract-reward"><b>К ' +
            d[4] +
            '</b><small>+' +
            d[5] +
            ' XP сезона</small><button class="meta-primary" data-contract="' +
            i +
            '" ' +
            (claimed || progress < d[3] ? 'disabled' : '') +
            '>' +
            (claimed ? 'Получено' : 'Забрать') +
            '</button></div></article>'
          );
        })
        .join('') +
      '</div>';
    bind(root, '[data-job]', (el) => {
      const job = el.dataset.job;
      if (job === 'daily' || job === 'weekly') {
        view.job = job;
        drawJobs();
      }
    });
    bind(root, '[data-contract]', (el) => {
      if (actions.career.claimBoardContract(type, Number(el.dataset.contract))) changed('Контракт выполнен');
    });
    $('serviceRecord').onclick = () => {
      const details: readonly (readonly [string, string | number])[] = [
        ['Бои', p.stats.matches],
        ['Победы', p.stats.wins],
        ['Устранения', p.stats.kills],
        ['Урон', fmt(p.stats.damage)],
      ];
      actions.pop(
        'record',
        'Личное дело',
        '<div class="details">' +
          details.map(([n, v]) => '<div><small>' + n + '</small><b>' + v + '</b></div>').join('') +
          '</div><h3>Последние бои</h3>',
      );
      for (const [i, r] of p.history.entries())
        actions.panel.append(
          button(
            'history' + i,
            r.score.join(' : ') + '\u3000·\u3000+' + r.xp + ' XP\u3000·\u3000К ' + r.credits,
            () => actions.showReport(r),
          ),
        );
    };
  }
  function drawStore() {
    const p = actions.career.view,
      root = $('store'),
      cat = view.shop;
    const items = catalog
      .map((x, id) => ({ x, id }))
      .filter(({ x }) => (cat === 0 ? x[1] === 2 : cat === 1 ? x[1] === 0 : x[1] === 1));
    root.innerHTML =
      title(
        'Магазин',
        'Прямые покупки за заработанные кредиты. Никаких платных случайных наград.',
        '<button id="premiumInfo">Премиум / кристаллы</button>',
      ) +
      '<div class="meta-toolbar"><div class="slot-choices">' +
      ['Окраски', 'Импланты', 'Модули']
        .map(
          (n, i) =>
            '<button data-shop="' + i + '" class="' + (cat === i ? 'on' : '') + '">' + n + '</button>',
        )
        .join('') +
      '</div><button id="shopGear">Броня и снаряжение →</button></div>' +
      '<div class="meta-grid shop-grid ' +
      (items.length > 4 ? 'six' : '') +
      '">' +
      items
        .map(({ x, id }) => {
          const owned = p.owned.includes(id),
            active = p.equipped.includes(id),
            crystal = crystalPrice(id);
          return (
            '<article class="meta-card shop-card"><div class="card-top"><span>' +
            (cat === 0 ? 'КОСМЕТИКА' : 'СНАРЯЖЕНИЕ') +
            '</span><small>' +
            (owned ? 'В КОЛЛЕКЦИИ' : '') +
            '</small></div><div class="shop-symbol" ' +
            (x[5]
              ? 'style="--swatch:#' + x[5][0].toString(16).padStart(6, '0') + ';--accent:' + x[5][2] + '"'
              : '') +
            '>' +
            icon(x[4]) +
            '</div><h3>' +
            x[0] +
            '</h3><p>' +
            x[3] +
            '</p><button class="meta-primary" data-buy="' +
            id +
            '" ' +
            (!owned && (crystal ? p.meta.crystals < crystal : p.credits < x[2]) ? 'disabled' : '') +
            '>' +
            (active ? 'Снять' : owned ? 'Надеть' : crystal ? '◆ ' + crystal : 'К ' + x[2]) +
            '</button>' +
            (cat === 0 ? '<button class="try-dye" data-dye="' + id + '">Примерить</button>' : '') +
            '</article>'
          );
        })
        .join('') +
      '</div>';
    bind(root, '[data-dye]', (el) => actions.previewDye(Number(el.dataset.dye)));
    bind(root, '[data-shop]', (el) => {
      view.shop = Number(el.dataset.shop);
      drawStore();
    });
    bind(root, '[data-buy]', (el) => {
      const id = Number(el.dataset.buy);
      if (actions.career.shopItem(id)) changed();
    });
    $('shopGear').onclick = () => $('locker').click();
    $('premiumInfo').onclick = () =>
      actions.pop(
        'premium',
        'Премиум и кристаллы',
        '<p>Кристаллы можно получить из бесплатного боевого пропуска. Платные пакеты, премиум-пропуск и реклама появятся после подключения проверяемого платёжного SDK. В текущей сборке деньги не списываются и преимущества за реальные деньги не продаются.</p>',
      );
  }
  return {
    armory,
    draw(tab: number): void {
      [null, null, drawStore, drawJobs, drawArmory, drawLoot, drawSeason, drawCollection][tab]?.();
    },
  };
}
