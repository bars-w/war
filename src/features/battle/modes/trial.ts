import { inside } from './domination';
import { levels } from '../../arena/config';
import { required } from '../match/model';
import type { LevelConfig } from '../../arena/config';
import type { ControlPoint, DominationControl, Fighter, MatchState, TrialRun } from '../match/model';

export type TrialRecords = Record<string, number[]>;

export interface TrialProfile {
  trials: TrialRecords;
}

const keyFor = (level: Pick<LevelConfig, 'id'>, h: number): string => level.id + '-' + h;
export { keyFor };
export function timeLabel(milliseconds: number | null | undefined): string {
  if (milliseconds === null || milliseconds === undefined) return '—';
  const n = Math.floor(milliseconds / 10);
  return (
    String(Math.floor(n / 6000)).padStart(2, '0') +
    ':' +
    String(Math.floor(n / 100) % 60).padStart(2, '0') +
    '.' +
    String(n % 100).padStart(2, '0')
  );
}
const isUnknownArray = (value: unknown): value is readonly unknown[] => Array.isArray(value);
const validSplits = (value: unknown, count: number): value is number[] => {
  if (!isUnknownArray(value) || value.length !== count) return false;
  return value.every((n, i) => {
    const previous = value[i - 1];
    return (
      typeof n === 'number' &&
      Number.isSafeInteger(n) &&
      n > (typeof previous === 'number' ? previous : 0) &&
      n < 86400000
    );
  });
};
// Each record is a sequence of cumulative split times in milliseconds.
// Discard incomplete courses, unknown map keys, and non-monotone saves.
export function readTrials(records: unknown): TrialRecords {
  const clean: TrialRecords = {};
  // Keep archived personal bests in exports without registering retired maps.
  const courses = new Map<string, number>(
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
  const source =
    typeof records === 'object' && records !== null
      ? (records as Readonly<Record<string, unknown>>)
      : undefined;
  for (const [id, count] of courses)
    for (let h = 0; h < 4; h++) {
      const k = id + '-' + h,
        splits = source?.[k];
      if (validSplits(splits, count)) clean[k] = splits.slice();
    }
  return clean;
}
export function saveTrial(
  profile: TrialProfile,
  state: Pick<MatchState, 'trial' | 'mode' | 'level' | 'p'>,
): boolean {
  const run = state.trial;
  if (!run || state.mode !== 3 || !run.finished) return false;
  const key = keyFor(state.level, state.p.h);
  const valid = readTrials({ [key]: run.splits })[key];
  if (!valid) return false;
  const time = valid.at(-1);
  if (time === undefined || time >= (profile.trials[key]?.at(-1) ?? Infinity)) return false;
  profile.trials[key] = valid;
  return true;
}
export function newTrial(control: DominationControl, best?: readonly number[] | null): TrialRun {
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
export function checkpoint(
  run: TrialRun,
  control: DominationControl,
  p: Pick<Fighter, 'x' | 'y' | 'dead'>,
  d: number,
): ControlPoint | null {
  if (!run.started || run.finished) return null;
  run.elapsed += d;
  for (const z of control.points) z.pulse = Math.max(0, z.pulse - d * 1.6);
  const i = run.splits.length;
  const next = required(control.points[i], 'trial point');
  if (!inside(p, next)) return null;
  const ms = Math.round(run.elapsed * 1000);
  run.splits.push(ms);
  const best = run.best[i];
  run.delta = best !== null && best !== undefined ? ms - best : null;
  next.owner = 0;
  next.progress = 1;
  next.pulse = 1;
  run.finished = run.splits.length === control.points.length;
  control.order = run.finished ? 0 : i + 2;
  return next;
}
