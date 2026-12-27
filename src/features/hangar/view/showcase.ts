import { ease } from '../../roster/motion';

export interface ShowcaseCue {
  clip?: string;
  t: number;
  yaw: number;
  depth: number;
  center: number;
  lift?: number;
  wall?: boolean;
  jet?: boolean;
  flip?: number;
  x?: number;
  y?: number;
  v?: number;
  airTime?: number;
  ground?: boolean;
  dash?: number;
  land?: number;
}

// The Studio showcases already animate the hips, feet and hands. These cues
// drive only the camera, contact shadow and equipment, in clip seconds.
export function showcase(h: number, wall: boolean, elapsed: number): ShowcaseCue {
  if (wall) {
    const t = elapsed % 5.61;
    return {
      clip: 'Noel_Wall_Showcase',
      t,
      lift:
        26 * (ease(0.46, 1.48, t) - ease(4.15, 4.95, t)) + 10 * (ease(3.71, 4.15, t) - ease(4.15, 4.95, t)),
      wall: t >= 1.22 && t < 3.99,
      yaw: 1.13,
      depth: 223,
      center: 47,
    };
  }
  if (h === 0) {
    const t = elapsed % 7.28;
    return {
      clip: 'Selin_Flight_Showcase',
      t,
      lift: 26 * (ease(0.85, 2.91, t) - ease(4.62, 6.12, t)),
      jet: t >= 0.85 && t < 5.94,
      yaw: -0.45,
      depth: 196,
      center: 39,
    };
  }
  if (h === 1) {
    const t = elapsed % 4.13;
    return {
      clip: 'Noel_Jump_Showcase',
      t,
      lift: 33 * ease(0.49, 1.41, t) + 25 * ease(1.45, 2.37, t) - 58 * ease(2.36, 3.19, t),
      flip: t >= 1.42 && t < 2.38 ? 2.38 - t : 0,
      yaw: 0.65,
      depth: 190,
      center: 34,
    };
  }
  if (h === 3) {
    const t = elapsed % 5.38;
    return {
      clip: 'Ren_Lift_Showcase',
      t,
      lift: 15 * (ease(0.58, 1.58, t) - ease(3.84, 4.41, t)),
      jet: t >= 0.48 && t < 3.86,
      yaw: 0.86,
      depth: 177,
      center: 34,
    };
  }
  // Aira's clips are in-place. Anticipate, accelerate through the dash,
  // then bleed off the horizontal travel before the landing.
  const t = elapsed % 2.8;
  const air = t - 0.32;
  const airborne = air >= 0 && air < 1.38;
  const angle = (air * Math.PI) / 1.38;
  return {
    t,
    yaw: 0.57,
    depth: 174,
    center: 39,
    x: -8 * ease(0, 0.66, t) + 27 * ease(0.73, 1.07, t) - 19 * ease(1.1, 1.7, t),
    y: airborne ? -15 * Math.sin(angle) : 0,
    v: airborne ? -630 * Math.cos(angle) : 0,
    airTime: airborne ? air : 0,
    ground: !airborne,
    dash: t >= 0.73 && t < 1.07 ? 1.07 - t : 0,
    land: t >= 1.7 ? Math.max(0, 1.94 - t) : 0,
  };
}

// A short burst, a hold for recoil recovery and a return to low ready.
// FireRate is the selected weapon's interval, including equipment bonuses.
export function firing(elapsed: number, interval: number, capacity: number): { aim: number; cycle: number } {
  const count = Math.min(capacity, Math.ceil(0.68 / interval));
  const last = (count - 1) * interval;
  const t = elapsed % (last + Math.max(1.65, interval));
  const shot = t - 0.42;
  return {
    aim: ease(0, 0.35, t) - ease(last + 0.76, last + 1.32, t),
    cycle: shot < 0 ? Infinity : shot - Math.min(count - 1, Math.floor(shot / interval)) * interval,
  };
}
