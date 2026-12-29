import { pace as heroPace } from '../../../data/data';
import type { LaunchPad, LevelConfig } from '../../arena/config';
import type { BotCommand } from '../match/model';

export interface RouteActor {
  x: number;
  y: number;
  ground: boolean;
  route: number | null;
  cargo?: { readonly value: number } | null;
  level: LevelConfig;
}

export interface RouteGoal {
  x: number;
  y: number;
}

export type RouteSpeedClass = 'light' | 'heavy';
export type RoutePortalKind = 'gap' | 'leap' | 'climb' | 'drop' | 'pad';

/** Public, plain snapshot of the generated platform graph (used by route tests). */
export interface RouteRunInfo {
  readonly id: number;
  readonly x0: number;
  readonly x1: number;
  readonly base: boolean;
  readonly floors: readonly number[];
  readonly pads: readonly LaunchPad[];
}

export interface RoutePortalInfo {
  readonly id: number;
  readonly kind: RoutePortalKind;
  readonly from: number;
  readonly to: number;
  readonly dir: -1 | 1;
  readonly fromX: number;
  readonly toX: number;
  readonly weight: number;
}

export interface RouteGraphInfo {
  readonly levelId: string;
  readonly speedClass: RouteSpeedClass;
  readonly runs: readonly RouteRunInfo[];
  readonly portals: readonly RoutePortalInfo[];
}

type ObstacleKind = 'cargo' | 'vent';

interface RunObstacle {
  readonly kind: ObstacleKind;
  readonly x0: number;
  readonly x1: number;
  readonly top: number;
  readonly bottom: number;
}

