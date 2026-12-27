import { headroom } from '../physics/solids';
import { required } from '../match/model';
import type { BotCommand } from '../match/model';
import type { LevelConfig } from '../../arena/config';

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

// The two open wells connect the loading bays, the bridge and the lower run.
// Persist each takeoff target until landing, even when the combat target changes.
const { abs, sign } = Math;
export function navigate(a: RouteActor, goal: RouteGoal, cmd: BotCommand): BotCommand {
  const { x, y, level } = a;
  const left = required(level.shafts[0], 'left shaft');
  const right = required(level.shafts[1], 'right shaft');
  const [l, m] = left,
    [n, r] = right;
  const middle = (level.width ?? 2600) / 2;
  let aim = goal.x;
  cmd.press = cmd.j = cmd.down = false;
  const targetLow = goal.y > 900;
  const wantBridge = goal.x > m - 10 && goal.x < n + 10;
  const launch = (to: number): void => {
    a.route = to;
    aim = to;
    cmd.press = true;
  };
  if (!a.ground && a.route !== null && a.route !== undefined) aim = a.route;
  if (a.ground) {
    a.route = null;
    if (y >= 940) {
      if (!targetLow) {
        const [start, end] = wantBridge ? (x < middle ? left : right) : goal.x < middle ? left : right;
        const toLeft = wantBridge ? start === n : start === l;
        const edge = toLeft ? start : end;
        aim = edge + (toLeft ? 42 : -42);
        if (abs(x - aim) < 18) launch(edge + (toLeft ? -67 : 67));
      }
      const d = sign(aim - x);
      if (headroom(a, x + d * 42) < 66 || headroom(a) < 66) cmd.down = true;
    } else if (y < 560 || (x < 810 && y < 700) || (x > 3870 && y < 700) || (x > 2750 && y < 610)) {
      // Nearest roof break. Avoid directing runners back across an open well.
      aim =
        x <= 1060
          ? 1110
          : x <= 1910
            ? x < 1500
              ? 1110
              : 1960
            : x <= 2680
              ? x < middle
                ? 1960
                : 2735
              : x <= 3410
                ? x < 3050
                  ? 2735
                  : 3480
                : 3480;
    } else {
      const onBridge = x >= m - 14 && x <= n + 14;
      const shaft = onBridge ? (goal.x < middle ? left : right) : x < middle ? left : right;
      const [start, end] = shaft;
      const cross = onBridge ? !wantBridge : x < middle ? goal.x > m : goal.x < n;
      if (targetLow || cross) {
        const edge = onBridge ? (start === l ? end : start) : start === l ? start : end;
        const d = edge === start ? 1 : -1;
        if (!targetLow && !a.cargo) {
          aim = edge + d * 250;
          if ((edge - x) * d < 24) launch(edge + d * 250);
        } else aim = (start + end) / 2;
      }
      for (const f of level.floors) {
        if (f[5] !== 'cargo' || abs(y - f[1] - f[4]) > 2) continue;
        const d = sign(aim - x);
        const edge = d > 0 ? f[0] : f[2];
        if ((edge - x) * d >= 13 && (edge - x) * d < 45) launch(d > 0 ? f[2] + 34 : f[0] - 34);
      }
    }
  } else if (a.route === null || a.route === undefined) {
    if (x > l && x < m) aim = (l + m) / 2;
    else if (x > n && x < r) aim = (n + r) / 2;
  }
  cmd.dir = abs(aim - x) < 7 ? 0 : sign(aim - x);
  return cmd;
}
