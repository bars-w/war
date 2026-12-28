import { validWeaponRole } from '../../arsenal/access';
import { classKit, careerRole } from '../../roster/classes';
import { advanceProjectiles } from '../combat/projectiles';
import { createRoster } from './roster';
import { newTrial, checkpoint } from '../modes/trial';
import { grenadeStun } from '../combat/status';
import { rounds, roundStep, configureRobot } from '../modes/rounds';
import { strikeCrate } from '../modes/objectives';
import { rack, model, unit, replenish } from '../../arsenal/arsenal';
import { ballistics, scatter } from '../combat/ballistics';
import { getLevel, centerSpawn } from '../../arena/config';
import { collide } from '../physics/solids';
import { loadout, damageScale, W as defaultWidth, blue, red, gold, white, cl } from '../../../data/data';
import { systems } from '../combat/devices';
import { JAMMER_DURATION, JAMMER_WINDUP, jammerPulse } from '../combat/jammer';
import { tickEffects, onHit, stacks, activate, element } from '../combat/status';
import { createObjective, objectiveStep, guideRunner } from '../modes/objectives';
import { move, block, lineOfFire } from '../physics/physics';
import { think } from '../ai/bots';
import {
  DOMINATION,
  TEAM,
  DUEL,
  normalizeMode,
  rules,
  createControl,
  updateControl,
  planObjectives,
  steer,
  inside,
} from '../modes/domination';
import { follow } from '../physics/camera';
import { reloadScale } from '../../arsenal/combat-stats';
import { required } from './model';
import type { ProjectileStepOptions } from '../combat/projectiles';
import type { BallisticProfile } from '../combat/ballistics';
import type { LoadoutOptions } from '../../../data/data';
import type {
  BattleEvent,
  Blast,
  CombatBonus,
  DamageImpact,
  DominationControl,
  FeedMessage,
  Fighter,
  GameMode,
  Match,
  MatchCommand,
  MatchHistoryEntry,
  MatchModifiers,
  MatchState,
  Objective,
  Particle,
  Projectile,
  RoundState,
  Sound,
  TrialCourse,
  TrialRun,
  View,
} from './model';

const { sin, cos, hypot, atan2, abs, min, max } = Math;

/** Deterministic sources injected by the application/tests; defaults keep legacy calls compatible. */
export interface BattleEnvironment {
  readonly random: () => number;
  readonly now: () => number;
}
let lastId = 0;
const TIMED_FIELDS = [
  'wait',
  'delay',
  'inv',
  'dash',
  'rocket',
  'deploy',
  'sphere',
  'guard',
  'snare',
  'root',
  'stun',
  'jam',
  'float',
  'stockTime',
  'slash',
  'hit',
  'shieldFlash',
  'assistTime',
  'land',
  'flash',
  'switchTime',
  'ai',
  'hold',
] as const;
const RELOAD_CUES: readonly (readonly [number, string])[] = [
  [0.28, 'out'],
  [0.67, 'insert'],
  [0.85, 'rack'],
];

