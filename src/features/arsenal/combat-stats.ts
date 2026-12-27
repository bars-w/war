import { model } from './arsenal';
import { damageScale } from '../../data/data';
import type { WeaponKit } from './arsenal';

export interface WeaponDamageStats extends WeaponKit {
  readonly healing?: number;
  readonly weaponFactor?: number;
  readonly main?: number;
  readonly mainFactor?: number;
}

function heroDamageScale(h: number): number {
  const scale = damageScale[h];
  if (scale === undefined) throw new Error('Unknown hero id: ' + h);
  return scale;
}

/** Career weapon damage preview shared with the simulation. */
export function weaponDamage(h: number, w: number, stats?: WeaponDamageStats | null): number {
  return (
    model(stats, w).Damage *
    (w === 5 ? (stats?.healing ?? 1) : heroDamageScale(h)) *
    (stats?.weaponFactor ?? 1) *
    (w === stats?.main ? (stats.mainFactor ?? 1) : 1)
  );
}

export interface ReloadStats {
  readonly reloadFactor?: number;
  readonly mainReload?: number;
}

export interface ReloadActor {
  readonly main: number;
  readonly gun: number;
  readonly bonus?: ReloadStats | null;
}

/** Reload duration multiplier, shared by simulation and HUD. */
export function reloadScale(a: ReloadActor, w = a.gun): number {
  return (a.bonus?.reloadFactor ?? 1) * (w === a.main ? (a.bonus?.mainReload ?? 1) : 1);
}
