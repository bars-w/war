import { afterEach, describe, expect, it, vi } from 'vitest';
import { metaViews, type MetaActions } from './meta-ui';
import { CareerStore } from '../../features/career/career.store';
import type { CareerStorage } from '../../features/career/career.store';
import { familyNames, itemIndex } from '../../features/arsenal/arsenal';
import { variantLabels } from '../../features/arsenal/variants';
import { roleInfo } from '../../features/roster/classes';
import { awards } from '../../features/career/decorations';
import { resetLocale, setLocale } from '../../i18n';

const CYRILLIC = /[\u0400-\u04FF]/;

class MemoryStorage implements CareerStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

class FakeHtmlElement {
  innerHTML = '';
  id = '';
  className = '';
  hidden = false;
  value = '';
  onclick: (() => void) | null = null;
  onchange: (() => void) | null = null;
  readonly classList = { toggle: vi.fn() };
  setAttribute(): void {}
  append(): void {}
  querySelectorAll(): never[] {
    return [];
  }
}
class FakeButtonElement extends FakeHtmlElement {}
class FakeSelectElement extends FakeHtmlElement {}

function installDom() {
  const roots = new Map<string, FakeHtmlElement>();
  const buttons: FakeButtonElement[] = [];
  const getRoot = (id: string): FakeHtmlElement => {
    for (let index = buttons.length - 1; index >= 0; index -= 1) {
      const existing = buttons[index];
      if (existing?.id === id) return existing;
    }
    const cached = roots.get(id);
    if (cached) return cached;
    const created = id === 'weaponFamily' ? new FakeSelectElement() : new FakeHtmlElement();
    roots.set(id, created);
    return created;
  };
  vi.stubGlobal('HTMLElement', FakeHtmlElement);
  vi.stubGlobal('HTMLButtonElement', FakeButtonElement);
  vi.stubGlobal('HTMLSelectElement', FakeSelectElement);
  vi.stubGlobal('document', {
    baseURI: 'http://localhost/',
    getElementById(id: string): FakeHtmlElement {
      return getRoot(id);
    },
    createElement(): FakeButtonElement {
      const button = new FakeButtonElement();
      buttons.push(button);
      return button;
    },
  });
  return { roots, buttons, getRoot };
}

function harness() {
  const dom = installDom();
  const storage = new MemoryStorage();
  const career = new CareerStore(storage, { now: () => 1_800_000_000_000, random: () => 0.5 });
  const toast = vi.fn();
  const actions = {
    career,
    panel: new FakeHtmlElement(),
    pop: vi.fn(),
    syncStorage: vi.fn(),
    refresh: vi.fn(),
    close: vi.fn(),
    switchTab: vi.fn(),
    toast,
    previewDye: vi.fn(),
    play: vi.fn(),
  } as unknown as MetaActions;
  return { view: metaViews(actions), career, dom, toast };
}

function domainValues(): string[] {
  return [
    ...familyNames,
    ...variantLabels,
    ...[...itemIndex.values()].map((item) => item.NAME_RU),
    roleInfo(0).name,
    roleInfo(1).name,
    roleInfo(2).name,
    roleInfo(3).name,
    roleInfo(4).name,
  ].filter((value) => value.length > 0);
}

function stripDomain(html: string, names: readonly string[]): string {
  let result = html;
  for (const name of names) result = result.split(name).join('');
  return result;
}

