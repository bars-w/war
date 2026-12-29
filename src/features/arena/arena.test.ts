import { describe, expect, test } from 'vitest';
import { centerSpawn, getLevel, levels } from './config';
import type { Floor, LevelConfig } from './config';

const kindSet = new Set([
  'base',
  'deck',
  'balcony',
  'gantry',
  'crane',
  'ring',
  'pocket',
  'cargo',
  'vent',
  'wall',
  'roof',
]);
const height = (floor: Floor, x: number): number => {
  const clamped = Math.max(floor[0], Math.min(floor[2], x));
  return floor[1] + ((floor[3] - floor[1]) * (clamped - floor[0])) / (floor[2] - floor[0]);
};
const supported = (level: LevelConfig, x: number, y: number): boolean => {
  const top = y - 66;
  let holds = false;
  for (const floor of level.floors) {
    if (x + 14 <= floor[0] + 1e-6 || x - 14 >= floor[2] - 1e-6) continue;
    const surface = height(floor, x);
    if (Math.abs(surface - y) < 1e-6) {
      holds = true;
      continue;
    }
    // Any other slab overlapping the 28-wide, 66-tall standing body blocks it.
    if (surface < y - 1e-6 && surface + floor[4] > top + 1e-6) return false;
  }
  return holds;
};

