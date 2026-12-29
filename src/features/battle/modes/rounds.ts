import { SIEGE, ELIM } from './domination';
import { loadout } from '../../../data/data';
import { required } from '../match/model';
import { getLocale, t, type Locale } from '../../../i18n';
import type {
  Blast,
  BossKind,
  Fighter,
  HydraPattern,
  RobotKind,
  RoundState,
  TitanPattern,
} from '../match/model';

const DIFFICULTY_RU = ['Обычная', 'Тяжёлая', 'Кошмар'] as const;
const DIFFICULTY_EN = ['Normal', 'Hard', 'Nightmare'] as const;

/**
 * Difficulty labels indexed by the numeric difficulty tier. The hangar UI and
 * HUD read these by index, so a locale-aware proxy localizes every consumer
 * without changing the established number-to-tier mapping.
 */
export const difficulties: readonly string[] = new Proxy([...DIFFICULTY_RU] as string[], {
  get(target, property, receiver): unknown {
    if (typeof property === 'string' && /^[0-2]$/.test(property)) {
      const index = Number(property);
      return (getLocale() === 'en' ? DIFFICULTY_EN : DIFFICULTY_RU)[index];
    }
    return Reflect.get(target, property, receiver);
  },
});

/** One plasma volley (or core-nova bolt) scheduled by the Warden boss rules. */
export interface WardenVolley {
  readonly boss: Fighter;
  readonly phase: number;
  /** `'sweep'` is one aimed fan; `'nova'` is a single radial bolt of the phase-III vent. */
  readonly pattern: 'sweep' | 'nova';
  readonly shot: number;
  readonly shots: number;
  /** World-space aim point locked when the telegraph completed. */
  readonly x: number;
  readonly y: number;
}
export type WardenFire = (volley: WardenVolley) => void;

/** One ring, rocket or spiral volley scheduled by the Hydra boss rules. */
export interface HydraVolley {
  readonly boss: Fighter;
  /** Active head: 0 = Alpha, 1 = Beta, 2 = Gamma. */
  readonly head: number;
  readonly pattern: HydraPattern;
  readonly shot: number;
  readonly shots: number;
  /** Locked aim point: the lead player for rockets, the Hydra core for rings/spiral. */
  readonly x: number;
  readonly y: number;
}
export type HydraFire = (volley: HydraVolley) => void;

/** One railgun slug or seismic cast scheduled by the Titan rules. */
export interface TitanShot {
  readonly boss: Fighter;
  readonly phase: number;
  readonly pattern: TitanPattern;
  /** Rail: locked point on the firing lane (`y` is the torso height); seismic: feet origin. */
  readonly x: number;
  readonly y: number;
}
export type TitanFire = (shot: TitanShot) => void;

/**
 * Titan tuning. Its cool phase fires a fixed attack sequence while armor plates
 * stay closed (`armor` direct-damage multiplier); every cycle ends in an open
 * overheat window (`vent` seconds, `hot` damage multiplier) before re-armoring.
 * Index 0 is unused; phases 1..3 follow the hull pool ratio.
 */
export const TITAN_RULES = {
  sequences: [
    [],
    ['rail', 'rail'],
    ['rail', 'seismic'],
    ['rail', 'seismic', 'rail'],
  ] as readonly (readonly TitanPattern[])[],
  /** Direct-damage multiplier while cool (armor up), per phase. */
  armor: [0, 0.45, 0.55, 0.65],
  /** Direct-damage multiplier while overheated, per phase. */
  hot: [0, 1.25, 1.3, 1.35],
  /** Overheat window seconds per phase. */
  vent: [0, 3.2, 2.8, 2.3],
  /** Telegraph seconds for a rail slug per phase. */
  railWindup: [0, 1.25, 1.1, 0.95],
  /** Telegraph seconds for a seismic strike per phase. */
  seismicWindup: [0, 0, 1.15, 0.95],
  /** Quiet seconds after a shot before the next telegraph, per phase. */
  rest: [0, 2.4, 2.0, 1.7],
  /** Seconds before the first telegraph after vents close / entering a phase. */
  enter: [0, 0, 1.8, 1.5],
  /** Direct strike at the Titan's feet when the seismic pattern fires. */
  quakeDamage: 55,
  quakeRadius: 190,
} as const;

