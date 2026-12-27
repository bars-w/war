import * as T from 'three';

const constants = Math;
export const { sin, cos, min, max, sqrt, abs } = constants;
export const PI = Math.PI;
export const TAU = PI * 2;
export const sat = (x: number): number => min(1, max(0, x));
export const mix = (x: number, y: number, t: number): number => x + (y - x) * t;
export const smooth = (a: number, b: number, t: number): number => {
  const x = sat((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
export type MotionVecArgs = [x?: number, y?: number, z?: number];
export const vec = (...a: MotionVecArgs): T.Vector3 => new T.Vector3(...a);
export const cm = (...a: MotionVecArgs): T.Vector3 => vec(...a).multiplyScalar(0.01);
export const quat = (...a: [x: number, y: number, z: number, order?: T.EulerOrder]): T.Quaternion =>
  new T.Quaternion().setFromEuler(new T.Euler(...a));
export const pos = (b: T.Object3D): T.Vector3 => b.getWorldPosition(vec());
export const rot = (b: T.Object3D): T.Quaternion => b.getWorldQuaternion(new T.Quaternion());
function parentRotation(node: T.Object3D): T.Quaternion {
  const parent = node.parent;
  if (!parent) throw new Error('Rig node has no parent: ' + node.name);
  return rot(parent);
}
export const setRot = (b: T.Object3D, q: T.Quaternion): void => {
  b.quaternion.copy(parentRotation(b).invert().multiply(q));
};
export const interpolate = (p: readonly number[], q: readonly number[], t: number): number[] =>
  p.map((x, i) => mix(x, q[i] ?? x, t));
export type MotionFrame = readonly [frame: number, ...values: number[]];
export function ease(frames: readonly MotionFrame[], t: number): number[] {
  let i = 1;
  const at = (index: number): number => frames[index]?.[0] ?? Number.POSITIVE_INFINITY;
  while (i < frames.length - 1 && at(i) < t) i++;
  const first = frames[i - 1];
  const second = frames[i];
  if (!first || !second) throw new Error('ease() requires at least two keyframes');
  const [t0, ...a] = first;
  const [t1, ...b] = second;
  return interpolate(a, b, smooth(t0, t1, t));
}
// Analytic two-link solution. Endpoints and pole vectors use world space.
export function solve(
  first: T.Object3D,
  second: T.Object3D,
  end: T.Object3D,
  target: T.Vector3,
  pole: T.Vector3,
): void {
  const root = pos(first),
    front = target.clone().sub(root),
    a = second.position.length(),
    b = end.position.length(),
    dist = Math.min(front.length(), a + b - 0.00005);
  front.normalize();
  const mid = (dist * dist + a * a - b * b) / (2 * dist),
    h = sqrt(max(0, a * a - mid * mid));
  const directed = pole.clone().addScaledVector(front, -front.dot(pole)).normalize();
  const p = front.clone().multiplyScalar(mid).addScaledVector(directed, h);
  function orient(node: T.Object3D, next: T.Object3D, dir: T.Vector3): void {
    const q = parentRotation(node).invert(),
      localD = dir.clone().applyQuaternion(q).normalize();
    node.quaternion.setFromUnitVectors(next.position.clone().normalize(), localD);
  }
  orient(first, second, p);
  orient(second, end, front.clone().multiplyScalar(dist).sub(p));
}