function fnv(payload: string): number {
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

describe('arena configuration', () => {
  test('keeps ridge first, default and byte-for-byte unchanged', () => {
    expect(levels.map((level) => level.id)).toEqual(['ridge', 'foundry', 'reactor']);
    expect(levels[0]).toBe(getLevel('ridge'));
    expect(getLevel(undefined)).toBe(getLevel('ridge'));
    expect(getLevel('missing')).toBe(getLevel('ridge'));
    expect(getLevel(404)).toBe(getLevel('ridge'));

    const ridge = getLevel('ridge');
    expect(ridge.id).toBe('ridge');
    expect(ridge.name).toBe('Небесный рубеж');
    expect(ridge.code).toBe('14');
    expect(ridge.color).toBe('#ffb457');
    expect(ridge.width).toBe(4680);
    expect(ridge.spawns).toEqual([
      [166, 820],
      [422, 820],
      [302, 989],
    ]);
    expect(ridge.shafts).toEqual([
      [820, 1010],
      [3670, 3860],
    ]);
    expect(ridge.sites).toEqual([
      [1510, 5, 92, 1],
      [2340, 8, 110, 2],
      [3220, 10, 92, 1],
    ]);
    expect(ridge.pads).toEqual([
      [620, 820, true],
      [4060, 820, true],
    ]);
    expect(ridge.floors).toHaveLength(32);
    // Guards the complete ridge definition (geometry, elevation, kinds, routes,
    // copy) against accidental drift while a second arena is added.
    const payload = JSON.stringify({
      id: ridge.id,
      name: ridge.name,
      code: ridge.code,
      color: ridge.color,
      width: ridge.width,
      route: ridge.route,
      team: ridge.team,
      spawns: ridge.spawns,
      shafts: ridge.shafts,
      sites: ridge.sites,
      pads: ridge.pads,
      floors: ridge.floors,
    });
    expect(payload).toHaveLength(1405);
    expect(fnv(payload)).toBe(2339026540);
    expect(centerSpawn(ridge)).toEqual([2340, 989]);
  });

  test('registers a distinct, fully populated foundry level', () => {
    const foundry = getLevel('foundry');
    expect(foundry).not.toBe(getLevel('ridge'));
    expect(foundry.id).toBe('foundry');
    expect(foundry.name).toBe('Литейный двор');
    expect(foundry.code).toBe('27');
    expect(foundry.color).toBe('#ff7448');
    expect(foundry.width).toBe(5040);
    expect(foundry.route).toMatch(/вагранка/);
    expect(foundry.team).toMatch(/дымовые короба/);

    const ridge = getLevel('ridge');
    for (const key of ['id', 'name', 'code', 'color', 'width', 'route', 'team'] as const)
      expect(foundry[key], key).not.toBe(ridge[key]);
    expect(new Set(levels.map((level) => level.id)).size).toBe(levels.length);
    expect(new Set(levels.map((level) => level.code)).size).toBe(levels.length);
    expect(new Set(levels.map((level) => level.color)).size).toBe(levels.length);
    expect(new Set(levels.map((level) => level.width)).size).toBe(levels.length);

    expect(foundry.spawns.length).toBeGreaterThanOrEqual(3);
    expect(foundry.shafts.length).toBeGreaterThanOrEqual(2);
    expect(foundry.sites.length).toBeGreaterThanOrEqual(3);
    expect(foundry.pads.length).toBeGreaterThanOrEqual(2);
    expect(foundry.floors.length).toBeGreaterThanOrEqual(30);
    expect(foundry.floors.length).toBeLessThanOrEqual(50);
    expect(new Set(foundry.floors.map((floor) => floor[5]))).toEqual(
      new Set(['base', 'deck', 'balcony', 'gantry', 'crane', 'cargo', 'vent', 'wall', 'roof']),
    );
    for (const floor of foundry.floors) {
      expect(floor).toHaveLength(6);
      expect(floor.slice(0, 5).every(Number.isFinite)).toBe(true);
      expect(kindSet.has(floor[5])).toBe(true);
      expect(floor[2]).toBeGreaterThan(floor[0]);
      expect(floor[4]).toBeGreaterThan(0);
    }
    expect(centerSpawn(foundry)).toEqual([2520, 989]);
    // Foundry is wider, lower and flatter than ridge's 747-unit roof climb.
    const decks = foundry.floors.filter((floor) => ['deck', 'balcony', 'gantry', 'crane'].includes(floor[5]));
    const ridgeDecks = ridge.floors.filter((floor) =>
      ['deck', 'balcony', 'gantry', 'crane'].includes(floor[5]),
    );
    const highest = (list: readonly Floor[]): number =>
      Math.min(...list.map((floor) => Math.min(floor[1], floor[3])));
    expect(highest(decks)).toBe(560);
    expect(highest(ridgeDecks)).toBe(242);
    expect(decks.length).toBeGreaterThanOrEqual(12);
  });

  test('encloses foundry with walls, roof and a full-width casting floor', () => {
    const level = getLevel('foundry');
    const wall = level.floors.filter((floor) => floor[5] === 'wall');
    const roof = level.floors.filter((floor) => floor[5] === 'roof');
    const base = level.floors.filter((floor) => floor[5] === 'base');
    expect(wall).toHaveLength(2);
    expect(roof).toHaveLength(1);
    expect(base).toHaveLength(1);
    const left = wall.find((floor) => floor[0] < 0);
    const right = wall.find((floor) => floor[0] > 0);
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    if (left) {
      expect(left[0]).toBeLessThanOrEqual(-70);
      expect(left[2]).toBeGreaterThanOrEqual(7);
      expect(left[1]).toBeLessThanOrEqual(34);
      expect(left[1] + left[4]).toBeGreaterThanOrEqual(989);
    }
    if (right) {
      expect(right[0]).toBeLessThanOrEqual(level.width - 7);
      expect(right[2]).toBeGreaterThanOrEqual(level.width + 70);
      expect(right[1]).toBeLessThanOrEqual(34);
      expect(right[1] + right[4]).toBeGreaterThanOrEqual(989);
    }
    const ceiling = roof[0];
    expect(ceiling).toBeDefined();
    if (ceiling) {
      expect(ceiling[0]).toBeLessThanOrEqual(0);
      expect(ceiling[2]).toBeGreaterThanOrEqual(level.width);
      expect(ceiling[1]).toBeLessThanOrEqual(34);
      expect(ceiling[1] + ceiling[4]).toBeGreaterThanOrEqual(34);
    }
    const floor = base[0];
    expect(floor).toBeDefined();
    if (floor) {
      expect(floor[0]).toBe(0);
      expect(floor[2]).toBe(level.width);
      expect(floor[1]).toBe(989);
    }
    for (const slab of level.floors) {
      if (slab[5] === 'wall' || slab[5] === 'roof') continue;
      expect(slab[0]).toBeGreaterThanOrEqual(0);
      expect(slab[2]).toBeLessThanOrEqual(level.width);
    }
  });

  test('anchors foundry spawns, pads and centre spawn on solid, clear footing', () => {
    const level = getLevel('foundry');
    for (const [x, y] of level.spawns) {
      expect(supported(level, x, y), `spawn ${x},${y}`).toBe(true);
      expect(supported(level, level.width - x, y), `mirror spawn ${level.width - x},${y}`).toBe(true);
    }
    // Two elevated spawns above the casting floor, plus the undercroft spawn.
    expect(level.spawns).toEqual([
      [166, 820],
      [430, 820],
      [300, 989],
    ]);
    const [cx, cy] = centerSpawn(level);
    expect(supported(level, cx, cy)).toBe(true);
    // Third-team spawns sit 25 units either side of the centre point.
    expect(supported(level, cx - 25, cy)).toBe(true);
    expect(supported(level, cx + 25, cy)).toBe(true);
    for (const [x, y] of level.pads) {
      expect(supported(level, x, y), `pad ${x},${y}`).toBe(true);
      expect(
        level.floors.some(
          (floor) => x - 39 >= floor[0] && x + 39 <= floor[2] && Math.abs(height(floor, x) - y) < 1e-6,
        ),
      ).toBe(true);
    }
  });

  test('places every foundry site on a continuous, walkable platform band', () => {
    const level = getLevel('foundry');
    expect(level.sites).toHaveLength(3);
    expect(level.sites.map(([x]) => x)).toEqual([1730, 2520, 3310]);
    expect(level.sites[0]?.[0]).toBe(level.width - (level.sites[2]?.[0] ?? 0));
    for (const [index, [x, segment, radius, rate]] of level.sites.entries()) {
      const floor = level.floors[segment];
      expect(floor, `site ${index} segment`).toBeDefined();
      if (!floor) continue;
      expect(Number.isInteger(segment)).toBe(true);
      expect(radius).toBeGreaterThanOrEqual(80);
      expect(rate).toBeGreaterThan(0);
      expect(x).toBeGreaterThanOrEqual(floor[0] + radius);
      expect(x).toBeLessThanOrEqual(floor[2] - radius);
      expect(['cargo', 'vent', 'wall', 'roof', 'base']).not.toContain(floor[5]);
      const y = height(floor, x),
        slope = (floor[3] - floor[1]) / (floor[2] - floor[0]);
      for (const side of [-1, 1]) {
        const edgeX = x + side * radius,
          edgeY = y + side * radius * slope;
        expect(
          level.floors.some(
            (slab) => slab[0] <= edgeX && slab[2] >= edgeX && Math.abs(height(slab, edgeX) - edgeY) < 1e-6,
          ),
          `site ${index} edge ${side}`,
        ).toBe(true);
      }
      for (const sample of [-radius, -radius / 2, 0, radius / 2, radius]) {
        expect(supported(level, x + sample, y + sample * slope), `site ${index} at ${sample}`).toBe(true);
      }
    }
    // Two matching furnace terraces and the lower central casting court.
    const hostFloor = (site: number): Floor => {
      const segment = level.sites[site]?.[1];
      const floor = segment === undefined ? undefined : level.floors[segment];
      if (!floor) throw new Error(`missing host floor for site ${site}`);
      return floor;
    };
    expect(height(hostFloor(0), 1730)).toBe(682);
    expect(height(hostFloor(1), 2520)).toBe(842);
    expect(height(hostFloor(2), 3310)).toBe(682);
  });

  test('keeps both foundry wells open from the start decks down to the casting floor', () => {
    const level = getLevel('foundry');
    expect(level.shafts).toEqual([
      [800, 990],
      [4050, 4240],
    ]);
    for (const [start, end] of level.shafts) {
      expect(start).toBeLessThan(end);
      expect(start).toBeGreaterThan(0);
      expect(end).toBeLessThan(level.width);
      const middle = (start + end) / 2;
      for (const slab of level.floors) {
        if (slab[5] === 'base' || slab[5] === 'wall' || slab[5] === 'roof') continue;
        expect(
          slab[2] <= start + 1e-6 || slab[0] >= end - 1e-6,
          `well ${start}-${end} blocked by ${slab.join(',')}`,
        ).toBe(true);
      }
      // A walker at the well mouth must fall onto the casting floor.
      const feet = { x: middle, y: 830 };
      expect(supported(level, feet.x, feet.y)).toBe(false);
      expect(supported(level, middle, 989)).toBe(true);
    }
    // The croc tunnels under the central deck are 50 units high: a crouched
    // fighter (44) fits, a standing one (66) is stopped at the lips.
    const vents = level.floors.filter((floor) => floor[5] === 'vent');
    expect(vents).toHaveLength(2);
    for (const vent of vents) {
      const underside = height(vent, (vent[0] + vent[2]) / 2) + vent[4];
      expect(989 - underside).toBe(50);
    }
  });

  test('registers a distinct, compact reactor containment level', () => {
    const reactor = getLevel('reactor');
    expect(reactor.id).toBe('reactor');
    expect(reactor.name).toBe('Реакторный контур');
    expect(reactor.code).toBe('31');
    expect(reactor.color).toBe('#4fe3ff');
    expect(reactor.width).toBe(4480);
    expect(reactor.route).toMatch(/центральная корона/);
    expect(reactor.team).toMatch(/верхние кольца/);
    for (const other of [getLevel('ridge'), getLevel('foundry')]) {
      for (const key of ['id', 'name', 'code', 'color', 'width', 'route', 'team'] as const)
        expect(reactor[key], `${key} vs ${other.id}`).not.toBe(other[key]);
    }
    expect(levels).toHaveLength(3);
    expect(new Set(levels.map((level) => level.id)).size).toBe(3);
    expect(new Set(levels.map((level) => level.code)).size).toBe(3);
    expect(new Set(levels.map((level) => level.color)).size).toBe(3);
    expect(new Set(levels.map((level) => level.width)).size).toBe(3);
    expect(getLevel('reactor')).toBe(reactor);
    expect(getLevel('unknown')).toBe(getLevel('ridge'));
    expect(getLevel(undefined)).toBe(getLevel('ridge'));
    expect(centerSpawn(reactor)).toEqual([2240, 989]);

    expect(reactor.spawns.length).toBeGreaterThanOrEqual(3);
    expect(reactor.shafts.length).toBeGreaterThanOrEqual(2);
    expect(reactor.sites.length).toBeGreaterThanOrEqual(3);
    expect(reactor.pads.length).toBeGreaterThanOrEqual(2);
    expect(reactor.floors.length).toBeGreaterThanOrEqual(30);
    expect(reactor.floors.length).toBeLessThanOrEqual(45);
    expect(reactor.floors).toHaveLength(31);
    expect(new Set(reactor.floors.map((floor) => floor[5]))).toEqual(
      new Set(['base', 'deck', 'pocket', 'ring', 'cargo', 'vent', 'wall', 'roof']),
    );
    for (const floor of reactor.floors) {
      expect(floor).toHaveLength(6);
      expect(floor.slice(0, 5).every(Number.isFinite)).toBe(true);
      expect(kindSet.has(floor[5])).toBe(true);
      expect(floor[2]).toBeGreaterThan(floor[0]);
      expect(floor[4]).toBeGreaterThan(0);
    }
    const walkableKinds = ['deck', 'pocket', 'ring', 'balcony', 'gantry', 'crane'];
    const walkable = (level: LevelConfig): readonly Floor[] =>
      level.floors.filter((floor) => walkableKinds.includes(floor[5]));
    const deepest = (level: LevelConfig): number =>
      Math.max(...walkable(level).map((floor) => Math.max(floor[1], floor[3])));
    const highest = (level: LevelConfig): number =>
      Math.min(...walkable(level).map((floor) => Math.min(floor[1], floor[3])));
    // Reactor is narrower than both arenas and spans a third height profile:
    // the side boxes sit at 706, the crown rises to 594 and the ring galleries
    // hang at 470; lower decks reach 840 (between foundry's 842 and ridge's 820).
    expect(reactor.width).toBeLessThan(getLevel('ridge').width);
    expect(reactor.width).toBeLessThan(getLevel('foundry').width);
    expect(deepest(reactor)).toBe(840);
    expect(deepest(getLevel('foundry'))).toBe(842);
    expect(highest(reactor)).toBe(470);
    expect(highest(getLevel('foundry'))).toBe(560);
    expect(reactor.pads).toHaveLength(4);
    expect(reactor.pads).toEqual([
      [620, 840, true],
      [3860, 840, true],
      [1884, 706, true],
      [2596, 706, true],
    ]);
  });

  test('encloses reactor with walls, roof and a full-width base deck', () => {
    const level = getLevel('reactor');
    const wall = level.floors.filter((floor) => floor[5] === 'wall');
    const roof = level.floors.filter((floor) => floor[5] === 'roof');
    const base = level.floors.filter((floor) => floor[5] === 'base');
    expect(wall).toHaveLength(2);
    expect(roof).toHaveLength(1);
    expect(base).toHaveLength(1);
    const left = wall.find((floor) => floor[0] < 0);
    const right = wall.find((floor) => floor[0] > 0);
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    if (left) {
      expect(left[0]).toBeLessThanOrEqual(-70);
      expect(left[2]).toBeGreaterThanOrEqual(7);
      expect(left[1]).toBeLessThanOrEqual(34);
      expect(left[1] + left[4]).toBeGreaterThanOrEqual(989);
    }
    if (right) {
      expect(right[0]).toBeLessThanOrEqual(level.width - 7);
      expect(right[2]).toBeGreaterThanOrEqual(level.width + 70);
      expect(right[1]).toBeLessThanOrEqual(34);
      expect(right[1] + right[4]).toBeGreaterThanOrEqual(989);
    }
    const ceiling = roof[0];
    expect(ceiling).toBeDefined();
    if (ceiling) {
      expect(ceiling[0]).toBeLessThanOrEqual(0);
      expect(ceiling[2]).toBeGreaterThanOrEqual(level.width);
      expect(ceiling[1]).toBeLessThanOrEqual(34);
      expect(ceiling[1] + ceiling[4]).toBeGreaterThanOrEqual(34);
    }
    const floor = base[0];
    expect(floor).toBeDefined();
    if (floor) {
      expect(floor[0]).toBe(0);
      expect(floor[2]).toBe(level.width);
      expect(floor[1]).toBe(989);
    }
    for (const slab of level.floors) {
      if (slab[5] === 'wall' || slab[5] === 'roof') continue;
      expect(slab[0]).toBeGreaterThanOrEqual(0);
      expect(slab[2]).toBeLessThanOrEqual(level.width);
    }
  });

  test('anchors reactor spawns, all four pads and centre spawn on solid, clear footing', () => {
    const level = getLevel('reactor');
    expect(level.spawns).toEqual([
      [166, 840],
      [430, 840],
      [300, 989],
    ]);
    for (const [x, y] of level.spawns) {
      expect(supported(level, x, y), `spawn ${x},${y}`).toBe(true);
      expect(supported(level, level.width - x, y), `mirror spawn ${level.width - x},${y}`).toBe(true);
    }
    const [cx, cy] = centerSpawn(level);
    expect(supported(level, cx, cy)).toBe(true);
    expect(supported(level, cx - 25, cy)).toBe(true);
    expect(supported(level, cx + 25, cy)).toBe(true);
    for (const [x, y] of level.pads) {
      expect(supported(level, x, y), `pad ${x},${y}`).toBe(true);
      expect(
        level.floors.some(
          (floor) => x - 39 >= floor[0] && x + 39 <= floor[2] && Math.abs(height(floor, x) - y) < 1e-6,
        ),
        `pad deck ${x},${y}`,
      ).toBe(true);
    }
    // The two pod pads sit on the side boxes, the two start pads on the decks.
    expect(
      level.floors.some((floor) => floor[0] <= 620 - 39 && floor[2] >= 620 + 39 && floor[1] === 840),
    ).toBe(true);
    expect(
      level.floors.some((floor) => floor[0] <= 1884 - 39 && floor[2] >= 1884 + 39 && floor[1] === 706),
    ).toBe(true);
  });

  test('places reactor sites on a convex crown: terraces below, centre highest', () => {
    const level = getLevel('reactor');
    expect(level.sites).toEqual([
      [1750, 9, 88, 1],
      [2240, 13, 100, 2],
      [2730, 10, 88, 1],
    ]);
    expect(level.sites[0]?.[0]).toBe(level.width - (level.sites[2]?.[0] ?? 0));
    for (const [index, [x, segment, radius, rate]] of level.sites.entries()) {
      const floor = level.floors[segment];
      expect(floor, `site ${index} segment`).toBeDefined();
      if (!floor) continue;
      expect(Number.isInteger(segment)).toBe(true);
      expect(radius).toBeGreaterThanOrEqual(80);
      expect(rate).toBeGreaterThan(0);
      expect(x).toBeGreaterThanOrEqual(floor[0] + radius);
      expect(x).toBeLessThanOrEqual(floor[2] - radius);
      expect(['cargo', 'vent', 'wall', 'roof', 'base']).not.toContain(floor[5]);
      const y = height(floor, x),
        slope = (floor[3] - floor[1]) / (floor[2] - floor[0]);
      for (const side of [-1, 1]) {
        const edgeX = x + side * radius,
          edgeY = y + side * radius * slope;
        expect(
          level.floors.some(
            (slab) => slab[0] <= edgeX && slab[2] >= edgeX && Math.abs(height(slab, edgeX) - edgeY) < 1e-6,
          ),
          `site ${index} edge ${side}`,
        ).toBe(true);
      }
      for (const sample of [-radius, -radius / 2, 0, radius / 2, radius]) {
        expect(supported(level, x + sample, y + sample * slope), `site ${index} at ${sample}`).toBe(true);
      }
    }
    const y = (site: number): number => {
      const floor = level.floors[level.sites[site]?.[1] ?? -1];
      const x = level.sites[site]?.[0] ?? 0;
      if (!floor) throw new Error(`missing reactor site ${site}`);
      return height(floor, x);
    };
    expect(y(0)).toBe(706);
    expect(y(1)).toBe(594);
    expect(y(2)).toBe(706);
    // Convex profile: the centre is higher than both boxes, unlike foundry's
    // sunk central court and ridge's ascending objective order.
    expect(y(1)).toBeLessThan(y(0));
    expect(y(1)).toBeLessThan(y(2));
  });

  test('keeps reactor wells open, vents crouch-high and ring galleries above their boxes', () => {
    const level = getLevel('reactor');
    expect(level.shafts).toEqual([
      [760, 970],
      [3510, 3720],
    ]);
    for (const [start, end] of level.shafts) {
      expect(start).toBeLessThan(end);
      expect(start).toBeGreaterThan(0);
      expect(end).toBeLessThan(level.width);
      const middle = (start + end) / 2;
      for (const slab of level.floors) {
        if (slab[5] === 'base' || slab[5] === 'wall' || slab[5] === 'roof') continue;
        expect(
          slab[2] <= start + 1e-6 || slab[0] >= end - 1e-6,
          `well ${start}-${end} blocked by ${slab.join(',')}`,
        ).toBe(true);
      }
      expect(supported(level, middle, 846)).toBe(false);
      expect(supported(level, middle, 989)).toBe(true);
    }
    const vents = level.floors.filter((floor) => floor[5] === 'vent');
    expect(vents).toHaveLength(2);
    for (const vent of vents) {
      const underside = height(vent, (vent[0] + vent[2]) / 2) + vent[4];
      expect(989 - underside).toBe(50);
      // The vent hangs directly under a landing deck at y=840.
      expect(
        level.floors.some((floor) => floor[1] === 840 && floor[0] <= vent[0] && floor[2] >= vent[2]),
      ).toBe(true);
    }
    const rings = level.floors.filter((floor) => floor[5] === 'ring');
    expect(rings).toHaveLength(2);
    for (const ring of rings) {
      expect(ring[1]).toBe(470);
      // A box deck lies below each ring with at least 194 units of headroom.
      const below = level.floors.find(
        (floor) => floor[5] === 'deck' && floor[1] === 706 && floor[0] <= ring[0] && floor[2] >= ring[0],
      );
      expect(below).toBeDefined();
      if (below) expect(below[1] - (ring[1] + ring[4])).toBeGreaterThanOrEqual(194);
    }
    const pockets = level.floors.filter((floor) => floor[5] === 'pocket');
    expect(pockets).toHaveLength(2);
    for (const pocket of pockets) {
      const start = level.floors.find(
        (floor) => floor[5] === 'deck' && floor[1] === 840 && floor[0] <= pocket[0] && floor[2] >= pocket[2],
      );
      expect(start).toBeDefined();
    }
  });
});
