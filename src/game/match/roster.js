import { centerSpawn } from "../../data/levels.js";
import { vitality, protection, loadout, damageScale } from "../../data/data.js";
import { replenish } from "../equipment/arsenal.js";
import { validWeaponRole } from "../equipment/access.js";
import {
  classArmor,
  activeRole,
  careerRole,
  classKit,
} from "../characters/classes.js";
import { freshEffects } from "../combat/status.js";
import { configureRobot } from "../modes/rounds.js";
export function createRoster({
  trial,
  round,
  duel,
  bonus,
  teams,
  cls,
  equipment,
  level,
  W,
}) {
  function spawn(a) {
    let h = a.h,
      max = a.bonus?.max ?? vitality[h],
      cap =
        a.bonus?.role === a.role
          ? a.bonus.cap
          : (a.bonus?.baseCap ?? classArmor(a.role, protection[h]));
    if (a.robot) {
      [max, cap] = a.chassis;
    }
    const spot =
      a.r === 2
        ? centerSpawn(level)
        : round?.siege && (a.i === 3 || a.i === 7)
          ? [232, level.spawns[0][1]]
          : level.spawns[a.spawnIndex ?? a.i % 3];
    replenish(a);
    Object.assign(a, {
      level,
      x:
        a.r === 2
          ? spot[0] + (a.i % 2 ? 25 : -25)
          : a.r
            ? W - spot[0]
            : spot[0],
      y: spot[1],
      route: null,
      u: 0,
      v: 0,
      hp: max,
      max,
      cap,
      armor: cap,
      inv: 2.009488,
      effects: freshEffects(),
      exposure: 0,
      float: 0,
      jam: 0,
      activeCD: a.activeCD ?? [0, 0],
      effectTick: 1,
      attackers: new Map(),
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
    });
  }
  const players = (
    trial
      ? ["ВЫ"]
      : round?.siege
        ? ["ВЫ", "РИФ", "ЛИС", "ШТОРМ", "I", "II", "III", "IV"]
        : duel
          ? ["ВЫ", "ВОРОН"]
          : ["ВЫ", "РИФ", "ЛИС", "ВОРОН", "ГРОМ", "ЭХО"]
  ).map((name, i) => {
    const k = duel && i ? 3 : i % 6;
    let a = {
      i,
      name: !i && bonus?.callsign ? bonus.callsign : name,
      botLevel: i ? (bonus?.botLevel ?? 1) : 0,
      r: round?.siege ? +(i >= 4) : teams === 3 ? Math.floor(i / 2) : +(k >= 3),
      h: i ? [0, 1, 2, 0, 3, 0][k] : cls,
      spawnIndex: k % 3,
      friendly: 0,
      betrayals: 0,
      assists: 0,
      headKills: 0,
      guards: 0,
    };
    Object.assign(
      a,
      loadout(
        i
          ? {
              main: [0, 1, 5, 0, 3, 6][k],
              wristId: [0, 1, 4, 0, 3, 2][k],
              deviceId: [0, 1, 4, 0, 3, 2][k],
              basic: true,
            }
          : equipment,
      ),
    );
    if (i === 0 && bonus) a.bonus = { ...bonus };
    const career = validWeaponRole(equipment?.weaponRole);
    a.role = career
      ? careerRole(a.h, i ? a.wristId : (bonus?.role ?? equipment.weaponRole))
      : activeRole(a.h, i ? a.wristId : bonus?.role, a);
    if (career && !(round?.siege && a.r)) Object.assign(a, classKit(a, a.role));
    a.builds = a.support = a.kills = a.deaths = a.damage = a.captures = 0;
    if (round?.siege && a.r) configureRobot(a, round);
    // The player is the main damage dealer. Friendly NPCs cover and support.
    if (round?.siege && i && !a.r) a.force = damageScale[a.h] * 0.6;
    spawn(a);
    return a;
  });
  return { players, spawn };
}
