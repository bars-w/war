import { permitsSlot } from '../../features/arsenal/access';
import { gearPrice } from '../../features/career/meta';
import { icon } from '../components/icons';
import { preview } from '../components/previews';
import { $, must, input, select } from '../components/dom';
import { spec } from '../../features/career/career';
import { fitsMod, fitsCharge, modifyGun, hardware, hardwareLabel } from '../../features/arsenal/equipment';
import {
  rack,
  items,
  group,
  modelName,
  model,
  familyNames,
  playable,
  byId,
  weaponSlot,
  technology,
} from '../../features/arsenal/arsenal';
import { required } from '../../features/battle/match/model';
import type { CatalogItem } from '../../features/catalog/catalog.types';
import type { ArsenalWeapon } from '../../features/arsenal/arsenal.types';
import type { Loadout } from '../../data/data';
import type { CareerSpec, CareerView } from '../../features/career/career.types';
import type { UiPop } from '../components/ui.types';

interface LibraryRow extends CatalogItem {
  readonly g: string;
  readonly gun: ArsenalWeapon | undefined;
  readonly key: string;
}

export interface LibraryOpenOptions {
  readonly socket?: string;
  /** Dialog to reopen after a successful equip (locker or gadget picker). */
  readonly source?: () => void;
  readonly weaponOnly?: boolean;
  readonly profile?: CareerView;
  /** Read-only gear comparison computed by the career store on a clone. */
  readonly previewGear?: (id: number) => CareerSpec | null;
}

/** A null family means hardware/gear was chosen; weapons carry their family and target slot. */
export type LibraryEquipHandler = (id: number, family: number | null, slot?: number) => void;

