export interface CatalogItemBase {
  readonly ID: number;
  readonly NAME_RU: string;
  readonly NAME_EN: string;
}

export interface CatalogItem extends CatalogItemBase {
  readonly DESC_RU: string;
  readonly DESC_EN: string;
}

/** Numeric columns are converted once by scripts/build-catalog.mjs. */
export interface WeaponRow {
  readonly TypeId: number;
  readonly subclass: string;
  readonly Level: number;
  readonly Rarity: number;
  readonly Technology: string;
  readonly Damage: number;
  readonly FireRate: number;
  readonly ReloadTime: number;
  readonly Density: number;
  readonly BulletSpeed: number;
  readonly ClipSize: number;
  readonly Weight: number;
  readonly Range: number;
  readonly BulletDescription: string;
  readonly Action: string;
  readonly ScriptParams: string;
}

export type EquipmentKind = 0 | 1 | 2 | 3 | 4;
export interface CatalogEntry {
  readonly id: string;
  readonly title: string;
  readonly skin: string;
  readonly colors: readonly number[];
  readonly i: number;
  readonly type: EquipmentKind;
}
