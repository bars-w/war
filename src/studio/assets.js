import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { shade } from "./studio.mjs";
import { displayBody } from "./fitting.mjs";

const templates = new Map();

// Embedded compressed GLBs work from file:// without fetching modules or textures.
export async function loadStudio() {
  const data = document.getElementById("studio-data");
  const entries = Object.entries(JSON.parse(data.textContent));
  data.remove();
  const progress = document.querySelector("#preparing progress");
  if (progress) progress.max = entries.length;
  async function worker() {
    const loader = new GLTFLoader();
    while (entries.length) {
      const [id, base64] = entries.pop();
      const bytes = Uint8Array.fromBase64
        ? Uint8Array.fromBase64(base64)
        : Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const stream = new Blob([bytes])
        .stream()
        .pipeThrough(new DecompressionStream("gzip"));
      const glb = await loader.parseAsync(
        await new Response(stream).arrayBuffer(),
        "",
      );
      shade(glb.scene);
      if (/_Lite$|_Distance$/.test(id)) displayBody(glb.scene);
      glb.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.userData.studio = true;
        o.castShadow = !o.material.transparent;
      });
      templates.set(id, glb);
      if (progress) progress.value = templates.size;
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}

export function instance(id) {
  const { scene, animations } = templates.get(id);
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
