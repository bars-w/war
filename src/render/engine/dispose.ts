import type { BufferGeometry, Material, Object3D, Texture } from 'three';

interface Disposable {
  dispose(): void;
}

interface RenderNode extends Object3D, Disposable {
  readonly geometry?: BufferGeometry;
  readonly material?: Material | Material[];
  readonly isInstancedMesh?: boolean;
  readonly isSprite?: boolean;
}

function hasFlag(userData: Record<string, unknown>, flag: string): boolean {
  return Boolean(userData[flag]);
}

function isOwnedTexture(value: unknown): value is Texture {
  if (typeof value !== 'object' || value === null) return false;
  if (!('isTexture' in value) || value.isTexture !== true) return false;
  if (!('userData' in value) || typeof value.userData !== 'object' || value.userData === null) return false;
  return !('shared' in value.userData && value.userData.shared);
}

// Only a single arena is resident. Shared atlases are owned by the resource manager.
export function disposeRoom(root: Object3D): void {
  root.removeFromParent();
  const owned = new Set<Disposable>();
  root.traverse((obj) => {
    const node = obj as RenderNode;
    // Instance matrices and colors are owned by the mesh, not its geometry.
    if (node.isInstancedMesh) owned.add(node);
    if (
      node.geometry &&
      !node.isSprite &&
      !hasFlag(node.geometry.userData, 'studio') &&
      !hasFlag(node.geometry.userData, 'shared')
    )
      owned.add(node.geometry);
    for (const material of [node.material].flat()) {
      if (!material || hasFlag(material.userData, 'shared')) continue;
      owned.add(material);
      for (const value of Object.values(material) as unknown[]) {
        if (isOwnedTexture(value)) owned.add(value);
      }
    }
  });
  for (const resource of owned) resource.dispose();
}