afterEach(() => {
  resetLocale();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('meta screens localization', () => {
  it('keeps Russian store markup, paint labels and data hooks by default', () => {
    const h = harness();
    h.view.draw(2);
    const html = h.dom.getRoot('store').innerHTML;
    for (const label of [
      'Магазин',
      'Косметика за заработанные кредиты или премиальную валюту. Не влияет на бой.',
      'КОСМЕТИКА',
      'Полярная ночь',
      'Кобальтовые пластины, бирюзовая подсветка',
      'Магма',
      'Графитовая отделка с оранжевой подсветкой',
      'Кварц',
      'Белая керамика, фиолетовая подсветка',
      'Латунь',
      'Золотые пластины, тёмная ткань',
      'Примерить',
      'Окраска меняет цвета костюма и подсветки. Характеристики не меняются.',
    ]) {
      expect(html, label).toContain(label);
    }
    expect(html).toContain('data-buy="10"');
    expect(html).toContain('data-dye="13"');
    expect(html).toContain('class="meta-card shop-card"');
    expect(html).toContain('class="try-dye"');
    expect(html).toContain('data-buy="12"');
  });

  it('renders the English store with translated headings, actions, paint names/effects and no Cyrillic', () => {
    setLocale('en');
    const h = harness();
    h.view.draw(2);
    const html = h.dom.getRoot('store').innerHTML;
    expect(CYRILLIC.test(html)).toBe(false);
    for (const label of [
      'Shop',
      'Cosmetics for earned credits or premium currency. Does not affect combat.',
      'COSMETICS',
      'Polar Night',
      'Cobalt plates, turquoise glow',
      'Magma',
      'Graphite finish with orange glow',
      'Quartz',
      'White ceramic, violet glow',
      'Brass',
      'Gold plates, dark fabric',
      'Try on',
      'Paint changes costume and glow colors. Stats are unchanged.',
    ]) {
      expect(html, label).toContain(label);
    }
    expect(html).not.toContain('Магазин');
    expect(html).not.toContain('Полярная ночь');
    expect(html).toContain('data-buy="10"');
    expect(html).toContain('data-dye="13"');
    expect(html).toContain('class="meta-card shop-card"');
    expect(html).toContain('class="try-dye"');
  });

  it('renders the English collection (catalog) with tabs, statuses and price labels, preserving data hooks', () => {
    const ru = harness();
    ru.view.collection('catalog');
    ru.view.draw(3);
    const ruHtml = ru.dom.getRoot('collection').innerHTML;
    for (const label of ['Коллекция', 'Разделы коллекции', 'Арсенал', 'Награды', 'Мастерство', 'Цена · К ']) {
      expect(ruHtml, label).toContain(label);
    }
    expect(ruHtml).toContain('id="collectionCatalog"');
    expect(ruHtml).toContain('data-collection-tab="catalog"');

    setLocale('en');
    const en = harness();
    en.view.collection('catalog');
    en.view.draw(3);
    const raw = en.dom.getRoot('collection').innerHTML;
    const html = stripDomain(raw, domainValues());
    expect(CYRILLIC.test(html)).toBe(false);
    for (const label of [
      'Collection',
      'Collection sections',
      'Armory',
      'Awards',
      'Mastery',
      'Price · ',
      'cr<',
      'UNLOCKED',
      'LOCKED',
      'data-page="-1"',
      'data-collection-tab="catalog"',
    ]) {
      expect(html, label).toContain(label);
    }
    expect(html).not.toContain('Коллекция');
    expect(html).toContain('id="collectionCatalog"');
    expect(html).toContain('class="meta-card collection-card"');
  });

  it('renders the English armory (slots, family selector, statuses, stats and craft/equip buttons) without owned Cyrillic', () => {
    const ru = harness();
    ru.view.armory(1);
    ru.view.draw(3);
    const ruHtml = ru.dom.getRoot('collection').innerHTML;
    for (const label of [
      'Арсенал',
      'Семейство оружия',
      'Основное',
      'Пистолет',
      'Ближний бой',
      'Запас 1',
      'Запас 2',
      'Урон',
      'В сек.',
      'ЭКИПИРОВАНО',
      '· другой класс',
    ]) {
      expect(ruHtml, label).toContain(label);
    }
    expect(ruHtml).toContain('id="armory"');
    expect(ruHtml).toContain('data-slot="1"');
    expect(ruHtml).toContain('data-equip=');

    setLocale('en');
    const en = harness();
    en.view.armory(1);
    en.view.draw(3);
    const raw = en.dom.getRoot('collection').innerHTML;
    const html = stripDomain(raw, domainValues());
    expect(CYRILLIC.test(html)).toBe(false);
    for (const label of [
      'Armory',
      'Weapon family',
      'Primary',
      'Pistol',
      'Melee',
      'Reserve 1',
      'Reserve 2',
      'Damage',
      'Per sec',
      'EQUIPPED',
      'Craft · ',
      ' cr',
      'other class',
      'Equip',
      'Equipped',
    ]) {
      expect(html, label).toContain(label);
    }
    expect(html).not.toContain('Арсенал');
    expect(html).toContain('id="armory"');
    expect(html).toContain('data-slot="1"');
    expect(html).toContain('data-craft=');
  });

  it('renders English awards headings, tabs and status without owned Cyrillic and keeps ids', () => {
    const ru = harness();
    ru.view.awards();
    ru.view.draw(3);
    const ruHtml = ru.dom.getRoot('collection').innerHTML;
    expect(ruHtml).toContain('Награды');
    expect(ruHtml).toContain('Тип наград');
    expect(ruHtml).toContain('получено · боевые и классовые достижения');
    expect(ruHtml).toContain('id="awards"');
    expect(ruHtml).toContain('id="awardTabs"');
    expect(ru.dom.buttons.map((button) => button.innerHTML)).toEqual(['В бою', 'По классам']);

    setLocale('en');
    const en = harness();
    const rows = awards(en.career.view);
    const domain = rows.flatMap((row) => [row.title, row.text, 'unit' in row ? row.unit : '']);
    en.view.awards();
    en.view.draw(3);
    const raw = en.dom.getRoot('collection').innerHTML;
    const html = stripDomain(raw, domain);
    expect(CYRILLIC.test(html)).toBe(false);
    expect(html).toContain('Awards');
    expect(html).toContain('Award type');
    expect(html).toContain('earned · combat and class achievements');
    expect(html).not.toContain('Награды');
    expect(en.dom.buttons.map((button) => button.innerHTML)).toEqual(['In combat', 'By class']);
  });
});
