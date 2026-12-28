import { createControl, CRYSTAL, CRYSTAL3, ARTIFACT, rules } from './domination';
import { centerSpawn } from '../../arena/config';
import { navigate } from '../ai/routes';
import { unit } from '../../arsenal/arsenal';
import { block } from '../physics/solids';
import { lineOfFire } from '../physics/physics';
import { required } from '../match/model';
import type { LevelConfig } from '../../arena/config';
import type { SolidLevel } from '../physics/solids';
import type {
  Announce,
  BotCommand,
  Fighter,
  Fx,
  LootItem,
  Objective,
  ObjectiveBase,
  ObjectiveCrate,
  ObjectiveMark,
  Positioned,
  PositionedLoot,
} from '../match/model';

type ObjectiveCounter =
  'returns' | 'delivered' | 'small' | 'large' | 'escort' | 'carried' | 'carryArtifact' | 'guardArtifact';

type GoalPoint = Positioned & { carrier?: Fighter | null };
type CostedGoal = GoalPoint & { value: number; owner?: number; remaining?: number | null };

const dist = (a: Positioned, b: Positioned): number => Math.hypot(a.x - b.x, a.y - b.y);
const positioned = (z: LootItem): z is PositionedLoot => z.x !== undefined && z.y !== undefined;
const near = (a: Positioned & { level?: SolidLevel | null }, b: Positioned, rad: number): boolean =>
  dist(a, b) <= rad && !block(a.x, a.y - 28, b.x, b.y - 28, a.level);
const add = (a: Fighter, k: ObjectiveCounter, n = 1): void => {
  a[k] = (a[k] || 0) + n;
};
function place(obj: Objective, random: () => number, first = false): void {
  const choices = obj.marks.filter((m) => first || m !== obj.mark);
  const mark = required(choices[Math.floor(random() * choices.length)], 'artifact mark');
  const relic = required(obj.loot[0], 'artifact relic');
  obj.mark = mark;
  Object.assign(relic, mark, { remaining: null, carrier: null });
  obj.carryClock = obj.guardClock = 0;
}
export function createObjective(mode: string, level: LevelConfig, random: () => number): Objective | null {
  if (mode !== CRYSTAL && mode !== CRYSTAL3 && mode !== ARTIFACT) return null;
  const artifact = mode === ARTIFACT,
    teams = rules[mode].teams ?? 2;
  const baseY = required(level.spawns[0], 'spawn point')[1];
  const bases: ObjectiveBase[] = [0, 1].map((r): ObjectiveBase => ({
    x: r ? (level.width ?? 2600) - 250 : 250,
    y: baseY,
    r,
  }));
  if (teams === 3) {
    const [x, y] = centerSpawn(level);
    bases.push({ x, y, r: 2 });
  }
  const marks: ObjectiveMark[] = createControl(level).points.map(({ x, y }) => ({ x, y }));
  if (marks.length === 2) marks.splice(1, 0, { x: 1300, y: 819 });
  if (marks.length === 4) marks.splice(2, 0, { x: 1300, y: 685 });
  const crates: ObjectiveCrate[] = artifact
    ? []
    : marks.map(({ x, y }, i) => {
        const big = i === Math.floor(marks.length / 2);
        return {
          x,
          y,
          value: big ? 10 : 3,
          ready: 0,
          hp: big ? 96 : 42,
          max: big ? 96 : 42,
        };
      });
  const obj: Objective = {
    mode,
    bases,
    marks,
    crates,
    loot: artifact ? [{ value: 0 }] : [],
    artifact,
    time: Array<number>(teams).fill(0),
  };
  if (artifact) place(obj, random, true);
  return obj;
}
export function strikeCrate(
  obj: Objective | null,
  x: number,
  y: number,
  power: number,
  radius: number,
  fx: Fx,
  level?: SolidLevel | null,
): boolean {
  if (!obj || obj.artifact || power <= 0) return false;
  let hit = false;
  for (const z of obj.crates) {
    if (z.ready) continue;
    const dx = Math.abs(z.x - x),
      dy = Math.abs(z.y - 24 - y);
    if (radius ? Math.hypot(dx, dy) > radius || block(x, y, z.x, z.y - 24, level) : dx > 25 || dy > 24)
      continue;
    z.hp -= power;
    hit = true;
    if (z.hp <= 0) {
      z.ready = z.value === 3 ? 10 : 80;
      obj.loot.push({ x: z.x, y: z.y, value: z.value, remaining: 10 });
      fx(z.x, z.y - 22, '#6eeed2', 23);
    } else fx(x, y, '#ffbf45', 3);
  }
  return hit;
}
function drop(a: Fighter): void {
  const z = a.cargo;
  if (!z) return;
  const onMap = a.level.floors
    .filter((f) => f[0] <= a.x && f[2] >= a.x)
    .map((f) => f[1] + ((f[3] - f[1]) * (a.x - f[0])) / (f[2] - f[0]))
    .filter((y) => y >= a.y - 0.1);
  Object.assign(z, {
    x: a.x,
    y: Math.min(989, ...onMap),
    carrier: null,
    remaining: z.value ? 10 : 5,
  });
  a.cargo = null;
}
const guarded = (base: ObjectiveBase, players: readonly Fighter[]): boolean =>
  players.some((b) => !b.dead && b.r === base.r && dist(b, base) <= 50 * unit);
