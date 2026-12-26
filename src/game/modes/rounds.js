import { SIEGE, ELIM } from "./domination.js";
import { loadout } from "../../data/data.js";
export const difficulties = ["Обычная", "Тяжёлая", "Кошмар"];
const waves = [
  ["scout", "scout", "rifle", "scout"],
  ["rifle", "scout", "rifle", "rocket"],
  ["rocket", "rifle", "heavy", "scout"],
  ["heavy", "rocket", "rifle", "heavy"],
  ["heavy", "scout", "rocket", "boss"],
];
const units = {
  scout: ["Искра", 8, 165, 90, 2, 1, 1.3],
  rifle: ["Стрелок", 0, 250, 250, 0, 0, 1],
  rocket: ["Залп", 6, 260, 150, 0, 2, 1],
  heavy: ["Бастион", 3, 350, 330, 3, 3, 1.1],
  boss: ["Колосс", 3, 1260, 840, 3, 0, 1.8],
};
const reserves = [5, 3, 1];
export function rounds(type, difficulty = 0) {
  if (type !== SIEGE && type !== ELIM) return null;
  return {
    siege: type === SIEGE,
    index: 1,
    rest: 0,
    waiting: false,
    difficulty,
    revives: type === SIEGE ? reserves[difficulty] : 0,
    bomb: null,
    alarm: 5,
  };
}
export function configureRobot(a, round) {
  const j = a.i - 4,
    kind = waves[round.index - 1][j];
  const [name, main, hp, armor, h, role, power] = units[kind];
  Object.assign(a, loadout({ main, wristId: role, deviceId: role }), {
    name: kind === "boss" ? name : name + " " + (j + 1),
    h,
    role,
    robot: kind,
    chassis: [
      Math.round(hp * [0.92, 1, 1.22][round.difficulty]),
      Math.round(armor * [0.92, 1, 1.22][round.difficulty]),
    ],
    force: power * [0.94, 1, 1.23][round.difficulty],
    botLevel: [3, 10, 20][round.difficulty],
  });
}
export function roundStep(r, P, score, dt, restart, announce, boom) {
  if (r.waiting) {
    r.rest -= dt;
    if (r.rest <= 0) {
      r.waiting = false;
      r.rest = 0;
      r.index++;
      r.alarm = 5;
      if (r.siege) r.revives = reserves[r.difficulty];
      restart();
      announce((r.siege ? "ВОЛНА " : "РАУНД ") + r.index, 0);
    }
    return false;
  }
  const living = P.filter((a) => !a.dead);
  const ours = living.some((a) => a.r === 0),
    theirs = living.some((a) => a.r === 1);
  if (r.siege && r.index === 5) {
    const boss = living.find((a) => a.robot === "boss");
    if (!boss) r.bomb = null;
    else if (r.bomb) {
      if ((r.bomb.time -= dt) <= 0) {
        boom({ ...r.bomb, n: 245, radius: 180, a: boss, tech: "plasma" });
        r.bomb = null;
      }
    } else if ((r.alarm -= dt) <= 0) {
      const target = P[0].dead ? living.find((a) => a.r === 0) : P[0];
      if (target) {
        r.bomb = { x: target.x, y: target.y - 12, time: 1.75 };
        r.alarm = 6;
        announce("УДАР СВЕРХУ", 1);
      }
    }
  }
  if (ours && theirs) return false;
  if (r.siege) {
    if (!ours) {
      score[1] = 5;
      return true;
    }
    score[0]++;
    P[0].waves = score[0];
    if (r.index === 5) return true;
  } else {
    if (ours !== theirs) score[+theirs]++;
    if (Math.max(...score) >= 3) return true;
  }
  r.waiting = true;
  r.bomb = null;
  r.rest = 4;
  announce(
    r.siege
      ? "ВОЛНА ОТБИТА"
      : ours === theirs
        ? "НИЧЬЯ"
        : ours
          ? "РАУНД ВЫИГРАН"
          : "РАУНД ПРОИГРАН",
    +theirs,
  );
  return false;
}
