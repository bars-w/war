import {
  createControl,
  CRYSTAL,
  CRYSTAL3,
  ARTIFACT,
  rules,
} from "./domination.js";
import { centerSpawn } from "../../data/levels.js";
import { navigate } from "../ai/routes.js";
import { unit } from "../equipment/arsenal.js";
import { block } from "../physics/solids.js";
import { lineOfFire } from "../physics/physics.js";
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const near = (a, b, rad) =>
  dist(a, b) <= rad && !block(a.x, a.y - 28, b.x, b.y - 28, a.level);
const add = (a, k, n = 1) => (a[k] = (a[k] || 0) + n);
function place(obj, first = false) {
  const choices = obj.marks.filter((m) => first || m !== obj.mark);
  obj.mark = choices[Math.floor(Math.random() * choices.length)];
  Object.assign(obj.loot[0], obj.mark, { remaining: null, carrier: null });
  obj.carryClock = obj.guardClock = 0;
}
export function createObjective(mode, level) {
  if (![CRYSTAL, CRYSTAL3, ARTIFACT].includes(mode)) return null;
  const artifact = mode === ARTIFACT,
    teams = rules[mode].teams ?? 2;
  const bases = [0, 1].map((r) => ({
    x: r ? (level.width ?? 2600) - 250 : 250,
    y: level.spawns[0][1],
    r,
  }));
  if (teams === 3) {
    const [x, y] = centerSpawn(level);
    bases.push({ x, y, r: 2 });
  }
  const marks = createControl(level).points.map(({ x, y }) => ({ x, y }));
  if (marks.length === 2) marks.splice(1, 0, { x: 1300, y: 819 });
  if (marks.length === 4) marks.splice(2, 0, { x: 1300, y: 685 });
  const crates = artifact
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
  const obj = {
    mode,
    bases,
    marks,
    crates,
    loot: artifact ? [{ value: 0 }] : [],
    artifact,
    time: Array(teams).fill(0),
  };
  if (artifact) place(obj, true);
  return obj;
}
export function strikeCrate(obj, x, y, power, radius, fx, level) {
  if (!obj || obj.artifact || power <= 0) return false;
  let hit = false;
  for (const z of obj.crates) {
    if (z.ready) continue;
    const dx = Math.abs(z.x - x),
      dy = Math.abs(z.y - 24 - y);
    if (
      radius
        ? Math.hypot(dx, dy) > radius || block(x, y, z.x, z.y - 24, level)
        : dx > 25 || dy > 24
    )
      continue;
    z.hp -= power;
    hit = true;
    if (z.hp <= 0) {
      z.ready = z.value === 3 ? 10 : 80;
      obj.loot.push({ x: z.x, y: z.y, value: z.value, remaining: 10 });
      fx(z.x, z.y - 22, "#6eeed2", 23);
    } else fx(x, y, "#ffbf45", 3);
  }
  return hit;
}
function drop(a) {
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
const guarded = (base, players) =>
  players.some((b) => !b.dead && b.r === base.r && dist(b, base) <= 50 * unit);
function returnLoot(z, score) {
  if (z.owner != null) score[z.owner] = Math.min(100, score[z.owner] + 10);
  z.used = true;
}
export function objectiveStep(obj, players, score, dt, announce) {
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
    if (z.carrier || z.remaining == null) continue;
    if ((z.remaining -= dt) > 1e-8) continue;
    if (artifact) {
      place(obj);
      announce("НОВАЯ МЕТКА ◆", 0);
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
      if (z.used || z.carrier || !near(a, z, 30 * unit)) continue;
      if (z.owner === r) {
        returnLoot(z, score);
        add(a, "returns");
        announce(a.name + " • ВОЗВРАТ", r);
        continue;
      }
      if (a.cargo && !(a.cargo.value === 3 && z.value === 10)) continue;
      if (a.cargo) drop(a);
      a.cargo = z;
      z.carrier = a;
      z.remaining = null;
      if (artifact) announce(a.name + " • АРТЕФАКТ", r);
    }
    if (!artifact && !a.cargo) {
      const b = bases.find(
        (z) =>
          z.r !== r && score[z.r] > 9 && near(a, z, 65) && !guarded(z, players),
      );
      if (b) {
        score[b.r] -= 10;
        a.cargo = { value: 10, owner: b.r, carrier: a };
        loot.push(a.cargo);
        announce(a.name + " • КРАЖА", r);
      }
    }
    const z = a.cargo;
    if (!z) continue;
    if (artifact) {
      obj.time[r] += dt;
      score[r] = Math.min(100, Math.floor((obj.time[r] + 1e-8) / 6));
      add(a, "carried", dt);
      obj.carryClock += dt;
      obj.guardClock += dt;
      while (obj.carryClock >= 5 - 1e-8) {
        obj.carryClock -= 5;
        add(a, "carryArtifact");
      }
      while (obj.guardClock >= 0.5 - 1e-8) {
        obj.guardClock -= 0.5;
        for (const b of players)
          if (a !== b && !b.dead && b.r === r && dist(a, b) <= 100 * unit)
            add(b, "guardArtifact");
      }
    } else if (near(a, bases[r], 70)) {
      score[r] = Math.min(100, score[r] + z.value);
      add(a, "delivered", z.value);
      add(a, z.value === 3 ? "small" : "large");
      for (const b of players)
        if (b !== a && !b.dead && b.r === r && dist(a, b) <= 100 * unit)
          add(b, "escort", z.value === 3 ? 1 : 4);
      announce(a.name + "   +" + z.value, r);
      z.used = true;
      z.carrier = a.cargo = null;
    }
  }
  obj.loot = loot.filter((z) => !z.used);
  return Math.max(...score) >= rules[obj.mode].limit;
}
export function guideRunner(obj, a, cmd, score) {
  const { loot, artifact, bases } = obj;
  let goal;
  if (artifact) {
    const z = loot[0];
    if (z.carrier === a) return cmd;
    goal = z.carrier ?? z;
  } else if (a.cargo) goal = bases[a.r];
  else {
    const candidates = [
      ...loot.filter((z) => !z.carrier),
      ...obj.crates.filter((z) => !z.ready),
    ];
    const raid = bases
      .filter((z) => z.r !== a.r && score[z.r] > 9 && !z.guarded)
      .sort((b, c) => dist(a, b) - dist(a, c))[0];
    const cost = (z) =>
      dist(a, z) -
      (z.value === 10 && a.i % 3 === 2 ? 1100 : 0) -
      (z.owner === a.r ? 1400 : 0) -
      (z.remaining ? 250 : 0);
    goal =
      (a.i % 3 === 0 && raid) ||
      candidates.sort((b, c) => cost(b) - cost(c))[0] ||
      loot.find((z) => z.carrier && z.carrier.r !== a.r)?.carrier ||
      raid ||
      obj.crates[a.i % obj.crates.length];
    if (
      obj.crates.includes(goal) &&
      goal.hp > 0 &&
      !goal.ready &&
      near(a, goal, 230)
    ) {
      if (a.gun === 5) {
        a.gun = 4;
        a.reload = 0;
      }
      cmd.dx = goal.x - a.x;
      cmd.dy = goal.y - 23 - a.y + lineOfFire(a);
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