/** Pure boss predicate for HUD/tactics/report code outside the battle feature. */
export function isBossRobot(robot: RobotKind | null | undefined): boolean {
  return robot === 'boss' || robot === 'warden' || robot === 'hydra' || robot === 'titan';
}

/** Localized display name for a siege boss archetype; unknown input falls back to the Colossus. */
export function bossDisplayName(kind: BossKind | null | undefined, locale: Locale = getLocale()): string {
  switch (kind) {
    case 'warden':
      return t('boss.name.warden', undefined, locale);
    case 'hydra':
      return t('boss.name.hydra', undefined, locale);
    case 'titan':
      return t('boss.name.titan', undefined, locale);
    default:
      return t('boss.name.boss', undefined, locale);
  }
}

/** Hydra tuning shared by the rules and their tests. Pattern timings use head + 1 as index. */
export const HYDRA_RULES = {
  /** Energy carapace of heads Alpha, Beta and Gamma (indexed by head). */
  carapace: [200, 250, 300],
  /** Signature attack per head (indexed by head). */
  patterns: ['ring', 'rockets', 'spiral'] as const,
  /** Telegraph seconds before the head opens its attack, indexed by head + 1. */
  windup: [0, 1.1, 1.15, 0.9],
  /** Quiet seconds after an attack ends before the next telegraph, indexed by head + 1. */
  rest: [0, 3.0, 2.9, 2.2],
  /** Seconds between volleys of one attack, indexed by head + 1. */
  interval: [0, 0.34, 0.16, 0.2],
  /** Volleys per attack (Alpha rings, Beta rockets, Gamma spiral arms), indexed by head + 1. */
  volleys: [0, 2, 3, 4],
  /** Seconds until the first telegraph after the next head wakes, indexed by head + 1. */
  enter: [0, 0, 1.7, 1.4],
  /** Body pool ratios at which the next head wakes after head 0 / head 1 is broken. */
  wake: [0.67, 0.34],
  /** Damage per absorbed hit is charged to the carapace; the names are used in the feed. */
  names: ['АЛЬФА', 'БЕТА', 'ГАММА'],
} as const;

/** Warden tuning shared by the rules and their tests. Index 0 is unused. */
export const WARDEN_RULES = {
  /** Frontal energy aegis integrity absorbed before it shatters. */
  aegis: 300,
  /** Telegraph seconds before the next sweep starts, per phase. */
  windup: [0, 1.25, 1.05, 0.82],
  /** Quiet seconds after a sweep ends before the next aim lock, per phase. */
  rest: [0, 3.4, 2.1, 1.8],
  /** Seconds between volleys inside one sweep, per phase. */
  interval: [0, 0, 0.16, 0.11],
  /** Volleys released by one sweep, per phase. */
  volleys: [0, 1, 3, 5],
  /** Seconds until the first aim lock after entering phase II/III. */
  enter: [0, 0, 1.9, 1.5],
  /** Radial bolts vented once when phase III begins. */
  nova: 12,
} as const;

/**
 * Deterministic survival boss selection. Every arena keeps the Colossus on
 * Normal/Hard except foundry from Hard upwards (Warden); at Nightmare each
 * arena fields its own boss: ridge → Titan, foundry → Warden, reactor → Hydra.
 */
export function bossKindFor(levelId: unknown, difficulty: number): BossKind {
  if (!Number.isFinite(difficulty)) return 'boss';
  if (levelId === 'ridge' && difficulty >= 2) return 'titan';
  if (levelId === 'reactor' && difficulty >= 2) return 'hydra';
  if (levelId === 'foundry' && difficulty >= 1) return 'warden';
  return 'boss';
}

