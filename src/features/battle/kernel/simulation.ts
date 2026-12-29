import { validWeaponRole } from '../../arsenal/access';
import { classKit, careerRole } from '../../roster/classes';
import { advanceProjectiles } from '../combat/projectiles';
import { createRoster } from '../match/roster';
import { newTrial, checkpoint } from '../modes/trial';
import { grenadeStun } from '../combat/status';
import { rounds, roundStep, configureRobot, bossKindFor, isBossRobot, TITAN_RULES } from '../modes/rounds';
import type { HydraVolley, TitanShot, WardenVolley } from '../modes/rounds';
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
import { Rng } from '../../../core/Rng';
import { required } from '../match/model';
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
} from '../match/model';

const { sin, cos, hypot, atan2, abs, min, max } = Math;

/**
 * One network-safe sample of a human seat. Coordinates are world-space; the
 * legacy screen/camera mapping lives only in the match adapter. Missing or
 * non-finite values are neutral (movement 0, aim keeps current facing).
 */
export interface SeatInput {
  /** Horizontal axis in [-1, 1]: negative moves left, positive moves right. */
  readonly move?: number;
  /** World-space aim point. The bore offset is applied by the rules, not the caller. */
  readonly aimX?: number;
  readonly aimY?: number;
  /** Trigger held: fires primary weapon when the weapon lets it. */
  readonly fire?: boolean;
  /** Wrist device trigger (legacy "shield" command). */
  readonly shield?: boolean;
  /** Jump press edge: jump, double jump, wall kick or hero dash. */
  readonly jump?: boolean;
  /** Hold to jet/ascend (legacy KeyW or Space held). */
  readonly jet?: boolean;
  /** Held upward modifier for aimed dashes (legacy KeyW); combine with `jet` for the KeyW behaviour. */
  readonly up?: boolean;
  /** Held crouch modifier (legacy KeyC). */
  readonly crouch?: boolean;
  /** Held downward direction: low posture, descend while jetting, downward dash. */
  readonly down?: boolean;
  readonly reload?: boolean;
  /** Weapon rack slot 1..5, or 6 / -1 to cycle. While dead 1..3 selects a respawn point. */
  readonly swap?: number | false;
  /** Rearm at a spawn point (legacy KeyE). */
  readonly interact?: boolean;
  /** Hero ability slot Z. */
  readonly overload?: boolean;
  /** Hero ability slot X. */
  readonly recover?: boolean;
  /** Cycle a saved preset while at a spawn point (legacy KeyB). */
  readonly preset?: boolean;
  /** Deploy the station / device (legacy KeyG). */
  readonly deploy?: boolean;
  /** Held wrist block modifier (legacy KeyF). */
  readonly wrist?: boolean;
  /** Team-level domination order; the lowest seated human that supplies one owns it for the tick. */
  readonly order?: number | boolean;
  /** Spawn point index chosen by this human seat. */
  readonly spawnChoice?: number;
}

/** Inputs keyed by fighter index in the roster (the seat id). */
export type SeatInputs = Readonly<Record<number, SeatInput | undefined>>;

export interface SimulationHumanSeat {
  readonly index: number;
  readonly callsign?: string;
}

/** Presentation-only camera command for the legacy adapter. */
export interface SimulationCamera {
  readonly mx?: number;
  readonly my?: number;
  readonly zoom?: number;
}

/** Internal constructor shared by the legacy match adapter and the network kernel. */
export interface SimulationOptions {
  readonly id: number;
  readonly random: () => number;
  readonly cls?: number;
  readonly snd?: Sound;
  readonly kit?: LoadoutOptions;
  readonly bonus?: CombatBonus;
  readonly gameType?: string;
  readonly levelId?: unknown;
  readonly course?: TrialCourse | null;
  readonly modifiers?: MatchModifiers;
  /** Roster indexes driven by humans. Every other fighter keeps the existing bot AI. */
  readonly humans?: readonly SimulationHumanSeat[];
  /** When false, camera follow, audio and particles are skipped. */
  readonly presentation?: boolean;
}

