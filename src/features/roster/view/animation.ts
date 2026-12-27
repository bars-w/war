import { flipTime } from '../motion';
import type { ActionClock, ClipState, MotionState } from './types';

// Select the authored in-place motion. The match retains all position/velocity control.
export function motion(a: MotionState, flying: number): string {
  if (a.dead) return 'CH_DEATH';
  if ((a.stun ?? 0) > 0) return 'CH_STAGGER_KNOCK';
  if ((a.snare ?? 0) > 0 || (a.root ?? 0) > 0) return 'CH_SNARE_LOOP';
  if (a.h === 1) {
    if (a.wall) return 'NOEL_CLING_LOOP';
    if ((a.kickOff ?? 0) > 0) return 'NOEL_WALL_KICK';
    if ((a.flip ?? 0) > 0) return 'NOEL_DOUBLE_JUMP';
  }
  if (a.h === 2 && (a.dash ?? 0) > 0) {
    const theta = Math.atan2(-(a.dv ?? 0), (a.du ?? 1) * a.face);
    const i = (8 + Math.round((theta * 4) / Math.PI)) % 8;
    return 'AIRA_DASH_TRAVEL' + (['', '_NE', '_N', '_NW', '_W', '_SW', '_S', '_SE'][i] ?? '');
  }
  if (!a.ground) {
    if (a.h === 0 && a.jet) {
      if (flying < 0.28) return 'SELIN_WINGS_OPEN';
      if (Math.abs(a.u) > 150)
        return a.u * a.face < 0 ? 'SELIN_FLIGHT_STEER_R_LOOP' : 'SELIN_FLIGHT_STEER_LOOP';
      return a.v < -80 ? 'SELIN_FLIGHT_ASCEND_LOOP' : 'SELIN_FLIGHT_HOVER_LOOP';
    }
    if (a.h === 0 && flying > 0) return 'SELIN_GLIDE_LOOP';
    if (a.h === 3 && a.jet) return Math.abs(a.v) > 80 ? 'REN_ASCEND_LOOP' : 'REN_HOVER_LOOP';
    if (a.v < -250 && a.airTime < 0.13) return 'CH_JUMP_LAUNCH';
    return a.v < 0 ? 'CH_AIR_RISE' : 'CH_AIR_FALL';
  }
  if (a.h === 0 && flying > 0) return 'SELIN_WINGS_FOLD';
  if (a.land > 0) return (a.impact ?? 0) > 0.72 ? 'CH_LAND_HARD' : 'CH_LAND_SOFT';
  const moving = Math.abs(a.u) > 24;
  if (a.crouch > 0.45) return moving ? 'CH_CROUCH_MOVE' : 'CH_CROUCH_IDLE';
  return moving ? (a.u * a.face < 0 ? 'CH_RUN_B' : 'CH_RUN_F') : 'CH_IDLE';
}

export interface ClipTiming {
  readonly name: string;
  readonly duration: number;
}

export function clipTime(clip: ClipTiming, a: ClipState, age: number): number {
  const d = clip.duration;
  switch (clip.name) {
    case 'NOEL_DOUBLE_JUMP':
      return d * (1 - a.flip / flipTime);
    case 'CH_JUMP_LAUNCH':
      return Math.min(d, Math.max(0, a.airTime));
    case 'CH_DEATH':
      return Math.min(d, Math.max(0, 3.4 - a.dead));
    case 'CH_LAND_HARD':
    case 'CH_LAND_SOFT':
      return d * (1 - a.land / 0.24);
    case 'CH_RUN_F':
    case 'CH_RUN_B':
    case 'CH_CROUCH_MOVE':
      return ((Math.max(0, a.phase) / (Math.PI * 2)) % 1) * d;
    default:
      return /LOOP|^CH_IDLE|^CH_CROUCH_IDLE/.test(clip.name) ? age % d : Math.min(d, age);
  }
}

// Keep short entry and release clips local to this rig. No timers are written
// back to the match. A cut resets the previous action, including its exit.
export function actionTrack(): ActionClock {
  let last = '',
    elapsed = 0,
    exit = '',
    remaining = 0,
    flight = 0;
  return (a: MotionState, dt: number | null): string => {
    if (dt === null) {
      elapsed = flight = remaining = 0;
      last = exit = '';
    }
    const step = dt ?? 0;
    if (a.jet && !a.ground) flight += step || 0.001;
    else if (a.ground && a.land <= 0) flight = 0;
    const base = motion(a, flight);
    if (a.h === 0 && base === 'SELIN_GLIDE_LOOP' && a.v > 300) return 'SELIN_DESCENT_LOOP';
    const action = base.startsWith('AIRA_DASH_TRAVEL')
      ? 'dash'
      : base === 'NOEL_CLING_LOOP'
        ? 'cling'
        : base === 'REN_HOVER_LOOP' || base === 'REN_ASCEND_LOOP'
          ? 'lift'
          : '';
    const free = base === 'CH_AIR_RISE' || base === 'CH_AIR_FALL';
    if (!free) remaining = 0;
    else if (last === 'dash' || last === 'lift') {
      exit = last === 'dash' ? 'AIRA_DASH_EXIT' : 'REN_HOVER_TO_FALL';
      remaining = last === 'dash' ? 0.09 : 0.2;
    } else remaining -= step;
    elapsed = action === last ? elapsed + step : 0;
    last = action;
    if (remaining > 0) return exit;
    if (action === 'dash' && elapsed < 0.05) return 'AIRA_DASH_START';
    if (action === 'cling' && elapsed < 0.14) return 'NOEL_CLING_ENTER';
    if (action === 'lift' && elapsed < 0.16) return 'REN_ANTIGRAV_START';
    return base;
  };
}
