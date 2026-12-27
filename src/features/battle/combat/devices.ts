import { stack } from './status';
import { block, lineOfFire } from '../physics/physics';
import { blue, red } from '../../../data/data';
import { unit } from '../../arsenal/arsenal';
import { repair } from '../../roster/classes';
import { required } from '../match/model';
import type {
  BattleEvent,
  Blast,
  DamageFn,
  Device,
  DeviceField,
  Fighter,
  Fx,
  Projectile,
  ShieldHit,
  ShootFn,
  Sound,
} from '../match/model';

const { cos, sin, abs, hypot } = Math;

export interface SystemsOptions {
  P: Fighter[];
  B: Projectile[];
  events: BattleEvent[];
  fx: Fx;
  snd: Sound;
  damage: DamageFn;
  boom: (b: Blast) => void;
  roll: () => number;
}

// Deployables persist independently of the owner's life. One slot per combatant.
export function systems({ P, B, events, fx, snd, damage, boom, roll }: SystemsOptions): DeviceField {
  const devices: Device[] = [];
  function pulse(x: number, y: number, team: number, tint: string = blue): void {
    fx(x, y, tint, 10, 120);
    events.push({ type: 'pulse', x, y, team, age: 0, tint });
  }
  function deploy(a: Fighter): void {
    if (a.dead || a.deploy > 0 || !a.ground) return;
    const x = a.x,
      y = a.y,
      role = a.deviceId;
    const old = devices.findIndex((d) => d.owner === a.i);
    if (old >= 0) devices.splice(old, 1);
    devices.push({
      owner: a.i,
      team: a.r,
      role,
      x,
      y,
      power: a.bonus?.stationPower ?? 1,
      domeLevel: a.bonus?.domeLevel ?? 0,
      life: required([10, 16, 16, 8, 11][role], 'device lifetime'),
      hp:
        required([140, 50, 45, 165, 120][role], 'device hit points') *
        (a.bonus?.stationHP ?? 1) *
        (a.bonus?.stationPower ?? 1),
      wait: role === 0 ? 1 : role === 2 ? 2 : 0.22,
      angle: a.face > 0 ? 0 : Math.PI,
    });
    a.deploy = (role === 2 ? 15 : 30) * (a.bonus?.stationFactor ?? 1);
    a.builds++;
    if (!a.i) snd('deploy');
    fx(x, y - 7, a.r ? red : blue, 8);
  }
  function wrist(a: Fighter, shoot: ShootFn): void {
    if (a.rocket > 0) return;
    const x = a.x,
      y = a.y - lineOfFire(a);
    a.rocket = 15 * (a.bonus?.wristFactor ?? 1);
    if (a.wristId === 0) {
      shoot(a, true);
      return;
    }
    if (!a.i) snd('wrist');
    if (a.wristId === 4) {
      B.push({
        a,
        x,
        y,
        u: cos(a.ang) * 510,
        v: sin(a.ang) * 510 - 110,
        weapon: 5,
        arc: true,
        healGrenade: true,
        wrist: true,
        age: 0,
        l: 1.04,
        n: 0,
      });
    } else if (a.wristId === 3) {
      a.sphere = 5;
      a.shieldRoot = a.bonus?.rootLevel ?? 0;
      a.shieldHP = 220 * (a.bonus?.stationHP ?? 1) * (a.bonus?.wristPower ?? 1);
      pulse(x, y, a.r);
    } else {
      const mine = a.wristId === 2,
        v = mine ? 610 : 1720;
      B.push({
        a,
        x,
        y,
        u: cos(a.ang) * v,
        v: sin(a.ang) * v - (mine ? 108 : 0),
        weapon: mine ? 6 : 1,
        rocket: mine,
        stunLevel: mine ? (a.bonus?.grenadeLevel ?? 0) : 0,
        arc: mine,
        poison: !mine,
        age: 0,
        l: mine ? 1.18 : 0.85,
        n: (mine ? 160 : 28) * (a.bonus?.wristPower ?? 1),
      });
      a.recoil = 5;
    }
  }
  function update(dt: number): void {
    for (const a of P) {
      if (a.dead) continue;
      if (a.poisonTicks > 0) {
        a.toxin -= dt;
        a.poisonTick = (a.poisonTick ?? 0) - dt;
        if ((a.poisonTick ?? 0) <= 1e-8) {
          a.poisonTick = (a.poisonTick ?? 0) + 0.5;
          a.poisonTicks--;
          damage(a, required(P[a.poisonedBy ?? -1], 'poison source'), 15, false, {
            x: a.x,
            y: a.y - 30,
            tech: 'biological',
            dot: true,
          });
          fx(a.x, a.y - 28, '#c14bff', 5, 108);
        }
      }
    }
    for (let i = devices.length - 1; i >= 0; i--) {
      const d = devices[i];
      if (!d) continue;
      const a = required(P[d.owner], 'device owner');
      const { x, y, role } = d;
      d.wait -= dt;
      d.life -= dt;
      if (d.life <= 0) {
        devices.splice(i, 1);
        continue;
      }
      if (role === 3) {
        for (const target of P) {
          if (
            target.dead ||
            hypot(target.x - x, target.y - y) >= 50 * unit ||
            block(x, y - 20, target.x, target.y - 29, a.level)
          )
            continue;
          if (target.r === d.team) target.guard = 0.06;
          else if (d.domeLevel && target.inv <= 0 && d.wait <= 0) {
            for (let n = 0; n < d.domeLevel; n++) stack(target, 'slow', 0.5, a);
          }
        }
        if (d.wait <= 0) d.wait = 0.5;
        continue;
      }
      if (d.wait > 0) continue;
      if (role === 4) {
        for (const target of P)
          if (
            target.r === d.team &&
            !target.dead &&
            hypot(target.x - x, target.y - y) < 30 * unit &&
            !block(x, y - 20, target.x, target.y - 29, a.level)
          ) {
            if (repair(a, target, 0, 18 * d.power) > 0) fx(target.x, target.y - 20, '#59ffb9', 4, 87);
          }
        d.wait = 0.48;
        continue;
      }
      let victim: Fighter | null = null,
        r = [150 * unit, 67, 80][role] ?? 0;
      for (const b of P) {
        if (b.r === a.r || b.dead) continue;
        const dist = hypot(b.x - x, b.y - y);
        if ((role === 1 || role === 2) && (abs(b.x - x) > 15 * unit || abs(b.y - y) > 10 * unit)) continue;
        if (role === 0 && abs(Math.atan2(b.y - y - 7, abs(b.x - x))) > 0.78) continue;
        if (dist < r && !block(x, y - 22, b.x, b.y - 27, a.level)) {
          r = dist;
          victim = b;
        }
      }
      if (!victim) continue;
      if (role === 0) {
        const lead = required(P[0], 'lead player');
        snd('turret', { dx: x - lead.x, dy: y - lead.y, remote: true });
        d.angle = Math.atan2(victim.y - y - 7, victim.x - x);
        B.push({
          a,
          x,
          y: y - 26,
          u: cos(d.angle) * 1220,
          v: sin(d.angle) * 1220,
          age: 0,
          weapon: 0,
          n: 17 * d.power,
          l: 0.49,
          device: true,
        });
        d.wait = 0.165;
      } else {
        if (role === 2) boom({ x, y: y - 11, a, n: 198 * d.power, radius: 50 * unit });
        else {
          victim.snare = Math.max(victim.snare, 3 * (victim.bonus?.resistRoot ?? 1));
          stack(victim, 'slow', 6, a);
          damage(victim, a, 62 * d.power, false, d);
          pulse(x, y - 16, d.team, '#b170ff');
        }
        devices.splice(i, 1);
      }
    }
  }
  function healSplash(b: Projectile): void {
    const { x, y, a } = b;
    pulse(x, y, a.r, '#55ffb1');
    for (const target of P)
      if (
        target.r === a.r &&
        !target.dead &&
        hypot(target.x - x, target.y - 32 - y) <= 25 * unit &&
        !block(x, y, target.x, target.y - 32, a.level)
      ) {
        repair(a, target, 0, 102 * (a.bonus?.wristPower ?? 1));
        stack(target, 'defense', 5, a);
      }
  }
  function absorb(b: ShieldHit, x: number, y: number): boolean {
    if (b.healGrenade || b.weapon === 5) return false;
    for (const a of P) {
      if (a.r === b.a.r || a.dead || a.sphere <= 0) continue;
      const dx = x - a.x,
        dy = y - a.y + 32,
        r = hypot(dx, dy);
      if (
        r <= 20 * unit &&
        r > 37 &&
        dx * cos(a.ang) + dy * sin(a.ang) > r * 0.48 &&
        dx * b.u + dy * b.v < 0
      ) {
        a.shieldHP -= b.n;
        if (a.shieldHP <= 0) {
          a.sphere = 0;
          if (a.shieldRoot) {
            pulse(x, y, a.r, '#8ff5ff');
            for (const target of P) {
              if (
                target.dead ||
                target.inv > 0 ||
                target.r === a.r ||
                hypot(target.x - x, target.y - 32 - y) > 100 * unit ||
                block(x, y, target.x, target.y - 32, a.level)
              )
                continue;
              if (roll() < a.shieldRoot * 0.2) {
                target.root = Math.max(target.root ?? 0, 4 * (target.bonus?.resistRoot ?? 1));
                fx(target.x, target.y - 6, '#8ff5ff', 9, 97);
              }
            }
          }
        }
        fx(x, y, a.r ? red : blue, 5);
        return true;
      }
    }
    for (const [i, d] of devices.entries()) {
      if (d.team === b.a.r || abs(x - d.x) > 16 || y > d.y || y < d.y - ([40, 12, 12, 28, 34][d.role] ?? 0))
        continue;
      d.hp -= b.n;
      fx(x, y, d.team ? red : blue, 6);
      if (d.hp <= 0) {
        devices.splice(i, 1);
        if (d.role === 0 || d.role === 4)
          boom({
            x: d.x,
            y: d.y - 21,
            a: required(P[d.owner], 'device owner'),
            n: (d.role === 0 ? 170 : 180) * d.power,
            radius: 20 * unit,
          });
      }
      if (b.rocket) boom({ ...b, x, y });
      return true;
    }
    return false;
  }
  return { devices, deploy, wrist, update, absorb, healSplash };
}
