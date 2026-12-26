import { weaponItem, weaponKey } from "./studio/cast.js";
import { studioImage } from "./studio/images.js";
export function preview(family, spec) {
  return studioImage(weaponKey(weaponItem(family, spec)));
}
const cache = new Map();
export function drawing(family, spec) {
  const key = preview(family, spec);
  if (!cache.has(key)) {
    const img = new Image();
    img.src = key;
    cache.set(key, img);
  }
  return cache.get(key);
}
