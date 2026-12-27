import { cl } from '../../data/data';

const { sin, cos, PI } = Math;
export const strideRate = 0.057;
export interface StepPose {
  x: number;
  lift: number;
  pitch: number;
}
export interface LandingState {
  land: number;
  impact?: number | null;
}
export interface ReloadPose {
  tuck: number;
  grasp: number;
  pull: number;
  belt: number;
  press: number;
  reach: number;
  bolt: number;
}
export interface SomersaultPose {
  angle: number;
  tuck: number;
  launch: number;
  trail: number;
}
export type MotionPoint = [number, number, number];
export interface LedgePose {
  hand: MotionPoint;
  foot: MotionPoint;
}
export interface BladeMotion {
  wind: number;
  cut: number;
  lunge: number;
}
export function ease(lo: number, hi: number, n: number): number {
  const u = cl((n - lo) / (hi - lo), 0, 1);
  return u * u * (3 - 2 * u);
}
// At contact the leg travels backwards one unit for each unit travelled by the pelvis.
export function stepPose(angle: number, side: number, direction: number, crouch: number): StepPose {
  const u = (angle / (2 * PI) + (side === 1 ? 0.5 : 0)) % 1;
  const stance = 0.265 + crouch * 0.29;
  const swing = cl((u - stance) / (1 - stance), 0, 1);
  const reach = (PI * stance) / (strideRate * (1 + 1.85 * crouch));
  const x = direction * reach * (u < stance ? 1 - (2 * u) / stance : -cos(PI * swing));
  const lift = sin(PI * swing) ** 2;
  const trailing = 1 - x / reach;
  return {
    x,
    lift: lift * (11.7 + trailing * 4.2) * (1 - 0.76 * crouch),
    pitch:
      lift * (0.04 - 0.62 * trailing) * (1 - 0.65 * crouch) +
      0.14 * sin(PI * swing * 2) ** 2 * ease(0.62, 0.95, swing),
  };
}
export function landing(a: LandingState): number {
  const t = 1 - cl(a.land / 0.24, 0, 1);
  return ease(0, 0.27, t) * (1 - ease(0.27, 1, t)) * (a.impact ?? 1);
}
export function reloadPose(progress: number): ReloadPose {
  const ramp = (a: number, b: number): number => ease(a, b, progress);
  // Draw the rifle in, catch the well, withdraw, seat a fresh magazine, work the bolt.
  return {
    tuck: ramp(0, 0.22) - ramp(0.75, 1),
    grasp: ramp(0.05, 0.24) - ramp(0.68, 0.81),
    pull: ramp(0.24, 0.4) - ramp(0.53, 0.67),
    belt: ramp(0.33, 0.48) - ramp(0.48, 0.6),
    press: ramp(0.6, 0.68) - ramp(0.68, 0.74),
    reach: ramp(0.69, 0.78) - ramp(0.86, 0.975),
    bolt: ramp(0.78, 0.848) - ramp(0.848, 0.89),
  };
}

// A somersault is resolved about the hips. The root and the hit volume stay on the ballistic trajectory.
export const flipTime = 0.48;
export function somersault(remaining: number, direction = 1): SomersaultPose {
  const t = 1 - cl(remaining / flipTime, 0, 1);
  return {
    angle: direction * (0.18 * Math.sin(Math.PI * ease(0, 0.22, t)) - Math.PI * 2 * ease(0.08, 0.975, t)),
    tuck: ease(0.04, 0.32, t) - ease(0.68, 0.99, t),
    launch: Math.sin(Math.PI * ease(0, 0.26, t)),
    trail: ease(0, 0.11, t) - ease(0.48, 1, t),
  };
}
export function ledge(side: number, center: number): LedgePose {
  return {
    hand: [-12.45, center + 32, -2.6],
    foot: [-10.96, side < 0 ? 23.8 : 6.8, side * 4.7],
  };
}

// A short wind-up, cut across the body and slower recovery to guard.
export function bladeMotion(remaining: number): BladeMotion {
  const t = 1 - cl(remaining / 0.35, 0, 1);
  return {
    wind: ease(0, 0.14, t) - ease(0.14, 0.37, t),
    cut: ease(0.12, 0.49, t) - ease(0.56, 1, t),
    lunge: ease(0.04, 0.32, t) - ease(0.42, 0.95, t),
  };
}
