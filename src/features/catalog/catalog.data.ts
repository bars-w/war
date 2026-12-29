import type { CatalogEntry, EquipmentKind } from './catalog.types';
import { getLocale } from '../../i18n';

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

const EN_TITLES: Readonly<Record<string, string>> = {
  'VLR-7': 'Tact',
  'OSA-9': 'Swift',
  'KSR-4': 'Rumble',
  'ORION-SR': 'Zenith',
  'MAR-12': 'Metronome',
  'GPM-30': 'Avalanche',
  'FTL-6': 'Afterglow',
  'RKT-5': 'Comet',
  'PD-9': 'Chance',
  'AP-18': 'Swarm',
  'R-6': 'Granite',
  'LP-4': 'Glint',
  'K-1': 'Thorn',
  'S-2': 'Tide',
  'KAGE-9': 'Discharge',
  'T-3': 'Rockfall',
  'TS-5': 'Orbit',
  'WR-2': 'Impulse',
  'WD-3': 'Sting',
  'WF-4': 'Shard',
  'WS-5': 'Aegis',
  'WH-6': 'Nectar',
  'T-1': 'Sentinel',
  'N-2': 'Net',
  'M-3': 'Claw',
  'D-4': 'Dome',
  'S-5': 'Oasis',
};
const EN_SKINS: Readonly<Record<string, string>> = {
  'VLR-7': 'Pink Hare',
  'OSA-9': 'Honeycomb',
  'KSR-4': 'Snow Leopard',
  'ORION-SR': 'Polar Night',
  'MAR-12': 'Red Scale',
  'GPM-30': 'Dockside Crane',
  'FTL-6': 'Magma',
  'RKT-5': 'Apogee',
  'PD-9': 'Lucky Card',
  'AP-18': 'Dragonfly',
  'R-6': 'Eclipse',
  'LP-4': 'Prism',
  'K-1': 'Coral',
  'S-2': 'White Foam',
  'KAGE-9': 'Golden Arc',
  'T-3': 'Black Basalt',
  'TS-5': 'Lunar Ring',
};
function localizedEntry(base: CatalogEntry): CatalogEntry {
  return new Proxy(base, {
    get(target, property, receiver): unknown {
      if (property === 'title' && getLocale() === 'en') return EN_TITLES[target.id] ?? target.title;
      if (property === 'skin' && getLocale() === 'en') return EN_SKINS[target.id] ?? target.skin;
      return Reflect.get(target, property, receiver);
    },
  });
}
export const catalog: readonly CatalogEntry[] = rows.map(([id, title, skin = '', ...colors], i) =>
  localizedEntry({ id, title, skin, colors, i, type: kindOf(i) }),
);

export const file = (item: CatalogEntry, paint = false): string =>
  `gear/${item.id}${paint && item.skin ? '_Skin' : ''}.glb`;
