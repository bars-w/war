import { getLevel } from "../../data/levels.js";
import { floorY } from "../../data/data.js";

export const TEAM = "team",
  DOMINATION = "domination",
  CRYSTAL = "crystal",
  ARTIFACT = "artifact",
  DUEL = "duel",
  SIEGE = "survival",
  ELIM = "annihilation",
  TEAM3 = "team3",
  CRYSTAL3 = "crystal3";
export const rules = {
  [SIEGE]: {
    name: "Осада",
    icon: "shield",
    seconds: 480,
    goal: "5 волн",
    detail:
      "Уничтожьте «Колосс» на пятой волне. Общий резерв на волну — 5, 3 или 1. Гибель всех или конец времени — поражение.",
  },
  [ELIM]: {
    name: "Истребление",
    icon: "cross",
    seconds: 300,
    limit: 3,
    goal: "3 раунда",
    detail:
      "В раунде у каждого одна жизнь. Устраните весь отряд соперника. Побеждает команда, выигравшая три раунда.",
  },
  [TEAM3]: {
    name: "Три отряда",
    icon: "cross",
    seconds: 240,
    teams: 3,
    goal: "Устранения",
    detail:
      "Противостояние трёх пар. Вражеские отряды отмечены красным и зелёным. Побеждает лидер по устранениям.",
  },
  [CRYSTAL3]: {
    name: "Три базы",
    icon: "slots",
    seconds: 480,
    limit: 100,
    teams: 3,
    goal: "100 очков",
    detail:
      "Три отряда по два бойца. Разбивайте ящики, сдавайте кристаллы и крадите груз с неохраняемых баз.",
  },
  [TEAM]: {
    name: "Противостояние",
    icon: "cross",
    seconds: 240,
    goal: "Наибольшее число устранений",
    detail:
      "До конца матча наберите больше устранений, чем противник. Лимита убийств нет.",
  },
  [DOMINATION]: {
    name: "Захват",
    limit: 1000,
    icon: "flag",
    seconds: 600,
    goal: "1000 очков",
    detail:
      "Стойте в зоне 3 секунды или 2 секунды вдвоём. Число точек и доход зависят от карты. Враг в зоне останавливает доход. Q — приказ Рифу.",
  },
  [CRYSTAL]: {
    name: "Сбор ресурсов",
    limit: 100,
    icon: "slots",
    seconds: 480,
    goal: "100 очков",
    detail:
      "Стреляйте по ящикам. Отнесите кристалл на синюю базу за 3 или 10 очков. С базы без живой охраны можно украсть 10 очков.",
  },
  [ARTIFACT]: {
    name: "Артефакт",
    limit: 100,
    icon: "bolt",
    seconds: 720,
    goal: "Удержание до 100 очков",
    detail:
      "Найдите метку ◆ и прикрывайте носителя. Каждые 6 секунд владения дают 1 очко. Через 5 секунд после потери реликвия сменит место.",
  },
  [DUEL]: {
    name: "Дуэль",
    icon: "aim",
    seconds: 180,
    goal: "Один на один",
    detail:
      "Сразитесь с одним противником за три минуты. Побеждает боец с большим числом устранений. Опыт в дуэли не начисляется.",
  },
};
export const normalizeMode = (name) =>
  typeof name === "string" && Object.hasOwn(rules, name) ? name : TEAM;
export const captureSeconds = 3;
export const orderNames = ["Авто", "A", "B", "C", "D", "E", "F"];
// Points follow the playable surface, including the inclined walkways.
function point(floors, id, x, segment, radius, rate = 1) {
  const f = floors[segment];
  return {
    id,
    x,
    y: floorY(f, x),
    slope: (f[3] - f[1]) / (f[2] - f[0]),
    radius,
    rate,
    owner: -1,
    taking: -1,
    progress: 0,
    contested: false,
    occupied: [0, 0],
    pulse: 0,
    credit: 0,
  };
}
export function createControl(level = getLevel()) {
  return {
    level,
    points: level.sites.map((site, i) =>
      point(level.floors, "ABCDEF"[i], ...site),
    ),
    order: 0,
    rethink: 0,
    milestones: [0, 0],
  };
}
export function inside(a, z) {
  const dx = a.x - z.x;
  if (a.dead || Math.abs(dx) > z.radius) return false;
  const height = z.y + dx * z.slope - a.y;
  return height >= -6 && height <= 55;
}
// Only unopposed control earns points. Each point keeps its own fractional second,
// so ownership changes never give the next team a partial tick for free.
export function updateControl(control, players, score, dt, notify) {
  for (const z of control.points) {
    z.pulse = Math.max(0, z.pulse - dt);
    z.occupied.fill(0);
    for (const a of players) if (inside(a, z)) z.occupied[a.r]++;
    const [left, right] = z.occupied;
    z.contested = left > 0 && right > 0;
    if (z.contested) continue;
    const r = left ? 0 : right ? 1 : -1;
    if (r !== -1 && r !== z.owner) {
      // Unwind an opposing team's partial attempt before starting ours.
      if (z.taking !== -1 && z.taking !== r) {
        z.progress = Math.max(0, z.progress - (2 * dt) / captureSeconds);
        if (!z.progress) z.taking = -1;
        continue;
      }
      z.taking = r;
      z.progress += (dt * (z.occupied[r] > 1 ? 1.5 : 1)) / captureSeconds;
      if (z.progress >= 1 - 1e-9) {
        z.owner = r;
        z.progress = z.credit = 0;
        z.taking = -1;
        z.pulse = 1;
        for (const a of players) if (a.r === r && inside(a, z)) a.captures++;
        notify?.(z);
      }
      continue;
    }
    z.progress = Math.max(
      0,
      z.progress - (dt * (r === -1 ? 1 : 2)) / captureSeconds,
    );
    if (z.progress === 0) z.taking = -1;
    if (z.owner !== -1) {
      z.credit += dt * z.rate;
      const ticks = Math.floor(z.credit + 1e-9);
      if (ticks > 0) {
        z.credit = Math.max(0, z.credit - ticks);
        score[z.owner] = Math.min(
          rules[DOMINATION].limit,
          score[z.owner] + ticks,
        );
      }
    }
  }
  // Score all three sites before deciding, including simultaneous wins.
  return Math.max(...score) >= rules[DOMINATION].limit;
}

