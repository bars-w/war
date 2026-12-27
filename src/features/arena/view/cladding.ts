import * as T from 'three';
import { texture } from '../../../resources/textures';
import type { FloorKind } from '../config';
import type { Cladding, MapPoint3 } from './maps.types';

interface Batch {
  xy: number[];
  uv: number[];
  rgb: number[];
  idx: number[];
}

// Each facade, stair stringer and catwalk is a quad in one shared batch per
// atlas. Vertex colours bake contact shade and sun-facing worn edges.
export function cladding(scene: T.Object3D): Cladding {
  const batches = new Map<string, Batch>();
  function panel(
    atlas: string,
    tile: number,
    tl: MapPoint3,
    tr: MapPoint3,
    bl: MapPoint3,
    br: MapPoint3,
    top: T.ColorRepresentation,
    bottom: T.ColorRepresentation,
    from = 0,
    to = 1,
  ): void {
    let batch = batches.get(atlas);
    if (!batch) {
      batch = { xy: [], uv: [], rgb: [], idx: [] };
      batches.set(atlas, batch);
    }
    const { xy, uv, rgb, idx } = batch;
    const i = xy.length / 3;
    const left = ((tile % 2) + 0.008) / 2,
      high = 1 - (Math.floor(tile / 2) + 0.008) / 2;
    for (const [x, y, z] of [tl, tr, bl, br]) xy.push(x, -y, z);
    for (const v of [from, to]) uv.push(left, high - v * 0.492, left + 0.492, high - v * 0.492);
    for (const c of [top, bottom]) {
      const color = new T.Color(c);
      for (let j = 0; j < 2; j++) rgb.push(color.r, color.g, color.b);
    }
    idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
  }
  function wall(
    atlas: string,
    tile: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    top: T.ColorRepresentation = 0xffffff,
    bottom: T.ColorRepresentation = 0xffffff,
    from = 0,
    to = 1,
  ): void {
    panel(atlas, tile, [x, y, z], [x + w, y, z], [x, y + h, z], [x + w, y + h, z], top, bottom, from, to);
  }
  function deck(a: number, y: number, b: number, v: number, d: number, kind: FloorKind): void {
    const w = b - a;
    if (kind === 'cargo' || kind === 'vent') {
      wall('panels', kind === 'cargo' ? 0 : 2, a, y, 38, w, d, 0xffffff, 0xacc0da);
      return;
    }
    const incline = y !== v;
    const count = Math.max(1, Math.round(w / 140));
    for (let i = 0; i < count; i++) {
      const start = a + (w * i) / count,
        end = a + (w * (i + 1)) / count;
      const h = y + ((v - y) * i) / count,
        k = y + ((v - y) * (i + 1)) / count;
      const z = 42;
      panel(
        'panels',
        1,
        [start, h + 5, z],
        [end, k + 5, z],
        [start, h + d - 3, z],
        [end, k + d - 3, z],
        0xb9c9e8,
        0x7787ae,
        (i % 3) * 0.33,
        ((i % 3) + 1) * 0.33,
      );
      if (!incline)
        panel(
          'panels',
          3,
          [start, h - 0.18, -55],
          [end, k - 0.18, -55],
          [start, h - 0.18, 39],
          [end, k - 0.18, 39],
          0x526480,
          0xb4bdc8,
        );
    }
  }
  function finish(): void {
    for (const [atlas, { xy, uv, rgb, idx }] of batches) {
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(xy, 3));
      geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
      geo.setIndex(idx);
      scene.add(
        new T.Mesh(
          geo,
          new T.MeshBasicMaterial({
            map: texture(atlas),
            vertexColors: true,
            side: T.DoubleSide,
          }),
        ),
      );
    }
  }
  return { wall, deck, finish };
}
