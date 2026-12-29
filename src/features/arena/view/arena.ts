import * as T from 'three';
import { texture } from '../../../resources/textures';
import type { LevelConfig } from '../config';
import type { View } from '../../battle/match/model';
import { rail } from '../../../render/engine/acrobatics';
import { halo } from '../../../render/engine/finish';
import { cladding } from './cladding';
import { crane } from './freight';
import { foundry } from './foundry';
import { gallery } from './gallery';
import { garden } from './garden';
import { ironwork } from './ironwork';
import { skyline, turbine } from './observatory';
import { reactor } from './reactor';
import { rooftops } from './rooftops';
import { launchers, signals } from './signals';
import { instruments } from './station';

type ArenaBuilder = (scene: T.Object3D, level: LevelConfig) => (t: number, state: View) => void;
type ArenaTurn = (t: number, state: View) => void;

const builders: Readonly<Record<string, ArenaBuilder>> = { ridge: observatory, foundry, reactor };
const RIDGE_FOG = 0xa699ab;
const FOUNDRY_FOG = 0x27171a;
const REACTOR_FOG = 0x0c1a33;

interface ArenaEntry {
  readonly group: T.Group;
  readonly turn: ArenaTurn;
  readonly fog: number;
}

export function arena(scene: T.Scene): (t: number, menu: boolean, level: LevelConfig, state: View) => void {
  if (!scene.fog) throw new Error('Arena requires scene fog');
  // One cached, invisible-when-inactive group per visited level. GameView keeps
  // this closure for the whole session and may switch matches between arenas,
  // so rebuilding on every level change would stack halls and leak draw work.
  // GameView.dispose() runs disposeRoom(scene), which walks every cached group
  // and releases its owned geometries, materials and textures exactly once.
  const entries = new Map<string, ArenaEntry>();
  let activeId: string | undefined;
  let active: ArenaEntry | undefined;
  return (t, _menu, level, state) => {
    if (!scene.fog) throw new Error('Arena requires scene fog');
    if (active && active.group.parent !== scene) {
      // The host cleared or replaced the scene contents: forget the disposed
      // active group so the same level is rebuilt instead of silently skipped.
      entries.delete(activeId ?? '');
      activeId = undefined;
      active = undefined;
    }
    if (activeId !== level.id) {
      let entry = entries.get(level.id);
      if (entry && entry.group.parent !== scene) {
        // The host removed the scene contents (for example after a teardown):
        // never revive a disposed batch, build a fresh one instead.
        entries.delete(level.id);
        entry = undefined;
      }
      if (!entry) {
        const group = new T.Group();
        group.name = `arena:${level.id}`;
        scene.add(group);
        const build = builders[level.id] ?? observatory;
        entry = {
          group,
          turn: build(group, level),
          fog: level.id === 'foundry' ? FOUNDRY_FOG : level.id === 'reactor' ? REACTOR_FOG : RIDGE_FOG,
        };
        entries.set(level.id, entry);
      }
      if (active) active.group.visible = false;
      active = entry;
      active.group.visible = true;
      activeId = level.id;
    }
    if (!active) throw new Error('Arena level was not selected');
    scene.fog.color.set(active.fog);
    active.turn(t, state);
  };
}

