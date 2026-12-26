// Coordinates are world units, y grows down from the roof. Each entry describes
// a solid prism: top segment, vertical depth and facing material. The renderer,
// navigation, ballistics and both map views all read this same geometry.
const slab = (x, y, end, depth = 34, kind = "deck") => [
  x,
  y,
  end,
  y,
  depth,
  kind,
];
const ramp = (x, y, u, v, depth = 34) => [x, y, u, v, depth, "deck"];
const mirror = ([x, y, u, v, d, k]) => [2600 - u, v, 2600 - x, y, d, k];
const pair = (...parts) => [...parts, ...parts.map(mirror)];
const shell = [
  slab(0, 989, 2600, 140, "base"),
  slab(-90, -86, 2690, 120, "roof"),
  ...pair(slab(-90, 34, 7, 955, "wall")),
];

const dock = {
  id: "dock",
  name: "Сухой док",
  code: "07",
  color: "#65deff",
  route:
    "Мост ведёт от A к C. Спуститесь между пандусом и мостом, чтобы попасть к B через низкий шлюз.",
  team: "Перепрыгните шахту у спуска, чтобы занять мост. Под ним есть обход через низкие шлюзы.",
  spawns: [
    [146, 747],
    [303, 579],
    [450, 989],
  ],
  sites: [
    [536, 2, 78, 1],
    [1300, 0, 100, 2],
    [2064, 4, 78, 1],
  ],
  floors: [
    shell[0],
    ...pair(slab(0, 747, 384, 252, "base"), ramp(384, 747, 624, 825)),
    ...pair(
      slab(778, 808, 988),
      ramp(988, 808, 1176, 696),
      slab(904, 842, 988, 97, "vent"),
      slab(242, 579, 468, 68, "bay"),
      slab(0, 313, 296, 44, "bay"),
      ramp(296, 313, 515, 333),
      slab(515, 333, 694),
      slab(789, 465, 975, 48, "bay"),
      slab(584, 449, 720),
      slab(744, 168, 1016, 80, "bay"),
      slab(0, 240, 240, 73, "base"),
      slab(1040, 543, 1180),
    ),
    slab(1176, 696, 1424),
    slab(1254, 639, 1346, 57, "cargo"),
    slab(1068, 332, 1532, 64, "bay"),
    slab(1178, 34, 1422, 103, "wall"),
    ...shell.slice(1),
  ],
  shafts: [
    [624, 778],
    [1822, 1976],
  ],
};
const mill = {
  id: "mill",
  name: "Литейная",
  code: "12",
  color: "#ffad57",
  route:
    "A и C стоят на дне колодцев. К B ведут два пути — по склону из колодца или с верхней галереи.",
  team: "Из печного зала простреливаются оба склона. Внизу можно сменить фланг через канал под печью.",
  spawns: [
    [146, 807],
    [304, 807],
    [345, 989],
  ],
  sites: [
    [633, 0, 92, 1.25],
    [1300, 11, 102, 2],
    [1967, 0, 92, 1.25],
  ],
  floors: [
    shell[0],
    ...pair(
      slab(0, 807, 500, 40),
      slab(0, 847, 237, 142, "base"),
      slab(765, 823, 868, 82, "bay"),
      ramp(868, 823, 1160, 640, 82),
      slab(1080, 795, 1185, 144, "vent"),
    ),
    slab(1160, 640, 1440, 82, "bay"),
    ...pair(
      slab(1080, 722, 1185, 73, "wall"),
      slab(251, 645, 500, 41),
      ramp(500, 645, 689, 548),
      slab(689, 548, 865, 67, "bay"),
      slab(0, 480, 338, 82, "bay"),
      slab(0, 34, 162, 446, "wall"),
      slab(365, 320, 632, 40),
      slab(632, 320, 733, 138, "wall"),
      slab(733, 320, 966, 40),
      slab(945, 462, 1101, 47, "bay"),
      slab(928, 34, 998, 145, "wall"),
      slab(365, 265, 448, 55, "cargo"),
      slab(394, 765, 462, 42, "cargo"),
    ),
    slab(1168, 264, 1432, 52, "bay"),
    slab(1250, 34, 1350, 230, "wall"),
    ...shell.slice(1),
  ],
  shafts: [
    [500, 765],
    [1835, 2100],
  ],
};
// Both arenas share the world scale and the two lift shafts, with separate upper routes.
const reactor = {
  id: "reactor",
  name: "Реактор",
  code: "19",
  color: "#52efb9",
  route:
    "Четыре узла. Верхние стоят на крыльях, нижние — по обе стороны от охлаждающих труб.",
  team: "Боковые рампы ведут на мост. Под ним короткий тоннель с двумя низкими затворами.",
  spawns: [
    [146, 812],
    [350, 812],
    [320, 989],
  ],
  sites: [
    [400, 1, 80, 0.85],
    [730, 0, 96, 1.25],
    [1870, 0, 96, 1.25],
    [2200, 2, 80, 0.85],
  ],
  shafts: [
    [560, 805],
    [1795, 2040],
  ],
  floors: [
    shell[0],
    ...pair(slab(0, 812, 560, 48)),
    ...pair(slab(0, 860, 212, 129, "base")),
    ...pair(slab(805, 819, 927, 52, "bay"), ramp(927, 819, 1220, 685, 52)),
    slab(1220, 685, 1380, 52, "bay"),
    ...pair(
      slab(961, 871, 1060, 68, "vent"),
      slab(961, 810, 1060, 61, "wall"),
      slab(0, 617, 218, 49, "bay"),
      ramp(218, 617, 432, 552),
      slab(432, 552, 678),
      slab(812, 452, 1130, 42, "bay"),
      slab(88, 328, 294, 57, "bay"),
      slab(483, 273, 840),
      slab(710, 34, 818, 152, "wall"),
    ),
    slab(1194, 271, 1406, 68, "bay"),
    ...shell.slice(1),
  ],
};
const viaduct = {
  id: "span",
  name: "Эстакада",
  code: "24",
  color: "#c790ff",
  route:
    "Обе точки находятся на нижней магистрали. Пройдите под пролётом или спрыгните с верхней платформы.",
  team: "Центр открыт для снайперов. Поднимитесь на боковые балконы или зайдите снизу через вентиляцию.",
  spawns: [
    [146, 819],
    [330, 819],
    [289, 989],
  ],
  sites: [
    [610, 0, 100, 2],
    [1990, 0, 100, 2],
  ],
  shafts: [
    [470, 728],
    [1872, 2130],
  ],
  floors: [
    shell[0],
    ...pair(slab(0, 819, 470, 40), slab(0, 859, 190, 130, "base")),
    slab(728, 819, 1872, 58, "bay"),
    ...pair(
      slab(912, 877, 1000, 62, "vent"),
      slab(0, 634, 370, 42, "bay"),
      ramp(370, 634, 592, 524),
      slab(592, 524, 802, 48),
      slab(867, 643, 1120),
      slab(862, 355, 1146, 45, "bay"),
      slab(0, 316, 455, 65, "bay"),
      slab(230, 34, 395, 137, "wall"),
      slab(550, 210, 706, 37, "bay"),
    ),
    slab(1160, 501, 1440, 60, "bay"),
    slab(1232, 34, 1368, 198, "wall"),
    ...shell.slice(1),
  ],
};
// Five simultaneous objectives. The two central inclines meet on a snow bridge.
// The low service passage is sheltered from the ridgeline.
const polar = {
  id: "polar",
  name: "Полярный пик",
  code: "31",
  color: "#8cddff",
  outdoor: true,
  route:
    "Пять точек. C на перевале приносит 2 очка в секунду. Под перевалом есть тоннель.",
  team: "Спрыгните в ущелье или займите перевал. Трамплины ведут на крыши станций.",
  spawns: [
    [146, 812],
    [360, 812],
    [286, 989],
  ],
  sites: [
    [400, 1, 79, 0.85],
    [658, 0, 84, 1.25],
    [1300, 9, 92, 2],
    [1942, 0, 84, 1.25],
    [2200, 2, 79, 0.85],
  ],
  shafts: [
    [522, 792],
    [1808, 2078],
  ],
  // Third value enables a vertical guide below overhanging platforms.
  pads: [
    [355, 812, true],
    [2245, 812, true],
    [639, 989],
    [1961, 989],
  ],
  floors: [
    shell[0],
    ...pair(slab(0, 812, 522, 53, "bay")),
    ...pair(slab(0, 865, 204, 124, "base")),
    ...pair(slab(792, 815, 896, 46), ramp(896, 815, 1182, 612, 46)),
    slab(1182, 612, 1418, 65, "bay"),
    ...pair(
      slab(960, 840, 1054, 99, "vent"),
      slab(960, 788, 1054, 52, "wall"),
      slab(0, 534, 272, 59, "bay"),
      slab(427, 516, 711, 36),
      slab(0, 334, 122, 45, "bay"),
      ramp(122, 334, 373, 256, 33),
      slab(373, 256, 503, 33),
      slab(724, 315, 981, 40, "bay"),
      slab(866, 261, 956, 54, "cargo"),
    ),
    ...shell.slice(1),
  ],
};
// The city keeps an unbroken express lane below a separate rooftop objective.
// The two centre pads launch runners onto its flanks.
const city = {
  id: "city",
  name: "Ночной порт",
  code: "42",
  color: "#fa96cd",
  outdoor: true,
  team: "Открытая магистраль проходит под крышей. Для прыжка на крышу нажмите пробел на голубых стрелках.",
  route:
    "A и C на нижней улице. Чтобы попасть к B, прыгните с голубых стрелок в сторону центра.",
  spawns: [
    [146, 821],
    [348, 821],
    [272, 989],
  ],
  sites: [
    [612, 0, 88, 1.25],
    [1300, 6, 104, 2],
    [1988, 0, 88, 1.25],
  ],
  shafts: [
    [481, 754],
    [1846, 2119],
  ],
  pads: [
    [303, 821, true],
    [985, 821, true],
    [1615, 821, true],
    [2297, 821, true],
  ],
  floors: [
    shell[0],
    ...pair(slab(0, 821, 481, 51, "bay")),
    ...pair(slab(0, 872, 201, 117, "base")),
    slab(754, 821, 1846, 47),
    slab(1086, 528, 1514, 55, "bay"),
    ...pair(
      slab(845, 868, 937, 71, "vent"),
      slab(0, 516, 226, 52, "bay"),
      slab(385, 500, 581, 46),
      ramp(581, 500, 769, 460, 46),
      slab(769, 460, 864, 46),
      slab(110, 292, 358, 37),
      slab(110, 233, 193, 59, "cargo"),
      slab(565, 145, 788, 42, "bay"),
      slab(880, 143, 1085, 36),
      slab(1160, 768, 1220, 53, "cargo"),
    ),
    slab(1205, 242, 1395, 42, "bay"),
    ...shell.slice(1),
  ],
};
// Station in the rainforest. The concrete spillway dips between two lookouts.
// The low openings connect both waterfalls without exposing the central point.
const garden = {
  id: "garden",
  name: "Зелёный разлом",
  code: "53",
  color: "#9aec82",
  outdoor: true,
  frontier: true,
  route:
    "A и C под водопадами. Узел B в чаше между склонами даёт 2 очка в секунду.",
  team: "С трамплина можно зайти на верхний мост. Под склонами есть низкий обход.",
  spawns: [
    [138, 817],
    [399, 817],
    [276, 989],
  ],
  sites: [
    [624, 0, 85, 1.25],
    [1300, 9, 119, 2],
    [1976, 0, 85, 1.25],
  ],
  shafts: [
    [496, 755],
    [1845, 2104],
  ],
  pads: [
    [295, 817, true],
    [2305, 817, true],
  ],
  floors: [
    shell[0],
    ...pair(slab(0, 817, 496, 50, "bay")),
    ...pair(slab(0, 867, 185, 122, "base")),
    ...pair(slab(755, 811, 812, 47), ramp(812, 811, 940, 736, 47)),
    slab(1150, 804, 1450, 51, "bay"),
    ...pair(
      slab(940, 736, 1048, 47),
      ramp(1048, 736, 1150, 804, 47),
      slab(965, 815, 1050, 124, "vent"),
      slab(965, 783, 1050, 32, "wall"),
      slab(0, 509, 217, 58, "bay"),
      slab(374, 505, 594, 44),
      ramp(594, 505, 773, 447, 44),
      slab(0, 271, 133, 45, "bay"),
      ramp(133, 271, 313, 232, 42),
      slab(313, 232, 521, 42),
      slab(738, 218, 988, 47, "bay"),
      slab(798, 161, 863, 57, "cargo"),
    ),
    slab(1112, 441, 1488, 42),
    ...shell.slice(1),
  ],
};
// Lunar relay. Reduced gravity only changes the falling acceleration of actors.
const orbit = {
  id: "orbit",
  name: "Орбита",
  code: "61",
  color: "#ffad75",
  outdoor: true,
  frontier: true,
  gravity: 1100,
  route:
    "A и D у баз. B и C на двух башнях. В слабой гравитации можно перепрыгнуть шахту.",
  team: "Прыгайте с края. Здесь прыжок выше и дольше. Ящики на мосту прикрывают от огня.",
  spawns: [
    [161, 815],
    [358, 815],
    [332, 989],
  ],
  sites: [
    [386, 1, 86, 1],
    [949, 6, 81, 1.5],
    [1651, 8, 81, 1.5],
    [2214, 2, 86, 1],
  ],
  shafts: [
    [539, 813],
    [1787, 2061],
  ],
  floors: [
    shell[0],
    ...pair(slab(0, 815, 539, 49, "bay")),
    ...pair(slab(0, 864, 198, 125, "base")),
    ...pair(slab(813, 812, 845, 52), ramp(845, 812, 1053, 685, 51)),
    slab(1053, 685, 1547, 52),
    ...pair(
      slab(895, 877, 981, 62, "vent"),
      slab(895, 817, 981, 60, "wall"),
      slab(1121, 627, 1182, 58, "cargo"),
      slab(0, 575, 296, 49, "bay"),
      slab(531, 421, 822, 37),
      slab(92, 313, 297, 42),
      ramp(297, 313, 436, 247, 42),
      slab(436, 247, 609, 42),
      slab(712, 185, 923, 52, "bay"),
    ),
    slab(1156, 317, 1444, 36),
    ...shell.slice(1),
  ],
};
// Thalassa is a cutaway through a pressure hull. Main concourse, diving
// wells and return line are continuous rooms. Two access gaps at the docks
// lead up to the observation gallery and the maintenance passages in the roof.
const width = 4680;
const wings = (...parts) => [
  ...parts,
  ...parts.map(([x, y, u, v, d, k]) => [width - u, v, width - x, y, d, k]),
];
const tide = {
  id: "tide",
  name: "Таласса",
  code: "13",
  color: "#53dfcf",
  width,
  route:
    "A и E у шлюзов, B и D в доках. Поднимитесь по лестнице к C в зале со скатом.",
  team: "Перепрыгните люк в конце шлюза. Верхняя галерея ведёт в зал, нижний тоннель проходит под ним.",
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
    [523, 1, 87, 0.9],
    [1287, 3, 92, 1.3],
    [2340, 7, 118, 2],
    [3393, 4, 92, 1.3],
    [4157, 2, 87, 0.9],
  ],
  floors: [
    slab(0, 989, width, 150, "base"),
    ...wings(slab(0, 820, 820, 52, "bay")),
    ...wings(slab(1010, 817, 1590, 52, "bay")),
    ...wings(ramp(1590, 817, 1830, 693, 52)),
    slab(1830, 693, 2850, 60, "bay"),
    ...wings(
      slab(0, 872, 185, 117, "base"),
      slab(1245, 869, 1330, 70, "vent"),
      slab(1474, 765, 1548, 52, "cargo"),
      slab(1975, 636, 2036, 57, "cargo"),
      slab(0, 471, 537, 67, "bay"),
      slab(727, 649, 1035, 48),
      ramp(1035, 649, 1320, 493, 48),
      slab(1320, 493, 1702, 48, "bay"),
      slab(1822, 459, 1935, 46),
      ramp(1935, 459, 2155, 318, 46),
      slab(0, 222, 215, 58, "bay"),
      ramp(215, 222, 463, 295, 54),
      slab(463, 295, 835, 54),
      slab(1015, 302, 1290, 55, "bay"),
      ramp(1290, 302, 1488, 194, 50),
      slab(1488, 194, 1914, 50),
      slab(0, 34, 190, 188, "wall"),
      slab(1050, 238, 1150, 64, "cargo"),
      slab(-96, 34, 7, 955, "wall"),
    ),
    slab(2155, 318, 2525, 46, "bay"),
    slab(-96, -86, width + 96, 120, "roof"),
  ],
};
export const levels = [
  dock,
  mill,
  reactor,
  viaduct,
  polar,
  city,
  garden,
  orbit,
  tide,
];
export function centerSpawn(level) {
  return [
    (level.width ?? 2600) / 2,
    {
      tide: 989,
      dock: 639,
      mill: 989,
      reactor: 989,
      span: 989,
      polar: 989,
      city: 821,
      garden: 989,
      orbit: 989,
    }[level.id],
  ];
}
export const getLevel = (id) => levels.find((m) => m.id === id) ?? dock;