interface RunSpan {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

interface Run {
  readonly id: number;
  readonly x0: number;
  readonly x1: number;
  readonly base: boolean;
  readonly floors: readonly number[];
  readonly spans: readonly RunSpan[];
  readonly obstacles: RunObstacle[];
  readonly pads: LaunchPad[];
}

interface Portal {
  readonly id: number;
  readonly kind: RoutePortalKind;
  readonly from: number;
  readonly to: number;
  readonly dir: -1 | 1;
  readonly fromX: number;
  readonly toX: number;
  readonly weight: number;
  /** How early (before the lip) the bot should press jump for a gap leap. */
  readonly lead: number;
}

interface CompiledGraph {
  readonly levelId: string;
  readonly speedClass: RouteSpeedClass;
  readonly width: number;
  readonly baseY: number;
  readonly speed: number;
  readonly walkSpeed: number;
  readonly runs: readonly Run[];
  readonly portals: readonly Portal[];
  readonly outgoing: readonly (readonly number[])[];
  /** toGoal[portalId][runId]: remaining estimated seconds after landing via that portal. */
  readonly toGoal: readonly (readonly number[])[];
}

interface LocatedActor {
  readonly run: Run;
  readonly onObstacle: boolean;
}

interface DropLanding {
  readonly to: Run;
  readonly time: number;
  readonly x: number;
}

const { abs, max, min, sign, sqrt, exp } = Math;
const EPS = 0.01;

// Hero pace table lives in data/data.ts (h0..h3). Bots move with the 0.81 NPC
// factor and a heavy crystal halves speed, so one conservative envelope covers
// every bot of a class while remaining a valid lower bound for manual/trial
// actors driven through navigate().
const BOT_FACTOR = 0.81;
const LIGHT_SPEED = BOT_FACTOR * Math.min(...heroPace);
const HEAVY_SPEED = LIGHT_SPEED * 0.5;
const GRAVITY = 1510;
const JUMP_V = 780;
const PAD_V = 875;
const PAD_LIFT = 0.77;
const PAD_ACCEL = 895;
const PAD_GUIDE = 0.36;
const PAD_LIFT_RISE = PAD_V * PAD_LIFT - 0.5 * PAD_ACCEL * PAD_LIFT * PAD_LIFT;
const PAD_RESIDUAL_V = PAD_V - PAD_ACCEL * PAD_LIFT;
const PAD_APEX_RISE = PAD_LIFT_RISE + (PAD_RESIDUAL_V * PAD_RESIDUAL_V) / (2 * GRAVITY);
const PAD_STEER_START = PAD_LIFT - PAD_GUIDE;
const PAD_PENALTY = 2.2;
const MAX_DRIFT_LIGHT = (BOT_FACTOR * Math.max(...heroPace)) / 8 + 4;
const MAX_DRIFT_HEAVY = (BOT_FACTOR * Math.max(...heroPace) * 0.5) / 8 + 4;

const graphCache = new WeakMap<LevelConfig, Map<RouteSpeedClass, CompiledGraph>>();

function runHeight(run: Pick<Run, 'x0' | 'x1' | 'spans'>, x: number): number {
  const clamped = max(run.x0, min(run.x1, x));
  let best: RunSpan | undefined;
  for (const span of run.spans) {
    if (clamped >= span.x0 - EPS && clamped <= span.x1 + EPS) {
      best = span;
      break;
    }
  }
  if (!best) {
    const first = run.spans[0];
    if (!first) return 0;
    best = clamped <= first.x0 ? first : (run.spans[run.spans.length - 1] ?? first);
  }
  const width = best.x1 - best.x0;
  return width <= 1e-9 ? best.y0 : best.y0 + ((best.y1 - best.y0) * (clamped - best.x0)) / width;
}

function floorKindWalkable(kind: string): boolean {
  return kind !== 'wall' && kind !== 'roof' && kind !== 'vent' && kind !== 'cargo';
}

function buildRuns(level: LevelConfig): Run[] {
  const floors = level.floors;
  const parent = floors.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while ((parent[root] ?? root) !== root) root = parent[root] ?? root;
    let node = index;
    while ((parent[node] ?? node) !== root) {
      const next = parent[node] ?? root;
      parent[node] = root;
      node = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a),
      rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent[rb] = ra;
    else parent[ra] = rb;
  };
  const walkable = floors.map((floor) => floorKindWalkable(floor[5]));
  for (let i = 0; i < floors.length; i++) {
    const a = floors[i];
    if (!a || !walkable[i]) continue;
    for (let j = i + 1; j < floors.length; j++) {
      const b = floors[j];
      if (!b || !walkable[j]) continue;
      const touches =
        (abs(a[2] - b[0]) <= EPS && abs(a[3] - b[1]) <= EPS) ||
        (abs(b[2] - a[0]) <= EPS && abs(b[3] - a[1]) <= EPS);
      if (touches) union(i, j);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < floors.length; i++) {
    if (!walkable[i]) continue;
    const root = find(i),
      list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  }
  const partial = [...groups.values()].map((indexes) => {
    index0: {
      const spans: RunSpan[] = [];
      for (const index of indexes) {
        const f = floors[index];
        if (!f) break index0;
        spans.push({ x0: f[0], x1: f[2], y0: f[1], y1: f[3] });
      }
      spans.sort((a, b) => a.x0 - b.x0);
      const first = spans[0],
        last = spans[spans.length - 1];
      if (!first || !last) break index0;
      return {
        x0: first.x0,
        x1: last.x1,
        base: indexes.some((index) => floors[index]?.[5] === 'base'),
        floors: indexes.slice().sort((a, b) => (floors[a]?.[0] ?? 0) - (floors[b]?.[0] ?? 0)),
        spans,
        firstIndex: indexes[0] ?? 0,
      };
    }
    return undefined;
  });
  const ordered = partial.filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);
  ordered.sort((a, b) => a.x0 - b.x0 || a.firstIndex - b.firstIndex);
  const runs: Run[] = ordered.map((entry, id) => ({
    id,
    x0: entry.x0,
    x1: entry.x1,
    base: entry.base,
    floors: entry.floors,
    spans: entry.spans,
    obstacles: [],
    pads: [],
  }));
  const bySpanMid = (x: number, y: number, requireInside: boolean): Run | undefined => {
    let best: Run | undefined,
      bestDiff = 2.5;
    for (const run of runs) {
      if (requireInside && (x < run.x0 - EPS || x > run.x1 + EPS)) continue;
      const diff = abs(runHeight(run, x) - y);
      if (diff < bestDiff) {
        best = run;
        bestDiff = diff;
      }
    }
    return best;
  };
  for (const f of floors) {
    const [a, y, b, , depth, kind] = f;
    if (kind === 'cargo') {
      const cx = (a + b) / 2,
        host = bySpanMid(cx, y + depth, true);
      if (host) host.obstacles.push({ kind: 'cargo', x0: a, x1: b, top: y, bottom: y + depth });
    } else if (kind === 'vent') {
      for (const run of runs) {
        if (b < run.x0 || a > run.x1) continue;
        const cx = (a + b) / 2,
          surface = runHeight(run, cx),
          clearance = surface - (y + depth);
        // Hanging duct: blocks a standing body (66) on this walkable run but
        // leaves the 44-tall crouched body a pass.
        if (clearance >= 43 && clearance < 66 && y < surface - 2) {
          run.obstacles.push({ kind: 'vent', x0: a, x1: b, top: y, bottom: y + depth });
        }
      }
    }
  }
  for (const pad of level.pads) {
    const [px, py] = pad;
    for (const run of runs) {
      if (px < run.x0 || px > run.x1) continue;
      if (abs(runHeight(run, px) - py) <= 2.5) {
        run.pads.push(pad);
        break;
      }
    }
  }
  return runs;
}

