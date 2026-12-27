import { floors, floorY, cl } from '../../../data/data';
import type { Floor } from '../../arena/config';

const { min, max, abs } = Math;
const radius = 14,
  eps = 1e-6;

export interface SolidLevel {
  readonly floors: readonly Floor[];
}

export interface HeadroomBody {
  x: number;
  y: number;
  level?: SolidLevel | null;
}

export interface CollisionBody extends HeadroomBody {
  u: number;
  v: number;
  ground: boolean;
  dash: number;
  crouch?: number;
  dv?: number;
  flip?: number;
  second?: boolean;
  wall?: boolean;
}

const surface = (f: Floor, x: number): number => floorY(f, cl(x, f[0], f[2]));
const underside = (f: Floor, x: number): number => surface(f, x + (f[3] > f[1] ? radius : -radius)) + f[4];
const overlaps = (f: Floor, x: number): boolean => x + radius > f[0] + eps && x - radius < f[2] - eps;
function neighbor(parts: readonly Floor[], f: Floor, side: number): Floor | undefined {
  return parts.find((g) => g[2 - side] === f[side] && g[3 - side] === f[side + 1]);
}
export const bodyHeight = (a: { crouch?: number }): number => 66 - 22 * (a.crouch || 0);

// Clip the shot to the slab's horizontal span. Height relative to its top is
// linear on the clipped interval, including for vertical rays and ramps.
export function block(x: number, y: number, u: number, v: number, level?: SolidLevel | null): boolean {
  const dx = u - x,
    dy = v - y;
  for (const f of level?.floors ?? floors) {
    if (max(x, u) < f[0] || min(x, u) > f[2]) continue;
    const a = dx ? cl(((dx > 0 ? f[0] : f[2]) - x) / dx, 0, 1) : 0;
    const b = dx ? cl(((dx > 0 ? f[2] : f[0]) - x) / dx, 0, 1) : 1;
    const h = y + dy * a - floorY(f, x + dx * a);
    const k = y + dy * b - floorY(f, x + dx * b);
    if (max(h, k) >= 0 && min(h, k) <= f[4]) return true;
  }
  return false;
}
export function headroom(a: HeadroomBody, x = a.x): number {
  let free = Infinity;
  for (const f of a.level?.floors ?? floors) {
    if (!overlaps(f, x)) continue;
    const bottom = underside(f, x);
    if (bottom <= a.y + eps) free = min(free, a.y - bottom);
  }
  return free;
}

// The feet follow the grade at their centre. The head spans the full width.
// Resolve faces before the vertical sweep, even for rocket knockback and dashes.
export function collide(a: CollisionBody, dt: number): number {
  const parts = a.level?.floors ?? floors;
  const h = bodyHeight(a),
    ox = a.x,
    oy = a.y;
  let x = ox + a.u * dt;
  for (const f of parts) {
    const east = x > ox,
      edge = east ? f[0] - radius : f[2] + radius;
    if (east ? ox > edge + eps || x <= edge : ox < edge - eps || x >= edge) continue;
    const lip = east ? f[1] : f[3];
    if (oy <= lip + eps || oy - h >= lip + f[4] - eps) continue;
    // At a shared vertex a foot on a downhill ramp may still be above
    // the next solid, or slightly below a rising continuation.
    const linked = neighbor(parts, f, east ? 0 : 2);
    if (linked && oy <= surface(linked, ox) + eps) continue;
    x = edge;
  }
  if (abs(x - (ox + a.u * dt)) > eps) {
    a.u = 0;
    a.dash = 0;
  }
  let top = Infinity,
    bottom = -Infinity;
  for (const f of parts) {
    if (!overlaps(f, x)) continue;
    const prev = ox < f[0] ? neighbor(parts, f, 0) : ox > f[2] ? neighbor(parts, f, 2) : null;
    const before = surface(prev || f, ox),
      after = surface(f, x);
    if (oy <= before + eps || (a.ground && abs(oy - before) < 0.001)) {
      // For adjacent grades only the segment under the foot supplies height.
      const beyond = x < f[0] ? 0 : x > f[2] ? 2 : -1;
      if (beyond >= 0 && neighbor(parts, f, beyond)) continue;
      top = min(top, after);
    } else if (oy - h >= underside(f, ox) - eps || !overlaps(f, ox)) {
      bottom = max(bottom, underside(f, x));
    }
  }
  if (top - bottom < h - eps) {
    a.u = 0;
    a.dash = 0;
    x = ox;
    bottom = oy - headroom(a);
    top = a.ground ? oy : Infinity;
  }
  a.x = x;
  const wasGround = a.ground;
  let y = oy + a.v * dt,
    impact = 0;
  if (y < bottom + h) {
    y = bottom + h;
    a.v = max(0, a.v);
    a.dash = 0;
    a.flip = 0;
  }
  a.ground = y >= top - eps || (a.v >= 0 && wasGround && top - oy <= abs(x - ox) * 0.75 + eps);
  if (a.ground) {
    impact = a.v;
    y = top;
    a.v = 0;
    a.second = true;
    a.wall = false;
    a.flip = 0;
    if ((a.dv ?? 0) > 0) a.dash = 0;
  }
  a.y = y;
  return impact;
}
