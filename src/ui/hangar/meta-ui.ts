import { permitsSlot, rangedForRole } from '../../features/arsenal/access';
import { roleInfo } from '../../features/roster/classes';
import { must as $, meter, select, button } from '../components/dom';
import { preview } from '../components/previews';
import { byId, itemIndex, familyNames, rack } from '../../features/arsenal/arsenal';
import { variantIds, variantLabels } from '../../features/arsenal/variants';
import { crystalPrice, paints } from '../../features/career/career';
import { awards } from '../../features/career/decorations';
import { allVariants, craftCost, masteryRank } from '../../features/career/meta';
import { icon } from '../components/icons';
import { required } from '../../features/battle/match/model';
import type { TrainingActions } from '../components/ui.types';
import { bindCommerceActions, renderCommerceSection } from './commerce-ui';
import { getLocale, t, type Locale, type MessageKey } from '../../i18n';
import { catalogItemName, weaponFamilyName } from '../../i18n/game-terms';

export interface MetaActions extends TrainingActions {
  readonly previewDye: (id: number) => void;
}

type CollectionSection = 'armory' | 'catalog' | 'awards';

export interface MetaViews {
  armory(slot?: number): void;
  collection(section?: CollectionSection): void;
  awards(): void;
  draw(tab: number): void;
}

interface MetaViewState {
  family: number;
  slot: number;
  collection: number;
  section: CollectionSection;
  classAwards: boolean;
}

const fmt = (n: number, locale: Locale = getLocale()): string =>
  Number(n).toLocaleString(locale === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: 1 });
const fmtInteger = (n: number, locale: Locale = getLocale()): string =>
  Number(n).toLocaleString(locale === 'en' ? 'en-US' : 'ru');
const name = (id: number): string =>
  catalogItemName(required(itemIndex.get(id), 'catalog item'), getLocale());