const lower = (s: string): string => s.toLocaleLowerCase('ru').replaceAll('ё', 'е');
const rows: LibraryRow[] = items.map((item) => ({
  ...item,
  g: group(item.ID),
  gun: byId.get(item.ID),
  key: lower([item.ID, item.NAME_RU, item.NAME_EN].join(' ')),
}));
const categories = ['Все предметы', ...new Set(rows.map((i) => i.g))];
const num = (n: number): string => n.toLocaleString('ru', { maximumFractionDigits: 3 });
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  txt: string | number,
  cls = '',
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = String(txt);
  return e;
};
const socketIcons: Readonly<Partial<Record<string, string>>> = {
  s120: 'helmet',
  s130: 'shield',
  s140: 'armor',
  s150: 'watch',
  s180: 'pack',
  s190: 'boot',
  s168: 'helmet',
  s169: 'paint',
  mod: 'gear',
};
const rarityColors: readonly string[] = ['#6d8790', '#a3bac7', '#65efad', '#60caff', '#be90ff', '#ffbd54'];
const slotOf = (row: LibraryRow): number => (row.gun === undefined ? -1 : weaponSlot(row.gun));
export function library(
  pop: UiPop,
  kit: Loadout,
  selected: number,
  onEquip: LibraryEquipHandler,
  selectedSlot = 1,
  { socket, weaponOnly = false, profile, previewGear }: LibraryOpenOptions = {},
): void {
  const linked = socket ? [...hardware.values()].find((g) => g.socket === socket) : undefined;
  const initialId = linked && socket !== undefined ? (kit.gear[socket] ?? linked.id) : null;
  const familySlot = selectedSlot === 2 ? 4 : selectedSlot === 3 ? 9 : null;
  pop(
    'arsenal',
    linked ? linked.label : weaponOnly ? 'Оружие · Слот ' + selectedSlot : 'Арсенал',
    `<section id="library">
 <div class="filters"><input id="findItem" type="search" autocomplete="off" placeholder="Поиск по названию или ID" aria-label="Найти предмет">
 <select id="group" aria-label="Категория"></select><select id="family" aria-label="Семейство оружия"></select>
 <select id="sort" aria-label="Сортировка"><option>По уровню</option><option>По редкости</option><option>По названию</option><option>По номеру</option></select></div>
 <div class="records"><section><div class="row"><small id="found"></small><small>НАЗВАНИЕ\u3000 /\u3000 УРОВЕНЬ</small></div><div id="results"></div></section><div id="itemDetail"></div></div>
 </section>`,
  );
  const search = input('findItem');
  const groupMenu = select('group');
  const family = select('family');
  const sort = select('sort');
  const list = must('results');
  const detail = must('itemDetail');
  categories.forEach((g) => groupMenu.add(new Option(g, g)));
  groupMenu.value = initialId ? group(initialId) : 'Оружие';
  family.add(new Option('Все виды оружия', ''));
  familyNames.forEach((f, i) => {
    if (!weaponOnly || (familySlot === null ? ![4, 9].includes(i) : familySlot === i))
      family.add(new Option(f, String(i)));
  });
  groupMenu.disabled = !!linked || !!weaponOnly;
  if (weaponOnly && familySlot !== null) family.value = String(familySlot);
  let active = required(initialId ?? kit.models[selected], 'selected weapon model');
  let shown: LibraryRow[] = [];
  let count = 0;
  function choose(row: LibraryRow): void {
    active = row.ID;
    list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
    $('entry' + active)?.setAttribute('aria-pressed', 'true');
    const slot = slotOf(row);
    const w = row.gun === undefined ? undefined : modifyGun(kit, slot, row.gun);
    const usable = playable(active);
    const g = hardware.get(active);
    const head = el('div', '', 'row');
    head.append(
      el('small', row.g + '    /    ' + row.ID),
      el('small', w ? 'РЕДКОСТЬ  ' + w.Rarity + ' / 5' : g ? 'СНАРЯЖЕНИЕ' : 'СПРАВОЧНИК'),
    );
    detail.replaceChildren(head, el('h3', row.NAME_RU || row.NAME_EN || 'Предмет ' + active));
    if (w && usable) {
      const currentFamily = required(
        rack(kit)[slot === 9 ? 2 : slot === 4 ? 1 : selectedSlot >= 4 ? selectedSlot - 1 : 0],
        'current weapon family',
      );
      const currentGun = modifyGun(kit, currentFamily, model(kit, currentFamily));
      const picture = el('img', '', 'previewGun');
      picture.src = preview(slot, w);
      picture.alt = familyNames[slot] ?? '';
      detail.append(picture);
      detail.append(
        el(
          'small',
          (familyNames[slot] ?? '') + '   •   ' + (technology[w.Technology] ?? '') + '   •   Ур. ' + w.Level,
        ),
      );
      const grid = el('div', '', 'metrics');
      const metrics: readonly (readonly [string, string | number])[] = [
        [w.Damage < 0 ? 'Щит' : 'Урон', num(Math.abs(w.Damage))],
        ['Интервал', num(w.FireRate) + ' с'],
        ['Магазин', w.ClipSize],
        ['Перезарядка', num(w.ReloadTime) + ' с'],
        ['Дальность', w.Range],
        ['Скорость', w.BulletSpeed],
        ['Вес', w.Weight],
        ['Плотность', w.Density],
      ];
      for (const [name, value] of metrics) {
        const metric = el('div', '');
        metric.append(el('small', name), el('strong', value));
        grid.append(metric);
      }
      detail.append(grid);
      if (usable && currentGun.TypeId !== w.TypeId) {
        const compare = el('div', '', 'compare');
        const compared = [
          ['Damage', w.Damage < 0 ? 'Щит' : 'Урон', false],
          ['Range', 'Дальность', false],
          ['ReloadTime', 'Перезарядка', true],
        ] as const;
        for (const [key, label, invert] of compared) {
          if (key === 'Damage' && w.Damage < 0 !== currentGun.Damage < 0) continue;
          const diff = +(Math.abs(w[key]) - Math.abs(currentGun[key])).toFixed(2);
          if (!diff) continue;
          compare.append(
            el(
              'small',
              label + ' ' + (diff > 0 ? '+' : '') + num(diff) + (invert ? ' с' : ''),
              diff > 0 !== invert ? 'better' : 'worse',
            ),
          );
        }
        if (compare.children.length) detail.insertBefore(compare, grid);
      }
    }
    const desc = el('p', row.DESC_RU || row.DESC_EN || row.NAME_EN || 'Описание отсутствует.');
    detail.append(desc);
    if (usable) {
      const dest = slot === 9 ? 3 : slot === 4 ? 2 : selectedSlot >= 4 ? selectedSlot : 1;
      const current = required(rack(kit)[dest - 1], 'weapon in target slot');
      const equipped = current === slot && kit.models[slot] === active;
      const label =
        slot === 9
          ? '3  /  Ближний бой'
          : slot === 4
            ? '2  /  Пистолет'
            : dest === 1
              ? '1  /  Основное'
              : dest + '  /  Запасное';
      detail.append(el('small', 'Сейчас в слоте   ·   ' + modelName(kit, current)));
      const btn = el('button', equipped ? 'Установлено   ·   ' + label : 'Взять   ·   ' + label, 'primary');
      btn.id = 'equip';
      const permitted =
        !profile?.meta || (profile.meta.owned.includes(row.ID) && permitsSlot(profile.role, slot, dest));
      btn.disabled = equipped || !permitted;
      if (!permitted) btn.textContent = 'Недоступно этому классу или не получено';
      btn.onclick = () => onEquip(row.ID, slot, dest);
      detail.append(btn);
    } else if (g) {
      const badge = el('div', '', 'gearBadge');
      badge.innerHTML = icon(socketIcons[g.socket] ?? 'bolt');
      detail.insertBefore(badge, desc);
      const installed = kit.gear[g.socket];
      const fitted = installed === row.ID;
      detail.append(el('small', hardwareLabel(g)), el('strong', g.text, 'gearStat'));
      const chargeOk =
        fitsCharge(g, kit) && (!profile?.meta || g.role === undefined || g.role === profile.role);
      const compatible =
        g.socket === 'mod'
          ? rack(kit)
              .map((familyIndex, index) =>
                fitsMod(g, familyIndex, model(kit, familyIndex)) ? index + 1 : null,
              )
              .filter((familyIndex): familyIndex is number => familyIndex !== null)
          : null;
      if (compatible)
        detail.append(
          el(
            'small',
            compatible.length
              ? 'Подходящие слоты\u3000' + compatible.join(', ')
              : 'Сейчас нет совместимого оружия. Смените оружие или выберите другой модуль.',
            compatible.length ? 'change' : 'warning',
          ),
        );
      if (profile && chargeOk) {
        const before = spec(profile),
          after = previewGear?.(g.id) ?? null;
        const changes: string[] = [];
        const tracked = [
          ['cap', 'Щит'],
          ['pace', 'Скорость'],
          ['max', 'Здоровье'],
        ] as const;
        if (after)
          for (const [stat, name] of tracked)
            if (before[stat] !== after[stat]) changes.push(name + ' ' + before[stat] + ' → ' + after[stat]);
        if (changes.length) detail.append(el('small', changes.join('\u3000·\u3000'), 'change'));
      }
      if (!chargeOk) detail.append(el('small', 'Выберите в ангаре гаджет подходящего семейства.', 'warning'));
      if (
        g.role !== undefined &&
        !['wAmmo', 'dAmmo'].includes(g.socket) &&
        g.role !== (g.socket === 'wrist' ? kit.wristId : kit.deviceId)
      )
        detail.append(el('small', 'Гаджет другого класса. Для установки выберите соответствующий класс.'));
      if (installed && !fitted)
        detail.append(
          el('small', 'Заменит  ·  ' + required(hardware.get(installed), 'installed hardware').name),
        );
      const owned = !profile?.meta || profile.meta.gearOwned.includes(row.ID);
      const price = required(gearPrice(row.ID), 'gear price');
      const btn = el(
        'button',
        fitted ? 'Снять' : owned ? 'Установить' : 'Купить и установить · К ' + price,
        'primary',
      );
      btn.id = 'equip';
      btn.disabled =
        !fitted &&
        (!chargeOk ||
          compatible?.length === 0 ||
          (!owned && profile !== undefined && profile.credits < price));
      btn.onclick = () => onEquip(row.ID, null);
      detail.append(btn);
    } else
      detail.append(
        el(
          'small',
          row.ID >= 110000 && row.ID < 120000
            ? 'Бонус начисляется за три части одного комплекта.'
            : 'Справочная запись. Экипировка недоступна.',
        ),
      );
  }
  function more(): void {
    const fragment = document.createDocumentFragment();
    for (const row of shown.slice(count, count + 60)) {
      const entry = el('button', '', 'result');
      entry.id = 'entry' + row.ID;
      entry.setAttribute('aria-pressed', String(row.ID === active));
      entry.style.setProperty('--rarity', rarityColors[row.gun?.Rarity ?? 0] ?? '#6d8790');
      entry.append(
        el('small', row.ID),
        el('b', row.NAME_RU || row.NAME_EN || 'Без названия'),
        el('span', row.gun ? row.gun.Level : ''),
      );
      entry.onclick = () => choose(row);
      entry.onkeydown = (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const next = e.key === 'ArrowDown' ? entry.nextElementSibling : entry.previousElementSibling;
          if (next instanceof HTMLElement) {
            next.focus();
            next.click();
          }
        }
      };
      fragment.append(entry);
    }
    list.append(fragment);
    count += 60;
  }
  list.onscroll = () => {
    if (count < shown.length && list.scrollHeight - list.clientHeight - list.scrollTop < 200) more();
  };
  function filter(): void {
    const q = lower(search.value.trim());
    family.disabled = groupMenu.value !== 'Оружие' || (weaponOnly && familySlot !== null);
    if (linked) family.hidden = true;
    const sorters: readonly ((a: LibraryRow, b: LibraryRow) => number)[] = [
      (a, b) => (a.gun?.Level ?? 0) - (b.gun?.Level ?? 0),
      (a, b) => (b.gun?.Rarity ?? 0) - (a.gun?.Rarity ?? 0),
      (a, b) => a.NAME_RU.localeCompare(b.NAME_RU, 'ru'),
      (a, b) => a.ID - b.ID,
    ];
    const sorter = required(sorters[sort.selectedIndex], 'sort order');
    shown = rows
      .filter(
        (i) =>
          (!profile?.meta || !!hardware.get(i.ID)) &&
          (!linked || (hardware.get(i.ID)?.socket === socket && fitsCharge(hardware.get(i.ID), kit))) &&
          (!weaponOnly ||
            (i.g === 'Оружие' &&
              (familySlot === null ? ![4, 9].includes(slotOf(i)) : slotOf(i) === familySlot))) &&
          (!groupMenu.selectedIndex || i.g === groupMenu.value) &&
          (family.disabled || !family.value || slotOf(i) === +family.value) &&
          (!q || i.key.includes(q)),
      )
      .sort(sorter);
    count = 0;
    list.replaceChildren();
    list.scrollTop = 0;
    must('found').textContent =
      linked || weaponOnly ? 'Доступно · ' + shown.length : shown.length + ' из ' + rows.length;
    if (!shown.length) {
      detail.replaceChildren(el('p', 'Совпадений нет. Измените запрос или категорию.'));
      return;
    }
    const index = Math.max(
      0,
      shown.findIndex((row) => row.ID === active),
    );
    if (index > 59) while (count <= index) more();
    else more();
    choose(required(shown[index], 'selected item'));
    $('entry' + active)?.scrollIntoView({ block: 'nearest' });
  }
  for (const ctrl of [groupMenu, family, sort, search]) ctrl.oninput = filter;
  filter();
  search.focus();
}
