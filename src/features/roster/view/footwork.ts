import type * as T from 'three';
import { strideRate } from '../motion';
import { pos, rot, setRot, solve, smooth } from './motion';
import type { ClipSampler, MotionState, RigNodes } from './types';

// Distance per full cycle in arena units, calibrated against the two mid-stance
// toe positions in the Studio clips. The match phase also drives the droids,
// so each human rig keeps its own continuous playback clock.
const cycles: Readonly<Record<string, readonly number[]>> = {
  CH_RUN_F: [79, 79, 73, 76],
  CH_RUN_B: [59, 59, 73, 76],
  CH_CROUCH_MOVE: [26, 26, 36, 38],
};

export type FootworkState = Pick<MotionState, 'h' | 'phase' | 'crouch' | 'u' | 'face'>;
export interface StepAdvance {
  fraction: number;
  length: number;
}
export type FootworkClock = (a: FootworkState, clip: string, reset: boolean) => StepAdvance | null;
export type FootContacts = Readonly<Record<string, readonly [T.Vector3, T.Vector3]>>;

export function footwork(): FootworkClock {
  let phase = 0,
    cycle = 0;
  return (a, clip, reset) => {
    const length = cycles[clip]?.[a.h];
    const delta = reset || phase > a.phase ? 0 : a.phase - phase;
    phase = a.phase;
    if (!length) return null;
    const distance = delta / (strideRate * (1 + 1.85 * a.crouch));
    const reverse = clip === 'CH_CROUCH_MOVE' && a.u * a.face < 0;
    cycle = (cycle + (reverse ? -distance : distance) / length) % 1;
    return {
      fraction: cycle < 0 ? cycle + 1 : cycle,
      length: clip === 'CH_RUN_B' ? -length : length,
    };
  };
}

// During support, counter the ground velocity with the planted toe. Use the
// asset's own ankle trajectory during swing and blend at heel strike/toe off.
// This runs in model space before the separate slope and upper-body solvers.
export function plant(
  n: RigNodes,
  step: StepAdvance,
  unit: number,
  centers: readonly [T.Vector3, T.Vector3],
): void {
  const left = step.fraction >= 0.5;
  const t = step.fraction % 0.5;
  const weight = smooth(0, 0.1, t) * (1 - smooth(0.4, 0.5, t));
  if (!weight) return;
  const s = left ? 'L' : 'R';
  const thigh = n[`Thigh${s}`],
    shin = n[`Shin${s}`],
    foot = n[`Foot${s}`];
  const toe = pos(n[`Toe${s}`]);
  const target = pos(foot);
  const center = left ? centers[1] : centers[0];
  target.z += (center.z + ((0.25 - t) * step.length) / unit - toe.z) * weight;
  target.y += (center.y - toe.y) * weight;
  const pole = pos(shin).sub(pos(thigh));
  pole.z += 0.13;
  const orientation = rot(foot);
  solve(thigh, shin, foot, target, pole);
  setRot(foot, orientation);
}

// Sample in the same local frame as the solver, before attaching the actor.
export function contacts(
  body: ClipSampler,
  clips: ReadonlyMap<string, { readonly name: string; readonly duration: number }>,
): FootContacts {
  const result: Record<string, readonly [T.Vector3, T.Vector3]> = {};
  for (const name of Object.keys(cycles)) {
    const clip = clips.get(name);
    if (!clip) throw new Error('Missing animation clip: ' + name);
    const d = clip.duration;
    body.sample(name, d * 0.25);
    const left = pos(body.nodes.ToeR);
    body.sample(name, d * 0.75);
    const right = pos(body.nodes.ToeL);
    result[name] = [left, right];
  }
  body.sample('CH_IDLE', 0);
  return result;
}
