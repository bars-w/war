import { getLevel } from '../../arena/config';
import { floorY } from '../../../data/data';
import { navigate } from '../ai/routes';
import { required } from '../match/model';
import { getLocale, t } from '../../../i18n';
import type { Floor, LevelConfig } from '../../arena/config';
import type {
  BotCommand,
  ControlPoint,
  DominationControl,
  Fighter,
  GameMode,
  Positioned,
} from '../match/model';

export const TEAM = 'team',
  DOMINATION = 'domination',
  CRYSTAL = 'crystal',
  ARTIFACT = 'artifact',
  DUEL = 'duel',
  SIEGE = 'survival',
  ELIM = 'annihilation',
  TEAM3 = 'team3',
  CRYSTAL3 = 'crystal3';

export interface ModeRules {
  readonly name: string;
  readonly icon: string;
  readonly seconds: number;
  readonly goal: string;
  readonly detail: string;
  readonly limit?: number;
  readonly teams?: number;
}

export const rules: Readonly<Record<GameMode, ModeRules>> = {
  [SIEGE]: {
    get name(): string {
      return t('mode.siege.name', undefined, getLocale());
    },
    icon: 'shield',
    seconds: 480,
    get goal(): string {
      return t('mode.siege.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.siege.detail', undefined, getLocale());
    },
  },
  [ELIM]: {
    get name(): string {
      return t('mode.elim.name', undefined, getLocale());
    },
    icon: 'cross',
    seconds: 300,
    limit: 3,
    get goal(): string {
      return t('mode.elim.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.elim.detail', undefined, getLocale());
    },
  },
  [TEAM3]: {
    get name(): string {
      return t('mode.team3.name', undefined, getLocale());
    },
    icon: 'cross',
    seconds: 240,
    teams: 3,
    get goal(): string {
      return t('mode.team3.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.team3.detail', undefined, getLocale());
    },
  },
  [CRYSTAL3]: {
    get name(): string {
      return t('mode.crystal3.name', undefined, getLocale());
    },
    icon: 'slots',
    seconds: 480,
    limit: 100,
    teams: 3,
    get goal(): string {
      return t('mode.crystal3.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.crystal3.detail', undefined, getLocale());
    },
  },
  [TEAM]: {
    get name(): string {
      return t('mode.team.name', undefined, getLocale());
    },
    icon: 'cross',
    seconds: 240,
    get goal(): string {
      return t('mode.team.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.team.detail', undefined, getLocale());
    },
  },
  [DOMINATION]: {
    get name(): string {
      return t('mode.domination.name', undefined, getLocale());
    },
    limit: 1000,
    icon: 'flag',
    seconds: 600,
    get goal(): string {
      return t('mode.domination.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.domination.detail', undefined, getLocale());
    },
  },
  [CRYSTAL]: {
    get name(): string {
      return t('mode.crystal.name', undefined, getLocale());
    },
    limit: 100,
    icon: 'slots',
    seconds: 480,
    get goal(): string {
      return t('mode.crystal.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.crystal.detail', undefined, getLocale());
    },
  },
  [ARTIFACT]: {
    get name(): string {
      return t('mode.artifact.name', undefined, getLocale());
    },
    limit: 100,
    icon: 'bolt',
    seconds: 720,
    get goal(): string {
      return t('mode.artifact.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.artifact.detail', undefined, getLocale());
    },
  },
  [DUEL]: {
    get name(): string {
      return t('mode.duel.name', undefined, getLocale());
    },
    icon: 'aim',
    seconds: 180,
    get goal(): string {
      return t('mode.duel.goal', undefined, getLocale());
    },
    get detail(): string {
      return t('mode.duel.detail', undefined, getLocale());
    },
  },
};
const isGameMode = (name: unknown): name is GameMode =>
  typeof name === 'string' && Object.hasOwn(rules, name);
export const normalizeMode = (name: unknown): GameMode => (isGameMode(name) ? name : TEAM);
export const captureSeconds = 3;
const ORDER_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
/** Control-point order labels; index 0 follows the active UI locale. */
export const orderNames: readonly string[] = new Proxy(['', ...ORDER_LABELS] as string[], {
  get(target, property, receiver): unknown {
    if (property === '0') return t('order.auto', undefined, getLocale());
    return Reflect.get(target, property, receiver);
  },
});