function jumpDiscriminant(up: number): number {
  return JUMP_V * JUMP_V - 2 * GRAVITY * up;
}

/** Seconds from a grounded jump until descending through `up` units above the takeoff. */
function jumpAirTime(up: number): number {
  const disc = jumpDiscriminant(up);
  return disc < 0 ? Infinity : (JUMP_V + sqrt(disc)) / GRAVITY;
}

/** Seconds from takeoff to rise `up` units (the ceiling/lip clearance clock). */
function jumpRiseTime(up: number): number {
  const disc = jumpDiscriminant(up);
  return disc < 0 ? Infinity : (JUMP_V - sqrt(disc)) / GRAVITY;
}

function padAirTime(padY: number, targetY: number): number | undefined {
  const apexY = padY - PAD_APEX_RISE,
    postLiftY = padY - PAD_LIFT_RISE;
  if (targetY < apexY + 6) return undefined;
  const downward = targetY - postLiftY;
  const disc = PAD_RESIDUAL_V * PAD_RESIDUAL_V + 2 * GRAVITY * downward;
  if (disc < 0) return undefined;
  return PAD_LIFT + (PAD_RESIDUAL_V + sqrt(disc)) / GRAVITY;
}

function padSteerTravel(speed: number, flightTime: number): number {
  const steer = flightTime - PAD_STEER_START;
  if (steer <= 0) return 0;
  return speed * (steer - (1 - exp(-8 * steer)) / 8);
}

function obstaclePenalty(run: Run, xa: number, xb: number): number {
  const lo = min(xa, xb),
    hi = max(xa, xb);
  let penalty = 0;
  for (const obstacle of run.obstacles) {
    if (obstacle.x1 <= lo + 1 || obstacle.x0 >= hi - 1) continue;
    penalty += obstacle.kind === 'cargo' ? 0.55 : 0.4;
  }
  return penalty;
}

function walkCost(run: Run, xa: number, xb: number, walkSpeed: number): number {
  return abs(xb - xa) / walkSpeed + obstaclePenalty(run, xa, xb);
}