// Give one wing to a flanker and keep a fighter in the central lane. A teammate
// on a manual order stays on the specified point through deaths until called off.
export function planObjectives(control, P, dt, cycle) {
  if (cycle)
    control.order =
      (control.order + Number(cycle)) % (control.points.length + 1);
  control.rethink -= dt;
  if (!cycle && control.rethink > 0) return;
  control.rethink = 0.25;
  if (control.points.length !== 3) {
    for (const a of P) {
      if (!a.i || a.dead) continue;
      const points = a.r ? [...control.points].reverse() : control.points;
      const index = (a.i + 2) % 3;
      const ranked = points.slice(index).concat(points.slice(0, index));
      const z =
        a.i === 1 && control.order
          ? control.points[control.order - 1]
          : (ranked.find(
              (z) => z.owner !== a.r || z.occupied[1 - a.r] || z.progress > 0,
            ) ?? ranked[0]);
      a.objective = z;
      a.post = reservePosition(a, z, P);
    }
    return;
  }
  const [left, center, right] = control.points;
  for (const a of P) {
    if (!a.i || a.dead) continue;
    const home = a.r ? right : left,
      enemy = a.r ? left : right;
    const safe = (z) =>
      z.owner === a.r && !z.occupied[1 - a.r] && z.progress === 0;
    let goal;
    if (a.i === 1 && control.order) goal = control.points[control.order - 1];
    else if (a.i === 1) {
      // When the player pushes the centre, avoid sending all three into the tunnel.
      const midPush = !P[0].dead && Math.abs(P[0].x - center.x) < 500;
      const committed = a.objective === enemy && a.x > 800;
      if (committed && !safe(enemy)) goal = enemy;
      else if (!safe(home) || home.pulse > 0) goal = home;
      else if (!safe(enemy) && (midPush || safe(center))) goal = enemy;
      else goal = center;
    } else if (a.i === 4) {
      goal = !safe(home)
        ? home
        : !safe(center)
          ? center
          : !safe(enemy)
            ? enemy
            : home;
      // Do not immediately turn around on every ownership tick.
      if (safe(home) && home.pulse > 0) goal = home;
    } else if (a.i === 3) {
      goal =
        !safe(home) && (P[4].dead || home.occupied[0])
          ? home
          : !safe(center) && P[5].dead
            ? center
            : enemy;
    } else {
      const partner = P[a.r ? 4 : 1];
      const uncovered =
        partner.dead || (a.i === 2 && partner.objective !== home);
      goal = uncovered && !safe(home) && !home.occupied[a.r] ? home : center;
    }
    a.objective = goal;
    a.crossing = a.i === 1 && goal === right && a.x < 1940;
    a.post = reservePosition(a, goal, P);
  }
}

// Spread out while holding a point. Reserve positions for bots already assigned
// this tick so two reinforcements don't run to the same edge.
function reservePosition(a, goal, players) {
  const occupied = [];
  for (const other of players) {
    if (other === a || !inside(other, goal)) continue;
    const assigned = other.objective === goal && other.i < a.i;
    occupied.push(assigned ? other.post : other.x);
  }
  if (!occupied.length) return goal.x;
  let best = goal.x,
    space = -Infinity;
  for (const offset of [-0.67, 0, 0.67]) {
    const x = goal.x + offset * goal.radius;
    const gap = Math.min(...occupied.map((px) => Math.abs(px - x)));
    const value = gap + (a.post === x ? 16 : 0);
    if (value > space) {
      best = x;
      space = value;
    }
  }
  return best;
}

import { navigate } from "../ai/routes.js";
export function steer(a, t, cmd) {
  const z = a.objective;
  if (!z) return cmd;
  const hold = inside(a, z);
  if (hold) {
    const target =
      a.post +
      Math.sin(t * 1.9 + a.i * 2.7) * z.radius * (a.post === z.x ? 0.27 : 0.1);
    cmd.dir = Math.abs(target - a.x) < 8 ? 0 : Math.sign(target - a.x);
    cmd.j = cmd.press = cmd.down = false;
  } else navigate(a, z, cmd);
  if (!cmd.s && Math.abs(z.x - a.x) > z.radius) {
    cmd.dx = z.x - a.x;
    cmd.dy = 0;
  }
  return cmd;
}