const waves: readonly (readonly RobotKind[])[] = [
  ['scout', 'scout', 'rifle', 'scout'],
  ['rifle', 'jammer', 'scout', 'rocket'],
  ['rocket', 'rifle', 'heavy', 'scout'],
  ['heavy', 'rocket', 'jammer', 'heavy'],
  ['heavy', 'scout', 'rocket', 'boss'],
];
type UnitSpec = readonly [
  name: string,
  main: number,
  hp: number,
  shield: number,
  h: number,
  role: number,
  power: number,
];
const units: Readonly<Record<RobotKind, UnitSpec>> = {
  scout: ['Искра', 8, 165, 90, 2, 1, 1.3],
  rifle: ['Стрелок', 0, 250, 250, 0, 0, 1],
  rocket: ['Залп', 6, 260, 150, 0, 2, 1],
  heavy: ['Бастион', 3, 350, 330, 3, 3, 1.1],
  jammer: ['Глушитель', 8, 230, 180, 1, 2, 1.05],
  boss: ['Колосс', 3, 1260, 840, 3, 0, 1.8],
  // The Warden trades the Colossus' raw pool and nukes for a finite frontal
  // energy aegis plus plasma fan sweeps; role 2 (grenades + mines) keeps its
  // built-in wrist shield from fighting with the authored aegis.
  warden: ['Страж', 3, 1080, 620, 3, 2, 1.45],
  // The Hydra's three energy carapaces carry its durability in stages; its own
  // hull is lighter. Role 1 (venom dart + trap) gives it a third support kit.
  hydra: ['Гидра', 3, 950, 680, 3, 1, 1.35],
  // Siege mech: a hull between Hydra and Colossus whose cool armor halves
  // incoming damage until the forced vent window exposes it to bonus damage.
  titan: ['Титан', 3, 1180, 760, 3, 0, 1.55],
};
const reserves: readonly number[] = [5, 3, 1];

export function rounds(type: string, difficulty = 0, bossKind: BossKind = 'boss'): RoundState | null {
  if (type !== SIEGE && type !== ELIM) return null;
  return {
    siege: type === SIEGE,
    index: 1,
    rest: 0,
    waiting: false,
    difficulty,
    revives: type === SIEGE ? (reserves[difficulty] ?? 0) : 0,
    bomb: null,
    alarm: 5,
    bossPhase: 1,
    bossKind,
    warden: null,
    hydra: null,
    titan: null,
  };
}

export function configureRobot(a: Fighter, round: RoundState): void {
  const j = a.i - 4,
    waveKind = required(required(waves[round.index - 1], 'wave')[j], 'unit kind'),
    kind: RobotKind = waveKind === 'boss' ? (round.bossKind ?? 'boss') : waveKind;
  const [name, main, hp, shield, h, role, power] = units[kind];
  Object.assign(a, loadout({ main, wristId: role, deviceId: role }), {
    name: waveKind === 'boss' ? name : name + ' ' + (j + 1),
    h,
    role,
    robot: kind,
    chassis: [
      Math.round(hp * ([0.92, 1, 1.22][round.difficulty] ?? 1)),
      Math.round(shield * ([0.92, 1, 1.22][round.difficulty] ?? 1)),
    ],
    force: power * ([0.94, 1, 1.23][round.difficulty] ?? 1),
    botLevel: [3, 10, 20][round.difficulty] ?? 1,
  } satisfies Partial<Fighter>);
}

