import { afterAll, describe, expect, test, vi } from 'vitest';
import * as T from 'three';
import { getLevel } from '../config';
import type { View } from '../../battle/match/model';

// finish.ts builds its shared haze sprite once at import time; give it a tiny
// 2D canvas stand-in so the arena builders can be exercised without a browser
// or WebGL context.
const gradient = { addColorStop() {} };
const canvas: { width: number; height: number; getContext: () => unknown } = {
  width: 0,
  height: 0,
  getContext: () => context,
};
const context: Record<string, unknown> = new Proxy(
  {},
  {
    get: (_target, prop) => {
      if (prop === 'canvas') return canvas;
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => gradient;
      if (prop === 'measureText') return () => ({ width: 0 });
      if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (
        typeof prop === 'string' &&
        /^(fillStyle|strokeStyle|font|globalAlpha|textAlign|lineWidth|textBaseline)$/.test(prop)
      )
        return '';
      return () => {};
    },
    set: () => true,
  },
);
vi.stubGlobal('document', { createElement: () => canvas });

const { arena, observatory } = await import('./arena');
const { foundry } = await import('./foundry');
const { disposeRoom } = await import('../../../render/engine/dispose');

afterAll(() => vi.unstubAllGlobals());

interface Budget {
  children: number;
  meshes: number;
  instanced: number;
  instances: number;
  triangles: number;
  sprites: number;
  shaders: number;
}

function budget(root: T.Object3D): Budget {
  const result: Budget = {
    children: 0,
    meshes: 0,
    instanced: 0,
    instances: 0,
    triangles: 0,
    sprites: 0,
    shaders: 0,
  };
  result.children = root.children.length;
  root.traverse((node) => {
    const mesh = node as T.Mesh;
    if (mesh.isMesh) {
      result.meshes++;
      const geometry = mesh.geometry;
      const indices = geometry.index
        ? geometry.index.count
        : geometry.attributes.position
          ? geometry.attributes.position.count
          : 0;
      const instanced = (mesh as T.InstancedMesh).isInstancedMesh ? (mesh as T.InstancedMesh).count : 1;
      if ((mesh as T.InstancedMesh).isInstancedMesh) {
        result.instanced++;
        result.instances += instanced;
      }
      result.triangles += Math.round((indices / 3) * instanced);
    }
    if ((node as T.Sprite).isSprite) result.sprites++;
    const material = mesh.material as T.Material | undefined;
    if (material && (material as T.ShaderMaterial).isShaderMaterial) result.shaders++;
  });
  return result;
}

const view: View = { X: 0, Y: 482, zoom: 2.05 };

describe('foundry visual builder', () => {
  test('builds a warm, layered and animated scene within ridge budgets', () => {
    const ridgeScene = new T.Group();
    const ridgeLevel = getLevel('ridge');
    const ridgeSnapshot = JSON.stringify(ridgeLevel);
    const ridgeTurn = observatory(ridgeScene, ridgeLevel);
    ridgeTurn(1.25, view);
    const ridgeBudget = budget(ridgeScene);
    expect(JSON.stringify(ridgeLevel)).toBe(ridgeSnapshot);
    expect(ridgeBudget.meshes).toBeGreaterThan(50);

    const scene = new T.Group();
    const level = getLevel('foundry');
    const levelSnapshot = JSON.stringify(level);
    const earlier = new Map<T.Object3D, T.Vector3>();
    const turn = foundry(scene, level);
    expect(JSON.stringify(level)).toBe(levelSnapshot);
    turn(0, view);
    let dataTextures = 0,
      standardMaterials = 0,
      finite = true;
    scene.traverse((node) => {
      for (const value of [
        ...node.position.toArray(),
        ...node.scale.toArray(),
        ...node.rotation.toArray().slice(0, 3).map(Number),
      ])
        if (!Number.isFinite(value)) finite = false;
      const mesh = node as T.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (material instanceof T.MeshStandardMaterial) standardMaterials++;
        const map = (material as T.MeshStandardMaterial).map;
        if (map instanceof T.DataTexture) dataTextures++;
      }
    });
    expect(finite).toBe(true);
    expect(standardMaterials).toBeGreaterThan(0);
    // Sky panorama and tread-plate textures are generated in memory, no DOM.
    expect(dataTextures).toBeGreaterThanOrEqual(2);
    const built = budget(scene);
    expect(built.children).toBeGreaterThan(30);
    expect(built.instanced).toBeGreaterThan(5);
    expect(built.sprites).toBeGreaterThan(20);
    expect(built.shaders).toBeGreaterThanOrEqual(4);
    expect(built.meshes).toBeLessThanOrEqual(ridgeBudget.meshes);
    expect(built.triangles).toBeLessThan(ridgeBudget.triangles);
    expect(built.sprites).toBeLessThanOrEqual(ridgeBudget.sprites);
    expect(built.instances).toBeLessThan(ridgeBudget.instances);

    for (const child of scene.children) earlier.set(child, child.position.clone());
    turn(2.5, view);
    let moved = 0;
    for (const [child, position] of earlier) if (child.position.distanceTo(position) > 1e-4) moved++;
    // Sky parallax, crane trolley, pad chevrons and furnace flares animate.
    expect(moved).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(level)).toBe(levelSnapshot);
  });
});