function buildPortals(level: LevelConfig, runs: readonly Run[], speedClass: RouteSpeedClass): Portal[] {
  const portals: Portal[] = [];
  const speed = speedClass === 'heavy' ? HEAVY_SPEED : LIGHT_SPEED;
  const driftMax = speedClass === 'heavy' ? MAX_DRIFT_HEAVY : MAX_DRIFT_LIGHT;
  const add = (
    kind: RoutePortalKind,
    from: Run,
    to: Run,
    dir: -1 | 1,
    fromX: number,
    toX: number,
    weight: number,
    lead = 0,
  ): void => {
    if (from.id === to.id) return;
    if (toX < to.x0 - 1 || toX > to.x1 + 1) return;
    // Collapse duplicate portals of the same kind between the same ordered pair.
    if (portals.some((p) => p.kind === kind && p.from === from.id && p.to === to.id && p.dir === dir)) return;
    portals.push({ id: portals.length, kind, from: from.id, to: to.id, dir, fromX, toX, weight, lead });
  };
  const width = level.width,
    base = runs.find((run) => run.base);

  // 1. Climbing out of the open wells from the base run to the adjacent decks.
  if (base) {
    for (const [rawA, rawB] of level.shafts) {
      const w0 = min(rawA, rawB),
        w1 = max(rawA, rawB),
        baseY = runHeight(base, (w0 + w1) / 2);
      if (w0 < 0 || w1 > width) continue;
      const takeoffLeft = w0 + 42,
        takeoffRight = w1 - 42;
      if (Math.abs(w1 - w0) < 90) continue;
      const columnOpen = (x: number): boolean =>
        !level.floors.some(
          (f) =>
            f[5] !== 'base' &&
            f[5] !== 'wall' &&
            f[5] !== 'roof' &&
            f[1] < baseY - 30 &&
            f[1] + f[4] > baseY - 260 &&
            f[0] - 14 < x &&
            f[2] + 14 > x,
        );
      for (const run of runs) {
        if (run.id === base.id || run.base) continue;
        // Left-adjacent run ends at the well's west lip; jump left onto it.
        if (abs(run.x1 - w0) <= 1.5) {
          const targetY = runHeight(run, run.x1);
          if (targetY < baseY - 190 || baseY - targetY < 30) continue;
          if (!columnOpen(takeoffLeft)) continue;
          const landX = max(run.x0, w0 - 67);
          add('climb', base, run, -1, takeoffLeft, landX, jumpAirTime(baseY - targetY) + 0.15);
        }
        // Right-adjacent run starts at the well's east lip; jump right onto it.
        if (abs(run.x0 - w1) <= 1.5) {
          const targetY = runHeight(run, run.x0);
          if (targetY < baseY - 190 || baseY - targetY < 30) continue;
          if (!columnOpen(takeoffRight)) continue;
          const landX = min(run.x1, w1 + 67);
          add('climb', base, run, 1, takeoffRight, landX, jumpAirTime(baseY - targetY) + 0.15);
        }
      }
    }
  }

  // 2. Straight leap across an open gap to another run (same or lower landing).
  for (const source of runs) {
    for (const target of runs) {
      if (source.id === target.id) continue;
      // Jump right.
      if (target.x0 > source.x1 + 4) {
        const gap = target.x0 - source.x1,
          takeoffY = runHeight(source, source.x1),
          landY = runHeight(target, target.x0),
          air = jumpAirTime(takeoffY - landY);
        if (Number.isFinite(air)) {
          const needed = gap - 12,
            reach = speed * air,
            inset = min(55, max(12, (target.x1 - target.x0) * 0.35)),
            toX = min(target.x1 - 2, target.x0 + inset);
          if (reach >= needed + 8 && toX > source.x1)
            add('gap', source, target, 1, source.x1, toX, air + 0.25, reach - needed - 4 >= 30 ? 24 : 0);
        }
      }
      // Jump left.
      if (target.x1 < source.x0 - 4) {
        const gap = source.x0 - target.x1,
          takeoffY = runHeight(source, source.x0),
          landY = runHeight(target, target.x1),
          air = jumpAirTime(takeoffY - landY);
        if (Number.isFinite(air)) {
          const needed = gap - 12,
            reach = speed * air,
            inset = min(55, max(12, (target.x1 - target.x0) * 0.35)),
            toX = max(target.x0 + 2, target.x1 - inset);
          if (reach >= needed + 8 && toX < source.x0)
            add('gap', source, target, -1, source.x0, toX, air + 0.25, reach - needed - 4 >= 30 ? 24 : 0);
        }
      }
    }
  }

  // 3. Leap up onto a slab that overhangs the source run (terrace → loft,
  // start deck → side pocket, …). The takeoff is far enough from the lip that
  // the head clears the underside before the body overlaps the slab.
  for (const source of runs) {
    if (source.base) continue;
    for (const target of runs) {
      if (source.id === target.id) continue;
      if (abs(target.x1 - target.x0) < 40) continue;
      const flatTarget = abs(runHeight(target, target.x0 + 6) - runHeight(target, target.x1 - 6)) < 0.5;
      if (!flatTarget) continue;
      const targetY = runHeight(target, (target.x0 + target.x1) / 2);
      for (const dir of [1, -1] as const) {
        if (dir === 1) {
          if (!(target.x0 > source.x0 + 4 && target.x0 <= source.x1)) continue;
        } else if (!(target.x1 < source.x1 - 4 && target.x1 >= source.x0)) continue;
        const landingCenter = (target.x0 + target.x1) / 2;
        let best: { takeoffX: number; toX: number; air: number; score: number } | undefined;
        const scanStart = dir === 1 ? 1 : 6,
          scanEnd = 280;
        for (let offset = scanStart; offset <= scanEnd; offset += 4) {
          const takeoffX = dir === 1 ? target.x0 - offset : target.x1 + offset;
          if (takeoffX < source.x0 + 0.5 || takeoffX > source.x1 - 0.5) continue;
          const takeoffY = runHeight(source, takeoffX),
            up = takeoffY - targetY;
          if (up <= 4) continue;
          const disc = jumpDiscriminant(up);
          if (disc < 0) continue;
          const rise = jumpRiseTime(up),
            air = jumpAirTime(up);
          if (!Number.isFinite(rise) || !Number.isFinite(air)) continue;
          if (dir === 1) {
            // Feet must be above the target top before the body reaches its lip.
            if (takeoffX + speed * rise > target.x0 - 14 - 8) continue;
          } else if (takeoffX - speed * rise < target.x1 + 14 + 8) continue;
          const landing = takeoffX + dir * speed * air;
          if (landing < target.x0 + 8 || landing > target.x1 - 8) continue;
          const toX = max(target.x0 + 24, min(target.x1 - 24, landing));
          const score = abs(landing - landingCenter) + abs(toX - takeoffX) * 0.01;
          if (!best || score < best.score) best = { takeoffX, toX, air, score };
        }
        if (best) add('leap', source, target, dir, best.takeoffX, best.toX, best.air + 0.4);
      }
    }
  }

  // 4. Deliberate walk-offs: simulate gravity from each end to find the run
  // that actually catches the falling body, then remember where to steer.
  for (const source of runs) {
    if (source.base) continue;
    for (const dir of [1, -1] as const) {
      const edge = dir === 1 ? source.x1 : source.x0;
      if (edge <= 24 || edge >= width - 24) continue;
      const landing = simulateDrop(source, runs, dir, speed, width);
      if (!landing) continue;
      const to = landing.to;
      if (!to.base) {
        const rangeLow = dir === 1 ? landing.x : landing.x - driftMax,
          rangeHigh = dir === 1 ? landing.x + driftMax : landing.x;
        if (rangeLow < to.x0 - 10 || rangeHigh > to.x1 + 10) continue;
      }
      add('drop', source, to, dir, edge, landing.x, landing.time + 0.12);
    }
  }

  // 5. Powered pads. A pad throws straight up (guided lift) and steering
  // begins near the top of the lift; only higher runs fully to one side of
  // the pad column are offered, with a landing aim just inside their lip.
  for (const source of runs) {
    for (const pad of source.pads) {
      if (!pad[2]) continue;
      const px = pad[0],
        py = runHeight(source, px),
        apexY = py - PAD_APEX_RISE;
      for (const target of runs) {
        if (target.id === source.id || target.base) continue;
        for (const dir of [1, -1] as const) {
          if (dir === 1 ? target.x0 < px + 18 : target.x1 > px - 18) continue;
          const inset = min(18, (target.x1 - target.x0) * 0.25);
          const toX = dir === 1 ? target.x0 + inset : target.x1 - inset;
          if (toX < target.x0 || toX > target.x1) continue;
          const targetY = runHeight(target, toX);
          if (targetY >= py - 24 || targetY < apexY + 6) continue;
          const flight = padAirTime(py, targetY);
          if (flight === undefined) continue;
          const reach = padSteerTravel(speed, flight),
            travel = (toX - px) * dir;
          if (travel <= 0 || reach < travel + 4) continue;
          add('pad', source, target, dir, px, toX, flight + PAD_PENALTY);
        }
      }
    }
  }
  return portals;
}

