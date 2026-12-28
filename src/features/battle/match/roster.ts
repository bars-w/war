import { centerSpawn } from '../../arena/config';
import { vitality, protection, loadout, damageScale } from '../../../data/data';
import { replenish } from '../../arsenal/arsenal';
import { validWeaponRole } from '../../arsenal/access';
import { FREE, classShield, activeRole, careerRole, classKit } from '../../roster/classes';
import { freshEffects } from '../combat/status';
import { configureRobot } from '../modes/rounds';
import { required } from './model';
import type { LoadoutOptions } from '../../../data/data';
import type { LevelConfig } from '../../arena/config';
import type { CombatBonus, Fighter, RoundState, TrialRun } from './model';

export interface RosterOptions {
  trial: TrialRun | null;
  round: RoundState | null;
  duel: boolean;
  bonus?: CombatBonus;
  teams: number;
  cls: number;
  kit?: LoadoutOptions;
  level: LevelConfig;
  W: number;
  /** Fighter indexes controlled by humans; human-replaced allies lose the bot handicap. */
  humans?: ReadonlySet<number>;
}

export interface RosterResult {
  players: Fighter[];
  spawn: (a: Fighter) => void;
}

export function createRoster({
  trial,
  round,
  duel,
  bonus,
  teams,
  cls,
  kit,
  level,
  W,
  humans,
}: RosterOptions): RosterResult {
  function spawn(a: Fighter): void {
    let max = a.bonus?.max ?? required(vitality[a.h], 'hero vitality');
    let shieldCap =
      a.bonus?.role === a.role
        ? a.bonus.shieldCap
        : (a.bonus?.baseShield ?? classShield(a.role, required(protection[a.h], 'hero protection')));
    if (a.robot && a.chassis) {
      [max, shieldCap] = a.chassis;
    }
    let spot: readonly [number, number];
    if (a.r === 2) spot = centerSpawn(level);
    else if (round?.siege && (a.i === 3 || a.i === 7))
      spot = [232, required(level.spawns[0], 'spawn point')[1]];
    else spot = required(level.spawns[a.spawnIndex ?? a.i % 3], 'spawn point');
    replenish(a);
    const activeCD: [number, number] = a.activeCD ?? [0, 0];
    Object.assign(a, {
      level,
      x: a.r === 2 ? spot[0] + (a.i % 2 ? 25 : -25) : a.r ? W - spot[0] : spot[0],
      y: spot[1],
      route: null,
      u: 0,
      v: 0,
      hp: max,
      max,
      shieldCap,
      shield: shieldCap,
      inv: 2.009488,
      effects: freshEffects(),
      exposure: 0,
      float: 0,
      jam: 0,
      activeCD,
      effectTick: 1,
      attackers: new Map<Fighter, number>(),
      stun: 0,
      shieldHP: 0,
      stockTime: 0,
      delay: 0,
      dead: 0,
      out: false,
      e: 100,
      wait: 0,
      gun: a.main,
      deploy: Math.max(a.deploy ?? 0, 0),
      sphere: 0,
      guard: 0,
      toxin: 0,
      poisonTicks: 0,
      liftTime: 0,
      guidedLift: false,
      snare: 0,
      root: 0,
      shieldRoot: 0,
      slash: 0,

      reload: 0,
      rocket: Math.max(a.rocket ?? 0, 0),
      face: a.r ? -1 : 1,
      ang: a.r ? Math.PI : 0,
      ground: true,
      jet: false,
      second: true,
      dash: 0,
      hit: 0,
      shieldFlash: 0,
      shieldBroken: false,
      assistAmount: 0,
      assistTime: 0,
      phase: 0,
      run: 0,
      airTime: 0,
      pitchVelocity: 0,
      impact: 0,
      crouch: 0,
      switchTime: 0,
      land: 0,
      flash: 0,
      ai: 0,
      target: null,
      patient: null,
      objective: null,
      crossing: false,
      hold: 0,
      lock: false,
      wall: false,
      flip: 0,
      kickOff: 0,
      launchX: 0,
      launchY: 0,
      flipDir: 1,
      recoil: 0,
    } satisfies Partial<Fighter>);
  }
  const players = (
    trial
      ? ['ВЫ']
      : round?.siege
        ? ['ВЫ', 'РИФ', 'ЛИС', 'ШТОРМ', 'I', 'II', 'III', 'IV']
        : duel
          ? ['ВЫ', 'ВОРОН']
          : ['ВЫ', 'РИФ', 'ЛИС', 'ВОРОН', 'ГРОМ', 'ЭХО']
  ).map((name, i): Fighter => {
    const k = duel && i ? 3 : i % 6;
    const a = {
      i,
      name: !i && bonus?.callsign ? bonus.callsign : name,
      botLevel: i ? (bonus?.botLevel ?? 1) : 0,
      r: round?.siege ? +(i >= 4) : teams === 3 ? Math.floor(i / 2) : +(k >= 3),
      h: i ? required([0, 1, 2, 0, 3, 0][k], 'hero class') : cls,
      spawnIndex: k % 3,
      friendly: 0,
      betrayals: 0,
      assists: 0,
      headKills: 0,
      guards: 0,
    } as Fighter;
    Object.assign(
      a,
      loadout(
        i
          ? {
              main: required([0, 1, 5, 0, 3, 6][k], 'bot weapon'),
              wristId: required([0, 1, 4, 0, 3, 2][k], 'bot wrist'),
              deviceId: required([0, 1, 4, 0, 3, 2][k], 'bot device'),
              basic: true,
            }
          : kit,
      ),
    );
    if (i === 0 && bonus) a.bonus = { ...bonus };
    const career = validWeaponRole(kit?.weaponRole);
    a.role = career
      ? careerRole(a.h, i ? a.wristId : (bonus?.role ?? kit?.weaponRole))
      : activeRole(a.h, i ? a.wristId : (bonus?.role ?? FREE), a);
    if (career && !(round?.siege && a.r)) Object.assign(a, classKit(a, a.role));
    a.builds = a.support = a.kills = a.deaths = a.damage = a.captures = 0;
    if (round?.siege && a.r) configureRobot(a, round);
    // The player is the main damage dealer. Friendly NPCs cover and support.
    if (round?.siege && i && !a.r && !humans?.has(i))
      a.force = required(damageScale[a.h], 'hero damage scale') * 0.6;
    spawn(a);
    return a;
  });
  return { players, spawn };
}
