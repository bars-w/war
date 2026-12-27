import { button, must as $, input } from '../components/dom';
import { slotNames, hardware, equipmentStats } from '../../features/arsenal/equipment';
import { modelName, rack, familyNames } from '../../features/arsenal/arsenal';
import { library } from './library';
import type { LibraryOpenOptions } from './library';
import { stations, wrists } from '../../data/data';
import { spec } from '../../features/career/career';
import { icon } from '../components/icons';
import { roles } from '../../features/roster/classes';
import { required } from '../../features/battle/match/model';
import type { InventoryState } from '../components/ui.types';

export interface InventoryCallbacks {
  readonly selected: () => number;
  readonly selectSlot: (slot: number) => void;
  readonly backTo: (fn: () => void) => void;
}

export type ShowLibrary = (options?: LibraryOpenOptions) => void;

export function bindInventory(
  state: InventoryState,
  { selected, selectSlot, backTo }: InventoryCallbacks,
): ShowLibrary {
  const { pop, refresh, close, switchTab, panel, toast, career } = state;
  function showLibrary(options: LibraryOpenOptions = {}): void {
    const { socket, source, weaponOnly } = options;
    const p = career.view;
    const complete = (): void => {
      refresh();
      if (source === locker) locker();
      else close();
    };
    library(
      pop,
      p.kit,
      selected(),
      (id: number, w: number | null, dest?: number): void => {
        if (w === null) {
          const g = required(hardware.get(id), 'hardware item');
          const result = career.toggleGear(id);
          if (!result.ok) {
            if (result.reason === 'role') toast('Гаджет другого класса');
            else if (result.reason === 'credits') toast('Недостаточно кредитов');
            return;
          }
          complete();
          toast(
            (result.adapted ? 'Комплект адаптирован\u3000·\u3000' : '') +
              (result.removed ? 'Снято\u3000' : 'Надето\u3000') +
              g.name,
          );
        } else {
          if (dest === undefined) return;
          if (!career.equipWeapon(id, dest)) return;
          selectSlot(dest);
          complete();
          toast('Слот ' + dest + '\u3000·\u3000' + modelName(career.view.kit, w));
        }
      },
      state.slot,
      {
        socket,
        weaponOnly,
        profile: p,
        previewGear: (gearId) => career.previewGear(gearId),
      },
    );
    if (source) backTo(source);
  }
  $('arsenal').onclick = () => showLibrary();
  $('arsenal').innerHTML = icon('bag') + 'Арсенал';
  $('learnNow').onclick = () => switchTab(1);
  function identity(): void {
    const p = career.view;
    pop(
      'identity',
      'Позывной бойца',
      '<div id="identity"><label>До 10 букв, цифр или знаков _ и -<input autocomplete="off" type="text" maxlength="10" id="callsign" placeholder="ВЫ"></label><button id="finishKit" class="primary">Сохранить</button></div><p>Позывной виден над бойцом и в статистике матча.</p>',
    );
    const callsign = input('callsign');
    callsign.value = p.callsign;
    callsign.focus();
    callsign.oninput = () => {
      callsign.value = callsign.value.replace(/[^а-яА-ЯёЁa-zA-Z0-9_-]/g, '');
    };
    $('finishKit').onclick = () => {
      career.setCallsign(callsign.value);
      refresh();
      close();
    };
    callsign.onkeydown = (e) => {
      if (e.key === 'Enter') $('finishKit').click();
    };
  }
  $('editName').onclick = identity;
  function locker(): void {
    const p = career.view;
    pop(
      'locker',
      'Броня и импланты',
      '<div id="gearSummary"></div><div id="worn"></div><div id="lockerFoot"><span>Нажмите на ячейку, чтобы выбрать предмет. Три части одной серии дают +12 щита.</span><button class="primary" id="finishLocker">Готово</button></div>',
    );
    const stats = equipmentStats(p.kit);
    const b = spec(p);
    $('gearSummary').textContent =
      'Щит ' +
      b.cap +
      '\u3000·\u3000Защита головы ' +
      stats.head +
      '%\u3000·\u3000Скорость ' +
      b.pace +
      (stats.setName ? '\u3000·\u3000' + stats.setName : '');
    const slotIds = [120, 130, 140, 150, 180, 190, 168, 169, 50, 51, 52, 53] as const;
    const slotGlyphs = [
      'helmet',
      'shield',
      'armor',
      'watch',
      'pack',
      'boot',
      'helmet',
      'paint',
      'implant',
      'aim',
      'speed',
      'implant',
    ] as const;
    const cells: Array<[string, string, string]> = slotIds.map((id, i) => [
      's' + id,
      required(slotNames[id], 'slot name'),
      required(slotGlyphs[i], 'slot glyph'),
    ]);
    cells.push(
      ['mod', 'Модуль', 'gear'],
      ['tracer', 'Трассер', 'bolt'],
      ['wAmmo', 'Заряд наручного', 'watch'],
      ['dAmmo', 'Заряд установки', 'slots'],
    );
    for (const w of rack(p.kit))
      cells.push(['ammo' + w, required(familyNames[w], 'weapon family name'), 'rifle']);
    const sectionTitles: Readonly<Record<number, string>> = {
      0: 'Броня и внешний вид',
      8: 'Импланты',
      12: 'Модули и заряды',
      16: 'Боеприпасы по слотам',
    };
    for (const [i, [socket, name, glyph]] of cells.entries()) {
      if ([0, 8, 12, 16].includes(i)) {
        const label = document.createElement('h3');
        label.textContent = sectionTitles[i] ?? '';
        $('worn').append(label);
      }
      const id = p.kit.gear[socket];
      const g = id === undefined ? undefined : hardware.get(id);
      const cell = document.createElement('div');
      cell.className = 'cell' + (g ? ' filled' : '');
      const open = button(
        'socket-' + socket,
        icon(glyph) + '<span><small></small><b></b></span>' + (g ? '' : icon('plus')),
        () => showLibrary({ socket, source: locker }),
      );
      required(open.querySelector('small'), 'slot caption').textContent = name;
      required(open.querySelector('b'), 'slot value').textContent = g?.name ?? 'Выбрать';
      open.title = g ? g.name + ' · ' + g.text : name;
      cell.append(open);
      if (g !== undefined && id !== undefined) {
        const clear = button('remove' + id, '×', () => {
          career.clearGear(id);
          refresh();
          locker();
        });
        clear.title = 'Снять ' + g.name;
        clear.setAttribute('aria-label', clear.title);
        cell.append(clear);
      }
      $('worn').append(cell);
    }
    $('finishLocker').onclick = close;
  }
  $('locker').onclick = locker;
  function gadget(field: 'wristId' | 'deviceId'): void {
    const p = career.view;
    const wrist = field === 'wristId';
    const socket = wrist ? 'wrist' : 'device';
    pop(
      'gadgets',
      wrist ? 'Наручный гаджет' : 'Установка',
      '<p>Гаджеты закреплены за боевым классом. Для другого семейства смените класс в ангаре.</p><div id="families"></div>',
    );
    const families = wrist ? wrists : stations;
    const tips: readonly string[] = wrist
      ? [
          'Прямой выстрел с взрывом',
          'Отравляет цель на 5 с',
          'Взрывается по дуге',
          'Перехватывает огонь спереди',
          'Восстанавливает щиты рядом',
        ]
      : [
          'Обстреливает противников',
          'Удерживает и замедляет врага',
          'Взрывается при приближении',
          'Уменьшает урон внутри',
          'Восстанавливает щиты рядом',
        ];
    families.forEach((name, id) => {
      const role = required(roles[id], 'role');
      const row = button(
        'family' + id,
        icon(role.icon) +
          '<span><b>' +
          name +
          '</b><small>' +
          required(tips[id], 'gadget tip') +
          '</small></span><em>' +
          (!wrist && id !== 2 ? 30 : 15) +
          ' с</em>' +
          (p.role === id ? icon('check') : ''),
        () => {
          const result = career.selectGadget(field, id);
          if (!result.ok) return;
          refresh();
          close();
          if (result.adapted) toast('Комплект адаптирован к классу');
        },
      );
      row.setAttribute('aria-pressed', String(p.kit[field] === id));
      row.disabled = !!p.meta && id !== p.role;
      $('families').append(row);
    });
    panel.append(
      button(
        'models',
        'Выбрать модель из арсенала',
        () => showLibrary({ socket, source: () => gadget(field) }),
        'primary',
      ),
    );
  }
  $('wristId').onclick = () => gadget('wristId');
  $('deviceId').onclick = () => gadget('deviceId');
  return showLibrary;
}