// Points follow the playable surface, including the inclined walkways.
function point(
  floors: readonly Floor[],
  id: string,
  x: number,
  segment: number,
  radius: number,
  rate = 1,
): ControlPoint {
  const f = required(floors[segment], 'site floor');
  return {
    id,
    x,
    y: floorY(f, x),
    slope: (f[3] - f[1]) / (f[2] - f[0]),
    radius,
    rate,
    owner: -1,
    taking: -1,
    progress: 0,
    contested: false,
    occupied: [0, 0],
    pulse: 0,
    credit: 0,
  };
}
export function createControl(level: LevelConfig = getLevel(undefined)): DominationControl {
  return {
    level,
    points: level.sites.map((site, i) => point(level.floors, required('ABCDEF'[i], 'site id'), ...site)),
    order: 0,
    rethink: 0,
    milestones: [0, 0],
  };
}

export interface InsideActor extends Positioned {
  dead?: number;
}

export function inside(a: InsideActor, z: ControlPoint): boolean {
  const dx = a.x - z.x;
  if (a.dead || Math.abs(dx) > z.radius) return false;
  const height = z.y + dx * z.slope - a.y;
  return height >= -6 && height <= 55;
}

export interface ControlActor extends InsideActor {
  r: number;
  captures: number;
}

// Only unopposed control earns points. Each point keeps its own fractional second,
// so ownership changes never give the next team a partial tick for free.
export function updateControl(
  control: DominationControl,
  players: readonly ControlActor[],
  score: number[],
  dt: number,
  notify?: (point: ControlPoint) => void,
  limit: number | undefined = rules[DOMINATION].limit ?? Infinity,
): boolean {
  const cap = limit ?? rules[DOMINATION].limit ?? Infinity;
  for (const z of control.points) {
    z.pulse = Math.max(0, z.pulse - dt);
    z.occupied.fill(0);
    for (const a of players) if (inside(a, z)) z.occupied[a.r] = (z.occupied[a.r] ?? 0) + 1;
    const left = z.occupied[0],
      right = z.occupied[1];
    z.contested = left > 0 && right > 0;
    if (z.contested) continue;
    const r = left ? 0 : right ? 1 : -1;
    if (r !== -1 && r !== z.owner) {
      // Unwind an opposing team's partial attempt before starting ours.
      if (z.taking !== -1 && z.taking !== r) {
        z.progress = Math.max(0, z.progress - (2 * dt) / captureSeconds);
        if (!z.progress) z.taking = -1;
        continue;
      }
      z.taking = r;
      z.progress += (dt * ((z.occupied[r] ?? 0) > 1 ? 1.5 : 1)) / captureSeconds;
      if (z.progress >= 1 - 1e-9) {
        z.owner = r;
        z.progress = z.credit = 0;
        z.taking = -1;
        z.pulse = 1;
        for (const a of players) if (a.r === r && inside(a, z)) a.captures++;
        notify?.(z);
      }
      continue;
    }
    z.progress = Math.max(0, z.progress - (dt * (r === -1 ? 1 : 2)) / captureSeconds);
    if (z.progress === 0) z.taking = -1;
    if (z.owner !== -1) {
      z.credit += dt * z.rate;
      const ticks = Math.floor(z.credit + 1e-9);
      if (ticks > 0) {
        z.credit = Math.max(0, z.credit - ticks);
        score[z.owner] = Math.min(cap, (score[z.owner] ?? 0) + ticks);
      }
    }
  }
  // Score all three sites before deciding, including simultaneous wins.
  return Math.max(...score) >= cap;
}