function returnLoot(z: LootItem, score: number[]): void {
  if (z.owner !== null && z.owner !== undefined) score[z.owner] = Math.min(100, (score[z.owner] ?? 0) + 10);
  z.used = true;
}
export function objectiveStep(
  obj: Objective,
  players: readonly Fighter[],
  score: number[],
  dt: number,
  announce: Announce,
  random: () => number,
  limit: number | undefined = rules[obj.mode].limit ?? Infinity,
): boolean {
  const { bases, loot, artifact } = obj;
  for (const base of bases) base.guarded = guarded(base, players);
  for (const z of obj.crates)
    if (z.ready > 0) {
      z.ready = Math.max(0, z.ready - dt);
      if (z.ready < 1e-8) {
        z.ready = 0;
        z.hp = z.max;
      }
    }
  for (const z of loot) {
    if (z.carrier || z.remaining === null || z.remaining === undefined) continue;
    z.remaining -= dt;
    if (z.remaining > 1e-8) continue;
    if (artifact) {
      place(obj, random);
      announce('НОВАЯ МЕТКА ◆', 0);
    } else returnLoot(z, score);
  }
  for (const a of players)
    if (a.dead && a.cargo) {
      drop(a);
      if (artifact) obj.carryClock = obj.guardClock = 0;
    }
  for (const a of players) {
    if (a.dead) continue;
    const r = a.r;
    for (const z of loot) {
      if (z.used || z.carrier || !positioned(z) || !near(a, z, 30 * unit)) continue;
      if (z.owner === r) {
        returnLoot(z, score);
        add(a, 'returns');
        announce(a.name + ' • ВОЗВРАТ', r);
        continue;
      }
      if (a.cargo && !(a.cargo.value === 3 && z.value === 10)) continue;
      if (a.cargo) drop(a);
      a.cargo = z;
      z.carrier = a;
      z.remaining = null;
      if (artifact) announce(a.name + ' • АРТЕФАКТ', r);
    }
    if (!artifact && !a.cargo) {
      const b = bases.find(
        (z) => z.r !== r && (score[z.r] ?? 0) > 9 && near(a, z, 65) && !guarded(z, players),
      );
      if (b) {
        score[b.r] = (score[b.r] ?? 0) - 10;
        const stolen: LootItem = { value: 10, owner: b.r, carrier: a };
        a.cargo = stolen;
        loot.push(stolen);
        announce(a.name + ' • КРАЖА', r);
      }
    }
    const z = a.cargo;
    if (!z) continue;
    if (artifact) {
      const elapsed = (obj.time[r] ?? 0) + dt;
      obj.time[r] = elapsed;
      score[r] = Math.min(100, Math.floor((elapsed + 1e-8) / 6));
      add(a, 'carried', dt);
      let carryClock = (obj.carryClock ?? 0) + dt;
      let guardClock = (obj.guardClock ?? 0) + dt;
      while (carryClock >= 5 - 1e-8) {
        carryClock -= 5;
        add(a, 'carryArtifact');
      }
      while (guardClock >= 0.5 - 1e-8) {
        guardClock -= 0.5;
        for (const b of players)
          if (a !== b && !b.dead && b.r === r && dist(a, b) <= 100 * unit) add(b, 'guardArtifact');
      }
      obj.carryClock = carryClock;
      obj.guardClock = guardClock;
    } else if (near(a, required(bases[r], 'home base'), 70)) {
      score[r] = Math.min(100, (score[r] ?? 0) + z.value);
      add(a, 'delivered', z.value);
      add(a, z.value === 3 ? 'small' : 'large');
      for (const b of players)
        if (b !== a && !b.dead && b.r === r && dist(a, b) <= 100 * unit)
          add(b, 'escort', z.value === 3 ? 1 : 4);
      announce(a.name + '   +' + z.value, r);
      z.used = true;
      z.carrier = a.cargo = null;
    }
  }
  obj.loot = loot.filter((z) => !z.used);
  return Math.max(...score) >= (limit ?? rules[obj.mode].limit ?? Infinity);
}
export function guideRunner(obj: Objective, a: Fighter, cmd: BotCommand, score: number[]): BotCommand {
  const { loot, artifact, bases } = obj;
  let goal: GoalPoint | undefined;
  if (artifact) {
    const z = loot[0];
    if (!z) return cmd;
    if (z.carrier === a) return cmd;
    if (z.carrier) goal = z.carrier;
    else if (positioned(z)) goal = z;
  } else if (a.cargo) goal = bases[a.r];
  else {
    const candidates: CostedGoal[] = [
      ...loot.filter((z): z is PositionedLoot => !z.carrier && positioned(z)),
      ...obj.crates,
    ];
    const raid = bases
      .filter((z) => z.r !== a.r && (score[z.r] ?? 0) > 9 && !z.guarded)
      .sort((b, c) => dist(a, b) - dist(a, c))[0];
    const cost = (z: CostedGoal): number =>
      dist(a, z) -
      (z.value === 10 && a.i % 3 === 2 ? 1100 : 0) -
      (z.owner === a.r ? 1400 : 0) -
      (z.remaining ? 250 : 0);
    goal =
      (a.i % 3 === 0 ? raid : undefined) ||
      candidates.sort((b, c) => cost(b) - cost(c))[0] ||
      loot.find((z) => z.carrier && z.carrier.r !== a.r)?.carrier ||
      raid ||
      obj.crates[a.i % obj.crates.length];
    const crate = goal ? obj.crates.find((z) => z === goal) : undefined;
    if (crate && crate.hp > 0 && !crate.ready && near(a, crate, 230)) {
      if (a.gun === 5) {
        a.gun = 4;
        a.reload = 0;
      }
      cmd.dx = crate.x - a.x;
      cmd.dy = crate.y - 23 - a.y + lineOfFire(a);
      cmd.s = true;
      cmd.j = cmd.press = false;
    }
  }
  if (goal && dist(a, goal) > 32) navigate(a, goal, cmd);
  else if (goal && !goal.carrier) {
    cmd.dir = 0;
    cmd.j = cmd.press = false;
  }
  return cmd;
}
