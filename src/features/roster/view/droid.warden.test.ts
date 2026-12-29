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

function actor(extra: Partial<DroidActor> = {}): DroidActor {
  return {
    i: 7,
    x: 1200,
    y: 820,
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
    face: -1,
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
    tealVertices = 0,
    brassVertices = 0;
  scene.traverse((object) => {
    if (object instanceof Sprite) {
      sprites++;
      return;
    }
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    // Skip the defensive barrier sphere and its ground shadow: silhouette stats
    // describe the armoured chassis itself.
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
      tealVertices,
      brassVertices,
    },
  };
}

function isSprite(object: unknown): object is Sprite {
  return object instanceof Sprite;
}

function sprites(scene: Group): Sprite[] {
  const list: Sprite[] = [];
  scene.traverse((object: Object3D) => {
    if (isSprite(object)) list.push(object);
  });
  return list;
}

describe('Warden droid procedural visual (no WebGL)', () => {
  it('builds a distinct shield-bearer silhouette and palette without touching the other droids', () => {
    const warden = build('warden');
    const boss = build('boss');
    const stats = warden.stats;
    expect(stats.meshes).toBeGreaterThan(0);
    expect(stats.triangles).toBeGreaterThan(boss.stats.triangles);
    expect(stats.sprites).toBe(4);
    expect(stats.depth).toBeGreaterThan(boss.stats.depth);
    expect(stats.height).toBeGreaterThan(boss.stats.height);
    // Teal/mint armour and brass trim exist only on the Warden; the Colossus stays red/orange.
    expect(stats.tealVertices).toBeGreaterThan(100);
    expect(stats.brassVertices).toBeGreaterThan(50);
    expect(boss.stats.tealVertices).toBe(0);

    const signatures = new Set<string>();
    for (const kind of LEGACY) {
      const legacy = build(kind);
      expect(legacy.stats.meshes).toBeGreaterThan(0);
      expect(legacy.stats.triangles).toBeGreaterThan(0);
      expect(Number.isFinite(legacy.stats.width + legacy.stats.height + legacy.stats.depth)).toBe(true);
      signatures.add(
        `${legacy.stats.triangles}:${legacy.stats.depth.toFixed(2)}:${legacy.stats.tealVertices}`,
      );
      // Legacy kinds never pick up the Warden's teal emitter palette.
      expect(legacy.stats.tealVertices).toBe(0);
    }
    expect(signatures.has(`${stats.triangles}:${stats.depth.toFixed(2)}:${stats.tealVertices}`)).toBe(false);
  });

  it('poses the Warden procedurally, reacts to the aegis and hides dead droids', () => {
    const { scene, rig } = build('warden');
    rig.pose(actor({ sphere: 1, recoil: 0 }), 1.5);
    expect(rig.root.visible).toBe(true);
    expect(rig.root.position.x).toBe(1200);
    expect(rig.root.position.y).toBe(-820);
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
    const aegisSprites = sprites(scene);
    const withAegis = aegisSprites.map((sprite) => sprite.material.opacity);
    expect(withAegis).toHaveLength(4);

    rig.pose(actor({ sphere: 0, recoil: 0 }), 1.5);
    const withoutAegis = sprites(scene).map((sprite) => sprite.material.opacity);
    expect(withAegis.some((opacity, index) => Math.abs(opacity - (withoutAegis[index] ?? 0)) > 0.05)).toBe(
      true,
    );

    rig.pose(actor({ flash: 0.03 }), 1.5);
    expect(sprites(scene).some((sprite) => sprite.visible)).toBe(true);
    rig.pose(actor({ dead: 3 }), 1.5);
    expect(rig.root.visible).toBe(false);
    rig.pose(actor({ sphere: 0, flash: 0 }), 2);
    expect(rig.root.visible).toBe(true);
  });
});
