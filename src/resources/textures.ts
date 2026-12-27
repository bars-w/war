import { SRGBColorSpace, Texture } from 'three';

// Materials retain stable handles. Only an explicit load populates their pixels.
const textures = new Map<string, Texture>();

export function texture(name: string): Texture {
  const existing = textures.get(name);
  if (existing !== undefined) return existing;
  const map = new Texture();
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  map.userData.shared = true;
  textures.set(name, map);
  return map;
}