function wardenStep(
  r: RoundState,
  P: readonly Fighter[],
  dt: number,
  announce: (txt: string, r: number) => void,
  boom: (b: Blast) => void,
  fire: WardenFire,
): void {
  const boss = P.find((a) => !a.dead && a.robot === 'warden');
  if (!boss) {
    r.bomb = null;
    r.warden = null;
    r.wardenAegis = 0;
    return;
  }
  const ratio = (boss.hp + boss.shield) / Math.max(1, boss.max + boss.shieldCap);
  const phase = ratio <= 0.34 ? 3 : ratio <= 0.67 ? 2 : 1;
  const was = r.bossPhase ?? 1;
  if (phase > was) {
    // Crossing a pool threshold interrupts the current telegraph/sweep, drops
    // the aegis and opens with a readable shockwave.
    r.bossPhase = phase;
    r.bomb = null;
    r.warden = null;
    r.wardenAegis = 0;
    boss.sphere = 0;
    boss.shieldHP = 0;
    boss.guard = 0;
    r.alarm = WARDEN_RULES.enter[phase] ?? 1.9;
    if (phase === 2) {
      announce('БАСТИОН РАЗБИТ   /   СТРАЖ · ФАЗА II', 1);
      boom({ x: boss.x, y: boss.y - 36, n: 92, radius: 225, a: boss, tech: 'plasma' });
    } else {
      announce('ЯДРО СТРАЖА ОТКРЫТО   /   ФАЗА III', 1);
      boom({ x: boss.x, y: boss.y - 36, n: 108, radius: 232, a: boss, tech: 'plasma' });
      // The opened core vents one radial plasma nova as the last phase starts.
      for (let shot = 0; shot < WARDEN_RULES.nova; shot++)
        fire({
          boss,
          phase: 3,
          pattern: 'nova',
          shot,
          shots: WARDEN_RULES.nova,
          x: boss.x,
          y: boss.y - 36,
        });
    }
    return;
  }
  if (phase === 1) {
    if (r.wardenAegis === undefined) {
      // First live tick of the fight: raise the aegis once. It is a finite
      // frontal barrier absorbed by projectiles and a 45% guard while it holds.
      boss.shieldHP = WARDEN_RULES.aegis;
      boss.sphere = Math.max(boss.sphere, 0.06);
      boss.guard = Math.max(boss.guard, 0.05);
      r.wardenAegis = 1;
      announce('СТРАЖ   /   БАСТИОН', 1);
    } else if ((r.wardenAegis ?? 0) > 0) {
      if (boss.shieldHP <= 0 || boss.sphere <= 0) {
        r.wardenAegis = 0;
        boss.shieldHP = 0;
        boss.sphere = 0;
        boss.guard = 0;
        announce('АЭГИДА СТРАЖА РАЗБИТА', 1);
      } else {
        boss.sphere = Math.max(boss.sphere, 0.06);
        boss.guard = Math.max(boss.guard, 0.05);
        r.wardenAegis = Math.max(0, Math.min(1, boss.shieldHP / WARDEN_RULES.aegis));
      }
    }
  }
  if (r.warden) {
    const w = r.warden;
    w.delay -= dt;
    if (w.delay <= 0) {
      fire({ boss, phase, pattern: 'sweep', shot: w.shot, shots: w.shot + w.burst, x: w.aimX, y: w.aimY });
      w.shot++;
      w.burst--;
      if (w.burst <= 0) r.warden = null;
      else w.delay += WARDEN_RULES.interval[phase] ?? 0.12;
    }
  } else if (r.bomb) {
    if ((r.bomb.time -= dt) <= 0) {
      r.warden = {
        burst: WARDEN_RULES.volleys[phase] ?? 1,
        shot: 0,
        delay: 0,
        aimX: r.bomb.x,
        aimY: r.bomb.y,
      };
      r.bomb = null;
    }
  } else if ((r.alarm -= dt) <= 0) {
    const lead = P[0];
    const target = lead && !lead.dead ? lead : P.find((a) => a.r === 0 && !a.dead);
    if (target) {
      r.bomb = { x: target.x, y: target.y - 12, time: WARDEN_RULES.windup[phase] ?? 1.1 };
      r.alarm = WARDEN_RULES.rest[phase] ?? 2.4;
      announce(
        phase === 3
          ? 'ПЛАЗМЕННЫЙ ШТОРМ   /   СТРАЖ'
          : phase === 2
            ? 'ШКВАЛЬНЫЙ ЗАЛП   /   СТРАЖ'
            : 'ВЕЕР ПЛАЗМЫ   /   СТРАЖ',
        1,
      );
    }
  }
}

