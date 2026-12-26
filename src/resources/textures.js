import { Texture, SRGBColorSpace } from "three";
// Materials retain stable handles. Only an explicit load populates their pixels.
const textures = new Map();
export function texture(name) {
  if (!textures.has(name)) {
    const map = new Texture();
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = name === "frontiers" ? 1 : 4;
    map.userData.shared = true;
    textures.set(name, map);
  }
  return textures.get(name);
}