describe('arena level switching', () => {
  test('reuses one hidden group per arena, switches fog and never stacks duplicates', () => {
    const scene = new T.Scene();
    const fog = new T.Fog(0x387198, 1400, 2470);
    scene.fog = fog;
    const ridge = getLevel('ridge');
    const foundryLevel = getLevel('foundry');
    const turn = arena(scene);

    turn(0, false, ridge, view);
    const groups = () => scene.children.filter((child) => child.name.startsWith('arena:'));
    expect(groups().map((group) => group.name)).toEqual(['arena:ridge']);
    const ridgeGroup = groups()[0];
    expect(ridgeGroup).toBeDefined();
    if (!ridgeGroup) return;
    expect(ridgeGroup.visible).toBe(true);
    expect(fog.color.getHex()).toBe(0xa699ab);
    // Ridge is still the exact observatory scene, only wrapped in its group.
    const standalone = new T.Group();
    observatory(standalone, ridge)(0, view);
    expect(ridgeGroup.children).toHaveLength(standalone.children.length);
    const ridgeChildren = ridgeGroup.children.length;
    const ridgeNames = ridgeGroup.children.map((child) => child.type).join(',');

    turn(0.1, false, foundryLevel, view);
    expect(groups().map((group) => group.name)).toEqual(['arena:ridge', 'arena:foundry']);
    const foundryGroup = groups()[1];
    expect(foundryGroup).toBeDefined();
    if (!foundryGroup) return;
    expect(ridgeGroup.visible).toBe(false);
    expect(foundryGroup.visible).toBe(true);
    expect(foundryGroup.children.length).toBeGreaterThan(30);
    expect(fog.color.getHex()).toBe(0x27171a);
    const foundryChildren = foundryGroup.children.length;

    for (let cycle = 0; cycle < 5; cycle++) {
      turn(0.2 + cycle, false, ridge, view);
      expect(fog.color.getHex()).toBe(0xa699ab);
      expect(groups()).toHaveLength(2);
      expect(ridgeGroup.visible).toBe(true);
      expect(foundryGroup.visible).toBe(false);
      turn(0.3 + cycle, false, foundryLevel, view);
      expect(fog.color.getHex()).toBe(0x27171a);
      expect(groups()).toHaveLength(2);
      expect(ridgeGroup.visible).toBe(false);
      expect(foundryGroup.visible).toBe(true);
    }
    // Repeated switching reuses the cached groups: no new objects or draw work.
    expect(scene.children).toHaveLength(2);
    expect(groups()[0]).toBe(ridgeGroup);
    expect(groups()[1]).toBe(foundryGroup);
    expect(ridgeGroup.children).toHaveLength(ridgeChildren);
    expect(foundryGroup.children).toHaveLength(foundryChildren);
    expect(ridgeGroup.children.map((child) => child.type).join(',')).toBe(ridgeNames);
  });

  test('releases owned GPU resources on teardown and rebuilds cleanly if the host clears the scene', () => {
    const scene = new T.Scene();
    scene.fog = new T.Fog(0x387198, 1400, 2470);
    const turn = arena(scene);
    const ridge = getLevel('ridge');
    const level = getLevel('foundry');
    turn(0, false, ridge, view);
    turn(0.1, false, level, view);
    const oldFoundry = scene.getObjectByName('arena:foundry');
    expect(oldFoundry).toBeDefined();
    if (!oldFoundry) return;

    const owned = new Set<T.BufferGeometry | T.Material | T.Texture>();
    oldFoundry.traverse((node) => {
      const mesh = node as T.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry && !mesh.geometry.userData.studio && !mesh.geometry.userData.shared)
        owned.add(mesh.geometry);
      for (const material of [mesh.material].flat()) {
        if (!material || material.userData.shared) continue;
        owned.add(material);
        for (const value of Object.values(material) as unknown[])
          if (value instanceof T.Texture && !value.userData.shared) owned.add(value);
      }
    });
    let disposed = 0;
    for (const resource of owned) resource.addEventListener('dispose', () => disposed++);
    expect(owned.size).toBeGreaterThan(5);
    disposeRoom(scene);
    expect(disposed).toBeGreaterThan(0);
    expect(oldFoundry.children.length).toBeGreaterThan(0);
    expect(ridge).toBeDefined();
    scene.clear();
    expect(scene.children).toHaveLength(0);

    // If the closure is ever called again after a host teardown, the removed
    // group is never revived; a fresh one is built and lit.
    turn(1, false, level, view);
    const rebuilt = scene.getObjectByName('arena:foundry');
    expect(rebuilt).toBeDefined();
    expect(rebuilt).not.toBe(oldFoundry);
    expect(rebuilt?.visible).toBe(true);
    expect(scene.fog.color.getHex()).toBe(0x27171a);
    expect(scene.children.filter((child) => child.name === 'arena:foundry')).toHaveLength(1);
  });
});