function simulateDrop(
  source: Run,
  runs: readonly Run[],
  dir: -1 | 1,
  speed: number,
  width: number,
): DropLanding | undefined {
  const edge = dir === 1 ? source.x1 : source.x0;
  let x = edge + dir * 14.05,
    y = runHeight(source, edge),
    v = 0;
  const dt = 1 / 120;
  for (let step = 1; step <= 420; step++) {
    const prevY = y;
    v += GRAVITY * dt;
    y += v * dt;
    x += dir * speed * dt;
    if (x < 21 || x > width - 21) return undefined;
    let best: Run | undefined,
      bestY = Infinity;
    for (const run of runs) {
      if (run.id === source.id) continue;
      if (x + 14 <= run.x0 - EPS || x - 14 >= run.x1 + EPS) continue;
      const surface = runHeight(run, x);
      if (prevY <= surface + 1e-6 && y >= surface - 1e-6 && surface < bestY) {
        best = run;
        bestY = surface;
      }
    }
    if (best) return { to: best, time: step * dt, x };
  }
  return undefined;
}

function compileGraph(level: LevelConfig, speedClass: RouteSpeedClass): CompiledGraph {
  const runs = buildRuns(level);
  const portals = buildPortals(level, runs, speedClass);
  const walkSpeed = speedClass === 'heavy' ? 120 : 260;
  const speed = speedClass === 'heavy' ? HEAVY_SPEED : LIGHT_SPEED;
  const outgoing: number[][] = runs.map(() => []);
  for (const portal of portals) outgoing[portal.from]?.push(portal.id);
  const count = portals.length;
  const incoming: { from: number; weight: number }[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < count; i++) {
    const landing = portals[i];
    if (!landing) continue;
    const run = runs[landing.to];
    if (!run) continue;
    for (const edgeId of outgoing[run.id] ?? []) {
      const edge = portals[edgeId];
      if (!edge) continue;
      incoming[edgeId]?.push({
        from: i,
        weight: walkCost(run, landing.toX, edge.fromX, walkSpeed) + edge.weight,
      });
    }
  }
  const toGoal: number[][] = Array.from({ length: count }, () =>
    new Array<number>(runs.length).fill(Infinity),
  );
  for (let goalRun = 0; goalRun < runs.length; goalRun++) {
    const dist = new Array<number>(count).fill(Infinity),
      done = new Array<boolean>(count).fill(false);
    for (let i = 0; i < count; i++) if (portals[i]?.to === goalRun) dist[i] = 0;
    for (let iteration = 0; iteration < count; iteration++) {
      let node = -1,
        best = Infinity;
      for (let i = 0; i < count; i++) {
        const value = dist[i] ?? Infinity;
        if (!done[i] && value < best) {
          best = value;
          node = i;
        }
      }
      if (node < 0) break;
      done[node] = true;
      for (const edge of incoming[node] ?? []) {
        const candidate = best + edge.weight;
        if (candidate < (dist[edge.from] ?? Infinity)) dist[edge.from] = candidate;
      }
    }
    for (let i = 0; i < count; i++) {
      const row = toGoal[i];
      if (row) row[goalRun] = dist[i] ?? Infinity;
    }
  }
  const baseY = (() => {
    const base = runs.find((run) => run.base);
    return base ? runHeight(base, (base.x0 + base.x1) / 2) : 989;
  })();
  return {
    levelId: level.id,
    speedClass,
    width: level.width,
    baseY,
    speed,
    walkSpeed,
    runs,
    portals,
    outgoing,
    toGoal,
  };
}

