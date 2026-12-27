import { stacks } from '../combat/status';
import { model } from '../../arsenal/arsenal';
import { landing, strideRate, flipTime } from '../../roster/motion';
import { W as defaultWidth, pace, cl, blue, gold } from '../../../data/data';
import { collide, headroom } from './solids';
import { required } from '../match/model';
import type { Fighter, Fx, KeyState, Sound } from '../match/model';
export { block } from './solids';

const { sin, cos, atan2, abs, min, max } = Math;

export interface MoveOptions {
  pl: boolean;
  dir: number;
  j?: boolean;
  press?: boolean;
  down?: boolean;
  K: KeyState;
  fx: Fx;
  snd: Sound;
}

export function move(a: Fighter, d: number, { pl, dir, j, press, down, K, fx, snd }: MoveOptions): void {
  const W = a.level?.width ?? defaultWidth;
  const h = a.h;
  a.liftTime = max(0, (a.liftTime || 0) - d);
  if (a.ground) a.liftTime = 0;
  if (a.snare > 0 || a.root > 0 || a.stun > 0) {
    dir = 0;
    j = press = false;
    a.dash = 0;
    a.u = 0;
  }
  a.flip = max(0, (a.flip || 0) - d);
  a.kickOff = max(0, (a.kickOff || 0) - d);
  const free = headroom(a);
  const forced = free < 66 - 1e-6;
  const low = forced || !!(a.ground && !j && !press && (down || (pl && K.KeyC)));
  // Never stand through a lintel. Keep a low posture until both shoulders clear.
  a.crouch = max(
    cl((66 - free) / 22, 0, 1),
    (a.crouch || 0) + (Number(low) - (a.crouch || 0)) * (1 - Math.exp(-d * 23)),
  );
  if (forced && a.ground) press = j = false;
  const speed =
    (a.bonus?.pace ?? required(pace[h], 'hero pace')) *
    Math.max(0.4, 1 + 0.03 * stacks(a, 'swiftness') - 0.06 * stacks(a, 'slow')) *
    (a.cargo?.value === 3 ? 0.8 : a.cargo?.value === 10 ? 0.5 : 1) *
    (1 - (model(a, a.gun)?.Weight ?? 0) * 0.01) *
    (1 - 0.69 * a.crouch);
  a.u += (dir * speed * (pl ? 1 : 0.81) - a.u) * (1 - Math.exp(-d * (a.ground ? 17 : 8)));
  if (a.wall && press) {
    a.u = (a.x < 100 ? 520 : -520) * (a.bonus?.jumpFactor ?? 1);
    a.v = -795 * (a.bonus?.jumpFactor ?? 1);
    a.kickOff = 0.22;
    a.wall = false;
    a.flip = 0;
    fx(a.x + (a.x < 100 ? -12 : 12), a.y - 19, blue, 16);
    if (pl) snd('wall');
    a.second = true;
  } else if (press && a.ground) {
    const booster = a.level?.pads?.find(([x, y]) => Math.abs(a.x - x) < 39 && Math.abs(a.y - y) < 3);
    a.v = booster ? -875 : -780;
    if (booster) {
      a.liftTime = 0.77;
      // The guide vanes push the runner vertically clear of the roof edge.
      // Keep lateral momentum on open ravine jumps.
      a.guidedLift = !!booster[2];
      if (a.guidedLift) a.u = 0;
      fx(a.x, a.y - 4, '#83efff', 28, 216);
      if (pl) snd('boost');
    }
    a.ground = false;
    a.hold = 0.28;
    if (pl && !booster) snd('jump');
  } else if (press && h === 1 && a.second) {
    a.second = false;
    a.v = -790 * (a.bonus?.jumpFactor ?? 1);
    a.flip = flipTime;
    a.flipDir = dir || a.face;
    a.launchX = a.x;
    a.launchY = a.y;
    fx(a.x, a.y, blue, 14);
    if (pl) snd('flip');
  } else if (press && h === 2 && a.e >= (a.bonus?.dashCost ?? 42)) {
    a.dash = 0.148;
    a.e -= a.bonus?.dashCost ?? 42;
    const ang = dir ? atan2(down ? 1 : pl && K.KeyW ? -0.5 : 0, dir) : a.ang;
    a.du = cos(ang) * 1070;
    a.dv = sin(ang) * 1070;
    fx(a.x, a.y - 30, gold, 20);
    if (pl) snd('dash', { pan: cos(ang) * 0.54 });
  }
  if (a.guidedLift && a.liftTime > 0.36) a.u = 0;
  a.wall =
    h === 1 && !a.ground && !a.kickOff && a.v >= 0 && ((a.x <= 22 && dir < 0) || (a.x >= W - 22 && dir > 0));
  a.jet = !(a.liftTime > 0) && !!j && (h === 0 || h === 3) && j && a.e > 0 && !a.lock;
  if (a.jet && a.e < 1) a.lock = true;
  if (a.jet) {
    a.e -= d * (h ? 34 : 49) * (a.bonus?.jetCost ?? 1);
    if (a.e <= 0) a.lock = true;
  } else if (!j || h === 2 || a.lock)
    a.e = min(100, a.e + d * ((a.bonus?.regen ?? 32) + 1.74 * stacks(a, 'swiftness')));
  if (a.e > 26) a.lock = false;
  if (a.jet && h === 3) a.v += ((down ? 0 : -305) - a.v) * d * 12;
  else
    a.v = cl(
      a.v + (a.jet ? -2080 : a.float > 0 ? 0 : a.liftTime > 0 ? 895 : (a.level?.gravity ?? 1510)) * d,
      a.liftTime > 0 ? -875 : -810 * (a.bonus?.jumpFactor ?? 1),
      820,
    );
  if (a.wall) {
    a.u = a.v = 0;
    a.x = a.x < W / 2 ? 21 : W - 21;
    a.flip = 0;
  }
  if (a.dash > 0) {
    a.u = required(a.du, 'dash horizontal velocity');
    a.v = required(a.dv, 'dash vertical velocity');
    fx(a.x, a.y - 32, gold, 1, 80);
  }
  const old = a.x;
  const impact = collide(a, d);
  if (impact > 375) {
    a.land = 0.24;
    a.impact = cl(impact / 755, 0.42, 1);
    fx(a.x, a.y, '#93b7c9', 9, 110);
    if (pl) snd('land', { gain: a.impact });
  }
  if (a.ground) a.phase += abs(a.x - old) * strideRate * (1 + 1.85 * a.crouch);
  a.run += ((a.ground ? cl(abs((a.x - old) / d) / 262, 0, 1) : 0) - a.run) * (1 - Math.exp(-d * 23));
  a.airTime = a.ground ? 0 : a.airTime + d;
  a.pitchVelocity += (a.u - a.pitchVelocity) * (1 - Math.exp(-d * 8));
}

// Shared pose measurements in world units. The shot origin is on the bore line.
export function hipHeight(a: Fighter): number {
  const running = a.run ?? (a.ground ? cl(abs(a.u) / 262, 0, 1) : 0);
  return (
    34.55 -
    (2.52 + 1.53 * cos(2 * a.phase - 1.6)) * running * (1 - 0.82 * (a.crouch || 0)) -
    7.3 * landing(a) * (1 - 0.8 * (a.crouch || 0)) -
    17.4 * (a.crouch || 0) -
    (a.ground ? 0 : 1.7)
  );
}
export function lineOfFire(a: Fighter): number {
  return hipHeight(a) + 12.6 - 1.8 * (a.crouch || 0);
}
export function hitHeight(a: Fighter): number {
  return hipHeight(a) + 29.5 - 4.1 * (a.crouch || 0);
}
