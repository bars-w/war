import { SIEGE, ELIM } from './domination';
import { loadout } from '../../../data/data';
import { required } from '../match/model';
import type { Blast, Fighter, RobotKind, RoundState } from '../match/model';

export const difficulties = ['Обычная', 'Тяжёлая', 'Кошмар'] as const;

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
};
const reserves: readonly number[] = [5, 3, 1];
export function rounds(type: string, difficulty = 0): RoundState | null {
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
  };
}
export function configureRobot(a: Fighter, round: RoundState): void {
  const j = a.i - 4,
    kind = required(required(waves[round.index - 1], 'wave')[j], 'unit kind');
  const [name, main, hp, shield, h, role, power] = units[kind];
  Object.assign(a, loadout({ main, wristId: role, deviceId: role }), {
    name: kind === 'boss' ? name : name + ' ' + (j + 1),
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
export function roundStep(
  r: RoundState,
  P: readonly Fighter[],
  score: number[],
  dt: number,
  restart: () => void,
  announce: (txt: string, r: number) => void,
  boom: (b: Blast) => void,
): boolean {
  if (r.waiting) {
    r.rest -= dt;
    if (r.rest <= 0) {
      r.waiting = false;
      r.rest = 0;
      r.index++;
      r.alarm = 5;
      r.bossPhase = 1;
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
        boom({ x: boss.x, y: boss.y - 36, n: phase === 3 ? 115 : 90, radius: 235, a: boss, tech: 'plasma' });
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
  r.rest = 4;
  announce(
    r.siege ? 'ВОЛНА ОТБИТА' : ours === theirs ? 'НИЧЬЯ' : ours ? 'РАУНД ВЫИГРАН' : 'РАУНД ПРОИГРАН',
    +theirs,
  );
  return false;
}
