import { stepPose } from '../motion';
import type { LinkageState } from './types';

// Planar linkage for the machine's reverse knees. The ankle follows the
// moving contact patch, so the sole can stay level while the body recoils.
export const upper = 15;
export const lower = 16;
export interface LinkagePose {
  hip: number;
  knee: number;
  foot: number;
}
export function linkage(a: LinkageState, side: number, height: number, slope: number): LinkagePose {
  const planted = a.ground;
  const step = stepPose(a.phase, side, a.u * a.face < 0 ? -1 : 1, a.crouch);
  const x = planted ? step.x * a.run + 3 * side * (1 - a.run) : 5 * side - 3;
  const lift = planted ? step.lift * a.run : 5 + 2 * side;
  const grade = Math.atan(slope);
  const reach = x * Math.cos(grade);
  const drop = Math.max(2, height - 3 - lift - reach * slope);
  const d = Math.min(upper + lower - 0.001, Math.hypot(reach, drop));
  const hip = Math.atan2(reach, drop) - Math.acos((upper ** 2 + d ** 2 - lower ** 2) / (2 * upper * d));
  const knee = Math.acos((d ** 2 - upper ** 2 - lower ** 2) / (2 * upper * lower));
  const foot = (planted ? grade + step.pitch * a.run * 0.46 : -0.55) - hip - knee;
  return { hip, knee, foot };
}
