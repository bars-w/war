import { permitsSlot, rangedForRole } from '../../features/arsenal/access';
import { roleInfo } from '../../features/roster/classes';
import { must as $, meter, select } from '../components/dom';
import { preview } from '../components/previews';
import { byId, itemIndex, familyNames, rack } from '../../features/arsenal/arsenal';
import { variantIds, variantLabels } from '../../features/arsenal/variants';
import { crystalPrice, paints } from '../../features/career/career';
import { allVariants, craftCost, masteryRank } from '../../features/career/meta';
import { icon } from '../components/icons';
import { required } from '../../features/battle/match/model';
import type { TrainingActions } from '../components/ui.types';

export interface MetaActions extends TrainingActions {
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
  };
  function changed(msg?: string): void {
    actions.refresh();
    if (msg) actions.toast(msg);
  }
  function armory(slot = 1): void {
    const p = actions.career.view;
    view.slot = slot;
    view.family = required(rack(p.kit)[slot - 1], 'weapon family');
    actions.switchTab(3);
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
                (active ? 'Выбрано' : 'Выбрать') +
                '</button>'
              : cost !== null
                ? '<button data-craft="' +
                  id +
                  '" ' +
                  (p.meta.components < cost ? 'disabled' : '') +
                  '>Создать · Т ' +
                  cost +
                  '</button>'
                : '<button disabled>Не создаётся</button>') +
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
    bind(root, '[data-equip]', (el) => {
      if (actions.career.equipWeapon(Number(el.dataset.equip), slot)) changed('Оружие выбрано');
    });
    bind(root, '[data-craft]', (el) => {
      if (actions.career.craftVariant(Number(el.dataset.craft))) changed('Новое оружие в коллекции');
    });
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
              : '<small>' + (craftCost(id) !== null ? 'Изготовление' : 'Не создаётся') + '</small>') +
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
  function drawStore() {
    const p = actions.career.view,
      root = $('store');
    root.innerHTML =
      title('Магазин', 'Косметика за заработанные кредиты или премиальную валюту. Не влияет на бой.') +
      '<div class="meta-grid shop-grid">' +
      paints
        .map((item) => {
          const owned = p.owned.includes(item.id),
            active = p.equipped.includes(item.id),
            crystal = crystalPrice(item.id);
          return (
            '<article class="meta-card shop-card"><div class="card-top"><span>КОСМЕТИКА</span><small>' +
            (owned ? 'В КОЛЛЕКЦИИ' : '') +
            '</small></div><div class="shop-symbol" style="--swatch:#' +
            item.palette[0].toString(16).padStart(6, '0') +
            ';--accent:' +
            item.palette[2] +
            '">' +
            icon(item.icon) +
            '</div><h3>' +
            item.name +
            '</h3><p>' +
            item.effect +
            '</p><button class="meta-primary" data-buy="' +
            item.id +
            '" ' +
            (!owned && (crystal ? p.meta.crystals < crystal : p.credits < item.price) ? 'disabled' : '') +
            '>' +
            (active ? 'Снять' : owned ? 'Надеть' : crystal ? '◆ ' + crystal : 'К ' + item.price) +
            '</button>' +
            '<button class="try-dye" data-dye="' +
            item.id +
            '">Примерить</button>' +
            '</article>'
          );
        })
        .join('') +
      '</div><small>Окраска меняет цвета костюма и подсветки. Характеристики не меняются.</small>';
    bind(root, '[data-dye]', (el) => actions.previewDye(Number(el.dataset.dye)));
    bind(root, '[data-buy]', (el) => {
      const id = Number(el.dataset.buy);
      if (actions.career.shopItem(id)) changed();
    });
  }
  return {
    armory,
    draw(tab: number): void {
      [null, null, drawStore, drawArmory, drawCollection][tab]?.();
    },
  };
}
