import { loadout } from '../data/data';
import type { Loadout, LoadoutOptions } from '../data/data';
import { validWeaponRole } from '../features/arsenal/access';
import { model, rack } from '../features/arsenal/arsenal';
import type { MatchState } from '../features/battle/match/model';
import { catalog } from '../features/catalog/catalog.data';
import { slots, weaponItem, weaponKey } from '../features/roster/cast';
import { careerRole, classKit } from '../features/roster/classes';

export interface HangarOptions extends LoadoutOptions {
  readonly previewSlot?: number;
}

function slotName(index: number): string {
  const name = slots[index];
  if (name === undefined) throw new Error('Unknown hero slot: ' + index);
  return name;
}

function catalogId(index: number): string {
  const item = catalog[index];
  if (item === undefined) throw new Error('Unknown catalog item: ' + index);
  return item.id;
}

function appearance(kit: Loadout, weapons: readonly number[]): string[] {
  return [
    catalogId(17 + kit.wristId),
    ...weapons.map((family) => {
      const item = weaponItem(family, model(kit, family));
      if (item === undefined) throw new Error('Unknown weapon item: ' + family);
      return weaponKey(item);
    }),
  ].map((key) => 'models/' + key);
}

export function hangarAssets(hero: number, options: HangarOptions, rail = false): string[] {
  const kit = loadout(options);
  const slot = options.previewSlot ?? 1;
  const weapon = rack(kit)[slot - 1];
  if (weapon === undefined) throw new Error('Unknown preview weapon slot: ' + slot);
  return [
    'textures/hangar',
    'textures/trim',
    ...(hero === 1 && rail ? ['textures/armor'] : []),
    'models/' + slotName(hero) + '_Lite',
    ...appearance(kit, [weapon]),
  ];
}

export function mapAssets(_level: MatchState['level']): string[] {
  return [
    'textures/summit',
    'textures/rooms',
    'textures/station',
    'textures/panels',
    'textures/trim',
    'textures/armor',
    'textures/hangar',
  ];
}

export function matchAssets({ level, P }: Pick<MatchState, 'level' | 'P'>): string[] {
  const ids = new Set(mapAssets(level));
  for (const a of P) {
    if (a.robot) continue;
    ids.add('models/' + slotName(a.h) + '_Distance');
    for (const kit of [
      a,
      ...(a.bonus?.presets ?? []).map((entry) =>
        validWeaponRole(a.weaponRole)
          ? classKit(entry.kit, careerRole(a.h, entry.bonus.role))
          : loadout(entry.kit),
      ),
    ]) {
      for (const id of appearance(kit, rack(kit))) ids.add(id);
      ids.add('models/' + catalogId(22 + kit.deviceId));
    }
  }
  return [...ids];
}
