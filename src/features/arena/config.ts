// Collision heights increase downwards. The sixth field selects the cladding.
export type FloorKind = string;
export type Floor = readonly [x: number, y: number, u: number, v: number, depth: number, kind: FloorKind];
export type SpawnPoint = readonly [x: number, y: number];
export type Shaft = readonly [x: number, u: number];
export type Site = readonly [x: number, floor: number, y: number, radius: number];
export type LaunchPad = readonly [x: number, y: number, powered: boolean];

export interface LevelConfig {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly color: string;
  readonly width: number;
  readonly route: string;
  readonly team: string;
  readonly spawns: readonly SpawnPoint[];
  readonly shafts: readonly Shaft[];
  readonly sites: readonly Site[];
  readonly pads: readonly LaunchPad[];
  readonly floors: readonly Floor[];
}

const deck = (
  x: number,
  u: number,
  y: number,
  v: number = y,
  depth = 42,
  kind: FloorKind = 'deck',
): Floor => [x, y, u, v, depth, kind];
const solid = (x: number, u: number, y: number, d: number, kind: FloorKind): Floor =>
  deck(x, u, y, y, d, kind);
const width = 4680;
const ridge: LevelConfig = {
  id: 'ridge',
  name: 'Небесный рубеж',
  code: '14',
  color: '#ffb457',
  width,
  route:
    'A — метеостанция, B — турбинный зал, C — грузовой терминал. Перепрыгните шахту и идите по лестницам.',
  team: 'По крышам можно зайти сверху. В тоннеле под вентиляцией пригнитесь (S или C).',
  spawns: [
    [166, 820],
    [422, 820],
    [302, 989],
  ],
  shafts: [
    [820, 1010],
    [3670, 3860],
  ],
  sites: [
    [1510, 5, 92, 1],
    [2340, 8, 110, 2],
    [3220, 10, 92, 1],
  ],
  pads: [
    [620, 820, true],
    [4060, 820, true],
  ],
  floors: [
    solid(0, width, 989, 160, 'base'),
    deck(0, 820, 820),
    deck(3860, width, 820),
    deck(1010, 1150, 820),
    deck(1150, 1400, 820, 565),
    deck(1400, 1660, 565),
    deck(1660, 1910, 565, 690),
    deck(1910, 2070, 690),
    deck(2070, 2610, 690),
    deck(2610, 2860, 690, 820),
    deck(2860, 3670, 820),
    solid(1080, 1140, 862, 77, 'vent'),
    solid(3440, 3500, 862, 77, 'vent'),
    solid(1990, 2060, 632, 58, 'cargo'),
    solid(2470, 2540, 632, 58, 'cargo'),
    solid(3010, 3080, 764, 56, 'cargo'),
    deck(0, 465, 579),
    deck(740, 1060, 466),
    deck(1160, 1340, 328),
    deck(1340, 1660, 328, 242),
    deck(1660, 1910, 242),
    deck(2010, 2260, 381),
    deck(2260, 2490, 381, 304),
    deck(2490, 2680, 304),
    deck(2790, 3120, 465, 569),
    deck(3120, 3410, 569),
    deck(3550, 3770, 452),
    deck(3770, 3900, 452, 538),
    deck(4200, 4680, 563),
    solid(-90, 7, 34, 955, 'wall'),
    solid(width - 7, width + 90, 34, 955, 'wall'),
    solid(-90, width + 90, -86, 120, 'roof'),
  ],
};

