import type { CatalogEntry, EquipmentKind } from './catalog.types';

export const heroes = {
  Aira: 'Айра',
  Ren: 'Рен',
  Noel: 'Ноэль',
  Selin: 'Селин',
} as const;

export const types = ['Основное', 'Пистолеты', 'Ближний бой', 'Наручные модули', 'Установки'] as const;

type CatalogRow = readonly [string, string, string?, ...number[]];
const rows: readonly CatalogRow[] = [
  ['VLR-7', 'Такт', 'Розовый заяц'],
  ['OSA-9', 'Стриж', 'Соты', 0xffb620, 0x382629, 0xfff398],
  ['KSR-4', 'Раскат', 'Снежный барс', 0xf3f8ff, 0x59607c, 0x90eeff],
  ['ORION-SR', 'Зенит', 'Полярная ночь'],
  ['MAR-12', 'Метроном', 'Красная шкала', 0x332e42, 0xba233e, 0xff5669],
  ['GPM-30', 'Лавина', 'Портовый кран', 0xffae19, 0x353544, 0xffedb5],
  ['FTL-6', 'Зарево', 'Магма', 0x40364a, 0xe14227, 0xffac20],
  ['RKT-5', 'Комета', 'Апогей', 0xe8edff, 0xff662c, 0x60edff],
  ['PD-9', 'Шанс', 'Счастливая карта', 0x901633, 0x300f22, 0xffda8b],
  ['AP-18', 'Рой', 'Стрекоза', 0x16bfb9, 0x12466f, 0x85fdff],
  ['R-6', 'Гранит', 'Затмение', 0x282736, 0xb88541, 0xffde8a],
  ['LP-4', 'Блик', 'Призма', 0xe9ebff, 0x805abb, 0xf790ff],
  ['K-1', 'Шип', 'Коралл', 0xff6935, 0x5c2231, 0xffebb5],
  ['S-2', 'Прилив', 'Белая пена', 0x28b2b9, 0x134e6d, 0xc0fff8],
  ['KAGE-9', 'Разряд', 'Золотая дуга'],
  ['T-3', 'Обвал', 'Чёрный базальт', 0x343646, 0xd66a37, 0xffad6a],
  ['TS-5', 'Орбита', 'Лунное кольцо', 0xac6cfa, 0x412f74, 0xffb3ff],
  ['WR-2', 'Импульс', '', 0xff7240],
  ['WD-3', 'Жало', '', 0xb6ea39],
  ['WF-4', 'Осколок', '', 0xffbd3d],
  ['WS-5', 'Эгида', '', 0x40e4ff],
  ['WH-6', 'Нектар', '', 0x6cffbb],
  ['T-1', 'Часовой', '', 0xff8d4a],
  ['N-2', 'Сеть', '', 0x61bbff],
  ['M-3', 'Коготь', '', 0xff5b61],
  ['D-4', 'Купол', '', 0x917dff],
  ['S-5', 'Оазис', '', 0x59efb9],
];

function kindOf(i: number): EquipmentKind {
  if (i < 8) return 0;
  if (i < 12) return 1;
  if (i < 17) return 2;
  if (i < 22) return 3;
  return 4;
}

export const catalog: readonly CatalogEntry[] = rows.map(([id, title, skin = '', ...colors], i) => ({
  id,
  title,
  skin,
  colors,
  i,
  type: kindOf(i),
}));

export const file = (item: CatalogEntry, paint = false): string =>
  `gear/${item.id}${paint && item.skin ? '_Skin' : ''}.glb`;
