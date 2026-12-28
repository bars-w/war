import { centerSpawn } from '../../arena/config';
import { navigate } from './routes';
import { block, lineOfFire } from '../physics/physics';
import { MEDIC, DEFENDER } from '../../roster/classes';
import { model, unit } from '../../arsenal/arsenal';
import { required } from '../match/model';
import type { BotCommand, Fighter } from '../match/model';

const { abs, sin, cos, hypot, min, sign } = Math;
export function think(a: Fighter, P: readonly Fighter[], t: number, random: () => number): BotCommand {
  let dx: number, dy: number, dir: number;
  const h = a.h;
  if (a.ai <= 0) {
    a.ai = 0.12 + random() * 0.09;
    let best = 1e6;
    a.target = null;
    const previousPatient = a.patient;
    a.patient = null;
    let urgent = 0;
    for (const b of P)
      if (b.r !== a.r && !b.dead) {
        const cost =
          hypot(b.x - a.x, b.y - a.y) + (block(a.x, a.y - lineOfFire(a), b.x, b.y - 35, a.level) ? 620 : 0);
        if (cost < best) {
          best = cost;
          a.target = b;
        }
      } else if (a.role === MEDIC && a !== b && !b.dead && b.r === a.r) {
        const dist = hypot(a.x - b.x, a.y - b.y);
        const need = b.shieldCap - b.shield;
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
  if (a.patient && (a.patient.dead || a.patient.shield >= a.patient.shieldCap)) a.patient = null;
  if (a.main === 5) {
    const desired = a.patient && (a.ammo[5] || a.reserve[5]) ? 5 : a.ammo[4] || a.reserve[4] ? 4 : 9;
    if (a.gun !== desired) {
      a.gun = desired;
      a.reload = 0;
      a.wait = 0.12;
    }
  }
  if (!a.ammo[a.gun] && !a.reserve[a.gun]) {
    const next = [a.main !== 5 || a.patient ? a.main : 4, 4, 9].find((w) => a.ammo[w] || a.reserve[w]);
    if (next !== undefined) {
      a.gun = next;
      a.reload = 0;
    } else {
      const [x, y] = a.r === 2 ? centerSpawn(a.level) : required(a.level.spawns[0], 'spawn point');
      return navigate(
        a,
        { x: a.r === 1 ? (a.level.width ?? 2600) - x : x, y },
        { dx: 1, dy: 0, j: false, s: false, q: false, dir: 0, down: false, press: false },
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
      q: clear && r < 184 && b.shieldCap - b.shield > 55,
    };
  }
  const target = a.target && !a.target.dead ? a.target : null;
  dx = target ? target.x - a.x : (a.level?.width ?? 2600) / 2 - a.x;
  dy = target ? target.y - a.y + lineOfFire(a) - 40 : 0;
  const r = hypot(dx, dy),
    clear = target !== null && !block(a.x, a.y - lineOfFire(a), target.x, target.y - 36, a.level),
    phase = t * 2.7 + a.i * 4;
  dir = sign(dx) * (abs(dx) > (h === 2 ? 140 : 320) ? 1 : sin(phase) > 0.15 ? 1 : -1);
  if (!clear && abs(dx) < 170) dir = cos(phase * 0.5) > 0 ? 1 : -1;
  const gun = model(a, a.gun);
  const range = unit * Math.min(gun.Range, a.gun === 1 ? 180 : a.gun === 3 ? 100 : 120);
  if (clear && r > unit * (a.gun === 1 ? 130 : a.gun === 3 ? 50 : 60)) dir = sign(dx);
  if (r > range * 0.72 && clear) dir = sign(dx);
  const s = clear && r < range && sin(phase) > -0.82;
  let q = clear && r > 220 && r < 550 && cos(phase) > 0.97 && a.inv <= 0;
  if (a.role === DEFENDER) q = a.inv <= 0 && ((clear && r < 365) || a.shieldFlash > 0);
  if (a.role === MEDIC) q = a.shield < a.shieldCap - 65 && r < 100;
  const j = dy < -80 || (!clear && dy <= 0 && sin(phase) > -0.35) || sin(phase) > 0.95;
  const press = j && a.hold <= 0;
  if (press) a.hold = 0.34;
  if (target) {
    dx += target.u * min(0.25, r / (gun.BulletSpeed * unit)) * 0.62;
    dy += sin(phase) * (50 - (30 * ((a.botLevel ?? 1) - 1)) / 19) * 0.34;
  }
  const cmd: BotCommand = { dx, dy, dir, j, press, s, q, down: false };
  if (!a.objective && target && (!clear || r > range * 0.85 || (a.route !== null && a.route !== undefined)))
    return navigate(a, target, cmd);
  return cmd;
}