function compiledGraph(level: LevelConfig, speedClass: RouteSpeedClass): CompiledGraph {
  let byClass = graphCache.get(level);
  if (!byClass) {
    byClass = new Map();
    graphCache.set(level, byClass);
  }
  let graph = byClass.get(speedClass);
  if (!graph) {
    graph = compileGraph(level, speedClass);
    byClass.set(speedClass, graph);
  }
  return graph;
}

/** Generated graph description for tests and tooling (cached per level/config). */
export function routeGraph(level: LevelConfig, speedClass: RouteSpeedClass = 'light'): RouteGraphInfo {
  const graph = compiledGraph(level, speedClass);
  return {
    levelId: graph.levelId,
    speedClass,
    runs: graph.runs.map((run) => ({
      id: run.id,
      x0: run.x0,
      x1: run.x1,
      base: run.base,
      floors: run.floors,
      pads: run.pads,
    })),
    portals: graph.portals,
  };
}

function locateActor(graph: CompiledGraph, x: number, y: number): LocatedActor | undefined {
  let best: Run | undefined,
    bestDiff = 2.2;
  for (const run of graph.runs) {
    if (x < run.x0 - 14.01 || x > run.x1 + 14.01) continue;
    const diff = abs(runHeight(run, x) - y);
    if (diff < bestDiff) {
      best = run;
      bestDiff = diff;
    }
  }
  if (best) return { run: best, onObstacle: false };
  for (const run of graph.runs) {
    for (const obstacle of run.obstacles) {
      if (obstacle.kind !== 'cargo') continue;
      if (abs(obstacle.top - y) > 2.2) continue;
      if (x < obstacle.x0 - 14.01 || x > obstacle.x1 + 14.01) continue;
      return { run, onObstacle: true };
    }
  }
  // Last resort: closest run in the horizontal window, then overall nearest.
  let fallback: Run | undefined,
    fallbackScore = Infinity;
  for (const run of graph.runs) {
    const cx = max(run.x0, min(run.x1, x)),
      outside = abs(x - cx),
      score = outside * 3 + abs(runHeight(run, cx) - y);
    if (score < fallbackScore) {
      fallback = run;
      fallbackScore = score;
    }
  }
  return fallback ? { run: fallback, onObstacle: false } : undefined;
}