function hydraStep(
  r: RoundState,
  P: readonly Fighter[],
  dt: number,
  announce: (txt: string, r: number) => void,
  boom: (b: Blast) => void,
  fire: HydraFire,
): void {
  const boss = P.find((a) => !a.dead && a.robot === 'hydra');
  if (!boss) {
    r.bomb = null;
    r.hydra = null;
    return;
  }
  if (!r.hydra) {
    const carapace = HYDRA_RULES.carapace[0];
    r.hydra = {
      head: 0,
      exposed: false,
      carapace,
      carapaceMax: carapace,
      pattern: HYDRA_RULES.patterns[0],
      burst: 0,
      shot: 0,
      delay: 0,
      aimX: boss.x,
      aimY: boss.y - 36,
    };
    r.bossPhase = 1;
    r.bomb = null;
    announce('ГИДРА   /   ГОЛОВА АЛЬФА', 1);
  }
  const h = r.hydra;
  if (!h.exposed) {
    if (h.carapace <= 0) {
      // The active head's carapace just shattered: its attack is interrupted and
      // the hull becomes fully vulnerable until the next head wakes.
      h.exposed = true;
      h.burst = 0;
      h.shot = 0;
      h.delay = 0;
      r.bomb = null;
      announce(`ГОЛОВА ${HYDRA_RULES.names[h.head] ?? ''} РАЗБИТА   /   ЯДРО ГИДРЫ ОТКРЫТО`, 1);
      return;
    }
    if (h.burst > 0) {
      h.delay -= dt;
      if (h.delay <= 0) {
        fire({
          boss,
          head: h.head,
          pattern: h.pattern,
          shot: h.shot,
          shots: h.shot + h.burst,
          x: h.aimX,
          y: h.aimY,
        });
        h.shot++;
        h.burst--;
        h.delay += HYDRA_RULES.interval[h.head + 1] ?? 0.2;
      }
      return;
    }
    if (r.bomb) {
      if ((r.bomb.time -= dt) <= 0) {
        h.burst = HYDRA_RULES.volleys[h.head + 1] ?? 1;
        h.shot = 0;
        h.delay = 0;
        h.aimX = r.bomb.x;
        h.aimY = r.bomb.y;
        r.bomb = null;
      }
      return;
    }
    if ((r.alarm -= dt) <= 0) {
      const lead = P[0];
      const target = lead && !lead.dead ? lead : P.find((a) => a.r === 0 && !a.dead);
      const rockets = h.pattern === 'rockets';
      if (rockets && !target) return;
      r.bomb =
        rockets && target
          ? { x: target.x, y: target.y - 12, time: HYDRA_RULES.windup[h.head + 1] ?? 1 }
          : { x: boss.x, y: boss.y - 36, time: HYDRA_RULES.windup[h.head + 1] ?? 1 };
      r.alarm = HYDRA_RULES.rest[h.head + 1] ?? 2.5;
      announce(
        h.head === 0
          ? 'ГИДРА   /   КОЛЬЦА ПЛАЗМЫ'
          : h.head === 1
            ? 'ГИДРА   /   РАКЕТНЫЙ ЗАЛП'
            : 'ГИДРА   /   СПИРАЛЬ',
        1,
      );
    }
    return;
  }
  // Exposed hull: normal damage applies. Once the body pool crosses the next
  // threshold the following head wakes with a fresh carapace and its own attack.
  const next = h.head + 1;
  if (next > 2) return;
  const threshold = HYDRA_RULES.wake[h.head === 1 ? 1 : 0];
  const ratio = (boss.hp + boss.shield) / Math.max(1, boss.max + boss.shieldCap);
  if (ratio > threshold) return;
  const carapace = HYDRA_RULES.carapace[next] ?? 250;
  h.head = next;
  h.exposed = false;
  h.carapace = carapace;
  h.carapaceMax = carapace;
  h.pattern = HYDRA_RULES.patterns[next] ?? 'ring';
  h.burst = 0;
  h.shot = 0;
  h.delay = 0;
  h.aimX = boss.x;
  h.aimY = boss.y - 36;
  r.bossPhase = next + 1;
  r.bomb = null;
  r.alarm = HYDRA_RULES.enter[next + 1] ?? 1.5;
  announce(`ГИДРА   /   ГОЛОВА ${HYDRA_RULES.names[next] ?? ''} ПРОБУДИЛАСЬ`, 1);
  boom({
    x: boss.x,
    y: boss.y - 36,
    n: next === 1 ? 70 : 85,
    radius: next === 1 ? 210 : 220,
    a: boss,
    tech: 'plasma',
  });
}

