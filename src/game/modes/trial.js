import { inside } from "./domination.js";
import { levels } from "../../data/levels.js";
export const keyFor = (level, h) => level.id + "-" + h;
export function timeLabel(milliseconds) {
  if (milliseconds == null) return "—";
  const n = Math.floor(milliseconds / 10);
  return (
    String(Math.floor(n / 6000)).padStart(2, "0") +
    ":" +
    String(Math.floor(n / 100) % 60).padStart(2, "0") +
    "." +
    String(n % 100).padStart(2, "0")
  );
}
// Each record is a sequence of cumulative split times in milliseconds.
// Discard incomplete courses, unknown map keys, and non-monotone saves.
export function readTrials(records) {
  const clean = {};
  // Keep archived personal bests in exports without registering retired maps.
  const courses = new Map(
    Object.entries({
      dock: 3,
      mill: 3,
      reactor: 4,
      span: 2,
      polar: 5,
      city: 3,
      garden: 3,
      orbit: 4,
      tide: 5,
    }),
  );
  for (const level of levels) courses.set(level.id, level.sites.length);
  for (const [id, count] of courses)
    for (let h = 0; h < 4; h++) {
      const k = id + "-" + h,
        splits = records?.[k];
      if (
        Array.isArray(splits) &&
        splits.length === count &&
        splits.every(
          (n, i) =>
            Number.isSafeInteger(n) && n > (splits[i - 1] ?? 0) && n < 86400000,
        )
      )
        clean[k] = splits.slice();
    }
  return clean;
}
export function saveTrial(profile, state) {
  const run = state.trial;
  if (!run || state.mode !== 3 || !run.finished) return false;
  const key = keyFor(state.level, state.p.h);
  const valid = readTrials({ [key]: run.splits })[key];
  if (!valid || valid.at(-1) >= (profile.trials[key]?.at(-1) ?? Infinity))
    return false;
  profile.trials[key] = valid;
  return true;
}
export function newTrial(control, best) {
  control.order = 1;
  return {
    started: false,
    finished: false,
    elapsed: 0,
    splits: [],
    best: best?.slice() ?? [],
    delta: null,
  };
}
export function checkpoint(run, control, p, d) {
  if (!run.started || run.finished) return null;
  run.elapsed += d;
  for (const z of control.points) z.pulse = Math.max(0, z.pulse - d * 1.6);
  const i = run.splits.length;
  const next = control.points[i];
  if (!inside(p, next)) return null;
  const ms = Math.round(run.elapsed * 1000);
  run.splits.push(ms);
  run.delta = run.best[i] != null ? ms - run.best[i] : null;
  next.owner = 0;
  next.progress = 1;
  next.pulse = 1;
  run.finished = run.splits.length === control.points.length;
  control.order = run.finished ? 0 : i + 2;
  return next;
}
