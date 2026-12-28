import { block, hitHeight } from '../physics/physics';
import { blue, gold } from '../../../data/data';
import { strikeCrate } from '../modes/objectives';
import { repair } from '../../roster/classes';
import type { LevelConfig } from '../../arena/config';
import type {
  BattleEvent,
  Blast,
  DamageFn,
  DeviceField,
  Fighter,
  Fx,
  Objective,
  Projectile,
  Sound,
} from '../match/model';

const { min, max, abs } = Math;

export interface ProjectileStepOptions {
  B: Projectile[];
  P: Fighter[];
  p: Fighter;
  W: number;
  level: LevelConfig;
  objective: Objective | null;
  field: DeviceField;
  fx: Fx;
  damage: DamageFn;
  boom: (b: Blast) => void;
  events: BattleEvent[];
  running: () => boolean;
  hit: () => void;
  snd?: Sound;
}

export function advanceProjectiles(
  d: number,
  {
    B,
    P,
    p,
    W,
    level,
    objective,
    field,
    fx,
    damage,
    boom,
    events,
    running,
    hit,
    snd = () => {},
  }: ProjectileStepOptions,
): boolean {
  for (const b of B) {
    if (!running()) return false;
    if (b.arc) b.v += d * 860;
    else if (b.gravity && b.age > 0) b.v += d * b.gravity;
    const flight = min(d, max(0, b.l));
    const x = b.x + b.u * flight,
      y = b.y + b.v * flight;
    b.l -= d;
    b.age += d;
    if (block(b.x, b.y, x, y, level) || x < 0 || x > W || y < 0) {
      const bounce = b.bounce ?? 0;
      if (bounce > 0 && b.l > 0) {
        if (block(b.x, b.y, x, b.y, level)) b.u *= -1;
        else b.v *= -1;
        b.n *= 0.7;
        b.bounce = bounce - 1;
        fx(b.x, b.y, blue, 5);
        continue;
      }
      b.l = 0;
      if (!b.rocket) {
        fx(b.x, b.y, gold, 5, 120);
        snd('ricochet', {
          dx: b.x - p.x,
          dy: b.y - p.y + 34,
          remote: b.a !== p,
        });
        events.push({ type: 'metal', x: b.x, y: b.y, age: 0 });
      }
    } else if (
      !b.healGrenade &&
      !b.charge &&
      strikeCrate(objective, x, y, b.rocket ? 0.001 : b.n, 0, fx, level)
    ) {
      b.x = x;
      b.y = y;
      b.l = 0;
    } else if (field.absorb(b, x, y)) {
      b.l = 0;
      continue;
    } else {
      b.x = x;
      b.y = y;
      for (const a of P)
        if (
          !a.dead &&
          (b.healGrenade
            ? a !== b.a && a.r === b.a.r
            : b.charge || b.weapon === 5
              ? a !== b.a && a.r === b.a.r && a.shield < a.shieldCap
              : a.r !== b.a.r) &&
          !b.passed?.has(a) &&
          abs(x - a.x) < 15 + (b.width ?? 1) &&
          y > a.y - hitHeight(a) &&
          y < a.y
        ) {
          if (b.a === p && !b.poison && !b.wrist && !b.device && !b.arc && !b.passed?.size) hit();
          if (b.healGrenade) {
            b.l = 0;
            break;
          }
          if (a.r === b.a.r) {
            repair(b.a, a, 0, Math.abs(b.n));
            fx(a.x, a.y - 32, '#4bffad', 6, 145);
          } else if (!b.rocket) {
            if (b.poison && a.inv <= 0) {
              a.toxin = 5;
              a.poisonTicks = 10;
              a.poisonTick = 0.5;
              a.poisonedBy = b.a.i;
            }
            const head = y < a.y - hitHeight(a) + 13;
            damage(a, b.a, b.n, head, b);
            if (b.tracer) fx(x, y, ['#88faff', '#ffb33a', '#76ffb5', '#bb85ff', '#ec7632'][b.tracer % 10], 9);
            const pierce = b.pierce ?? 0;
            if (pierce > 0) {
              (b.passed ??= new Set<Fighter>()).add(a);
              b.pierce = pierce - 1;
              b.n *= 0.55;
              continue;
            }
          }
          b.l = 0;
          break;
        }
    }
    if (b.healGrenade && b.l <= 0) field.healSplash(b);
    else if (b.rocket && b.l <= 0) boom(b);
  }
  let keep = 0;
  for (const b of B) if (b.l > 0) B[keep++] = b;
  B.length = keep;
  return true;
}