function titanStep(
  r: RoundState,
  P: readonly Fighter[],
  dt: number,
  announce: (txt: string, r: number) => void,
  boom: (b: Blast) => void,
  fire: TitanFire,
): void {
  const boss = P.find((a) => !a.dead && a.robot === 'titan');
  if (!boss) {
    r.bomb = null;
    r.titan = null;
    return;
  }
  const pool = boss.hp + boss.shield;
  const ratio = pool / Math.max(1, boss.max + boss.shieldCap);
  const phase = ratio <= 0.34 ? 3 : ratio <= 0.67 ? 2 : 1;
  const was = r.bossPhase ?? 1;
  let t = r.titan;
  if (!t) {
    t = { overheated: false, vent: 0, step: 0, pattern: 'rail', aimX: boss.x, aimY: boss.y - 34 };
    r.titan = t;
    r.bossPhase = 1;
  }
  if (phase > was) {
    // Armour plates buckle as the hull crosses a threshold: the interrupted
    // cycle vents immediately and the next phase starts with a fresh sequence.
    r.bossPhase = phase;
    r.bomb = null;
    t.overheated = true;
    t.vent = TITAN_RULES.vent[phase] ?? 2.8;
    t.step = 0;
    t.pattern = 'rail';
    announce(
      phase === 2 ? 'ТИТАН   /   БРОНЯ II · СБРОС ТЕПЛА' : 'ТИТАН   /   ЯДРО III · АВАРИЙНЫЙ СБРОС',
      1,
    );
    boom({
      x: boss.x,
      y: boss.y - 30,
      n: phase === 2 ? 60 : 75,
      radius: phase === 2 ? 200 : 215,
      a: boss,
      tech: 'plasma',
    });
    return;
  }
  if (t.overheated) {
    t.vent -= dt;
    if (t.vent <= 0) {
      t.vent = 0;
      t.overheated = false;
      t.step = 0;
      r.alarm = TITAN_RULES.enter[phase] ?? 1.5;
      announce('ТИТАН   /   БРОНЯ ЗАКРЫТА · ЗАРЯД', 1);
    }
    return;
  }
  if (r.bomb) {
    if ((r.bomb.time -= dt) <= 0) {
      const pattern = t.pattern;
      const x = r.bomb.x,
        y = r.bomb.y;
      r.bomb = null;
      fire({ boss, phase, pattern, x, y });
      const sequence = TITAN_RULES.sequences[phase] ?? [];
      t.step++;
      if (t.step >= sequence.length) {
        // The whole cool cycle has been fired: the siege mech must vent.
        t.step = 0;
        t.overheated = true;
        t.vent = TITAN_RULES.vent[phase] ?? 2.8;
        announce('ТИТАН   /   ПЕРЕГРЕВ · ВЕНТИЛЯЦИЯ ОТКРЫТА', 1);
      } else {
        r.alarm = TITAN_RULES.rest[phase] ?? 2;
      }
    }
    return;
  }
  if ((r.alarm -= dt) <= 0) {
    const sequence = TITAN_RULES.sequences[phase] ?? [];
    const pattern = sequence[t.step] ?? 'rail';
    t.pattern = pattern;
    const lead = P[0];
    const target = lead && !lead.dead ? lead : P.find((a) => a.r === 0 && !a.dead);
    if (pattern === 'rail') {
      if (!target) return;
      t.aimX = target.x;
      t.aimY = target.y - 34;
      r.bomb = { x: t.aimX, y: t.aimY, time: TITAN_RULES.railWindup[phase] ?? 1.1 };
      r.alarm = TITAN_RULES.rest[phase] ?? 2;
      announce('ТИТАН   /   РЕЛЬСОТРОН · ЗАРЯД', 1);
    } else {
      t.aimX = boss.x;
      t.aimY = boss.y - 20;
      r.bomb = { x: t.aimX, y: t.aimY, time: TITAN_RULES.seismicWindup[phase] ?? 1 };
      r.alarm = TITAN_RULES.rest[phase] ?? 2;
      announce('ТИТАН   /   СЕЙСМИЧЕСКИЙ УДАР', 1);
    }
  }
}

