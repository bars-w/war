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

export const levels: readonly LevelConfig[] = [ridge];
export const centerSpawn = (level: Pick<LevelConfig, 'width'>): [number, number] => [level.width / 2, 989];
export const getLevel = (id: unknown): LevelConfig => levels.find((level) => level.id === id) ?? ridge;