// Give one wing to a flanker and keep a fighter in the central lane. A teammate
// on a manual order stays on the specified point through deaths until called off.
export function planObjectives(
  control: DominationControl,
  P: readonly Fighter[],
  dt: number,
  cycle?: number | boolean,
): void {
  if (cycle) control.order = (control.order + Number(cycle)) % (control.points.length + 1);
  control.rethink -= dt;
  if (!cycle && control.rethink > 0) return;
  control.rethink = 0.25;
  if (control.points.length !== 3) {
    for (const a of P) {
      if (!a.i || a.dead) continue;
      const points = a.r ? [...control.points].reverse() : control.points;
      const index = (a.i + 2) % 3;
      const ranked = points.slice(index).concat(points.slice(0, index));
      const z = required(
        a.i === 1 && control.order
          ? control.points[control.order - 1]
          : (ranked.find((z) => z.owner !== a.r || z.occupied[1 - a.r] || z.progress > 0) ?? ranked[0]),
        'objective point',
      );
      a.objective = z;
      a.post = reservePosition(a, z, P);
    }
    return;
  }
  const left = required(control.points[0], 'left point');
  const center = required(control.points[1], 'center point');
  const right = required(control.points[2], 'right point');
  const lead = required(P[0], 'lead player');
  for (const a of P) {
    if (!a.i || a.dead) continue;
    const home = a.r ? right : left,
      enemy = a.r ? left : right;
    const safe = (z: ControlPoint): boolean => z.owner === a.r && !z.occupied[1 - a.r] && z.progress === 0;
    let goal: ControlPoint;
    if (a.i === 1 && control.order) goal = required(control.points[control.order - 1], 'ordered point');
    else if (a.i === 1) {
      // When the player pushes the centre, avoid sending all three into the tunnel.
      const midPush = !lead.dead && Math.abs(lead.x - center.x) < 500;
      const committed = a.objective === enemy && a.x > 800;
      if (committed && !safe(enemy)) goal = enemy;
      else if (!safe(home) || home.pulse > 0) goal = home;
      else if (!safe(enemy) && (midPush || safe(center))) goal = enemy;
      else goal = center;
    } else if (a.i === 4) {
      goal = !safe(home) ? home : !safe(center) ? center : !safe(enemy) ? enemy : home;
      // Do not immediately turn around on every ownership tick.
      if (safe(home) && home.pulse > 0) goal = home;
    } else if (a.i === 3) {
      goal =
        !safe(home) && (required(P[4], 'fourth player').dead || home.occupied[0])
          ? home
          : !safe(center) && required(P[5], 'fifth player').dead
            ? center
            : enemy;
    } else {
      const partner = required(P[a.r ? 4 : 1], 'partner');
      const uncovered = partner.dead || (a.i === 2 && partner.objective !== home);
      goal = uncovered && !safe(home) && !home.occupied[a.r] ? home : center;
    }
    a.objective = goal;
    a.crossing = a.i === 1 && goal === right && a.x < 1940;
    a.post = reservePosition(a, goal, P);
  }
}

// Spread out while holding a point. Reserve positions for bots already assigned
// this tick so two reinforcements don't run to the same edge.
function reservePosition(a: Fighter, goal: ControlPoint, players: readonly Fighter[]): number {
  const occupied: number[] = [];
  for (const other of players) {
    if (other === a || !inside(other, goal)) continue;
    const assigned = other.objective === goal && other.i < a.i;
    occupied.push(assigned && other.post !== undefined ? other.post : other.x);
  }
  if (!occupied.length) return goal.x;
  let best = goal.x,
    space = -Infinity;
  for (const offset of [-0.67, 0, 0.67]) {
    const x = goal.x + offset * goal.radius;
    const gap = Math.min(...occupied.map((px) => Math.abs(px - x)));
    const value = gap + (a.post === x ? 16 : 0);
    if (value > space) {
      best = x;
      space = value;
    }
  }
  return best;
}

export function steer(a: Fighter, t: number, cmd: BotCommand): BotCommand {
  const z = a.objective;
  if (!z) return cmd;
  const hold = inside(a, z);
  if (hold) {
    const post = required(a.post, 'reserve position');
    const target = post + Math.sin(t * 1.9 + a.i * 2.7) * z.radius * (post === z.x ? 0.27 : 0.1);
    cmd.dir = Math.abs(target - a.x) < 8 ? 0 : Math.sign(target - a.x);
    cmd.j = cmd.press = cmd.down = false;
  } else navigate(a, z, cmd);
  if (!cmd.s && Math.abs(z.x - a.x) > z.radius) {
    cmd.dx = z.x - a.x;
    cmd.dy = 0;
  }
  return cmd;
}
