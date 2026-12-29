import { SIEGE, ELIM } from './domination';
import { loadout } from '../../../data/data';
import { required } from '../match/model';
import type { Blast, BossKind, Fighter, RobotKind, RoundState } from '../match/model';

export const difficulties = ['Обычная', 'Тяжёлая', 'Кошмар'] as const;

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
 * Deterministic survival boss selection. The Colossus stays on ridge and
 * reactor (campaign `colossus`, `broken-signal`, `reactor-loop`); the Warden
 * guards foundry from Hard difficulty upwards.
 */
export function bossKindFor(levelId: unknown, difficulty: number): BossKind {
  return levelId === 'foundry' && Number.isFinite(difficulty) && difficulty >= 1 ? 'warden' : 'boss';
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
  };
}

export function configureRobot(a: Fighter, round: RoundState): void {
  const j = a.i - 4,
    waveKind = required(required(waves[round.index - 1], 'wave')[j], 'unit kind'),
    kind: RobotKind = waveKind === 'boss' && round.bossKind === 'warden' ? 'warden' : waveKind;
  const [name, main, hp, shield, h, role, power] = units[kind];
  Object.assign(a, loadout({ main, wristId: role, deviceId: role }), {
    name: kind === 'boss' || kind === 'warden' ? name : name + ' ' + (j + 1),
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

export function roundStep(
  r: RoundState,
  P: readonly Fighter[],
  score: number[],
  dt: number,
  restart: () => void,
  announce: (txt: string, r: number) => void,
  boom: (b: Blast) => void,
  fire: WardenFire = () => {},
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
    if ((r.bossKind ?? 'boss') === 'warden') wardenStep(r, P, dt, announce, boom, fire);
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
  r.rest = 4;
  announce(
    r.siege ? 'ВОЛНА ОТБИТА' : ours === theirs ? 'НИЧЬЯ' : ours ? 'РАУНД ВЫИГРАН' : 'РАУНД ПРОИГРАН',
    +theirs,
  );
  return false;
}