export function createMatch(
  cls = 0,
  snd: Sound = () => {},
  equipment: LoadoutOptions | undefined,
  bonus: CombatBonus | undefined,
  gameType: string = TEAM,
  levelId: unknown,
  history: readonly MatchHistoryEntry[] = [],
  course: TrialCourse | null = null,
  environment: BattleEnvironment,
  modifiers?: MatchModifiers,
): Match {
  const rand = environment.random;
  const now = environment.now;
  let id = Math.max(now(), lastId + 1);
  while (history.some((entry) => entry.id === id)) id++;
  lastId = id;
  const modeType: GameMode = course ? DOMINATION : normalizeMode(gameType);
  const level = getLevel(levelId);
  const W = level.width ?? defaultWidth;
  const control: DominationControl | null = modeType === DOMINATION ? createControl(level) : null;
  const trial: TrialRun | null = course ? newTrial(required(control, 'control'), course.best) : null;
  const objective: Objective | null = createObjective(modeType, level, rand);
  const round: RoundState | null = rounds(modeType, bonus?.difficulty);
  const teams = rules[modeType].teams ?? 2;
  const seconds = Math.max(1, modifiers?.seconds ?? rules[modeType].seconds);
  const scoreLimit = modifiers?.limit ?? rules[modeType].limit;
  const surge = modifiers?.surge;
  let surgeTimer = surge ? Math.min(10, surge.interval) : 0;
  let surgeWarned = false;
  const jammerTimers = new WeakMap<Fighter, number>();
  const duel = modeType === DUEL;
  let heads = 0,
    activeSeconds = 0,
    activity = 0,
    confirm = 0;
  const weaponUse: Record<number, number> = {};
  const events: BattleEvent[] = [];
  let phase = 1;

  interface RuntimeState {
    P: Fighter[];
    B: Projectile[];
    F: Particle[];
    p: Fighter;
    score: number[];
    t: number;
    view: View;
    shake: number;
    hurt: number;
    mark: number;
    feed: FeedMessage[];
    shots: number;
    hits: number;
    spawn: (a: Fighter) => void;
  }
  function reset(): RuntimeState {
    const { players: P, spawn } = createRoster({
      trial,
      round,
      duel,
      bonus,
      teams,
      cls,
      equipment,
      level,
      W,
    });
    const p = required(P[0], 'player');
    return {
      P,
      B: [],
      F: [],
      p,
      score: Array<number>(teams).fill(0),
      t: seconds,
      view: { X: 0, Y: 482, zoom: 2.05 },
      shake: 0,
      hurt: 0,
      mark: 0,
      feed: [],
      shots: 0,
      hits: 0,
      spawn,
    };
  }
  const initial = reset();
  const { P, B, p, score, view, spawn } = initial;
  let { F, t, shake, hurt, mark, feed, shots, hits } = initial;

  function announce(txt: string, r: number): void {
    feed.unshift({ txt, r, l: 3.6 });
    feed.length = min(4, feed.length);
  }
  function finish(): void {
    phase = 3;
  }
  function fx(x: number, y: number, f: string | undefined, n: number, s = 225): void {
    for (let i = 0; i < n; i++)
      F.push({
        x,
        y,
        f,
        u: (rand() - 0.5) * s * 2,
        v: (rand() - 0.68) * s * 2,
        l: 0.1 + rand() * 0.32,
      });
  }
  function damage(a: Fighter, b: Fighter, n: number, head = false, impact: DamageImpact = b): void {
    if (phase !== 1 || a.inv > 0 || a.dead) return;
    const ally = a.r === b.r;
    if (!impact.dot)
      n *=
        (b.force ?? required(damageScale[b.h], 'hero damage scale')) *
        1.024113854 ** stacks(b, 'might') *
        0.976 ** stacks(b, 'weakness');
    if (head) n *= 1 - (a.bonus?.headResist ?? 0);
    n *= Math.max(0.35, 1 - 0.041 * (stacks(a, 'defense') - stacks(a, 'vulnerability')));
    n *= 1 - (a.bonus?.resist?.[element(impact.tech ?? 'physical')] ?? 0);
    if (!(n > 0)) return;
    if (b === p && !ally) {
      mark = 0.15;
      snd(head ? 'head' : 'hit');
    }
    if (a === p) {
      hurt = 0.28;
      shake = 3;
    }
    if (a.guard > 0) n *= 0.55;
    const applied = min(n, a.hp + a.armor);
    if (!ally) {
      b.damage += applied;
      a.attackers.set(b, t);
      if (b === p && head) heads++;
      onHit(a, b, impact);
    } else if (a !== b) {
      if (b === p && t < (b.warn ?? Infinity)) {
        announce('ОГОНЬ ПО СВОИМ', 1);
        b.warn = t - 1;
      }
      b.friendly += applied;
    }
    const loss = min(a.armor, n);
    a.armor -= loss;
    if (loss > 0) {
      // View space is y-up. Use the incoming trajectory even when the shooter has moved.
      let dx: number, dy: number;
      if (
        impact !== b &&
        !impact.rocket &&
        impact.u !== null &&
        impact.u !== undefined &&
        impact.v !== null &&
        impact.v !== undefined
      ) {
        dx = -impact.u;
        dy = impact.v;
      } else {
        dx = impact.x - a.x;
        dy = a.y - (impact === b ? 0 : 34) - impact.y;
      }
      a.shieldAngle = atan2(dy, dx);
      a.shieldFlash = 0.26;
      a.shieldBroken = a.armor === 0;
      if (a.shieldBroken) {
        fx(a.x + cos(a.shieldAngle) * 30, a.y - 34 - sin(a.shieldAngle) * 30, blue, 18, 185);
        if (a === p || b === p) snd('shatter', { gain: a === p ? 1 : 0.71 });
      }
    }
    if (a === p && (loss === 0 || !a.shieldBroken))
      snd(loss ? 'guard' : 'hurt', { pan: cl((b.x - a.x) / 325, -0.68, 0.68) });
    a.hp -= n - loss;
    a.delay = a.bonus?.recovery ?? 3.5;
    a.hit = 0.13;
    fx(a.x, a.y - 35, loss ? blue : gold, 8);
    if (a.hp <= 0) {
      a.hp = 0;
      a.dead = 3.4;
      a.out = !!round;
      if (round?.siege && !a.r && round.revives > 0) {
        round.revives--;
        a.out = false;
      }
      a.streak = 0;
      a.lastKill = null;
      a.deaths++;
      a.jet = false;
      a.reload = 0;
      if (!ally) {
        if (!control && !objective && !round) score[b.r] = (score[b.r] ?? 0) + 1;
        if (a.robot === 'boss') b.bosses = (b.bosses ?? 0) + 1;
        const streak = (b.streak ?? 0) + 1;
        b.streak = streak;
        const chain =
          b.lastKill !== null && b.lastKill !== undefined && b.lastKill - t <= 4 ? (b.chain ?? 0) + 1 : 1;
        b.chain = chain;
        b.lastKill = t;
        b.combo =
          (b.combo ?? 0) +
          (chain >= 2 && chain <= 4 ? 7 * (chain - 1) : 0) +
          ([5, 10, 15].includes(streak) ? streak * 7 : 0);
        b.kills++;
        if (head) b.headKills++;
        if (control?.points.some((z) => z.owner === b.r && inside(b, z))) b.guards++;
        for (const [other, when] of a.attackers) if (other !== b && when - t <= 8) other.assists++;
      } else if (a !== b) b.betrayals++;
      if (a === p) snd('down');
      else if (b === p && !ally) {
        confirm = 0.46;
        snd('kill');
      }
      feed.unshift({
        txt: b.name + (head ? '   ◎   ' : '   ›   ') + a.name,
        l: 4,
        r: b.r,
      });
      feed.length = min(4, feed.length);
      fx(a.x, a.y - 30, gold, 35);
    }
  }
  function boom(b: Blast): void {
    const scale = ((b.radius ?? 138) / 138) * (b.a.bonus?.radius ?? 1);
    events.push({ x: b.x, y: b.y, age: 0, type: 'burst', scale });
    fx(b.x, b.y, gold, 52, 345);
    fx(b.x, b.y, white, 16);
    if (abs(b.x - view.X - 640 / view.zoom) < 770) {
      shake = 6;
      snd('boom', {
        dx: b.x - p.x,
        dy: b.y - p.y + 34,
        gain: cl(scale, 0.66, 1.12),
      });
    }
    strikeCrate(objective, b.x, b.y, b.n ?? 175, 138 * scale, fx, level);
    if (b.fragment)
      for (let i = 0; i < 6; i++) {
        const angle = (Math.PI * 2 * i) / 6;
        B.push({
          a: b.a,
          x: b.x,
          y: b.y,
          u: Math.cos(angle) * 610,
          v: Math.sin(angle) * 610,
          age: 0,
          l: 0.28,
          n: b.n * 0.12,
          tech: b.tech,
          weapon: 0,
          device: true,
        });
      }
    for (const a of P)
      if (!a.dead && a.inv <= 0) {
        const dx = a.x - b.x,
          dy = a.y - 34 - b.y,
          r = hypot(dx, dy);
        if (r < 138 * scale && !block(b.x, b.y, a.x, a.y - 34, level)) {
          damage(a, b.a, (b.n || 175) * (1 - r / (150 * scale)), false, b);
          if (b.stunLevel && b.a.r !== a.r && !a.dead)
            a.stun = max(a.stun, grenadeStun(b.stunLevel, r / (138 * scale), rand()));
          a.u += dx * 3;
          a.v -= 210;
        }
      }
  }
  function shoot(a: Fighter, wrist: boolean): void {
    const w = a.gun,
      gun = model(a, w);
    let wait = gun.FireRate;
    let power = gun.Damage,
      speed = gun.BulletSpeed * unit;
    const pl = a === p;
    const rocket = wrist || w === 6;
    if (pl && !wrist) weaponUse[gun.TypeId] = (weaponUse[gun.TypeId] ?? 0) + 1;

    if (!wrist && a.bonus) {
      power *= a.bonus.weaponFactor;
      if (w === a.main) {
        power *= a.bonus.mainFactor;
        wait *= a.bonus.interval;
      }
    }
    if (!wrist && w === 9) {
      a.slash = 0.35;
      const stock = a.reserve[w] ?? 0;
      a.ammo[w] = stock > 0 ? 1 : 0;
      if (stock > 0) a.reserve[w] = stock - 1;
      a.wait = wait;
      if (pl) {
        shots++;
        snd('blade');
      }
      const victim = P.filter(
        (b) =>
          b.r !== a.r &&
          !b.dead &&
          Math.abs(b.y - a.y) < 49 &&
          (b.x - a.x) * a.face >= -8 &&
          hypot(b.x - a.x, b.y - a.y) <= gun.Range * unit &&
          !block(a.x, a.y - 30, b.x, b.y - 30, level),
      ).sort((l, r) => abs(l.x - a.x) - abs(r.x - a.x))[0];
      if (
        !victim &&
        objective?.crates.some(
          (z) =>
            !z.ready &&
            hypot(z.x - a.x, z.y - a.y) < gun.Range * unit &&
            (z.x - a.x) * a.face >= -8 &&
            !block(a.x, a.y - 30, z.x, z.y - 22, level) &&
            strikeCrate(objective, z.x, z.y - 22, power, 0, fx, level),
        )
      )
        return;
      if (victim) {
        if (pl) hits++;
        damage(victim, a, power, false, {
          x: a.x,
          y: a.y - 32,
          tech: gun.Technology,
          fixedVariant: gun.fixedVariant,
          n: power,
        });
        victim.u += a.face * (gun.BulletDescription.includes('Hammer') ? 465 : 230);
        if (victim.inv <= 0 && gun.BulletDescription.includes('Taser')) victim.jam = max(victim.jam, 0.55);
      }
      return;
    }
    if (wrist) {
      power = 175 * (a.bonus?.wristPower ?? 1);
      speed = 740;
    } else {
      a.ammo[w] = (a.ammo[w] ?? 0) - 1;
      a.wait = wait;
    }
    a.flash = 0.06;
    if (!rocket && w !== 5 && w !== 7)
      events.push({
        x: a.x + 10 * a.face,
        y: a.y - lineOfFire(a),
        age: 0,
        type: 'case',
        angle: a.ang,
        weapon: w,
        vx: -a.face * (90 + rand() * 65),
        vy: -110 - rand() * 64,
      });
    a.recoil = rocket ? 9 : ([5.3, 9, 8.5, 4.45, 5.75, 3.8, 9, 1.5, 4.2, 0][w] ?? 0);
    if (pl) shake = rocket || w === 1 ? 4 : 1.7;
    if (abs(a.x - view.X - 640 / view.zoom) < 810) {
      snd(rocket ? 'rocket' : gun.subclass, {
        dx: a.x - p.x,
        dy: a.y - p.y,
        remote: !pl,
        pitch: 1 + ((gun.TypeId % 7) - 3) * 0.013,
      });
    }
    const physics: Partial<BallisticProfile> = wrist ? {} : ballistics(gun);
    const pierceChance = a.bonus?.pierce;
    for (let i = 0; i < (!rocket && w === 2 ? 8 : 1); i++) {
      const ang =
        a.ang +
        ((rand() - 0.5) *
          (w === a.main && !wrist ? (a.bonus?.spread ?? 1) : 1) *
          ((pl ? 0 : 0.14 - 0.003 * (a.botLevel ?? 1)) + (wrist ? 0 : scatter(gun)))) /
          1.3078062542 ** stacks(a, 'precision');
      if (pl && !wrist) shots++;
      B.push({
        x: a.x,
        y: a.y - lineOfFire(a),
        age: 0,
        a,
        ...physics,
        pierce: !rocket && w !== 5 && pierceChance && rand() < pierceChance ? 1 : physics.pierce,
        tracer: a.gear?.tracer,
        u: cos(ang) * speed,
        v: sin(ang) * speed,
        l: wrist ? 1.45 : gun.Range / gun.BulletSpeed,
        n: power / (!rocket && w === 2 ? 8 : 1),
        tech: wrist ? null : gun.Technology,
        fixedVariant: !wrist && gun.fixedVariant,
        rocket,
        weapon: wrist ? 6 : w,
        wrist,
      });
    }
  }

  const field = systems({ P, B, events, fx, snd, damage, boom, roll: rand });
  const projectiles: ProjectileStepOptions = {
    B,
    P,
    p,
    W,
    level,
    objective,
    field,
    snd,
    fx,
    damage,
    boom,
    events,
    running: () => phase === 1,
    hit: () => hits++,
  };
  function restart(): void {
    B.length = F.length = field.devices.length = events.length = 0;
    for (const a of P) {
      if (a.robot && round) configureRobot(a, round);
      a.deploy = a.rocket = 0;
      a.activeCD = [0, 0];
      a.streak = 0;
      a.lastKill = null;
      spawn(a);
    }
  }
  function update(d: number, command: MatchCommand = {}): void {
    if (phase !== 1) return;
    const { K = {}, mx = 640, my = 360, fire, shield, jump } = command;
    let swap = command.swap;
    const spawnChoice = command.spawnChoice;
    if (
      !trial &&
      typeof spawnChoice === 'number' &&
      Number.isInteger(spawnChoice) &&
      spawnChoice >= 0 &&
      spawnChoice < level.spawns.length
    ) {
      p.spawnIndex = spawnChoice;
      snd('route');
    }
    if (trial) {
      if (K.KeyA || K.KeyD || K.KeyW || K.Space || jump) trial.started = true;
      t = trial.elapsed;
      p.inv = 0;
    } else {
      d = min(d, t);
      t = max(0, t - d);
    }
    if (surge && phase === 1) {
      surgeTimer -= d;
      if (surgeTimer <= surge.warning && !surgeWarned) {
        surgeWarned = true;
        announce('ТУРБИНЫ   /   СБРОС ДАВЛЕНИЯ', -1);
        snd('lost', { gain: 0.55 });
      }
      if (surgeTimer <= 0) {
        surgeTimer = surge.interval;
        surgeWarned = false;
        const turbineX = W / 2;
        events.push({ type: 'pulse', x: turbineX, y: 636, age: 0, team: -1, tint: '#ffc46b' });
        shake = max(shake, 5);
        snd('shatter', { gain: 0.42 });
        // A pressure drop sweeps both teams. Crouching braces a fighter against
        // it; everyone else takes shield/health damage and is thrown outward.
        for (const a of P) {
          if (a.dead || a.inv > 0 || a.crouch >= 0.55) continue;
          damage(a, a, surge.damage, false, {
            x: turbineX,
            y: 636,
            tech: 'plasma',
            dot: true,
          });
          a.u += (a.x <= turbineX ? -1 : 1) * surge.push;
        }
      }
    }
    if (round?.waiting) {
      roundStep(round, P, score, d, restart, announce, boom);
      if (!t) {
        if (round.siege) score[1] = 5;
        finish();
      }
      return;
    }
    if (control && !trial) {
      planObjectives(control, P, d, command.order);
      if (command.order) snd(control.order ? 'route' : 'clear');
    }
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i];
      if (!event) continue;
      event.age += d;
      if (event.age > 1.15) events.splice(i, 1);
    }
    mark -= d;
    confirm = max(0, confirm - d);
    shake = max(0, shake - 21 * d);
    hurt -= d;
    feed = feed.filter((m) => (m.l -= d) > 0);
    for (const a of P) {
      for (let index = 0; index < 2; index++) a.activeCD[index] = Math.max(0, (a.activeCD[index] ?? 0) - d);
      if (a.dead) {
        if (a.robot === 'jammer') jammerTimers.set(a, JAMMER_WINDUP);
        if (a === p && typeof swap === 'number' && Number.isInteger(swap) && swap >= 1 && swap <= 3)
          a.spawnIndex = swap - 1;
        a.rocket -= d;
        a.deploy -= d;
        // Fall to the lower deck before fading out.
        if (!a.ground) {
          a.v = min(800, a.v + 1510 * d);
          a.u = 0;
          collide(a, d);
        }
        if (a.out) {
          a.dead = max(0.01, a.dead - d);
          continue;
        }
        a.dead -= d;
        if (a.dead <= 0) spawn(a);
        continue;
      }
      for (const key of TIMED_FIELDS) a[key] -= d;
      tickEffects(a, d, damage, fx);
      if (a.dead) continue;
      if (a.robot === 'jammer') {
        const pulse = jammerPulse(a, P, jammerTimers.get(a) ?? JAMMER_WINDUP, d);
        jammerTimers.set(a, pulse.timer);
        if (pulse.targets.length) {
          for (const b of pulse.targets) b.jam = max(b.jam, JAMMER_DURATION);
          events.push({ type: 'pulse', x: a.x, y: a.y - 34, age: 0, team: a.r, tint: '#b28cff' });
          snd('lost', { dx: a.x - p.x, dy: a.y - p.y, gain: 0.9, remote: true });
          if (pulse.targets.includes(p)) {
            hurt = max(hurt, 0.22);
            shake = max(shake, 2.2);
            announce('ГЛУШИТЕЛЬ   /   СБОЙ ОГНЯ', 1);
          }
        }
      }
      a.recoil = max(0, a.recoil - d * 65);
      if (a.delay <= 0) a.armor = min(a.cap, a.armor + d * 48);
      const pl = a === p;
      let dir = +!!K.KeyD - +!!K.KeyA;
      let j = K.KeyW || K.Space;
      let press = jump;
      let s = fire;
      let q = shield;
      let down = K.KeyS;
      let dx = view.X + mx / view.zoom - a.x;
      let dy = view.Y + my / view.zoom - a.y + lineOfFire(a);
      if (pl && !trial) {
        if (dir || j || press || s || q || K.KeyG || K.KeyF || swap) activity = 4;
        if (activity > 0) activeSeconds += d;
        activity = Math.max(0, activity - d);
      }
      if (pl && swap) {
        const slots = rack(a);
        const w =
          slots[swap === 6 || swap === -1 ? (slots.indexOf(a.gun) + (swap === 6 ? 1 : 4)) % 5 : swap - 1];
        if (w !== undefined && slots.includes(w) && w !== a.gun) {
          a.gun = w;
          a.reload = 0;
          a.wait = a.switchTime = a.bonus?.switchDuration ?? 0.25;
          snd('draw');
        }
        swap = false;
      }

      if (!pl) {
        const cmd = think(a, P, t, rand);
        if (objective) guideRunner(objective, a, cmd, score);
        ({ dx, dy, dir, j, press, s, q, down } = control ? steer(a, t, cmd) : cmd);
      }
      a.ang = atan2(dy, dx);
      a.face = dx < 0 ? -1 : 1;

      move(a, d, { pl, dir, j, press, down, K, fx, snd });
      if (a.wall) {
        a.face = a.x < W / 2 ? 1 : -1;
        a.ang = atan2(dy, a.face * abs(dx));
      }
      if (trial) continue;
      const gun = model(a, a.gun);
      const center = centerSpawn(level);
      const nearSpawn =
        a.r === 2
          ? hypot(a.x - center[0], a.y - center[1]) < 120
          : level.spawns.some(([x, y], i) => hypot(a.x - (a.r ? W - x : x), a.y - y) < (i ? 80 : 130));
      a.nearSpawn = nearSpawn;
      if (nearSpawn && a.stockTime <= 0 && (pl ? K.KeyE : !a.reserve[a.main])) {
        replenish(a);
        a.stockTime = 3;
        if (pl) {
          announce('БОЕЗАПАС ПОПОЛНЕН', 0);
          snd('rearm');
        }
      }
      if (a.stun > 0) continue;
      if (pl) {
        for (const [i, key] of (['KeyZ', 'KeyX'] as const).entries())
          if (K[key] && activate(a, i)) {
            announce(i ? 'ВОССТАНОВЛЕНИЕ' : 'ФОРСАЖ ОРУЖИЯ', 0);
            snd(i ? 'recover' : 'overdrive');
          }
        const sets = a.bonus?.presets;
        if (K.KeyB && a.nearSpawn && a.stockTime <= 0 && sets?.length) {
          const nextKit = ((a.selectedKit ?? -1) + 1) % sets.length;
          a.selectedKit = nextKit;
          const pack = required(sets[nextKit], 'preset');
          const hp = a.hp / a.max,
            shield = a.armor / a.cap;
          const career = validWeaponRole(a.weaponRole);
          const nextRole = career ? careerRole(a.h, pack.bonus.role) : pack.bonus.role;
          // Real presets were validated and snapshotted in the hangar. Recheck
          // their class before applying so a stale kit cannot bypass the rack.
          if (career && nextRole !== pack.bonus.role) continue;
          Object.assign(a, career ? classKit(pack.kit, nextRole) : loadout(pack.kit));
          a.bonus = { ...pack.bonus, presets: sets };
          a.role = nextRole;
          a.max = a.bonus.max;
          a.cap = a.bonus.cap;
          a.hp = hp * a.max;
          a.armor = shield * a.cap;
          a.stockTime = 3;
          a.gun = a.main;
          a.wait = 0.35;
          replenish(a);
          announce('КОМПЛЕКТ ' + pack.number, 0);
          continue;
        }
      }
      if (a.reload > 0) {
        const duration = gun.ReloadTime * reloadScale(a);
        a.reload -= d;
        if (pl)
          for (const [phasePoint, cue] of RELOAD_CUES) {
            const point = (1 - phasePoint) * duration;
            if (a.reload <= point && a.reload + d > point) snd(cue);
          }
        if (a.reload <= 0) {
          const loaded = a.ammo[a.gun] ?? 0;
          const spare = a.reserve[a.gun] ?? 0;
          const count = min(gun.ClipSize - loaded, spare);
          a.ammo[a.gun] = loaded + count;
          a.reserve[a.gun] = spare - count;
          if (pl) snd('lock');
        }
      } else if (
        a.gun !== 9 &&
        (a.reserve[a.gun] ?? 0) > 0 &&
        (!a.ammo[a.gun] || (pl && K.KeyR && (a.ammo[a.gun] ?? 0) < gun.ClipSize))
      ) {
        a.reload = gun.ReloadTime * reloadScale(a);
        if (pl) snd('release');
      } else if (a.jam <= 0 && a.wait <= 0 && s && (a.ammo[a.gun] ?? 0) > 0) shoot(a, false);
      if (q || (pl && K.KeyF)) field.wrist(a, shoot);
      if (
        pl
          ? K.KeyG
          : a.inv <= 0 &&
            ((a.objective && inside(a, a.objective)) ||
              (a.patient
                ? hypot(a.patient.x - a.x, a.patient.y - a.y) < 120
                : a.target && abs(a.target.x - a.x) < 450))
      )
        field.deploy(a);
    }
    if (trial) {
      const z = checkpoint(trial, required(control, 'control'), p, d);
      if (z) {
        snd(trial.finished ? 'victory' : 'check', {
          pitch: trial.finished ? 1 : 1 + trial.splits.length * 0.06,
        });
        fx(z.x, z.y - 30, blue, 28, 139);
        events.push({
          type: 'pulse',
          x: z.x,
          y: z.y - 5,
          team: 0,
          age: 0,
          tint: blue,
        });
        if (trial.finished) finish();
      }
    }
    field.update(d);
    if (!advanceProjectiles(d, projectiles)) return;
    F = F.filter((f) => {
      f.x += f.u * d;
      f.y += f.v * d;
      f.v += 730 * d;
      return (f.l -= d) > 0;
    });
    if (
      control &&
      !trial &&
      updateControl(
        control,
        P,
        score,
        d,
        (z) => {
          const team = z.owner;
          const color = team ? red : blue;
          feed.unshift({
            txt: z.id + (team ? '    ПОТЕРЯНА' : '    ПОД КОНТРОЛЕМ'),
            l: 3.4,
            r: team,
          });
          feed.length = min(4, feed.length);
          snd(team ? 'lost' : 'capture');
          if (abs(z.x - p.x) < 680) {
            fx(z.x, z.y - 8, color, 16, 112);
            events.push({
              type: 'pulse',
              x: z.x,
              y: z.y - 5,
              team,
              age: 0,
              tint: color,
            });
          }
        },
        scoreLimit,
      )
    )
      finish();
    if (control) {
      for (const r of [0, 1]) {
        const current = score[r] ?? 0;
        const percent = current >= 900 ? 90 : current >= 500 ? 50 : 0;
        const milestone = control.milestones[r] ?? 0;
        if (percent > milestone) {
          control.milestones[r] = percent;
          announce((r ? 'ВРАГ' : 'СОЮЗНИКИ') + ' • ' + percent + '%', r);
          snd(r ? 'lost' : 'capture');
        }
      }
    }
    if (objective && objectiveStep(objective, P, score, d, announce, rand, scoreLimit)) finish();
    if (round && roundStep(round, P, score, d, restart, announce, boom)) finish();
    if (!trial && t <= 1e-9) {
      if (round?.siege && (score[0] ?? 0) < 5) score[1] = 5;
      t = 0;
      finish();
    }
    if (round?.waiting) {
      shake = hurt = mark = 0;
      B.length = F.length = events.length = 0;
    }
    const observer = p.out && P.find((a) => !a.r && !a.dead);
    follow(view, observer || p, d, mx, my, command.zoom);
  }

  return {
    step: update,
    get state(): MatchState {
      return {
        P,
        B,
        F,
        p,
        score,
        level,
        gameType: modeType,
        trial,
        control,
        objective,
        round,
        captures: p.captures,
        t,
        ...view,
        events,
        devices: field.devices,
        kills: p.kills,
        id,
        damage: p.damage,
        support: p.support,
        heads,
        builds: p.builds,
        deaths: p.deaths,
        shake,
        hurt,
        mark,
        feed,
        shots,
        activeSeconds,
        weaponUse: { ...weaponUse },
        hits,
        mode: phase,
        modeSeconds: seconds,
        modeLimit: scoreLimit,
        killMark: confirm,
        ...(surge ? { surge: { timer: max(0, surgeTimer), warning: surgeWarned } } : {}),
      };
    },
  };
}