const foundryWidth = 5040;
// The second arena trades ridge's high, narrow roof climb for a wider foundry:
// an M-shaped main mezzanine dips into a covered casting court while two
// optional crane lofts and two charging balconies reward vertical play.
const foundry: LevelConfig = {
  id: 'foundry',
  name: 'Литейный двор',
  code: '27',
  color: '#ff7448',
  width: foundryWidth,
  route:
    'A — левая вагранка, B — литейный мост, C — правая вагранка. Трапы ведут через литейный двор к чаше подачи, крановые фермы дают обзор сверху.',
  team: 'Под литейным мостом проложены дымовые короба: пригнитесь (S или C). Трамплин на старте забрасывает на угольный балкон, а с террас можно запрыгнуть на верхние крановые фермы.',
  spawns: [
    [166, 820],
    [430, 820],
    [300, 989],
  ],
  shafts: [
    [800, 990],
    [4050, 4240],
  ],
  sites: [
    [1730, 7, 92, 1],
    [2520, 10, 110, 2],
    [3310, 12, 92, 1],
  ],
  pads: [
    [600, 820, true],
    [4440, 820, true],
  ],
  floors: [
    solid(0, foundryWidth, 989, 160, 'base'),
    deck(0, 800, 820),
    deck(4240, foundryWidth, 820),
    deck(200, 500, 676, 676, 42, 'balcony'),
    deck(4540, 4840, 676, 676, 42, 'balcony'),
    deck(990, 1280, 820),
    deck(1280, 1560, 820, 682),
    deck(1560, 1900, 682),
    deck(1900, 2160, 682, 842),
    deck(1820, 2120, 560, 560, 42, 'gantry'),
    deck(2160, 2880, 842),
    deck(2880, 3140, 842, 682),
    deck(3140, 3480, 682),
    deck(3480, 3760, 682, 820),
    deck(3760, 4050, 820),
    deck(2920, 3220, 560, 560, 42, 'gantry'),
    deck(2360, 2680, 560, 560, 42, 'crane'),
    solid(1150, 1220, 762, 58, 'cargo'),
    solid(3820, 3890, 762, 58, 'cargo'),
    solid(2220, 2280, 792, 50, 'cargo'),
    solid(2310, 2380, 784, 58, 'cargo'),
    solid(2660, 2730, 784, 58, 'cargo'),
    solid(2760, 2820, 792, 50, 'cargo'),
    solid(1500, 1580, 915, 74, 'cargo'),
    solid(3460, 3540, 915, 74, 'cargo'),
    solid(1970, 2040, 915, 74, 'cargo'),
    solid(3000, 3070, 915, 74, 'cargo'),
    solid(2290, 2370, 884, 55, 'vent'),
    solid(2670, 2750, 884, 55, 'vent'),
    solid(-90, 7, 34, 955, 'wall'),
    solid(foundryWidth - 7, foundryWidth + 90, 34, 955, 'wall'),
    solid(-90, foundryWidth + 90, -86, 120, 'roof'),
  ],
};

const reactorWidth = 4480;
// The third arena is a compact reactor containment: a convex crown rises
// above two side boxes while ring galleries and outer pockets hang off the
// main route. Bots keep to the continuous crown walkway, players can use the
// four launch pads for the high rings and pockets.
const reactor: LevelConfig = {
  id: 'reactor',
  name: 'Реакторный контур',
  code: '31',
  color: '#4fe3ff',
  width: reactorWidth,
  route:
    'A — левый реакторный бокс, B — центральная корона, C — правый бокс. Трапы поднимаются от стартов к короне, а под ней контур простреливается насквозь.',
  team: 'Трамплины на старте забрасывают в боковые карманы, а с боксов — на верхние кольца. Под вентиляцией у трапов пригнитесь (S или C).',
  spawns: [
    [166, 840],
    [430, 840],
    [300, 989],
  ],
  shafts: [
    [760, 970],
    [3510, 3720],
  ],
  sites: [
    [1750, 9, 88, 1],
    [2240, 13, 100, 2],
    [2730, 10, 88, 1],
  ],
  pads: [
    [620, 840, true],
    [3860, 840, true],
    [1884, 706, true],
    [2596, 706, true],
  ],
  floors: [
    solid(0, reactorWidth, 989, 160, 'base'),
    deck(0, 760, 840),
    deck(3720, reactorWidth, 840),
    deck(120, 400, 704, 704, 42, 'pocket'),
    deck(4080, 4360, 704, 704, 42, 'pocket'),
    deck(970, 1320, 840),
    deck(3160, 3510, 840),
    deck(1320, 1580, 840, 706),
    deck(2900, 3160, 706, 840),
    deck(1580, 1940, 706),
    deck(2540, 2900, 706),
    deck(1940, 2060, 706, 594),
    deck(2420, 2540, 594, 706),
    deck(2060, 2420, 594),
    deck(1580, 1840, 470, 470, 42, 'ring'),
    deck(2640, 2900, 470, 470, 42, 'ring'),
    solid(1130, 1200, 782, 58, 'cargo'),
    solid(3280, 3350, 782, 58, 'cargo'),
    solid(1592, 1648, 664, 42, 'cargo'),
    solid(2832, 2888, 664, 42, 'cargo'),
    solid(2076, 2122, 546, 48, 'cargo'),
    solid(2358, 2404, 546, 48, 'cargo'),
    solid(1596, 1654, 428, 42, 'cargo'),
    solid(2826, 2884, 428, 42, 'cargo'),
    solid(60, 130, 915, 74, 'cargo'),
    solid(4350, 4420, 915, 74, 'cargo'),
    solid(1210, 1280, 882, 57, 'vent'),
    solid(3200, 3270, 882, 57, 'vent'),
    solid(-90, 7, 34, 955, 'wall'),
    solid(reactorWidth - 7, reactorWidth + 90, 34, 955, 'wall'),
    solid(-90, reactorWidth + 90, -86, 120, 'roof'),
  ],
};

export const levels: readonly LevelConfig[] = [ridge, foundry, reactor];
export const centerSpawn = (level: Pick<LevelConfig, 'width'>): [number, number] => [level.width / 2, 989];
export const getLevel = (id: unknown): LevelConfig => levels.find((level) => level.id === id) ?? ridge;