export function observatory(scene: T.Object3D, level: LevelConfig): (t: number, state: View) => void {
  const { width } = level;
  const p = ironwork(scene),
    { box, bar, glow, tube } = p;
  const ink = 0x171b30,
    steel = 0x485166,
    red = 0x9d3723,
    gold = 0xf99a36,
    ivory = 0xffdfa0;
  const sky = new T.Mesh(
    new T.PlaneGeometry(5100, 1720),
    new T.MeshBasicMaterial({ map: texture('summit'), fog: false }),
  );
  scene.add(sky);
  const finish = cladding(scene);
  const track = skyline(scene, p);
  const spin = turbine(scene, p);
  const lift = launchers(scene, p, level.pads);
  signals(scene, p);
  const wind = rooftops(scene, p);
  const petals = garden(scene);
  const hoist = crane(scene);
  const operate = instruments(scene, p);
  gallery(scene, p, level);
  function room(
    x: number,
    bottom: number,
    w: number,
    h: number,
    tile: number,
    z = -160,
    atlas = 'station',
  ): void {
    finish.wall(
      atlas,
      tile,
      x - w / 2,
      bottom - h,
      z,
      w,
      h,
      x === 1510 ? 0x92acbc : 0xbfc6d7,
      bottom === 1095 ? 0x667987 : 0x707792,
    );
    for (const s of [-1, 1]) {
      const a = x + (s * w) / 2;
      box(a, bottom - h / 2, z + 20, 19, h, 39, ink);
      box(a, bottom - h / 2, z + 41, 9, h, 6, tile === 2 ? steel : red);
      for (let y = bottom - 34; y > bottom - h; y -= 98) box(a, y, z + 47, 22, 10, 9, steel);
    }
    box(x, bottom - h, z + 15, w + 34, 16, 70, ink);
    box(x, bottom - h - 8, z + 16, w + 42, 3, 73, steel);
  }
  // Recess the service gallery below the elevated station.
  for (let i = 0; i < 13; i++) {
    const x = (i + 0.5) * 360;
    room(x, 1095, 360, 338, i === 6 ? 3 : 2, -236, i === 6 ? 'station' : 'rooms');
  }
  room(221, 917, 490, 364, 2, -160);
  room(4440, 911, 504, 357, 0, -165, 'rooms');
  room(1510, 652, 389, 371, 0);
  room(2340, 800, 550, 483, 3, -185);
  room(3220, 917, 457, 374, 1);
  room(2870, 880, 321, 328, 3, -213, 'rooms');
  // A rear parapet joins the back of each raised room to its landing.
  for (const [x, y, w] of [
    [1520, 575, 390],
    [2340, 697, 550],
    [3220, 829, 465],
    [220, 827, 480],
    [4450, 826, 490],
  ] as const) {
    box(x, y, -110, w, 28, 139, ink);
    for (const side of [-1, 1])
      bar(x + side * (w / 2 - 85), y + 105, x + side * (w / 2 - 85), 1010, -180, 14, 22, ink);
    box(x, y - 16, -100, w, 6, 134, steel);
    for (const side of [-1, 1]) {
      const a = x + side * (w / 2 - 19);
      bar(a, y + 20, a - side * 80, y + 105, -91, 16, 24, ink);
      box(a, y + 52, -86, 23, 126, 37, red);
    }
  }
  // Braced steel towers and insulated risers behind the traversable plane.
  for (const x of [415, 918, 1320, 1710, 2050, 2640, 2980, 3390, 3670, 4260]) {
    const top = level.floors.reduce(
      (v, [a, y, b, u]) => (y > 0 && a <= x && x <= b ? Math.min(v, y + ((u - y) * (x - a)) / (b - a)) : v),
      989,
    );
    for (const dx of [-38, 38]) {
      box(x + dx, (top + 1010) / 2, -112, 13, 1010 - top, 26, red);
      tube(x + dx + 9, top, x + dx + 9, 989, -97, 5, steel);
    }
    for (let y = top; y < 885; y += 108) {
      bar(x - 37, y, x + 37, y + 102, -119, 9, 12, ink);
      if (y < 375) bar(x + 37, y, x - 37, y + 102, -125, 6, 10, 0x553941);
      box(x, y, -103, 102, 12, 33, ink);
      if (y === top) glow(x, y, -85, 23, 3, 2, gold);
    }
  }
  for (const [a, y, b, v, d, kind] of level.floors) {
    if (kind === 'wall') {
      rail(scene, a < 0 ? 0 : width, -510, 964);
      continue;
    }
    const w = b - a;
    finish.deck(a, y, b, v, d, kind);
    if (kind === 'cargo' || kind === 'vent') {
      box(a + w / 2, y + d / 2, -7, w, d, 76, ink);
      box(a + w / 2, y + 2, 0, w, 4, 74, steel);
      for (const x of [a + 3, b - 3]) box(x, y + d / 2, 36, 5, d, 7, ink);
      continue;
    }
    // Vertical section ends remain flush at stair landings.
    const n = Math.ceil(w / (y === v ? 48 : 13));
    for (let i = 0; i < n; i++) {
      const x = a + (w * (i + 0.5)) / n,
        h = y + ((v - y) * (i + 0.5)) / n;
      box(x, h + d / 2, -10, w / n + 0.3, d, 94, ink);
      box(x, h + 3, -10, w / n - 0.4, 6, 98, steel);
      if (y !== v) {
        box(x, h + 1, -9, w / n, 2, 99, 0x948170);
        glow(x, h + 2, 40, w / n - 0.6, 1.4, 2, ivory);
      }
    }
    bar(a, y + 4, b, v + 4, 42, 2.4, 4, ivory, true);
    bar(a, y + d - 3, b, v + d - 3, 42, 5, 8, ink);
    if (y === v && kind !== 'roof') {
      for (let x = a + 10; x < b - 8; x += 28) box(x, y - 0.45, 32, 14, 0.62, 3, 0xe8a23b);
    }
    if (kind === 'roof' || kind === 'base') continue;
    for (const off of [13, 27]) tube(a, y - off, b, v - off, -55, off === 27 ? 2.8 : 1.4, 0x343b53);
    for (let j = 0; j <= Math.ceil(w / 68); j++) {
      const k = j / Math.ceil(w / 68),
        x = a + w * k,
        h = y + (v - y) * k;
      box(x, h - 13, -55, 3, 31, 6, ink);
      if (j % 3 === 1) {
        glow(x, h + d - 1, 27, 34, 4, 8, ivory);
        halo(scene, x, -h - d, 41, 116, 48, 0xff882a, 0.65);
      }
    }
  }
  finish.finish();
  // Bundled power lines sag between their anchor points.
  for (const [a, y, b, v] of [
    [407, 530, 916, 396],
    [916, 396, 1320, 310],
    [1710, 205, 2050, 330],
    [2640, 265, 2990, 455],
    [3400, 532, 3670, 410],
    [3670, 410, 4250, 520],
  ] as const) {
    for (const [x, h] of [
      [a, y],
      [b, v],
    ] as const) {
      box(x, h + 46, -128, 7, 112, 8, ink);
      glow(x, h - 9, -125, 7, 4, 9, gold);
    }
    p.path((k) => [a + (b - a) * k, y + (v - y) * k + 156 * k * (1 - k)], 14, -133, 2.6, ink);
  }
  // Suspension cables, saddle and cabin all lie behind the roof silhouettes.
  const cableHeight = (x: number): number => 104 + (x - 2940) * 0.087;
  for (const offset of [0, 8]) tube(2940, 104 + offset, 4840, cableHeight(4840) + offset, -310, 3, ink);
  box(2950, 396, -310, 16, 592, 25, ink);
  bar(2950, 160, 3010, 105, -310, 9, 16, red);
  const cabin = new T.Group();
  scene.add(cabin);
  const car = ironwork(cabin, 5000);
  car.bar(-24, 43, 0, 4, 0, 6, 6, ink);
  car.bar(24, 43, 0, 4, 0, 6, 6, ink);
  for (const x of [-10, 10]) car.pin(x, 0, 0, 13, 16, ink);
  car.box(0, 83, 0, 123, 82, 52, ink);
  car.box(0, 108, 3, 120, 26, 54, 0x217577);
  car.box(0, 44, 0, 130, 9, 64, red);
  for (let i = -2; i <= 2; i++) {
    car.glow(i * 23, 73, 28, 19, 38, 2, i === 0 ? 0xffbe66 : ivory);
    car.box(i * 23, 73, 30, 19, 2, 2, ink);
  }
  car.glow(0, 98, 31, 116, 3, 2, gold);
  for (const s of [-1, 1]) {
    car.box(56 * s, 84, 29, 6, 79, 6, red);
    car.pin(48 * s, 110, 30, 9, 6, ivory, true);
    car.box(11 * s, 83, 32, 2, 75, 3, ink);
    car.bar(16 * s, 0, 8 * s, 18, 18, 4, 4, steel);
    car.box(40 * s, 35, 0, 29, 9, 43, ink);
  }
  car.box(0, 123, 0, 126, 5, 57, steel);
  car.box(0, 127, 0, 101, 5, 42, ink);
  car.finish();
  // Uneven utility runs break up the repeating service galleries.
  for (const [x, u, h] of [
    [0, 790, 861],
    [1020, 1630, 875],
    [1880, 2780, 816],
    [2830, 3600, 829],
    [3890, 4680, 827],
  ] as const) {
    for (const off of [0, 22]) {
      const c = off ? 0x2d6871 : red;
      tube(x, h + off, u - 42, h + off, -77, 14, c);
      tube(u - 42, h + off, u, h + off + 41, -77, 14, c);
      tube(u, h + off + 41, u, 1020, -77, 14, c);
      for (let i = x + 50; i < u - 42; i += 112) box(i, h + off, -77, 8, 21, 21, steel);
    }
    const valve = (x + u) / 2;
    p.rim(valve, h, -59, 19, 19, gold);
    for (const d of [-1, 1]) bar(valve - 13, h - d * 13, valve + 13, h + d * 13, -59, 4, 5, red);
  }
  p.finish();
  const leaves = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({ color: 0xffbd42 }),
    85,
  );
  leaves.frustumCulled = false;
  scene.add(leaves);
  const leaf = new T.Object3D();
  return (t: number, state: View): void => {
    const cx = state.X + 640 / state.zoom,
      cy = state.Y + 360 / state.zoom;
    sky.position.set(width / 2 + (cx - width / 2) * 0.49, -600 - (cy - 540) * 0.57 + 195, -1300);
    const carX = 3810 + 730 * Math.sin(t * 0.115);
    cabin.position.set(carX, -cableHeight(carX), -310);
    cabin.rotation.z = 0.023 * Math.sin(t * 1.4) + 0.04 * Math.sin(t * 0.115);
    wind(t);
    petals(t);
    hoist(t);
    operate(t);
    track(t);
    spin(t);
    lift(t);
    for (let i = 0; i < leaves.count; i++) {
      leaf.position.set((i * 179 + t * 52) % width, -((i * 113 + t * 27) % 740) + 15 * Math.sin(t + i), -75);
      leaf.rotation.set(i + t, 0, i + t * 1.7);
      leaf.scale.set(5, 2, 1);
      leaf.updateMatrix();
      leaves.setMatrixAt(i, leaf.matrix);
    }
    leaves.instanceMatrix.needsUpdate = true;
  };
}
