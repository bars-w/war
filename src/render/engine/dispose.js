// Only a single arena is resident. Shared atlases are owned by the resource manager.
export function disposeRoom(root) {
  root.removeFromParent();
  const owned = new Set();
  root.traverse((obj) => {
    // Instance matrices and colors are owned by the mesh, not its geometry.
    if (obj.isInstancedMesh) owned.add(obj);
    if (
      obj.geometry &&
      !obj.isSprite &&
      !obj.geometry.userData.studio &&
      !obj.geometry.userData.shared
    )
      owned.add(obj.geometry);
    for (const material of [obj.material].flat()) {
      if (!material || material.userData.shared) continue;
      owned.add(material);
      for (const value of Object.values(material)) {
        if (value?.isTexture && !value.userData.shared) owned.add(value);
      }
    }
  });
  for (const resource of owned) resource.dispose();
}
