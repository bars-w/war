import { centerSpawn } from "../../data/levels.js";
import { navigate } from "./routes.js";
import { block, lineOfFire } from "../physics/physics.js";
import { MEDIC, DEFENDER } from "../characters/classes.js";
import { model, unit } from "../equipment/arsenal.js";
const { abs, sin, cos, hypot, min, sign, random: rand } = Math;
export function think(a, P, t) {
  let dx,
    dy,
    dir,
    j,
    press,
    s,
    q,
    down,
    h = a.h;
  if (a.ai <= 0) {
    a.ai = 0.12 + rand() * 0.09;
    let best = 1e6;
    a.target = null;
    const previousPatient = a.patient;
    a.patient = null;
    let urgent = 0;
    for (let b of P)
      if (b.r !== a.r && !b.dead) {
        let cost =
          hypot(b.x - a.x, b.y - a.y) +
          (block(a.x, a.y - lineOfFire(a), b.x, b.y - 35, a.level) ? 620 : 0);
        if (cost < best) {
          best = cost;
          a.target = b;
        }
      } else if (a.role === MEDIC && a !== b && !b.dead && b.r === a.r) {
        const dist = hypot(a.x - b.x, a.y - b.y);
        const need = b.cap - b.armor;
        // The 24-point threshold applies only to starting a new repair.
        // Keep topping off a visible ally unless a more urgent patient appears.
        const continuing = b === previousPatient && need > 0;
        const priority = Math.max(continuing ? 0.01 : 0, need - dist * 0.05);
        if (
          (need >= 24 || continuing) &&
          dist < 520 &&
          priority > urgent &&
          !block(a.x, a.y - lineOfFire(a), b.x, b.y - 34, a.level)
        ) {
          urgent = priority;
          a.patient = b;
        }
      }
  }
  if (a.patient && (a.patient.dead || a.patient.armor >= a.patient.cap))
    a.patient = null;
  if (a.main === 5) {
    const desired =
      a.patient && (a.ammo[5] || a.reserve[5])
        ? 5
        : a.ammo[4] || a.reserve[4]
          ? 4
          : 9;
    if (a.gun !== desired) {
      a.gun = desired;
      a.reload = 0;
      a.wait = 0.12;
    }
  }
  if (!a.ammo[a.gun] && !a.reserve[a.gun]) {
    const next = [a.main !== 5 || a.patient ? a.main : 4, 4, 9].find(
      (w) => a.ammo[w] || a.reserve[w],
    );
    if (next != null) {
      a.gun = next;
      a.reload = 0;
    } else {
      const [x, y] = a.r === 2 ? centerSpawn(a.level) : a.level.spawns[0];
      return navigate(
        a,
        { x: a.r === 1 ? (a.level.width ?? 2600) - x : x, y },
        { dx: 1, dy: 0, j: false, s: false, q: false, dir: 0 },
      );
    }
  }
  if (a.patient && a.gun === 5) {
    const b = a.patient,
      dx = b.x - a.x,
      dy = b.y - a.y;
    const r = hypot(dx, dy);
    const clear = !block(a.x, a.y - lineOfFire(a), b.x, b.y - 34, a.level);
    return {
      dx: dx + b.u * min(0.24, r / (unit * model(a, 5).BulletSpeed)),
      dy: dy + lineOfFire(a) - 34,
      dir: abs(dx) > 100 ? sign(dx) : 0,
      down: dy > 90,
      j: false,
      press: false,
      s: clear && r <= unit * model(a, 5).Range,
      q: clear && r < 184 && b.cap - b.armor > 55,
    };
  }
  let b = a.target,
    ok = b && !b.dead;
  dx = ok ? b.x - a.x : (a.level?.width ?? 2600) / 2 - a.x;
  dy = ok ? b.y - a.y + lineOfFire(a) - 40 : 0;
  let r = hypot(dx, dy),
    clear = ok && !block(a.x, a.y - lineOfFire(a), b.x, b.y - 36, a.level),
    phase = t * 2.7 + a.i * 4;
  dir =
    sign(dx) *
    (abs(dx) > (h === 2 ? 140 : 320) ? 1 : sin(phase) > 0.15 ? 1 : -1);
  if (!clear && abs(dx) < 170) dir = cos(phase * 0.5) > 0 ? 1 : -1;
  const gun = model(a, a.gun);
  const range =
    unit * Math.min(gun.Range, a.gun === 1 ? 180 : a.gun === 3 ? 100 : 120);
  if (clear && r > unit * (a.gun === 1 ? 130 : a.gun === 3 ? 50 : 60))
    dir = sign(dx);
  if (r > range * 0.72 && clear) dir = sign(dx);
  s = clear && r < range && sin(phase) > -0.82;
  q = clear && r > 220 && r < 550 && cos(phase) > 0.97 && a.inv <= 0;
  if (a.role === DEFENDER)
    q = a.inv <= 0 && ((clear && r < 365) || a.shieldFlash > 0);
  if (a.role === MEDIC) q = a.armor < a.cap - 65 && r < 100;
  down = dy > 90;
  j =
    dy < -80 || (!clear && dy <= 0 && sin(phase) > -0.35) || sin(phase) > 0.95;
  press = j && a.hold <= 0;
  if (press) a.hold = 0.34;
  if (ok) {
    dx += b.u * min(0.25, r / (gun.BulletSpeed * unit)) * 0.62;
    dy += sin(phase) * (50 - (30 * ((a.botLevel ?? 1) - 1)) / 19) * 0.34;
  }
  const cmd = { dx, dy, dir, j, press, s, q, down: false };
  if (!a.objective && ok && (!clear || r > range * 0.85 || a.route != null))
    return navigate(a, b, cmd);
  return cmd;
}
