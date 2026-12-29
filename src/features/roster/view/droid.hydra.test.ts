import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Box3,
  Group,
  Mesh,
  Sprite,
  Vector3,
  type BufferAttribute,
  type BufferGeometry,
  type Object3D,
} from 'three';
import type { DroidActor } from './types';
import type { RobotKind } from '../../battle/match/model';
import type { droid as buildDroid } from './droid';

const LEGACY: readonly RobotKind[] = ['scout', 'rifle', 'rocket', 'heavy', 'jammer', 'boss'];
const OTHER_BOSSES: readonly RobotKind[] = ['warden', 'boss'];

// `finish.ts` builds its shared glow texture from a 2D canvas when it loads.
// A tiny stub lets Node exercise the real procedural rig without WebGL.
let droid: typeof buildDroid;
beforeAll(async () => {
  const createCanvas = (): Record<string, unknown> => {
    const element: Record<string, unknown> = { width: 0, height: 0 };
    element.getContext = () => ({
      canvas: element,
      createRadialGradient: () => ({ addColorStop(): void {} }),
      fillRect(): void {},
      set fillStyle(_value: string) {},
    });
    return element;
  };
  vi.stubGlobal('document', { createElement: () => createCanvas() });
  ({ droid } = await import('./droid'));
});
afterAll(() => {
  vi.unstubAllGlobals();
});

function isSprite(object: unknown): object is Sprite {
  return object instanceof Sprite;
}

function actor(extra: Partial<DroidActor> = {}): DroidActor {
  return {
    i: 7,
    x: 1200,
    y: 989,
    ang: Math.PI,
    gun: 3,
    recoil: 0,
    hit: 0,
    flash: 0,
    reload: 0,
    slash: 0,
    switchTime: 0,
    run: 0,
    phase: 0,
    u: 0,
    v: 0,
    face: 1,
    crouch: 0,
    dead: 0,
    ground: true,
    flip: 0,
    land: 0,
    impact: 1,
    sphere: 0,
    inv: 0,
    shieldFlash: 0,
    shieldBroken: false,
    shieldAngle: 0,
    ...extra,
  } as DroidActor;
}

interface RigStats {
  readonly meshes: number;
  readonly triangles: number;
  readonly sprites: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly violetVertices: number;
  readonly tealVertices: number;
  readonly brassVertices: number;
}

function build(kind: RobotKind): { scene: Group; rig: ReturnType<typeof buildDroid>; stats: RigStats } {
  const scene = new Group();
  const rig = droid(scene, kind);
  scene.updateMatrixWorld(true);
  const box = new Box3();
  let meshes = 0,
    triangles = 0,
    sprites = 0,
    violetVertices = 0,
    tealVertices = 0,
    brassVertices = 0;
  scene.traverse((object: Object3D) => {
    if (isSprite(object)) {
      sprites++;
      return;
    }
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    // The defensive barrier sphere and ground shadow are not part of the chassis silhouette.
    if (geometry.type === 'SphereGeometry' || geometry.type === 'PlaneGeometry') return;
    meshes++;
    geometry.computeBoundingBox();
    if (geometry.boundingBox) box.union(geometry.boundingBox.clone().applyMatrix4(object.matrixWorld));
    const position = geometry.getAttribute('position') as BufferAttribute | undefined;
    if (position) triangles += Math.round((geometry.index ? geometry.index.count : position.count) / 3);
    const color = geometry.getAttribute('color') as BufferAttribute | undefined;
    if (!color) return;
    for (let i = 0; i < color.count; i++) {
      const r = color.getX(i),
        g = color.getY(i),
        b = color.getZ(i);
      // Emissive palette strings are stored unshaded, woven colours carry ±16% shading.
      if (g > 0.35 && b > 0.32 && g > r * 1.7 && b > r * 1.6) tealVertices++;
      if (b > 0.35 && r > 0.3 && b > g * 1.45 && r > g * 1.2) violetVertices++;
      if (r > b * 1.6 && g > b * 1.3 && r > 0.35) brassVertices++;
    }
  });
  const size = box.getSize(new Vector3());
  return {
    scene,
    rig,
    stats: {
      meshes,
      triangles,
      sprites,
      width: size.x,
      height: size.y,
      depth: size.z,
      violetVertices,
      tealVertices,
      brassVertices,
    },
  };
}

function sprites(scene: Group): Sprite[] {
  const list: Sprite[] = [];
  scene.traverse((object: Object3D) => {
    if (isSprite(object)) list.push(object);
  });
  return list;
}

function rotations(scene: Group): number[] {
  const values: number[] = [];
  scene.traverse((object) => {
    if (object instanceof Group) values.push(object.rotation.x, object.rotation.y, object.rotation.z);
  });
  return values;
}