export interface MatchSimulation {
  step(d: number, inputs?: SeatInputs, camera?: SimulationCamera): void;
  readonly state: MatchState;
  /** Live camera state used only by the legacy adapter to map screen aim before a tick. */
  readonly view: View;
  readonly humans: readonly number[];
  readonly finished: boolean;
}

const EMPTY_INPUT: SeatInput = {};
const COSMETIC_SEED = 0x51f15e;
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
interface WardenFan {
  /** Plasma bolts in one aimed fan. */
  readonly bolts: number;
  /** Half-angle of the fan in radians. */
  readonly half: number;
  /** Yaw step between the volleys of one sweep in radians. */
  readonly sweep: number;
  readonly speed: number;
  readonly damage: number;
  readonly life: number;
}
/**
 * Warden plasma patterns per boss phase. Phase I is one narrow aimed fan,
 * phase II sweeps three fans across the locked point, phase III sweeps five
 * faster fans. Bolts are finite, physical projectiles: cover and movement dodge them.
 */
const WARDEN_FANS: Readonly<Record<1 | 2 | 3, WardenFan>> = {
  1: { bolts: 5, half: 0.22, sweep: 0, speed: 560, damage: 30, life: 1.5 },
  2: { bolts: 5, half: 0.19, sweep: 0.26, speed: 580, damage: 26, life: 1.45 },
  3: { bolts: 5, half: 0.17, sweep: 0.19, speed: 600, damage: 24, life: 1.4 },
};
const WARDEN_NOVA = { speed: 470, damage: 22, life: 1.15 } as const;
/** Hydra energy rings/spiral and rocket-salvo tuning (hydraVolley materialises them). */
const HYDRA_ENERGY = {
  ring: { bolts: 10, twist: Math.PI / 10, speed: 430, damage: 20, life: 1.5 },
  spiral: { bolts: 8, twist: Math.PI / 12, speed: 470, damage: 22, life: 1.45 },
} as const;
const HYDRA_ROCKET = { damage: 70, offsets: [-110, 0, 110], flight: [0.94, 1, 1.06], gravity: 860 } as const;
/** Titan authored shots: gold pierce railgun slugs and ground-hugging seismic waves. */
const TITAN_STRIKE = {
  weapon: 8,
  tracer: 1,
  railDamage: 85,
  railSpeed: 2400,
  railLife: 1.6,
  railPierce: 10,
  shockDamage: 40,
  shockSpeed: 560,
  shockLife: 2.5,
  shockLift: 9,
} as const;

