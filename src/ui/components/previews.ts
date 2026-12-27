import { weaponItem, weaponKey } from '../../features/roster/cast';
import type { WeaponVisualSpec } from '../../features/roster/cast';
import { studioImage } from '../../resources/images';

/** Studio preview URL for a weapon family and its resolved gun visual spec. */
export function preview(family: number, spec: WeaponVisualSpec): string {
  const item = weaponItem(family, spec);
  if (!item) throw new Error('Unknown weapon item: ' + family);
  return studioImage(weaponKey(item));
}

const cache = new Map<string, HTMLImageElement>();

/** Cached image element for sprite/HUD consumers; the node is created once per URL. */
export function drawing(family: number, spec: WeaponVisualSpec): HTMLImageElement {
  const key = preview(family, spec);
  let img = cache.get(key);
  if (!img) {
    img = new Image();
    img.src = key;
    cache.set(key, img);
  }
  return img;
}
