import type {
  AnimationClip,
  Bone,
  BufferGeometry,
  Material,
  Mesh,
  Object3D,
  Skeleton,
  SkinnedMesh,
  Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { ResourceManager } from '../assets/ResourceManager';
import { normalizeGlb } from '../assets/glb';
import { ASSET_MANIFEST as manifest } from '../assets/manifest.generated';
import { shade } from '../features/roster/view/studio';
import { displayBody } from '../features/roster/view/fitting';
import { url } from './images';
import { texture } from './textures';

export type Resource = Texture | GLTF;

export interface ModelInstance {
  scene: Object3D;
  animations: AnimationClip[];
}

function isTextureResource(value: Resource): value is Texture {
  return 'isTexture' in value && value.isTexture === true;
}

function isMesh(object: Object3D): object is Mesh {
  return 'isMesh' in object && object.isMesh === true;
}

function isSkinnedMesh(object: Object3D): object is SkinnedMesh {
  return 'isSkinnedMesh' in object && object.isSkinnedMesh === true;
}

export async function decodeModel(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function load(id: string): Promise<Resource> {
  const [kind, name] = id.split('/');
  if (kind === undefined || name === undefined) throw new Error('Invalid asset id: ' + id);
  if (kind === 'textures') {
    const image = new Image();
    image.src = url(id);
    await image.decode();
    const map = texture(name);
    map.image = image;
    map.needsUpdate = true;
    return map;
  }
  const response = await fetch(url(id));
  if (!response.ok) throw Error(id + ' HTTP ' + response.status);
  const bytes = await decodeModel(new Uint8Array(await response.arrayBuffer()));
  const normalized = normalizeGlb(bytes);
  const glb = await new GLTFLoader().parseAsync(new Uint8Array(normalized).buffer, '');
  shade(glb.scene);
  if (/_Lite$|_Distance$/.test(name)) displayBody(glb.scene);
  glb.scene.traverse((object) => {
    if (!isMesh(object)) return;
    object.geometry.userData.studio = true;
    const transparent = Array.isArray(object.material) ? false : object.material.transparent;
    object.castShadow = !transparent;
  });
  return glb;
}

export const resources = new ResourceManager<Resource>(
  load,
  (_id, value) => {
    if (isTextureResource(value)) {
      value.dispose();
      value.image = null;
      return;
    }
    // Templates own their geometry/materials; live rigs clone the scene before
    // sharing them. Teardown runs only after the render view has been disposed.
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    const skeletons = new Set<Skeleton>();
    value.scene.traverse((object) => {
      if (!isMesh(object)) return;
      geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        materials.add(material);
      }
      if (isSkinnedMesh(object)) skeletons.add(object.skeleton);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const skeleton of skeletons) skeleton.dispose();
  },
  // Live rigs share geometry with templates. Keep the finite model catalog for the session.
  (id) => id.startsWith('models/'),
);

// Used by the offline asset generation tools only.
export function loadStudio(): Promise<void> {
  return resources.loadGroup(
    'studio',
    Object.keys(manifest).filter((id) => id.startsWith('models/') || id.startsWith('textures/')),
  );
}

export function instance(id: string): ModelInstance {
  const asset = resources.cache.get('models/' + id);
  if (asset === undefined || isTextureResource(asset)) throw new Error('Model not loaded: ' + id);
  const { scene, animations } = asset;
  // SkeletonUtils rebinds each mesh. Share the bone texture within one character.
  const body = clone(scene);
  const skeletons = new Map<Bone | undefined, Skeleton>();
  body.traverse((object) => {
    if (!isSkinnedMesh(object)) return;
    const first = object.skeleton.bones[0];
    const shared = skeletons.get(first);
    if (shared !== undefined) object.skeleton = shared;
    else skeletons.set(first, object.skeleton);
  });
  return { scene: body, animations };
}
