import { button, must as $, input } from '../components/dom';
import { stations, wrists } from '../../data/data';
import { icon } from '../components/icons';
import { roles } from '../../features/roster/classes';
import { required } from '../../features/battle/match/model';
import type { InventoryState } from '../components/ui.types';

/** Callsign editor and the class wrist/device family picker. */
export function bindInventory(state: InventoryState): void {
  const { pop, refresh, close, toast, career } = state;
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
  function gadget(field: 'wristId' | 'deviceId'): void {
    const p = career.view;
    const wrist = field === 'wristId';
    pop(
      'gadgets',
      wrist ? 'Наручное устройство' : 'Установка',
      '<p>Устройства закреплены за боевым классом. Для другого семейства смените класс в ангаре.</p><div id="families"></div>',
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
  }
  $('wristId').onclick = () => gadget('wristId');
  $('deviceId').onclick = () => gadget('deviceId');
}