const accents: readonly string[] = ['#9ab4c9', '#64ebac', '#a99aff', '#ff955a', '#64ebac', '#64ebac'];
const collectionTabs: readonly (readonly [CollectionSection, MessageKey])[] = [
  ['armory', 'meta.tab.armory'],
  ['catalog', 'meta.tab.catalog'],
  ['awards', 'meta.tab.awards'],
];
const SLOT_KEYS: readonly MessageKey[] = [
  'meta.slot.primary',
  'meta.slot.pistol',
  'meta.slot.melee',
  'meta.slot.reserve1',
  'meta.slot.reserve2',
];
const PAINT_NAME_KEYS: Partial<Record<number, MessageKey>> = {
  10: 'commerce.paint.polarNight',
  11: 'commerce.paint.magma',
  12: 'commerce.paint.quartz',
  13: 'commerce.paint.brass',
};
const PAINT_EFFECT_KEYS: Partial<Record<number, MessageKey>> = {
  10: 'meta.paint.polarNight.effect',
  11: 'meta.paint.magma.effect',
  12: 'meta.paint.quartz.effect',
  13: 'meta.paint.brass.effect',
};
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
    section: 'catalog',
    classAwards: false,
  };
  function changed(msg?: string): void {
    actions.refresh();
    if (msg) actions.toast(msg);
  }
  function armory(slot = 1): void {
    const p = actions.career.view;
    view.slot = slot;
    view.family = required(rack(p.kit)[slot - 1], 'weapon family');
    view.section = 'armory';
    actions.switchTab(3);
  }
  function collection(section: CollectionSection = 'catalog'): void {
    view.section = section;
    actions.switchTab(3);
  }
  function tabsBar(): string {
    return (
      '<div class="meta-toolbar collection-tabs" id="collectionTabs" role="group" aria-label="' +
      t('meta.tabs.aria') +
      '"><div class="slot-choices">' +
      collectionTabs
        .map(
          ([id, label]) =>
            '<button data-collection-tab="' +
            id +
            '" class="' +
            (view.section === id ? 'on' : '') +
            '" aria-pressed="' +
            (view.section === id) +
            '">' +
            t(label) +
            '</button>',
        )
        .join('') +
      '</div></div>'
    );
  }
  function drawCollectionPage(): void {
    const root = $('collection');
    if (view.section === 'armory') {
      root.innerHTML = tabsBar() + drawArmory();
      bindArmory(root);
    } else if (view.section === 'awards') {
      root.innerHTML = tabsBar() + drawAwards();
      bindAwards(root);
    } else {
      root.innerHTML = tabsBar() + drawCatalog();
      bindCatalog(root);
    }
    bind(root, '[data-collection-tab]', (el) => {
      const next = el.dataset.collectionTab;
      if (next === 'armory' || next === 'catalog' || next === 'awards') {
        view.section = next;
        drawCollectionPage();
      }
    });
  }
  function drawArmory(): string {
    const p = actions.career.view;
    const locale = getLocale();
    if (!permitsSlot(p.role, view.family, view.slot))
      view.family = required(rack(p.kit)[view.slot - 1], 'weapon family');
    const f = view.family;
    const ids = required(variantIds[f], 'variant family'),
      slot = view.slot;
    return (
      '<section class="collection-view" id="armory">' +
      title(
        t('meta.tab.armory'),
        t('meta.armory.subtitle', {
          role: roleInfo(p.role).name,
          count: rangedForRole(p.role).length,
        }),
      ) +
      '<div class="meta-toolbar"><div class="slot-choices">' +
      SLOT_KEYS.map(
        (n, i) =>
          '<button data-slot="' +
          (i + 1) +
          '" class="' +
          (slot === i + 1 ? 'on' : '') +
          '">' +
          t(n) +
          '</button>',
      ).join('') +
      '</div><select id="weaponFamily" aria-label="' +
      t('meta.armory.familyAria') +
      '">' +
      familyNames
        .map((_, i) =>
          (slot === 2 && i === 4) ||
          (slot === 3 && i === 9) ||
          (![2, 3].includes(slot) && ![4, 9].includes(i))
            ? '<option value="' +
              i +
              '" ' +
              (f === i ? 'selected' : '') +
              (permitsSlot(p.role, i, slot) ? '' : ' disabled') +
              '>' +
              weaponFamilyName(i) +
              (permitsSlot(p.role, i, slot) ? '' : t('meta.armory.otherClass')) +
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
            f === 9
              ? i
                ? t('meta.slot.melee')
                : t('meta.weapon.starting')
              : required(variantLabels[i], 'variant label');
          return (
            '<article class="meta-card weapon-card" style="--accent:' +
            (accents[i] ?? '') +
            '"><div class="card-top"><span>' +
            label +
            '</span><small>' +
            (active
              ? t('meta.status.equipped')
              : owned
                ? t('meta.status.inCollection')
                : t('meta.status.locked')) +
            '</small></div>' +
            image(id, f) +
            '<h3>' +
            name(id) +
            '</h3><div class="weapon-data"><span>' +
            t('meta.weapon.damage') +
            ' <b>' +
            fmt(Math.abs(g.Damage), locale) +
            '</b></span><span>' +
            t('meta.weapon.rate') +
            ' <b>' +
            fmt(1 / g.FireRate, locale) +
            '</b></span></div><div class="card-foot">' +
            (owned
              ? '<button data-equip="' +
                id +
                '" ' +
                (active ? 'disabled' : '') +
                ' class="meta-primary">' +
                (active ? t('meta.equip.selected') : t('meta.equip.action')) +
                '</button>'
              : cost !== null
                ? '<button data-craft="' +
                  id +
                  '" ' +
                  (p.credits < cost ? 'disabled' : '') +
                  '>' +
                  t('meta.craft.action', { cost }) +
                  '</button>'
                : '<button disabled>' + t('meta.weapon.startingVariant') + '</button>') +
            '</div></article>'
          );
        })
        .join('') +
      '</div></section>'
    );
  }
  function bindArmory(root: HTMLElement): void {
    const p = actions.career.view;
    bind(root, '[data-slot]', (el) => {
      view.slot = Number(el.dataset.slot);
      view.family = required(rack(p.kit)[view.slot - 1], 'weapon family');
      drawCollectionPage();
    });
    const familySelect = select('weaponFamily');
    familySelect.onchange = () => {
      view.family = Number(familySelect.value);
      drawCollectionPage();
    };
    bind(root, '[data-equip]', (el) => {
      if (actions.career.equipWeapon(Number(el.dataset.equip), view.slot)) {
        changed(t('meta.toast.equipped'));
      }
    });
    bind(root, '[data-craft]', (el) => {
      if (actions.career.craftVariant(Number(el.dataset.craft))) {
        changed(t('meta.toast.crafted'));
      }
    });
  }
  function drawCatalog(): string {
    const p = actions.career.view,
      m = p.meta;
    const pages = Math.ceil(allVariants.length / 6);
    view.collection = Math.min(view.collection, pages - 1);
    return (
      '<section class="collection-view" id="collectionCatalog">' +
      title(
        t('meta.tab.catalog'),
        t('meta.catalog.subtitle', { owned: m.owned.length, total: allVariants.length }),
        pageNav(view.collection, pages),
      ) +
      '<div class="meta-grid collection-grid">' +
      allVariants
        .slice(view.collection * 6, view.collection * 6 + 6)
        .map((id) => {
          const f = variantIds.findIndex((row) => row.includes(id)),
            i = required(variantIds[f], 'variant family').indexOf(id),
            have = m.owned.includes(id),
            r = masteryRank(m.mastery[id] ?? 0),
            cost = craftCost(id);
          return (
            '<article class="meta-card collection-card" style="--accent:' +
            (accents[i] ?? '') +
            '"><div class="card-top"><span>' +
            weaponFamilyName(f) +
            '</span><small>' +
            (have ? t('meta.status.unlocked') : t('meta.status.locked')) +
            '</small></div>' +
            image(id, f) +
            '<h3>' +
            name(id) +
            '</h3>' +
            (have
              ? '<small>' +
                t('meta.mastery.progress', {
                  level: r.level,
                  current: r.current,
                  need: r.need,
                }) +
                '</small>' +
                meter(r.current, r.need)
              : '<small>' +
                (cost !== null ? t('meta.price.credits', { cost }) : t('meta.weapon.startingVariant')) +
                '</small>') +
            '</article>'
          );
        })
        .join('') +
      '</div></section>'
    );
  }
  function bindCatalog(root: HTMLElement): void {
    bind(root, '[data-page]', (el) => {
      view.collection += Number(el.dataset.page);
      drawCollectionPage();
    });
  }
  function drawAwards(): string {
    const p = actions.career.view;
    const locale = getLocale();
    const list = awards(p);
    const earned = list.filter((row) => row.earned).length;
    const rows = list.filter((row) => 'classId' in row === view.classAwards);
    return (
      '<section class="collection-view" id="awards">' +
      title(
        t('meta.tab.awards'),
        t('meta.awards.subtitle', { earned, total: list.length }),
        '<div id="awardTabs" class="slot-choices" role="group" aria-label="' +
          t('meta.awards.tabsAria') +
          '"></div>',
      ) +
      '<div id="badges">' +
      rows
        .map(
          (row) =>
            '<section class="' +
            (row.earned ? 'earned' : '') +
            '">' +
            icon(row.icon) +
            '<div><b>' +
            row.title +
            '</b><small>' +
            row.text +
            '</small>' +
            meter(Math.min(row.value, row.goal), row.goal) +
            '</div><em>' +
            (row.earned
              ? t('meta.awards.earned')
              : fmtInteger(row.value, locale) +
                ' / ' +
                fmtInteger(row.goal, locale) +
                ('unit' in row ? row.unit : '')) +
            '</em></section>',
        )
        .join('') +
      '</div></section>'
    );
  }
  function bindAwards(root: HTMLElement): void {
    void root;
    const tabs = $('awardTabs');
    const awardTabs: readonly (readonly [string, boolean])[] = [
      [t('meta.awards.tabCombat'), false],
      [t('meta.awards.tabClasses'), true],
    ];
    for (const [i, [label, classList]] of awardTabs.entries()) {
      const tab = button('aw' + i, label, () => {
        view.classAwards = classList;
        drawCollectionPage();
      });
      tab.setAttribute('aria-pressed', String(view.classAwards === classList));
      tabs.append(tab);
    }
  }
  function drawStore(): void {
    const p = actions.career.view,
      root = $('store');
    const commerce = actions.commerce;
    const commerceMarkup = commerce ? renderCommerceSection(commerce.view()) : '';
    const showCommerce = commerceMarkup.length > 0;
    root.classList.toggle('has-commerce', showCommerce);
    const storefront =
      title(t('commerce.shop'), t('meta.store.subtitle')) +
      '<div class="meta-grid shop-grid">' +
      paints
        .map((item) => {
          const owned = p.owned.includes(item.id),
            active = p.equipped.includes(item.id),
            crystal = crystalPrice(item.id);
          const nameKey = PAINT_NAME_KEYS[item.id];
          const effectKey = PAINT_EFFECT_KEYS[item.id];
          const paintName = nameKey ? t(nameKey) : item.name;
          const paintEffect = effectKey ? t(effectKey) : item.effect;
          return (
            '<article class="meta-card shop-card"><div class="card-top"><span>' +
            t('commerce.card.cosmetics') +
            '</span><small>' +
            (owned ? t('commerce.card.owned') : '') +
            '</small></div><div class="shop-symbol" style="--swatch:#' +
            item.palette[0].toString(16).padStart(6, '0') +
            ';--accent:' +
            item.palette[2] +
            '">' +
            icon(item.icon) +
            '</div><h3>' +
            paintName +
            '</h3><p>' +
            paintEffect +
            '</p><button class="meta-primary" data-buy="' +
            item.id +
            '" ' +
            (!owned && (crystal ? p.meta.crystals < crystal : p.credits < item.price) ? 'disabled' : '') +
            '>' +
            (active
              ? t('meta.store.unequip')
              : owned
                ? t('meta.store.equip')
                : crystal
                  ? '◆ ' + String(crystal)
                  : t('meta.store.creditPrice', { price: item.price })) +
            '</button>' +
            '<button class="try-dye" data-dye="' +
            item.id +
            '">' +
            t('meta.store.tryOn') +
            '</button>' +
            '</article>'
          );
        })
        .join('') +
      '</div><small>' +
      t('meta.store.footnote') +
      '</small>';
    root.innerHTML = showCommerce
      ? '<div class="store-scroll">' + storefront + commerceMarkup + '</div>'
      : storefront;
    bind(root, '[data-dye]', (el) => actions.previewDye(Number(el.dataset.dye)));
    bind(root, '[data-buy]', (el) => {
      const id = Number(el.dataset.buy);
      if (actions.career.shopItem(id)) changed();
    });
    if (showCommerce && commerce) bindCommerceActions(root, commerce);
  }
  return {
    armory,
    collection,
    awards: () => collection('awards'),
    draw(tab: number): void {
      if (tab === 2) drawStore();
      else if (tab === 3) drawCollectionPage();
    },
  };
}