describe('Hydra droid procedural visual (no WebGL)', () => {
  it('builds a distinct three-headed serpent silhouette and palette without touching other droids', () => {
    const hydra = build('hydra');
    const stats = hydra.stats;
    const warden = build('warden');
    const boss = build('boss');
    expect(stats.meshes).toBeGreaterThan(0);
    expect(stats.sprites).toBe(10);
    expect(stats.triangles).toBeGreaterThan(0);
    expect(stats.triangles).toBeLessThan(12000);
    // Amethyst/magenta armour and gold trim exist only on the Hydra; the other bosses stay teal/red.
    expect(stats.violetVertices).toBeGreaterThan(500);
    expect(stats.tealVertices).toBe(0);
    expect(stats.brassVertices).toBeGreaterThan(50);
    // Tallest of the three bosses (three fanned necks over a coil) and shallower
    // than both biped chassis (34 vs 38/50 depth).
    expect(stats.height).toBeGreaterThan(warden.stats.height);
    expect(stats.height).toBeGreaterThan(boss.stats.height);
    expect(stats.depth).toBeLessThan(warden.stats.depth);
    expect(stats.depth).toBeLessThan(boss.stats.depth);
    expect(stats.triangles).toBeGreaterThan(warden.stats.triangles);
    for (const other of OTHER_BOSSES) {
      const rig = build(other);
      expect(rig.stats.violetVertices).toBe(0);
      if (other === 'warden') expect(rig.stats.tealVertices).toBeGreaterThan(0);
      else expect(rig.stats.tealVertices).toBe(0);
      expect(stats.triangles).not.toBe(rig.stats.triangles);
      expect(stats.depth).not.toBe(rig.stats.depth);
    }

    const signatures = new Set<string>();
    for (const kind of LEGACY) {
      const legacy = build(kind);
      expect(legacy.stats.meshes).toBeGreaterThan(0);
      expect(legacy.stats.triangles).toBeGreaterThan(0);
      // Even the violet Jammer is far smaller in violet surface area than the Hydra.
      expect(legacy.stats.violetVertices).toBeLessThan(stats.violetVertices / 4);
      expect(Number.isFinite(legacy.stats.width + legacy.stats.height + legacy.stats.depth)).toBe(true);
      signatures.add(`${legacy.stats.triangles}:${legacy.stats.depth.toFixed(2)}`);
    }
    expect(signatures.has(`${stats.triangles}:${stats.depth.toFixed(2)}`)).toBe(false);
  });

  it('poses the three articulated necks procedurally, lights the eyes and hides dead droids', () => {
    const { scene, rig } = build('hydra');
    rig.pose(actor({ flash: 0 }), 1.5);
    expect(rig.root.visible).toBe(true);
    expect(rig.root.position.x).toBe(1200);
    expect(rig.root.position.y).toBe(-989);
    let finite = true;
    rig.root.traverse((object) => {
      for (const value of [...object.position.toArray(), ...object.scale.toArray()])
        if (!Number.isFinite(value)) finite = false;
      if (
        !Number.isFinite(object.rotation.x + object.rotation.y + object.rotation.z) ||
        !Number.isFinite(object.visible ? 1 : 0)
      )
        finite = false;
    });
    expect(finite).toBe(true);
    const firstRotations = rotations(scene);
    const firstEyes = sprites(scene).map((sprite) => sprite.material.opacity);
    expect(firstEyes).toHaveLength(10);

    rig.pose(actor({ flash: 0 }), 2.7);
    const nextRotations = rotations(scene);
    expect(nextRotations.some((value, index) => Math.abs(value - (firstRotations[index] ?? 0)) > 1e-3)).toBe(
      true,
    );
    const nextEyes = sprites(scene).map((sprite) => sprite.material.opacity);
    expect(nextEyes.some((value, index) => Math.abs(value - (firstEyes[index] ?? 0)) > 1e-3)).toBe(true);

    // Muzzle flash scales the eye sprites up and the flash sprites become visible.
    rig.pose(actor({ flash: 0.04, recoil: 4 }), 2.7);
    const firing = sprites(scene).map((sprite) => sprite.material.opacity);
    expect(firing.some((value, index) => value > (nextEyes[index] ?? 0) + 0.05)).toBe(true);
    expect(sprites(scene).some((sprite) => sprite.visible)).toBe(true);
    rig.pose(actor({ dead: 3 }), 2.7);
    expect(rig.root.visible).toBe(false);
    rig.pose(actor({}), 2.7);
    expect(rig.root.visible).toBe(true);
  });
});
