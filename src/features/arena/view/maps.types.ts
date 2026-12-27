import type * as T from 'three';
import type { FloorKind } from '../config';

export type MapPoint2 = readonly [x: number, y: number];
export type MapPoint3 = readonly [x: number, y: number, z: number];

/** Batched low-level builder shared by the observatory scenery modules. */
export interface Ironwork {
  box: (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: T.ColorRepresentation,
    rot?: number,
    shape?: T.BufferGeometry,
    light?: boolean,
    rx?: number,
  ) => void;
  bar: (
    x: number,
    y: number,
    u: number,
    v: number,
    z: number,
    h: number,
    d: number,
    c: T.ColorRepresentation,
    light?: boolean,
  ) => void;
  pin: (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    c: T.ColorRepresentation,
    glow?: boolean,
  ) => void;
  tube: (
    x: number,
    y: number,
    u: number,
    v: number,
    z: number,
    d: number,
    c: T.ColorRepresentation,
    light?: boolean,
  ) => void;
  arc: (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    z: number,
    d: number,
    c: T.ColorRepresentation,
    start?: number,
    end?: number,
    light?: boolean,
    n?: number,
  ) => void;
  path: (
    fn: (f: number) => MapPoint2,
    n: number,
    z: number,
    d: number,
    c: T.ColorRepresentation,
    light?: boolean,
  ) => void;
  finish: () => void;
  post: (x: number, y: number, z: number, w: number, h: number, c: T.ColorRepresentation) => void;
  glow: (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: T.ColorRepresentation,
    a?: number,
  ) => void;
  rim: (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    c: T.ColorRepresentation,
    light?: boolean,
  ) => void;
  ball: (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: T.ColorRepresentation,
    rot?: number,
  ) => void;
}

/** Batched facades and decks for one arena instance. */
export interface Cladding {
  wall: (
    atlas: string,
    tile: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    top?: T.ColorRepresentation,
    bottom?: T.ColorRepresentation,
    from?: number,
    to?: number,
  ) => void;
  deck: (a: number, y: number, b: number, v: number, d: number, kind: FloorKind) => void;
  finish: () => void;
}
