import { headroom } from "../physics/solids.js";

// The two open wells connect the loading bays, the bridge and the lower run.
// Persist each takeoff target until landing, even when the combat target changes.
const { abs, sign } = Math;
export function navigate(a, goal, cmd) {
  const { x, y, level } = a,
    [left, right] = level.shafts;
  const [l, m] = left,
    [n, r] = right;
  const middle = (level.width ?? 2600) / 2;
  const dock = level.id === "dock",
    city = level.id === "city";
  // A launch must finish before the path planner can ask for a different edge.
  const roof = city && goal.y < 655 && goal.x >= 1080 && goal.x <= 1520;
  let aim = goal.x;
  cmd.press = cmd.j = cmd.down = false;
  const targetLow = goal.y > 900;
  const wantBridge = goal.x > m - 10 && goal.x < n + 10;
  const launch = (to) => {
    a.route = to;
    aim = to;
    cmd.press = true;
  };
  if (!a.ground && a.route != null) aim = a.route;
  if (a.ground) {
    a.route = null;
    if (y >= 940) {
      if (!targetLow) {
        const [start, end] = wantBridge
          ? x < middle
            ? left
            : right
          : goal.x < middle
            ? left
            : right;
        const toLeft = wantBridge ? start === n : start === l;
        const edge = toLeft ? start : end;
        aim = edge + (toLeft ? 42 : -42);
        if (abs(x - aim) < 18) launch(edge + (toLeft ? -67 : 67));
      }
      const d = sign(aim - x);
      if (headroom(a, x + d * 42) < 66 || headroom(a) < 66) cmd.down = true;
    } else if (level.id === "tide" && y < 600) {
      // Drop through the nearest well between adjacent rooms.
      const flip = x > middle,
        local = flip ? level.width - x : x;
      const exit =
        y < 305 ? (local < 945 ? 923 : 2022) : local < 710 ? 632 : 1760;
      aim = flip ? level.width - exit : exit;
    } else if (city && y < 650 && x >= 1069 && x <= 1531) {
      if (!roof) aim = goal.x < middle ? 1014 : 1586;
    } else if (city && y > 710 && x >= m - 14 && x <= n + 14 && roof) {
      const pad = x <= middle ? 985 : 1615;
      aim = pad;
      if (abs(x - pad) < 22) launch(1300);
    } else if (level.outdoor && y < 600 && (x < m || x > n)) {
      const flip = x > middle;
      const local = flip ? 2600 - x : x;
      const drop = city ? (local < 280 ? 302 : 910) : local < 354 ? 351 : 760;
      aim = flip ? 2600 - drop : drop;
    } else if (dock && y < 600) {
      // Drop from the launch balcony on the inside, braking over the ramp.
      aim = x < middle ? 537 : 2063;
    } else {
      const onBridge = x >= m - 14 && x <= n + 14;
      const shaft = onBridge
        ? goal.x < middle
          ? left
          : right
        : x < middle
          ? left
          : right;
      const [start, end] = shaft;
      const cross = onBridge
        ? !wantBridge
        : x < middle
          ? goal.x > m
          : goal.x < n;
      if (targetLow || cross) {
        const edge = onBridge
          ? start === l
            ? end
            : start
          : start === l
            ? start
            : end;
        const d = edge === start ? 1 : -1;
        if (!targetLow && (dock || (level.id === "tide" && !a.cargo))) {
          aim = edge + d * 250;
          if ((edge - x) * d < 24) launch(edge + d * 250);
        } else aim = (start + end) / 2;
      }
      for (const f of level.floors) {
        if (f[5] !== "cargo" || abs(y - f[1] - f[4]) > 2) continue;
        const d = sign(aim - x);
        const edge = d > 0 ? f[0] : f[2];
        if ((edge - x) * d >= 13 && (edge - x) * d < 45)
          launch(d > 0 ? f[2] + 34 : f[0] - 34);
      }
    }
  } else if (a.route == null) {
    if (dock && y < 748 && (x < l || x > r)) aim = x < l ? 537 : 2063;
    else if (x > l && x < m) aim = (l + m) / 2;
    else if (x > n && x < r) aim = (n + r) / 2;
  }
  cmd.dir = abs(aim - x) < 7 ? 0 : sign(aim - x);
  return cmd;
}