function locateGoal(graph: CompiledGraph, goal: RouteGoal): Run | undefined {
  let best: Run | undefined,
    bestScore = Infinity;
  for (const run of graph.runs) {
    const cx = max(run.x0, min(run.x1, goal.x)),
      outside = abs(goal.x - cx),
      heightDiff = abs(runHeight(run, cx) - goal.y);
    const score = outside * 1.6 + heightDiff;
    if (score < bestScore) {
      best = run;
      bestScore = score;
    }
  }
  return best;
}

function choosePortal(graph: CompiledGraph, run: Run, x: number, goalRunId: number): Portal | undefined {
  let best: Portal | undefined,
    bestCost = Infinity;
  for (const id of graph.outgoing[run.id] ?? []) {
    const portal = graph.portals[id];
    if (!portal) continue;
    const tail = graph.toGoal[id]?.[goalRunId] ?? Infinity;
    if (!Number.isFinite(tail)) continue;
    const cost = walkCost(run, x, portal.fromX, graph.walkSpeed) + portal.weight + tail;
    if (cost < bestCost) {
      bestCost = cost;
      best = portal;
    }
  }
  return best;
}

function speedClassFor(actor: RouteActor): RouteSpeedClass {
  return actor.cargo ? 'heavy' : 'light';
}

/**
 * Generic, arena-agnostic bot navigation.
 *
 * The platform graph is derived from the active `LevelConfig` and cached per
 * level/speed class (WeakMap). Each tick `navigate` locates the actor's run,
 * picks the cheapest outgoing portal towards the goal's run and executes the
 * local maneuver: walking/vaulting cargo, crouching under ducts, running jumps,
 * overhang leaps, well climbs, deliberate drops or powered pad flights.
 * `a.route` persists the airborne steering target until landing, keeping the
 * original contract with think()/steer().
 */
