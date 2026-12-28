import type { WeaponRow } from '../catalog/catalog.types';

/** A catalogue weapon plus runtime fields added by curated variants. */
export interface ArsenalWeapon extends WeaponRow {
  readonly visualIndex?: number;
  readonly fixedVariant?: boolean;
}
