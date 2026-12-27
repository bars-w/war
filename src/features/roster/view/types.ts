import type * as T from 'three';
import type { FloorLine } from '../../../data/data';
import type { CatalogEntry } from '../../catalog/catalog.types';
import type { CombatBonus } from '../../battle/match/model';
import type { LoadoutOptions } from '../../../data/data';
import type { BladeMotion, ReloadPose } from '../motion';

/** Studio rig joints addressed by the clip sampler and IK solvers. */
export interface RigNodes {
  [name: string]: T.Object3D;
  Hips: T.Object3D;
  Spine: T.Object3D;
  Chest: T.Object3D;
  Head: T.Object3D;
  HairHigh: T.Object3D;
  HairMid: T.Object3D;
  HairLow: T.Object3D;
  HairTip: T.Object3D;
  HairRoot: T.Object3D;
  WristModule: T.Object3D;
  UpperArmL: T.Object3D;
  UpperArmR: T.Object3D;
  ForearmL: T.Object3D;
  ForearmR: T.Object3D;
  HandL: T.Object3D;
  HandR: T.Object3D;
  GripL: T.Object3D;
  GripR: T.Object3D;
  ThumbL: T.Object3D;
  ThumbR: T.Object3D;
  ThighL: T.Object3D;
  ThighR: T.Object3D;
  ShinL: T.Object3D;
  ShinR: T.Object3D;
  FootL: T.Object3D;
  FootR: T.Object3D;
  ToeL: T.Object3D;
  ToeR: T.Object3D;
  HemL: T.Object3D;
  HemR: T.Object3D;
  HemEndL: T.Object3D;
  HemEndR: T.Object3D;
  HemLowerL: T.Object3D;
  HemLowerR: T.Object3D;
  TailL: T.Object3D;
  TailR: T.Object3D;
  TailMidL: T.Object3D;
  TailMidR: T.Object3D;
  RibbonL: T.Object3D;
  RibbonR: T.Object3D;
  WingL: T.Object3D;
  WingR: T.Object3D;
  Blade0L: T.Object3D;
  Blade1L: T.Object3D;
  Blade2L: T.Object3D;
  Blade3L: T.Object3D;
  Blade0R: T.Object3D;
  Blade1R: T.Object3D;
  Blade2R: T.Object3D;
  Blade3R: T.Object3D;
  IndexL: T.Object3D;
  IndexL2: T.Object3D;
  IndexL3: T.Object3D;
  IndexR: T.Object3D;
  IndexR2: T.Object3D;
  IndexR3: T.Object3D;
  MiddleL: T.Object3D;
  MiddleL2: T.Object3D;
  MiddleL3: T.Object3D;
  MiddleR: T.Object3D;
  MiddleR2: T.Object3D;
  MiddleR3: T.Object3D;
  RingL: T.Object3D;
  RingL2: T.Object3D;
  RingL3: T.Object3D;
  RingR: T.Object3D;
  RingR2: T.Object3D;
  RingR3: T.Object3D;
  LittleL: T.Object3D;
  LittleL2: T.Object3D;
  LittleL3: T.Object3D;
  LittleR: T.Object3D;
  LittleR2: T.Object3D;
  LittleR3: T.Object3D;
}

/** The part of a loaded model the clip sampler needs. */
export interface SampledAsset {
  scene: T.Object3D;
  animations: readonly T.AnimationClip[];
}

export interface ClipSampler {
  nodes: RigNodes;
  sample: (name: string, time: number) => void;
  overlay: (name: string, time: number) => void;
}

export function isMesh(object: T.Object3D): object is T.Mesh {
  return 'isMesh' in object && object.isMesh === true;
}

export function isBone(object: T.Object3D): object is T.Bone {
  return 'isBone' in object && object.isBone === true;
}

/** State fields read by the authored in-place animation selector. */
export interface MotionState {
  dead: number;
  stun?: number;
  snare?: number;
  root?: number;
  h: number;
  wall?: boolean;
  kickOff?: number;
  flip?: number;
  dash?: number;
  dv?: number;
  du?: number;
  face: number;
  ground: boolean;
  jet?: boolean;
  u: number;
  v: number;
  airTime: number;
  land: number;
  impact?: number;
  crouch: number;
  phase: number;
}

export interface ClipState {
  flip: number;
  airTime: number;
  dead: number;
  land: number;
  phase: number;
}

export type ActionClock = (a: MotionState, dt: number | null) => string;

/** Combat and hangar fields consumed by the studio rigs and their fittings. */
export interface StudioActor extends MotionState {
  flip: number;
  i: number;
  x: number;
  y: number;
  z?: number;
  ang: number;
  gun: number;
  main?: number;
  run?: number;
  recoil: number;
  hit: number;
  flash: number;
  reload: number;
  reloadFactor?: number;
  rocket?: number;
  slash: number;
  switchTime: number;
  pitchVelocity?: number;
  relaxed?: number;
  aimDemo?: number;
  rotation?: number;
  showcase?: string;
  showTime?: number;
  demoRail?: boolean;
  bonus?: Pick<CombatBonus, 'style' | 'interval' | 'reloadFactor'>;
  gear?: Readonly<Record<string, number>> | null;
  models?: readonly number[] | null;
  wristId?: number;
  robot?: string;
  sphere?: number;
  inv?: number;
  shieldFlash?: number;
  shieldBroken?: boolean;
  shieldAngle?: number;
  level?: { readonly floors: readonly FloorLine[] } | null;
}

export interface DroidActor extends StudioActor {
  run: number;
}

/** Actor snapshot produced by the hangar inspection turntable. */
export interface InspectionPose extends StudioActor {
  full: boolean;
  shadowLift?: number;
  armor?: number;
}

export interface LinkageState {
  ground: boolean;
  phase: number;
  u: number;
  face: number;
  crouch: number;
  run: number;
}

export interface FitPose {
  aim: number;
  pitch: number;
  yaw: number;
  roll?: number;
  recoil: number;
  load: ReloadPose;
  slash: BladeMotion;
  bore: number;
}

export interface TrailWeapon {
  scene: T.Object3D;
  tip: T.Object3D | null | undefined;
  item: Pick<CatalogEntry, 'colors'>;
}

export interface DefenseState {
  sphere?: number;
  ang: number;
  inv?: number;
  shieldFlash?: number;
  shieldBroken?: boolean;
  shieldAngle?: number;
  level?: { readonly floors: readonly FloorLine[] } | null;
  x: number;
  y: number;
  ground: boolean;
  face: number;
}

export interface StudioOptions extends LoadoutOptions {
  center?: boolean;
  shopping?: boolean;
  previewSlot?: number;
  bonus?: CombatBonus;
  reloadFactor?: number;
}