export function navigate(a: RouteActor, goal: RouteGoal, cmd: BotCommand): BotCommand {
  const { x, y, level } = a;
  cmd.press = cmd.j = cmd.down = false;
  if (!a.ground) {
    const aim = a.route !== null && a.route !== undefined ? a.route : goal.x;
    cmd.dir = abs(aim - x) < 5 ? 0 : sign(aim - x);
    return cmd;
  }
  a.route = null;
  const graph = compiledGraph(level, speedClassFor(a));
  const here = locateActor(graph, x, y);
  if (!here) {
    cmd.dir = abs(goal.x - x) < 5 ? 0 : sign(goal.x - x);
    return cmd;
  }
  const run = here.run;
  const goalRun = locateGoal(graph, goal);
  let aim = goal.x,
    dir = 0,
    wantPress = false,
    routeTarget: number | null = null;

  const obstacleNear = (direction: number, targetX: number): number | undefined => {
    if (direction === 0 || here.onObstacle) return undefined;
    for (const obstacle of run.obstacles) {
      if (obstacle.kind !== 'cargo') continue;
      if (abs(obstacle.top - y) <= 2.5) continue;
      // Cargo cells rest on the run; only those attached to this surface count.
      if (
        abs(runHeight(run, max(run.x0, min(run.x1, (obstacle.x0 + obstacle.x1) / 2))) - obstacle.bottom) > 2.5
      )
        continue;
      if (direction > 0) {
        if (obstacle.x1 <= x - 4 || obstacle.x0 > targetX + 8) continue;
        const gap = obstacle.x0 - x;
        if (gap >= 13 && gap < 45) return obstacle.x1 + 34;
      } else {
        if (obstacle.x0 >= x + 4 || obstacle.x1 < targetX - 8) continue;
        const gap = x - obstacle.x1;
        if (gap >= 13 && gap < 45) return obstacle.x0 - 34;
      }
    }
    return undefined;
  };
  const applyVentCrouch = (): void => {
    for (const obstacle of run.obstacles) {
      if (obstacle.kind !== 'vent') continue;
      if (x >= obstacle.x0 - 46 && x <= obstacle.x1 + 46) {
        cmd.down = true;
        break;
      }
    }
  };
  const vaultOrWalk = (direction: number, targetX: number): void => {
    const vault = obstacleNear(direction, targetX);
    if (vault !== undefined) {
      wantPress = true;
      aim = vault;
      routeTarget = vault;
      dir = direction;
      return;
    }
    aim = targetX;
    dir = targetX > x + 4 ? 1 : targetX < x - 4 ? -1 : 0;
  };

  if (!goalRun || goalRun.id === run.id) {
    // Same platform run: walk directly, vaulting cells and crouching under ducts.
    const targetX = goalRun ? max(run.x0, min(run.x1, goal.x)) : goal.x;
    const direction = targetX > x + 4 ? 1 : targetX < x - 4 ? -1 : 0;
    vaultOrWalk(direction, targetX);
    applyVentCrouch();
  } else {
    const portal = choosePortal(graph, run, x, goalRun.id);
    if (!portal) {
      // Unreachable for this class (e.g. heavy cargo cannot leap to an upper
      // gallery): approach the goal horizontally instead of freezing.
      const targetX = goal.x;
      const direction = targetX > x + 4 ? 1 : targetX < x - 4 ? -1 : 0;
      vaultOrWalk(direction, targetX);
      applyVentCrouch();
    } else {
      const d = portal.dir;
      const edge = d > 0 ? run.x1 : run.x0;
      if (portal.kind === 'gap') {
        const distToEdge = (edge - x) * d;
        if (distToEdge <= portal.lead && distToEdge >= -12) {
          wantPress = true;
          aim = portal.toX;
          routeTarget = portal.toX;
          dir = d;
        } else if (distToEdge > portal.lead) {
          vaultOrWalk(d, edge + d * 24);
        } else {
          vaultOrWalk(d, portal.toX);
        }
      } else if (portal.kind === 'leap') {
        const takeoff = portal.fromX,
          along = (x - takeoff) * d;
        const runtimeU = (a as RouteActor & { u?: number }).u;
        const fastEnough = runtimeU === undefined || runtimeU * d >= graph.speed * 0.42;
        if (abs(along) <= 5 && fastEnough) {
          wantPress = true;
          aim = portal.toX;
          routeTarget = portal.toX;
          dir = d;
        } else if (along < -5) {
          aim = takeoff;
          dir = sign(takeoff - x);
          vaultOrWalk(dir, takeoff + d * 8);
        } else {
          // Overshot or too slow: retreat for a short run-up, then jump.
          const back = max(run.x0 + 2, min(run.x1 - 2, takeoff - d * 52));
          vaultOrWalk(sign(back - x), back);
        }
      } else if (portal.kind === 'climb') {
        const takeoff = portal.fromX;
        if (abs(x - takeoff) <= 18) {
          wantPress = true;
          aim = portal.toX;
          routeTarget = portal.toX;
          dir = d;
        } else {
          vaultOrWalk(sign(takeoff - x), takeoff);
        }
      } else if (portal.kind === 'pad') {
        const padX = portal.fromX;
        if (abs(x - padX) <= 18) {
          wantPress = true;
          aim = portal.toX;
          routeTarget = portal.toX;
          dir = sign(portal.toX - x) || d;
        } else {
          vaultOrWalk(sign(padX - x), padX);
        }
      } else {
        // drop: walk off the edge while steering for the simulated landing.
        aim = portal.toX;
        dir = d;
        routeTarget = portal.toX;
        const vault = obstacleNear(d, edge + d * 12);
        if (vault !== undefined) {
          routeTarget = vault;
          aim = vault;
          wantPress = true;
        }
      }
      applyVentCrouch();
    }
  }

  if (routeTarget !== null) a.route = routeTarget;
  if (wantPress) cmd.press = true;
  if (wantPress && dir === 0) dir = sign(aim - x) || 1;
  cmd.dir = dir;
  return cmd;
}
