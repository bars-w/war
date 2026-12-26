import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { shade } from "../render/characters/studio.mjs";
import { displayBody } from "../render/characters/fitting.mjs";

import { ResourceManager } from "../core/resources.js";
import { texture } from "./textures.js";
import { url } from "./images.js";
import manifest from "../../.generated/manifest.json" with { type: "json" };

export async function decodeModel(bytes) {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function load(id) {
  const [kind, name] = id.split("/");
  if (kind === "textures") {
    const image = new Image();
    image.src = url(id);
    await image.decode();
    const map = texture(name);
    map.image = image;
    map.needsUpdate = true;
    return map;
  }
  const response = await fetch(url(id));
  if (!response.ok) throw Error(id + " HTTP " + response.status);
  const bytes = await decodeModel(new Uint8Array(await response.arrayBuffer()));
  const glb = await new GLTFLoader().parseAsync(bytes.buffer, "");
  shade(glb.scene);
  if (/_Lite$|_Distance$/.test(name)) displayBody(glb.scene);
  glb.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.userData.studio = true;
    o.castShadow = !o.material.transparent;
  });
  return glb;
}
export const resources = new ResourceManager(
  load,
  (id, value) => {
    if (value.isTexture) {
      value.dispose();
      value.image = null;
    }
  },
  // Live rigs share geometry with templates. Keep the finite model catalog for the session.
  (id) => id.startsWith("models/"),
);
// Used by the offline asset generation tools only.
export function loadStudio() {
  return resources.loadGroup(
    "studio",
    Object.keys(manifest).filter(
      (id) => id.startsWith("models/") || id.startsWith("textures/"),
    ),
  );
}
export function instance(id) {
  const { scene, animations } = resources.cache.get("models/" + id);
  // SkeletonUtils rebinds each mesh. Share the bone texture within one character.
  const body = clone(scene);
  const skeletons = new Map();
  body.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const first = o.skeleton.bones[0];
    if (skeletons.has(first)) o.skeleton = skeletons.get(first);
    else skeletons.set(first, o.skeleton);
  });
  return { scene: body, animations };
}
