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
const { reactor } = await import('./reactor');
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

describe('reactor visual builder', () => {
  test('builds a cold, animated containment hall within ridge budgets', () => {
    const ridgeScene = new T.Group();
    const ridgeTurn = observatory(ridgeScene, getLevel('ridge'));
    ridgeTurn(1.25, view);
    const ridgeBudget = budget(ridgeScene);

    const scene = new T.Group();
    const level = getLevel('reactor');
    const levelSnapshot = JSON.stringify(level);
    const earlier = new Map<T.Object3D, T.Vector3>();
    const turn = reactor(scene, level);
    expect(JSON.stringify(level)).toBe(levelSnapshot);
    turn(0, view);
    let dataTextures = 0,
      standardMaterials = 0,
      torusCount = 0,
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
      if (mesh.geometry instanceof T.TorusGeometry) torusCount++;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (material instanceof T.MeshStandardMaterial) standardMaterials++;
        const map = (material as T.MeshStandardMaterial).map;
        if (map instanceof T.DataTexture) dataTextures++;
      }
    });
    expect(finite).toBe(true);
    expect(standardMaterials).toBeGreaterThan(0);
    // Three dynamic gyro rings plus six static containment hoops built by ironwork.
    expect(torusCount).toBeGreaterThanOrEqual(9);
    // Sky panorama and hex-grate textures are generated in memory, no DOM.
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
    const gyro = scene.children.find(
      (child) =>
        child instanceof T.Group &&
        child.children.length === 3 &&
        child.children.every((c) => c instanceof T.Mesh),
    );
    const gyroBefore = gyro?.children.map((child) => [child.rotation.x, child.rotation.y] as const);
    turn(2.5, view);
    let moved = 0;
    for (const [child, position] of earlier) if (child.position.distanceTo(position) > 1e-4) moved++;
    // Sky parallax, pad chevrons, plumes, orbiting motes and the gyro rings animate.
    expect(moved).toBeGreaterThanOrEqual(5);
    expect(gyro).toBeDefined();
    if (gyro) {
      expect(gyro.children[0]?.rotation.x).not.toBeCloseTo(gyroBefore?.[0]?.[0] ?? 0, 6);
      expect(gyro.children[0]?.rotation.y).not.toBeCloseTo(gyroBefore?.[0]?.[1] ?? 0, 6);
    }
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
    const reactorLevel = getLevel('reactor');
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

    turn(0.15, false, reactorLevel, view);
    expect(groups().map((group) => group.name)).toEqual(['arena:ridge', 'arena:foundry', 'arena:reactor']);
    const reactorGroup = groups()[2];
    expect(reactorGroup).toBeDefined();
    if (!reactorGroup) return;
    expect(ridgeGroup.visible).toBe(false);
    expect(foundryGroup.visible).toBe(false);
    expect(reactorGroup.visible).toBe(true);
    expect(reactorGroup.children.length).toBeGreaterThan(30);
    expect(fog.color.getHex()).toBe(0x0c1a33);
    const reactorChildren = reactorGroup.children.length;
    const visibleOnly = (id: string): void => {
      for (const group of groups()) expect(group.visible, group.name).toBe(group.name === `arena:${id}`);
    };

    for (let cycle = 0; cycle < 5; cycle++) {
      const steps = [
        [reactorLevel, 0x0c1a33],
        [foundryLevel, 0x27171a],
        [ridge, 0xa699ab],
        [reactorLevel, 0x0c1a33],
      ] as const;
      for (const [index, [target, fogColor]] of steps.entries()) {
        turn(0.2 + cycle + index * 0.01, false, target, view);
        expect(groups()).toHaveLength(3);
        expect(fog.color.getHex()).toBe(fogColor);
        visibleOnly(target.id);
      }
    }
    // Repeated switching reuses the cached groups: no new objects or draw work.
    expect(scene.children).toHaveLength(3);
    expect(groups()[0]).toBe(ridgeGroup);
    expect(groups()[1]).toBe(foundryGroup);
    expect(groups()[2]).toBe(reactorGroup);
    expect(ridgeGroup.children).toHaveLength(ridgeChildren);
    expect(foundryGroup.children).toHaveLength(foundryChildren);
    expect(reactorGroup.children).toHaveLength(reactorChildren);
    expect(ridgeGroup.children.map((child) => child.type).join(',')).toBe(ridgeNames);
  });

  test('releases owned GPU resources on teardown and rebuilds cleanly if the host clears the scene', () => {
    const scene = new T.Scene();
    scene.fog = new T.Fog(0x387198, 1400, 2470);
    const turn = arena(scene);
    const ridge = getLevel('ridge');
    const level = getLevel('foundry');
    const reactorLevel = getLevel('reactor');
    turn(0, false, ridge, view);
    turn(0.1, false, level, view);
    turn(0.2, false, reactorLevel, view);
    const oldFoundry = scene.getObjectByName('arena:foundry');
    const oldReactor = scene.getObjectByName('arena:reactor');
    expect(oldFoundry).toBeDefined();
    expect(oldReactor).toBeDefined();
    if (!oldFoundry || !oldReactor) return;

    const owned = new Set<T.BufferGeometry | T.Material | T.Texture>();
    for (const group of [oldFoundry, oldReactor])
      group.traverse((node) => {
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
    expect(owned.size).toBeGreaterThan(10);
    disposeRoom(scene);
    expect(disposed).toBeGreaterThanOrEqual(owned.size);
    expect(oldFoundry.children.length).toBeGreaterThan(0);
    expect(oldReactor.children.length).toBeGreaterThan(0);
    expect(ridge).toBeDefined();
    scene.clear();
    expect(scene.children).toHaveLength(0);

    // If the closure is ever called again after a host teardown, the removed
    // groups are never revived; fresh ones are built and lit on demand.
    turn(1, false, reactorLevel, view);
    const rebuiltReactor = scene.getObjectByName('arena:reactor');
    expect(rebuiltReactor).toBeDefined();
    expect(rebuiltReactor).not.toBe(oldReactor);
    expect(rebuiltReactor?.visible).toBe(true);
    expect(scene.fog.color.getHex()).toBe(0x0c1a33);
    expect(scene.children.filter((child) => child.name === 'arena:reactor')).toHaveLength(1);
    turn(1.1, false, level, view);
    const rebuiltFoundry = scene.getObjectByName('arena:foundry');
    expect(rebuiltFoundry).toBeDefined();
    expect(rebuiltFoundry).not.toBe(oldFoundry);
    expect(rebuiltFoundry?.visible).toBe(true);
    expect(rebuiltReactor?.visible).toBe(false);
    expect(scene.fog.color.getHex()).toBe(0x27171a);
    expect(scene.children.filter((child) => child.name.startsWith('arena:'))).toHaveLength(2);
  });
});