export function createMatchSimulation(options: SimulationOptions): MatchSimulation {
  const {
    id,
    random: rand,
    cls = 0,
    snd = () => {},
    kit,
    bonus,
    gameType = TEAM,
    levelId,
    course = null,
    modifiers,
    presentation = true,
  } = options;
  const humanList = (options.humans ?? [{ index: 0 }]).map((seat) => seat.index).sort((a, b) => a - b);
  const humanSeats = new Set(humanList);
  const cosmeticRandom = new Rng(COSMETIC_SEED);
  const modeType: GameMode = course ? DOMINATION : normalizeMode(gameType);
  const level = getLevel(levelId);
  const W = level.width ?? defaultWidth;
  const control: DominationControl | null = modeType === DOMINATION ? createControl(level) : null;
  const trial: TrialRun | null = course ? newTrial(required(control, 'control'), course.best) : null;
  const objective: Objective | null = createObjective(modeType, level, rand);
  const round: RoundState | null = rounds(
    modeType,
    bonus?.difficulty,
    bossKindFor(level.id, bonus?.difficulty ?? 0),
  );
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
      kit,
      level,
      W,
      humans: humanSeats,
    });
    for (const seat of options.humans ?? []) {
      const fighter = P[seat.index];
      if (fighter && seat.callsign !== undefined) fighter.name = seat.callsign;
    }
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
    if (!presentation) return;
    for (let i = 0; i < n; i++)
      F.push({
        x,
        y,
        f,
        u: (cosmeticRandom.next() - 0.5) * s * 2,
        v: (cosmeticRandom.next() - 0.68) * s * 2,
        l: 0.1 + cosmeticRandom.next() * 0.32,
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
    n *= Math.max(0.35, 1 - 0.041 * (stacks(a, 'defense') - stacks(a, 'vulnerability')));
    n *= 1 - (a.bonus?.resist?.[element(impact.tech ?? 'physical')] ?? 0);
    if (!(n > 0)) return;
    const carapace = round && !ally && a.robot === 'hydra' ? round.hydra : null;
    if (carapace && carapace.carapace > 0) {
      // The active Hydra head's carapace eats every hostile hit before the hull.
      const applied = min(n, carapace.carapace);
      carapace.carapace = max(0, carapace.carapace - n);
      if (b === p) {
        mark = 0.15;
        snd(head ? 'head' : 'hit');
      }
      b.damage += applied;
      a.attackers.set(b, t);
      if (b === p && head) heads++;
      const incoming =
        impact !== b &&
        impact.u !== null &&
        impact.u !== undefined &&
        impact.v !== null &&
        impact.v !== undefined
          ? atan2(impact.v, -impact.u)
          : 0;
      a.shieldAngle = incoming;
      a.shieldFlash = 0.26;
      a.shieldBroken = carapace.carapace <= 0;
      a.hit = 0.13;
      fx(a.x, a.y - 35, a.shieldBroken ? '#ffd27a' : '#d6a6ff', a.shieldBroken ? 16 : 8, 175);
      if (b === p && a.shieldBroken) snd('shatter', { gain: 0.82 });
      return;
    }
    if (round && !ally && a.robot === 'titan' && round.titan) {
      // Titan's seal: cool armor plates halve direct damage; an open overheat
      // window multiplies it instead. Phase thresholds strip the plating.
      const phase = round.bossPhase ?? 1;
      n *= round.titan.overheated ? (TITAN_RULES.hot[phase] ?? 1.3) : (TITAN_RULES.armor[phase] ?? 0.55);
    }
    if (b === p && !ally) {
      mark = 0.15;
      snd(head ? 'head' : 'hit');
    }
    if (a === p) {
      hurt = 0.28;
      shake = 3;
    }
    if (a.guard > 0) n *= 0.55;
    const applied = min(n, a.hp + a.shield);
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
    const loss = min(a.shield, n);
    a.shield -= loss;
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
      a.shieldBroken = a.shield === 0;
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
        if (isBossRobot(a.robot)) b.bosses = (b.bosses ?? 0) + 1;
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
    const wait = gun.FireRate;
    let power = gun.Damage,
      speed = gun.BulletSpeed * unit;
    const pl = a === p;
    const human = humanSeats.has(a.i);
    const rocket = wrist || w === 6;
    if (pl && !wrist) weaponUse[gun.TypeId] = (weaponUse[gun.TypeId] ?? 0) + 1;

    if (!wrist && a.bonus) {
      power *= a.bonus.weaponFactor;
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
      power = 175;
      speed = 740;
    } else {
      a.ammo[w] = (a.ammo[w] ?? 0) - 1;
      a.wait = wait;
    }
    a.flash = 0.06;
    if (presentation && !rocket && w !== 5 && w !== 7)
      events.push({
        x: a.x + 10 * a.face,
        y: a.y - lineOfFire(a),
        age: 0,
        type: 'case',
        angle: a.ang,
        weapon: w,
        vx: -a.face * (90 + cosmeticRandom.next() * 65),
        vy: -110 - cosmeticRandom.next() * 64,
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
    for (let i = 0; i < (!rocket && w === 2 ? 8 : 1); i++) {
      const ang =
        a.ang +
        ((rand() - 0.5) *
          (w === a.main && !wrist ? (a.bonus?.spread ?? 1) : 1) *
          ((human ? 0 : 0.14 - 0.003 * (a.botLevel ?? 1)) + (wrist ? 0 : scatter(gun)))) /
          1.3078062542 ** stacks(a, 'precision');
      if (pl && !wrist) shots++;
      B.push({
        x: a.x,
        y: a.y - lineOfFire(a),
        age: 0,
        a,
        ...physics,
        pierce: physics.pierce,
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

  function wardenBolt(boss: Fighter, angle: number, speed: number, damage: number, life: number): void {
    B.push({
      a: boss,
      x: boss.x,
      y: boss.y - lineOfFire(boss),
      age: 0,
      u: cos(angle) * speed,
      v: sin(angle) * speed,
      l: life,
      n: damage,
      weapon: 0,
      tech: 'plasma',
      device: true,
    });
  }
  function wardenVolley(volley: WardenVolley): void {
    const { boss, phase } = volley;
    const muzzleX = boss.x,
      muzzleY = boss.y - lineOfFire(boss);
    if (volley.pattern === 'nova') {
      const angle = (Math.PI * 2 * volley.shot) / Math.max(1, volley.shots) - Math.PI / 2;
      wardenBolt(boss, angle, WARDEN_NOVA.speed, WARDEN_NOVA.damage, WARDEN_NOVA.life);
      if (volley.shot === 0) {
        events.push({ type: 'pulse', x: muzzleX, y: muzzleY, age: 0, team: 1, tint: '#62f4de' });
        snd('overdrive', { dx: boss.x - p.x, dy: boss.y - p.y, remote: true, gain: 0.9 });
      }
      return;
    }
    const fan = WARDEN_FANS[phase === 2 ? 2 : phase === 3 ? 3 : 1];
    const base = atan2(volley.y - muzzleY, volley.x - muzzleX);
    const yaw = fan.sweep * (volley.shot - (volley.shots - 1) / 2);
    for (let i = 0; i < fan.bolts; i++)
      wardenBolt(
        boss,
        base + yaw + fan.half * ((2 * i) / (fan.bolts - 1) - 1),
        fan.speed,
        fan.damage,
        fan.life,
      );
    events.push({ type: 'pulse', x: muzzleX, y: muzzleY, age: 0, team: 1, tint: '#62f4de' });
    fx(muzzleX + cos(base) * 26, muzzleY + sin(base) * 26, '#8ff7e8', 7, 150);
    snd('wrist', {
      dx: boss.x - p.x,
      dy: boss.y - p.y,
      remote: true,
      gain: 0.85,
      pitch: 1 + 0.06 * volley.shot,
    });
  }
  function hydraVolley(volley: HydraVolley): void {
    const { boss } = volley;
    const muzzleX = boss.x,
      muzzleY = boss.y - lineOfFire(boss);
    if (volley.pattern === 'rockets') {
      // Armed arc rockets: each lands on its deterministic offset around the
      // locked point and detonates through the regular rocket `boom` path.
      const landingX = volley.x + (HYDRA_ROCKET.offsets[volley.shot] ?? 0);
      const flight = HYDRA_ROCKET.flight[volley.shot] ?? 1;
      B.push({
        a: boss,
        x: muzzleX,
        y: muzzleY,
        age: 0,
        u: (landingX - muzzleX) / flight,
        v: (volley.y - muzzleY - 0.5 * HYDRA_ROCKET.gravity * flight * flight) / flight,
        l: flight,
        n: HYDRA_ROCKET.damage,
        weapon: 6,
        tech: 'plasma',
        rocket: true,
        arc: true,
        device: true,
      });
      events.push({ type: 'pulse', x: muzzleX, y: muzzleY, age: 0, team: 1, tint: '#ff8bd8' });
      fx(muzzleX, muzzleY, '#ff9be6', 6, 130);
      snd('rocket', {
        dx: boss.x - p.x,
        dy: boss.y - p.y,
        remote: true,
        gain: 0.82,
        pitch: 0.9 + 0.04 * volley.shot,
      });
      return;
    }
    const spiral = volley.pattern === 'spiral';
    const spec = spiral ? HYDRA_ENERGY.spiral : HYDRA_ENERGY.ring;
    const turn = spiral ? spec.twist * volley.shot : spec.twist * (volley.shot === 1 ? 1 : 0);
    for (let i = 0; i < spec.bolts; i++) {
      const angle = (Math.PI * 2 * i) / spec.bolts + spec.twist + turn;
      B.push({
        a: boss,
        x: muzzleX,
        y: muzzleY,
        age: 0,
        u: cos(angle) * spec.speed,
        v: sin(angle) * spec.speed,
        l: spec.life,
        n: spec.damage,
        weapon: 4,
        tech: 'energy',
        device: true,
      });
    }
    events.push({ type: 'pulse', x: muzzleX, y: muzzleY, age: 0, team: 1, tint: '#c28bff' });
    fx(muzzleX, muzzleY, '#e2b0ff', 9, 170);
    snd('wrist', {
      dx: boss.x - p.x,
      dy: boss.y - p.y,
      remote: true,
      gain: 0.8,
      pitch: 0.86 + 0.04 * volley.shot,
    });
  }

  function titanVolley(shot: TitanShot): void {
    const { boss } = shot;
    const muzzleX = boss.x,
      muzzleY = boss.y - lineOfFire(boss);
    if (shot.pattern === 'rail') {
      // A gold piercing slug flies along the locked torso-height lane. Any jump
      // lifts the hitbox above it; cover blocks it like every projectile.
      const dir = shot.x < boss.x ? -1 : 1;
      B.push({
        a: boss,
        x: boss.x + dir * 24,
        y: shot.y,
        age: 0,
        u: dir * TITAN_STRIKE.railSpeed,
        v: 0,
        l: TITAN_STRIKE.railLife,
        n: TITAN_STRIKE.railDamage,
        weapon: TITAN_STRIKE.weapon,
        tracer: TITAN_STRIKE.tracer,
        device: true,
        pierce: TITAN_STRIKE.railPierce,
      });
      events.push({ type: 'pulse', x: muzzleX, y: muzzleY, age: 0, team: 1, tint: '#ffd36b' });
      fx(muzzleX + dir * 10, muzzleY, '#ffe1a1', 14, 280);
      snd('overdrive', {
        dx: boss.x - p.x,
        dy: boss.y - p.y,
        remote: true,
        gain: 0.85,
        pitch: 0.82,
      });
      return;
    }
    // Seismic strike: a local foot blast pushes nearby players and two
    // ground-hugging waves roll left and right; only jumping/jetting clears them.
    const floor = boss.y - TITAN_STRIKE.shockLift;
    for (const dir of [-1, 1]) {
      B.push({
        a: boss,
        x: boss.x + dir * 20,
        y: floor,
        age: 0,
        u: dir * TITAN_STRIKE.shockSpeed,
        v: 0,
        l: TITAN_STRIKE.shockLife,
        n: TITAN_STRIKE.shockDamage,
        weapon: TITAN_STRIKE.weapon,
        tracer: TITAN_STRIKE.tracer,
        device: true,
      });
    }
    events.push({ type: 'pulse', x: boss.x, y: boss.y - 6, age: 0, team: 1, tint: '#ffb347' });
    fx(boss.x, boss.y - 6, '#ffcf7a', 18, 240);
    snd('shatter', { dx: boss.x - p.x, dy: boss.y - p.y, remote: true, gain: 0.62 });
    boom({
      x: boss.x,
      y: boss.y - 20,
      n: TITAN_RULES.quakeDamage,
      radius: TITAN_RULES.quakeRadius,
      a: boss,
      tech: 'physical',
    });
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
  function seatFor(a: Fighter, inputs: SeatInputs | undefined): SeatInput {
    return (humanSeats.has(a.i) ? inputs?.[a.i] : undefined) ?? EMPTY_INPUT;
  }
  function teamOrder(inputs: SeatInputs | undefined): number | boolean | undefined {
    for (const index of humanList) {
      const order = inputs?.[index]?.order;
      if (order !== undefined) return order;
    }
    return undefined;
  }
  function humanStarted(inputs: SeatInputs | undefined): boolean {
    for (const index of humanList) {
      const input = inputs?.[index];
      if (!input) continue;
      if (
        (typeof input.move === 'number' && Number.isFinite(input.move) && input.move !== 0) ||
        input.jet ||
        input.jump
      )
        return true;
    }
    return false;
  }
  function update(d: number, inputs: SeatInputs = {}, camera: SimulationCamera = {}): void {
    if (phase !== 1) return;
    const { mx = 640, my = 360, zoom } = camera;
    const order = teamOrder(inputs);
    if (!trial) {
      for (const index of humanList) {
        const spawnChoice = inputs[index]?.spawnChoice;
        if (
          typeof spawnChoice === 'number' &&
          Number.isInteger(spawnChoice) &&
          spawnChoice >= 0 &&
          spawnChoice < level.spawns.length
        ) {
          const a = P[index];
          if (a) {
            a.spawnIndex = spawnChoice;
            if (a === p) snd('route');
          }
        }
      }
    }
    if (trial) {
      if (humanStarted(inputs)) trial.started = true;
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
      roundStep(round, P, score, d, restart, announce, boom, wardenVolley, hydraVolley, titanVolley);
      if (!t) {
        if (round.siege) score[1] = 5;
        finish();
      }
      return;
    }
    if (control && !trial) {
      planObjectives(control, P, d, order);
      if (order) snd(control.order ? 'route' : 'clear');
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
      const human = humanSeats.has(a.i);
      const pl = a === p;
      const seat = seatFor(a, inputs);
      for (let index = 0; index < 2; index++) a.activeCD[index] = Math.max(0, (a.activeCD[index] ?? 0) - d);
      if (a.dead) {
        if (a.robot === 'jammer') jammerTimers.set(a, JAMMER_WINDUP);
        if (
          human &&
          typeof seat.swap === 'number' &&
          Number.isInteger(seat.swap) &&
          seat.swap >= 1 &&
          seat.swap <= 3
        )
          a.spawnIndex = seat.swap - 1;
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
      if (a.delay <= 0) a.shield = min(a.shieldCap, a.shield + d * 48);
      let dir = 0;
      let j = false;
      let press = false;
      let s = false;
      let q = false;
      let down = false;
      let up = false;
      let crouchKey = false;
      let interact = false;
      const swap = seat.swap;
      let dx = 0;
      let dy = 0;
      if (human) {
        dir =
          typeof seat.move === 'number' && Number.isFinite(seat.move)
            ? Math.max(-1, Math.min(1, seat.move))
            : 0;
        j = !!seat.jet;
        press = !!seat.jump;
        s = !!seat.fire;
        q = !!seat.shield;
        down = !!seat.down;
        up = !!seat.up;
        crouchKey = !!seat.crouch;
        interact = !!seat.interact;
        if (
          typeof seat.aimX === 'number' &&
          Number.isFinite(seat.aimX) &&
          typeof seat.aimY === 'number' &&
          Number.isFinite(seat.aimY)
        ) {
          dx = seat.aimX - a.x;
          dy = seat.aimY - a.y + lineOfFire(a);
        } else {
          dx = cos(a.ang);
          dy = sin(a.ang);
        }
      }
      if (pl && !trial) {
        if (dir || j || press || s || q || seat.deploy || seat.wrist || swap) activity = 4;
        if (activity > 0) activeSeconds += d;
        activity = Math.max(0, activity - d);
      }
      if (human && swap) {
        const slots = rack(a);
        const w =
          slots[swap === 6 || swap === -1 ? (slots.indexOf(a.gun) + (swap === 6 ? 1 : 4)) % 5 : swap - 1];
        if (w !== undefined && slots.includes(w) && w !== a.gun) {
          a.gun = w;
          a.reload = 0;
          a.wait = a.switchTime = a.bonus?.switchDuration ?? 0.25;
          if (pl) snd('draw');
        }
      }

      if (!human) {
        const cmd = think(a, P, t, rand);
        if (objective) guideRunner(objective, a, cmd, score);
        ({ dx, dy, dir, j, press, s, q, down } = control ? steer(a, t, cmd) : cmd);
        up = false;
        crouchKey = false;
      }
      a.ang = atan2(dy, dx);
      a.face = dx < 0 ? -1 : 1;

      move(a, d, {
        pl: human,
        dir,
        j,
        press,
        down,
        K: { KeyC: crouchKey, KeyW: up },
        fx,
        snd,
      });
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
      if (nearSpawn && a.stockTime <= 0 && (human ? interact : !a.reserve[a.main])) {
        replenish(a);
        a.stockTime = 3;
        if (pl) {
          announce('БОЕЗАПАС ПОПОЛНЕН', 0);
          snd('rearm');
        }
      }
      if (a.stun > 0) continue;
      if (human) {
        for (const [i, pressed] of ([!!seat.overload, !!seat.recover] as const).entries())
          if (pressed && activate(a, i)) {
            if (pl) {
              announce(i ? 'ВОССТАНОВЛЕНИЕ' : 'ФОРСАЖ ОРУЖИЯ', 0);
              snd(i ? 'recover' : 'overdrive');
            }
          }
        const sets = a.bonus?.presets;
        if (seat.preset && a.nearSpawn && a.stockTime <= 0 && sets?.length) {
          const nextKit = ((a.selectedKit ?? -1) + 1) % sets.length;
          a.selectedKit = nextKit;
          const pack = required(sets[nextKit], 'preset');
          const hp = a.hp / a.max,
            shieldShare = a.shield / a.shieldCap;
          const career = validWeaponRole(a.weaponRole);
          const nextRole = career ? careerRole(a.h, pack.bonus.role) : pack.bonus.role;
          // Real presets were validated and snapshotted in the hangar. Recheck
          // their class before applying so a stale kit cannot bypass the rack.
          if (career && nextRole !== pack.bonus.role) continue;
          Object.assign(a, career ? classKit(pack.kit, nextRole) : loadout(pack.kit));
          a.bonus = { ...pack.bonus, presets: sets };
          a.role = nextRole;
          a.max = a.bonus.max;
          a.shieldCap = a.bonus.shieldCap;
          a.hp = hp * a.max;
          a.shield = shieldShare * a.shieldCap;
          a.stockTime = 3;
          a.gun = a.main;
          a.wait = 0.35;
          replenish(a);
          if (pl) announce('КОМПЛЕКТ ' + pack.number, 0);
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
        (!a.ammo[a.gun] || (human && !!seat.reload && (a.ammo[a.gun] ?? 0) < gun.ClipSize))
      ) {
        a.reload = gun.ReloadTime * reloadScale(a);
        if (pl) snd('release');
      } else if (a.jam <= 0 && a.wait <= 0 && s && (a.ammo[a.gun] ?? 0) > 0) shoot(a, false);
      if (q || (human && !!seat.wrist)) field.wrist(a, shoot);
      if (
        human
          ? !!seat.deploy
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
    if (
      round &&
      roundStep(round, P, score, d, restart, announce, boom, wardenVolley, hydraVolley, titanVolley)
    )
      finish();
    if (!trial && t <= 1e-9) {
      if (round?.siege && (score[0] ?? 0) < 5) score[1] = 5;
      t = 0;
      finish();
    }
    if (round?.waiting) {
      shake = hurt = mark = 0;
      B.length = F.length = events.length = 0;
    }
    if (presentation) {
      const observer = p.out && P.find((a) => !a.r && !a.dead);
      follow(view, observer || p, d, mx, my, zoom);
    }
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
    get view(): View {
      return view;
    },
    get humans(): readonly number[] {
      return humanList;
    },
    get finished(): boolean {
      return phase === 3;
    },
  };
}
