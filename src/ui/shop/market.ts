import { must as $, cost, button } from '../components/dom';
import { spec, types, catalog } from '../../features/career/career';
import type { CareerStore } from '../../features/career/career.store';
import { required } from '../../features/battle/match/model';
import { icon } from '../components/icons';
import type { ShopState, UiToast } from '../components/ui.types';

export interface MarketDeps {
  readonly career: CareerStore;
  readonly shopState: ShopState;
  readonly refresh: () => void;
  readonly toast: UiToast;
}

export function market({ career, shopState, refresh, toast }: MarketDeps): void {
  const p = career.view;
  const shop = $('store');
  const slots = p.equipped.filter((id) => catalog[id]?.[1] === 0);
  shop.innerHTML =
    '<div class="row"><h2>Магазин</h2><b>Импланты\u3000<em>' +
    slots.length +
    ' / 4</em></b></div><div class="sub"></div><div class="products"></div>';
  const sub = required(shop.querySelector<HTMLElement>('.sub'), 'shop categories');
  types.forEach((label, i) =>
    sub.append(
      button(
        'cat' + i,
        label,
        () => {
          shopState.category = i;
          shopState.tryDye = null;
          market({ career, shopState, refresh, toast });
        },
        shopState.category === i ? 'on' : '',
      ),
    ),
  );
  const list = required(shop.querySelector<HTMLElement>('.products'), 'shop products');
  const tip = document.createElement('small');
  tip.className = 'fitTip';
  let hovered = '';
  let focused = '';
  const current = spec(p);
  catalog.forEach(([name, type, price, effect, symbol, palette], id) => {
    if (type !== shopState.category) return;
    const owned = p.owned.includes(id);
    const used = p.equipped.includes(id);
    const full = type === 0 && slots.length >= 4 && !used;
    const row = document.createElement('div');
    row.className = 'product' + (used ? ' fitted' : '');
    const description =
      id === 3
        ? p.hero === 1
          ? 'Прыжок от стены и второй прыжок +5%'
          : 'Восстановление энергии +15%'
        : effect;
    row.innerHTML =
      '<div class="row"><span class="productArt">' +
      icon(symbol) +
      '</span><div><b>' +
      name +
      '</b><small>' +
      description +
      '</small></div></div>';
    if (palette) {
      const art = required(row.querySelector<HTMLElement>('.productArt'), 'product art');
      art.style.background =
        'linear-gradient(120deg,#' +
        palette[0].toString(16).padStart(6, '0') +
        ' 64%,#' +
        palette[1].toString(16).padStart(6, '0') +
        ' 64%)';
      art.style.color = '#fff';
      row.append(
        button(
          'try' + id,
          shopState.tryDye === id ? 'Вернуть' : 'Примерить',
          () => {
            shopState.tryDye = shopState.tryDye === id ? null : id;
            market({ career, shopState, refresh, toast });
          },
          'try',
        ),
      );
    }
    const action = button(
      'item' + id,
      owned
        ? used
          ? icon('check') + ' Снять'
          : full
            ? 'Слоты заняты'
            : 'Надеть'
        : 'Купить\u3000' + cost(price),
      () => {
        if (career.shopItem(id)) {
          shopState.tryDye = null;
          refresh();
          toast(
            name +
              '\u3000 /\u3000 ' +
              (used ? 'Снято' : full ? 'Куплено, освободите слот' : owned ? 'Надето' : 'Куплено и надето'),
          );
        }
      },
      owned ? 'owned' : 'purchase',
    );
    action.disabled = owned ? full : price > p.credits;
    if (action.disabled)
      action.title = owned ? 'Снимите один из имплантов' : 'Не хватает ' + (price - p.credits) + ' кредитов';
    if (type !== 2) {
      // Preview with a copy only. Hovering never spends credits or changes a kit.
      const equipped = p.equipped.filter((n) => (type === 0 ? n !== id : catalog[n]?.[1] !== type));
      if (!used) equipped.push(id);
      const next = spec({ ...p, equipped });
      const attributes = [
        ['max', 'Здоровье'],
        ['cap', 'Щит'],
        ['pace', 'Скорость'],
        ['regen', 'Энергия/с'],
        ['jumpFactor', 'Импульс прыжка'],
        ['recovery', 'Задержка щита, с'],
        ['switchDuration', 'Смена оружия, с'],
        ['mainReload', 'Время перезарядки ×'],
        ['spread', 'Разброс ×'],
        ['mainFactor', 'Урон ×'],
        ['interval', 'Интервал ×'],
      ] as const;
      const fmt = (n: number): string => n.toLocaleString('ru', { maximumFractionDigits: 3 });
      const changes = attributes
        .filter(([k]) => current[k] !== next[k])
        .map(([k, label]) => label + ' ' + fmt(current[k]) + ' → ' + fmt(next[k]));
      const message = full
        ? 'Освободите слот для импланта'
        : (used ? 'Если снять  ·  ' : 'Если надеть  ·  ') + changes.join('   /   ');
      row.onmouseenter = () => {
        hovered = tip.textContent = message;
      };
      row.onmouseleave = () => {
        hovered = '';
        tip.textContent = focused;
      };
      action.onfocus = () => {
        focused = tip.textContent = message;
      };
      action.onblur = () => {
        focused = '';
        tip.textContent = hovered;
      };
    }
    row.append(action);
    list.append(row);
  });
  shop.append(tip);
  const notes = [
    'До четырёх разных имплантов. Покупки общие для всех бойцов.',
    'На любое основное оружие можно поставить один купленный модуль.',
    'Окраска меняет броню и подсветку. Характеристики сохраняются.',
  ];
  shop.insertAdjacentHTML('beforeend', '<small>' + (notes[shopState.category] ?? '') + '</small>');
}