export function roundStep(
  r: RoundState,
  P: readonly Fighter[],
  score: number[],
  dt: number,
  restart: () => void,
  announce: (txt: string, r: number) => void,
  boom: (b: Blast) => void,
  fire: WardenFire = () => {},
  hydraFire: HydraFire = () => {},
  titanFire: TitanFire = () => {},
): boolean {
  if (r.waiting) {
    r.rest -= dt;
    if (r.rest <= 0) {
      r.waiting = false;
      r.rest = 0;
      r.index++;
      r.alarm = 5;
      r.bossPhase = 1;
      r.warden = null;
      r.hydra = null;
      r.titan = null;
      // `undefined` marks a Warden wave whose aegis has not been raised yet.
      r.wardenAegis = undefined;
      if (r.siege) r.revives = reserves[r.difficulty] ?? 0;
      restart();
      announce((r.siege ? 'ВОЛНА ' : 'РАУНД ') + r.index, 0);
    }
    return false;
  }
  const living = P.filter((a) => !a.dead);
  const ours = living.some((a) => a.r === 0),
    theirs = living.some((a) => a.r === 1);
  if (r.siege && r.index === 5) {
    const bossKind = r.bossKind ?? 'boss';
    if (bossKind === 'warden') wardenStep(r, P, dt, announce, boom, fire);
    else if (bossKind === 'hydra') hydraStep(r, P, dt, announce, boom, hydraFire);
    else if (bossKind === 'titan') titanStep(r, P, dt, announce, boom, titanFire);
    else {
      const boss = living.find((a) => a.robot === 'boss');
      if (!boss) r.bomb = null;
      else {
        const ratio = (boss.hp + boss.shield) / Math.max(1, boss.max + boss.shieldCap);
        const phase = ratio <= 0.34 ? 3 : ratio <= 0.67 ? 2 : 1;
        const was = r.bossPhase ?? 1;
        if (phase > was) {
          // Crossing a threshold changes the rhythm immediately: an area burst
          // clears the old telegraph and the next strike comes sooner.
          r.bossPhase = phase;
          r.bomb = null;
          r.alarm = phase === 3 ? 2.4 : 3.4;
          announce(phase === 3 ? 'ЯДРО КОЛОССА ОТКРЫТО' : 'КОЛОСС   /   ФАЗА II', 1);
          boom({
            x: boss.x,
            y: boss.y - 36,
            n: phase === 3 ? 115 : 90,
            radius: 235,
            a: boss,
            tech: 'plasma',
          });
        } else if (r.bomb) {
          if ((r.bomb.time -= dt) <= 0) {
            boom({
              ...r.bomb,
              n: phase === 3 ? 265 : phase === 2 ? 215 : 185,
              radius: phase === 3 ? 190 : 176,
              a: boss,
              tech: 'plasma',
            });
            r.bomb = null;
          }
        } else if ((r.alarm -= dt) <= 0) {
          const lead = required(P[0], 'lead player');
          const target = lead.dead ? living.find((a) => a.r === 0) : lead;
          if (target) {
            r.bomb = { x: target.x, y: target.y - 12, time: phase === 3 ? 1.3 : phase === 2 ? 1.55 : 1.75 };
            r.alarm = phase === 3 ? 3.8 : phase === 2 ? 4.6 : 6;
            announce(phase === 3 ? 'ЯДРО   /   УДАР СВЕРХУ' : 'УДАР СВЕРХУ', 1);
          }
        }
      }
    }
  }
  if (ours && theirs) return false;
  if (r.siege) {
    if (!ours) {
      score[1] = 5;
      return true;
    }
    const next = (score[0] ?? 0) + 1;
    score[0] = next;
    required(P[0], 'lead player').waves = next;
    if (r.index === 5) return true;
  } else {
    if (ours !== theirs) {
      const index = +theirs;
      score[index] = (score[index] ?? 0) + 1;
    }
    if (Math.max(...score) >= 3) return true;
  }
  r.waiting = true;
  r.bomb = null;
  r.warden = null;
  r.hydra = null;
  r.titan = null;
  r.rest = 4;
  announce(
    r.siege ? 'ВОЛНА ОТБИТА' : ours === theirs ? 'НИЧЬЯ' : ours ? 'РАУНД ВЫИГРАН' : 'РАУНД ПРОИГРАН',
    +theirs,
  );
  return false;
}
