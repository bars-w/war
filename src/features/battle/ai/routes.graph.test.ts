import { describe, expect, test } from 'vitest';
import { getLevel, levels } from '../../arena/config';
import type { LevelConfig } from '../../arena/config';
import { routeGraph } from './routes';
import type { RouteGraphInfo } from './routes';

const expected = {
  ridge: { runs: 11, walkableFloors: 24 },
  foundry: { runs: 9, walkableFloors: 17 },
  reactor: { runs: 8, walkableFloors: 16 },
} as const;

function walkable(kind: string): boolean {
  return kind !== 'wall' && kind !== 'roof' && kind !== 'vent' && kind !== 'cargo';
}

function reachable(graph: RouteGraphInfo, from: number): Set<number> {
  const out = new Map<number, number[]>();
  for (const run of graph.runs) out.set(run.id, []);
  for (const portal of graph.portals) out.get(portal.from)?.push(portal.to);
  const seen = new Set<number>([from]);
  const queue = [from];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    if (current === undefined) continue;
    for (const next of out.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

function runByRange(graph: RouteGraphInfo, x0: number, x1: number): number {
  const run = graph.runs.find(
    (candidate) => Math.abs(candidate.x0 - x0) < 0.5 && Math.abs(candidate.x1 - x1) < 0.5,
  );
  if (!run) throw new Error(`missing run ${x0}..${x1} on ${graph.levelId}`);
  return run.id;
}

function hasPortal(graph: RouteGraphInfo, kind: string, from: number, to: number, dir: -1 | 1): boolean {
  return graph.portals.some(
    (portal) => portal.kind === kind && portal.from === from && portal.to === to && portal.dir === dir,
  );
}

describe('generic platform graph', () => {
  for (const level of levels) {
    test(`${level.id} builds complete platform runs from floors without hardcoded coordinates`, () => {
      const spec = expected[level.id as keyof typeof expected];
      expect(spec).toBeDefined();
      if (!spec) return;
      const light = routeGraph(level, 'light'),
        heavy = routeGraph(level, 'heavy');
      expect(light.levelId).toBe(level.id);
      expect(light.speedClass).toBe('light');
      expect(heavy.speedClass).toBe('heavy');
      expect(light.runs).toHaveLength(spec.runs);
      expect(heavy.runs).toHaveLength(spec.runs);
      expect(light.runs.map((run) => [run.x0, run.x1, run.base])).toEqual(
        heavy.runs.map((run) => [run.x0, run.x1, run.base]),
      );

      const assigned = light.runs.flatMap((run) => run.floors);
      expect(new Set(assigned).size).toBe(assigned.length);
      expect(assigned).toHaveLength(spec.walkableFloors);
      const walkableIndexes = level.floors.flatMap((floor, index) => (walkable(floor[5]) ? [index] : []));
      expect([...assigned].sort((a, b) => a - b)).toEqual(walkableIndexes);
      for (const run of light.runs) {
        expect(run.x0).toBeLessThan(run.x1);
        expect(run.x0).toBeGreaterThanOrEqual(0);
        expect(run.x1).toBeLessThanOrEqual(level.width);
        expect(run.floors.length).toBeGreaterThan(0);
        for (const index of run.floors) {
          const floor = level.floors[index];
          expect(floor).toBeDefined();
          if (floor) {
            expect(walkable(floor[5])).toBe(true);
            expect(floor[0]).toBeGreaterThanOrEqual(run.x0 - 0.01);
            expect(floor[2]).toBeLessThanOrEqual(run.x1 + 0.01);
          }
        }
        for (const pad of run.pads) {
          expect(pad[0]).toBeGreaterThanOrEqual(run.x0);
          expect(pad[0]).toBeLessThanOrEqual(run.x1);
        }
      }
      const bases = light.runs.filter((run) => run.base);
      expect(bases).toHaveLength(1);
      const base = bases[0];
      expect(base?.x0).toBe(0);
      expect(base?.x1).toBe(level.width);
      expect(light.runs.reduce((sum, run) => sum + run.pads.length, 0)).toBe(level.pads.length);
    });

    for (const speedClass of ['light', 'heavy'] as const) {
      test(`${level.id} ${speedClass} graph is strongly connected with valid portals`, () => {
        const graph = routeGraph(level, speedClass);
        const baseRun = graph.runs.find((run) => run.base);
        expect(baseRun).toBeDefined();
        // Light bots reach every platform run. Heavy cargo bots are only
        // required to connect the main fighting surfaces (base, start decks,
        // site routes); some upper showpieces (foundry crane) are light-only.
        const trunk = new Set<number>(baseRun ? [baseRun.id] : []);
        for (const [, segment] of level.sites) {
          const host = graph.runs.find((run) => run.floors.includes(segment));
          if (host) trunk.add(host.id);
        }
        for (const [sx, sy] of level.spawns) {
          const host = graph.runs.find((run) => {
            if (sx < run.x0 - 0.5 || sx > run.x1 + 0.5) return false;
            return run.floors.some((index) => {
              const floor = level.floors[index];
              if (!floor) return false;
              const fx = Math.max(floor[0], Math.min(floor[2], sx));
              const fy = floor[1] + ((floor[3] - floor[1]) * (fx - floor[0])) / (floor[2] - floor[0]);
              return Math.abs(fy - sy) <= 2;
            });
          });
          if (host) trunk.add(host.id);
        }
        const targets = speedClass === 'light' ? graph.runs.map((run) => run.id) : [...trunk];
        for (const run of graph.runs) {
          if (speedClass === 'heavy' && !trunk.has(run.id)) continue;
          const seen = reachable(graph, run.id);
          for (const target of targets) {
            expect(seen.has(target), `${level.id} ${speedClass} run ${run.id} -> ${target}`).toBe(true);
          }
        }
        const kinds = new Set<string>();
        for (const portal of graph.portals) {
          kinds.add(portal.kind);
          const from = graph.runs[portal.from],
            to = graph.runs[portal.to];
          expect(from).toBeDefined();
          expect(to).toBeDefined();
          if (!from || !to) continue;
          expect(portal.from).not.toBe(portal.to);
          expect(portal.fromX).toBeGreaterThanOrEqual(from.x0 - 14.5);
          expect(portal.fromX).toBeLessThanOrEqual(from.x1 + 14.5);
          expect(portal.toX).toBeGreaterThanOrEqual(to.x0 - 0.5);
          expect(portal.toX).toBeLessThanOrEqual(to.x1 + 0.5);
          expect(Math.sign(portal.toX - portal.fromX)).toBe(portal.dir);
          expect(portal.weight).toBeGreaterThan(0);
          expect(Number.isFinite(portal.weight)).toBe(true);
        }
        const requiredKinds =
          level.id === 'ridge'
            ? speedClass === 'light'
              ? ['gap', 'climb', 'drop', 'pad']
              : ['climb', 'drop']
            : speedClass === 'light'
              ? ['gap', 'climb', 'drop', 'leap', 'pad']
              : ['climb', 'drop', 'leap'];
        for (const required of requiredKinds) expect(kinds.has(required), required).toBe(true);
        if (speedClass === 'light') {
          const counts = (kind: string): number =>
            graph.portals.filter((portal) => portal.kind === kind).length;
          expect(counts('climb')).toBeGreaterThanOrEqual(4);
          expect(counts('gap')).toBeGreaterThanOrEqual(4);
          expect(counts('drop')).toBeGreaterThanOrEqual(6);
        }
      });
    }
  }

  test('caches compiled graphs per level object and speed class', () => {
    const ridge = getLevel('ridge');
    const first = routeGraph(ridge, 'light'),
      second = routeGraph(ridge, 'light'),
      heavy = routeGraph(ridge, 'heavy');
    expect(first.portals).toBe(second.portals);
    expect(first.portals).not.toBe(heavy.portals);
    // A freshly cloned config object gets its own compiled entry.
    const clone: LevelConfig = { ...ridge, floors: [...ridge.floors] };
    expect(routeGraph(clone, 'light').portals).not.toBe(first.portals);
    expect(routeGraph(clone, 'light').runs.length).toBe(first.runs.length);
  });

  test('ridge keeps its well climbs, gap jumps and roof pad flights', () => {
    const ridge = getLevel('ridge');
    for (const speedClass of ['light', 'heavy'] as const) {
      const graph = routeGraph(ridge, speedClass);
      const base = runByRange(graph, 0, 4680),
        startL = runByRange(graph, 0, 820),
        startR = runByRange(graph, 3860, 4680),
        main = runByRange(graph, 1010, 3670);
      // Left well [820,1010]: base ↔ startL/main climbs/jumps.
      if (speedClass === 'light') {
        expect(hasPortal(graph, 'gap', startL, main, 1)).toBe(true);
        expect(hasPortal(graph, 'gap', main, startL, -1)).toBe(true);
        expect(hasPortal(graph, 'gap', main, startR, 1)).toBe(true);
        expect(hasPortal(graph, 'gap', startR, main, -1)).toBe(true);
        // Pad flights from both start decks onto the upper roofs.
        const pads = graph.portals.filter((portal) => portal.kind === 'pad' && portal.from === startL);
        expect(pads.length).toBeGreaterThanOrEqual(2);
        expect(graph.portals.some((portal) => portal.kind === 'pad' && portal.from === startR)).toBe(true);
      }
      for (const deck of [startL, startR, main]) {
        expect(hasPortal(graph, 'climb', base, deck, deck === startL ? -1 : 1)).toBe(true);
        expect(hasPortal(graph, 'drop', deck, base, deck === startR ? -1 : 1)).toBe(true);
      }
    }
  });

  test('foundry connects its mezzanine, lofts and crane through leaps, gaps and pads', () => {
    const foundry = getLevel('foundry');
    for (const speedClass of ['light', 'heavy'] as const) {
      const graph = routeGraph(foundry, speedClass);
      const main = runByRange(graph, 990, 4050),
        loftL = runByRange(graph, 1820, 2120),
        loftR = runByRange(graph, 2920, 3220);
      expect(hasPortal(graph, 'leap', main, loftL, 1)).toBe(true);
      expect(hasPortal(graph, 'leap', main, loftR, -1)).toBe(true);
    }
    const light = routeGraph(foundry, 'light');
    const startL = runByRange(light, 0, 800),
      startR = runByRange(light, 4240, 5040),
      balconyL = runByRange(light, 200, 500),
      balconyR = runByRange(light, 4540, 4840),
      loftL = runByRange(light, 1820, 2120),
      crane = runByRange(light, 2360, 2680);
    expect(hasPortal(light, 'pad', startL, balconyL, -1)).toBe(true);
    expect(hasPortal(light, 'pad', startR, balconyR, 1)).toBe(true);
    expect(hasPortal(light, 'gap', loftL, crane, 1)).toBe(true);
    expect(reachable(light, loftL).has(crane)).toBe(true);
  });

  test('reactor connects boxes, crown, pockets and rings; ring entry needs the pod pads for bots', () => {
    for (const speedClass of ['light', 'heavy'] as const) {
      const graph = routeGraph(getLevel('reactor'), speedClass);
      const main = runByRange(graph, 970, 3510),
        startL = runByRange(graph, 0, 760),
        startR = runByRange(graph, 3720, 4480),
        pocketL = runByRange(graph, 120, 400),
        pocketR = runByRange(graph, 4080, 4360),
        ringL = runByRange(graph, 1580, 1840),
        ringR = runByRange(graph, 2640, 2900);
      for (const target of [pocketL, pocketR, ringL, ringR])
        expect(reachable(graph, main).has(target)).toBe(true);
      expect(hasPortal(graph, 'leap', startL, pocketL, 1)).toBe(true);
      expect(hasPortal(graph, 'leap', startR, pocketR, -1)).toBe(true);
      if (speedClass === 'light') {
        expect(hasPortal(graph, 'gap', startL, main, 1)).toBe(true);
        expect(hasPortal(graph, 'gap', main, startR, 1)).toBe(true);
        // Slow bots cannot clear the 220-unit crown leap (rise 124), so the
        // pod pads are the guaranteed light-class entrance to both rings.
        expect(hasPortal(graph, 'pad', main, ringL, -1)).toBe(true);
        expect(hasPortal(graph, 'pad', main, ringR, 1)).toBe(true);
      }
      expect(graph.portals.some((portal) => portal.kind === 'leap' && portal.to === ringL)).toBe(false);
    }
  });

  test('foundry and reactor graphs mirror around the arena centre', () => {
    for (const id of ['foundry', 'reactor'] as const) {
      const level = getLevel(id);
      for (const speedClass of ['light', 'heavy'] as const) {
        const graph = routeGraph(level, speedClass);
        const mirrorRun = new Map<number, number>();
        for (const run of graph.runs) {
          const partner = graph.runs.find(
            (candidate) =>
              Math.abs(candidate.x0 - (level.width - run.x1)) < 0.5 &&
              Math.abs(candidate.x1 - (level.width - run.x0)) < 0.5,
          );
          expect(partner, `${id} run ${run.x0}..${run.x1}`).toBeDefined();
          if (partner) mirrorRun.set(run.id, partner.id);
        }
        for (const portal of graph.portals) {
          const from = mirrorRun.get(portal.from),
            to = mirrorRun.get(portal.to);
          expect(from).toBeDefined();
          expect(to).toBeDefined();
          if (from === undefined || to === undefined) continue;
          const mirrored = graph.portals.some(
            (candidate) =>
              candidate.kind === portal.kind &&
              candidate.from === from &&
              candidate.to === to &&
              candidate.dir === -portal.dir &&
              Math.abs(candidate.fromX - (level.width - portal.fromX)) <= 6 &&
              Math.abs(candidate.toX - (level.width - portal.toX)) <= 6,
          );
          expect(mirrored, `${id} ${speedClass} mirror of ${portal.kind} ${portal.from}->${portal.to}`).toBe(
            true,
          );
        }
      }
    }
  });
});
