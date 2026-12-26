import * as T from "three";
export const { sin, cos, min, max, sqrt, PI, abs } = Math,
  TAU = PI * 2;
export const sat = (x) => min(1, max(0, x)),
  mix = (x, y, t) => x + (y - x) * t;
export const smooth = (a, b, t) => {
  let x = sat((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
export const vec = (...a) => new T.Vector3(...a),
  cm = (...a) => vec(...a).multiplyScalar(0.01);
export const quat = (...a) =>
  new T.Quaternion().setFromEuler(new T.Euler(...a));
export const pos = (b) => b.getWorldPosition(vec()),
  rot = (b) => b.getWorldQuaternion(new T.Quaternion());
export const setRot = (b, q) =>
  b.quaternion.copy(rot(b.parent).invert().multiply(q));
export const interpolate = (p, q, t) => p.map((x, i) => mix(x, q[i], t));
export function ease(frames, t) {
  let i = 1;
  while (i < frames.length - 1 && frames[i][0] < t) i++;
  let [t0, ...a] = frames[i - 1],
    [t1, ...b] = frames[i];
  return interpolate(a, b, smooth(t0, t1, t));
}
// Analytic two-link solution. Endpoints and pole vectors use world space.
export function solve(first, second, end, target, pole) {
  let root = pos(first),
    front = target.clone().sub(root),
    a = second.position.length(),
    b = end.position.length(),
    dist = Math.min(front.length(), a + b - 0.00005);
  front.normalize();
  let mid = (dist * dist + a * a - b * b) / (2 * dist),
    h = sqrt(max(0, a * a - mid * mid));
  let directed = pole
    .clone()
    .addScaledVector(front, -front.dot(pole))
    .normalize();
  let p = front.clone().multiplyScalar(mid).addScaledVector(directed, h);
  function orient(node, next, dir) {
    let q = rot(node.parent),
      localD = dir.clone().applyQuaternion(q.invert()).normalize();
    node.quaternion.setFromUnitVectors(
      next.position.clone().normalize(),
      localD,
    );
  }
  orient(first, second, p);
  orient(second, end, front.clone().multiplyScalar(dist).sub(p));
}
