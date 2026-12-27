import { validWeaponRole } from "../equipment/access.js";
import { classKit, careerRole } from "../characters/classes.js";
import { advanceProjectiles } from "../combat/projectiles.js";
import { createRoster } from "./roster.js";
import { newTrial, checkpoint } from "../modes/trial.js";
import { grenadeStun } from "../combat/status.js";
import { rounds, roundStep, configureRobot } from "../modes/rounds.js";
import { strikeCrate } from "../modes/objectives.js";
import { rack } from "../equipment/arsenal.js";
import { ballistics, scatter } from "../combat/ballistics.js";
import { getLevel, centerSpawn } from "../../data/levels.js";
import { collide } from "../physics/solids.js";
import { loadout, damageScale } from "../../data/data.js";
import { systems } from "../combat/devices.js";
import { model, unit, replenish } from "../equipment/arsenal.js";
import {
  tickEffects,
  onHit,
  stacks,
  activate,
  element,
} from "../combat/status.js";
import {
  createObjective,
  objectiveStep,
  guideRunner,
} from "../modes/objectives.js";
import {
  W as defaultWidth,
  blue,
  red,
  gold,
  white,
  cl,
} from "../../data/data.js";
import { move, block, lineOfFire } from "../physics/physics.js";
import { think } from "../ai/bots.js";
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
} from "../modes/domination.js";
import { follow } from "../physics/camera.js";
import { reloadScale } from "../progression/career.js";
const {
  sin,
  cos,
  hypot,
  atan2,
  PI,
  abs,

  min,
  max,

  random: rand,
} = Math;
let lastId = 0;
export function createMatch(
  cls = 0,
  snd = () => {},
  equipment,
  bonus,
  gameType = TEAM,
  levelId,
  history = [],
  course = null,
) {
  let id = Math.max(Date.now(), lastId + 1);
  while (history.some((entry) => entry.id === id)) id++;
  lastId = id;
  gameType = course ? DOMINATION : normalizeMode(gameType);
  const level = getLevel(levelId);
  const W = level.width ?? defaultWidth;
  const control = gameType === DOMINATION ? createControl(level) : null;
  const trial = course ? newTrial(control, course.best) : null;
  const objective = createObjective(gameType, level);
  const round = rounds(gameType, bonus?.difficulty);
  const teams = rules[gameType].teams ?? 2;
  const duel = gameType === DUEL;
  let heads = 0,
    activeSeconds = 0,
    activity = 0;
  const weaponUse = {};
  function announce(txt, r) {
    feed.unshift({ txt, r, l: 3.6 });
    feed.length = min(4, feed.length);
  }
  const events = [];
  let P,
    B,
    F,
    p,
    score,
    t,
    view,
    shake,
    hurt,
    mark,
    feed,
    shots,
    hits,
    mode = 1;
  function finish() {
    mode = 3;
  }
  let spawn;
  function reset() {
    ({ players: P, spawn } = createRoster({
      trial,
      round,
      duel,
      bonus,
      teams,
      cls,
      equipment,
      level,
      W,
    }));
    p = P[0];
    B = [];
    F = [];
    score = Array(teams).fill(0);
    feed = [];
    t = rules[gameType].seconds;
    view = { X: 0, Y: 482, zoom: 1.83 };
    hits = shots = mark = shake = hurt = 0;
  }
  reset();
  const field = systems({ P, B, events, fx, snd, damage, boom });
  const projectiles = {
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
    running: () => mode === 1,
    hit: () => hits++,
  };
  function restart() {
    B.length = F.length = field.devices.length = events.length = 0;
    for (const a of P) {
      if (a.robot) configureRobot(a, round);
      a.deploy = a.rocket = 0;
      a.activeCD = [0, 0];
      a.streak = 0;
      a.lastKill = null;
      spawn(a);
    }
  }
  function fx(x, y, f, n, s = 225) {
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
  function damage(a, b, n, head = false, impact = b) {
    if (mode !== 1 || a.inv > 0 || a.dead) return;
    const ally = a.r === b.r;
    if (!impact.dot)
      n *=
        (b.force ?? damageScale[b.h]) *
        1.024113854 ** stacks(b, "might") *
        0.976 ** stacks(b, "weakness");
    if (head) n *= 1 - (a.bonus?.headResist ?? 0);
    n *= Math.max(
      0.35,
      1 - 0.041 * (stacks(a, "defense") - stacks(a, "vulnerability")),
    );
    n *= 1 - (a.bonus?.resist?.[element(impact.tech ?? "physical")] ?? 0);
    if (!(n > 0)) return;
    if (b === p && !ally) {
      mark = 0.15;
      snd(head ? "head" : "hit");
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
        announce("ОГОНЬ ПО СВОИМ", 1);
        b.warn = t - 1;
      }
      b.friendly += applied;
    }
    let loss = min(a.armor, n);
    a.armor -= loss;
    if (loss > 0) {
      // View space is y-up. Use the incoming trajectory even when the shooter has moved.
      const projectile = impact !== b && !impact.rocket && impact.u != null;
      const dx = projectile ? -impact.u : impact.x - a.x;
      const dy = projectile
        ? impact.v
        : a.y - (impact === b ? 0 : 34) - impact.y;
      a.shieldAngle = atan2(dy, dx);
      a.shieldFlash = 0.26;
      a.shieldBroken = a.armor === 0;
      if (a.shieldBroken) {
        fx(
          a.x + cos(a.shieldAngle) * 30,
          a.y - 34 - sin(a.shieldAngle) * 30,
          blue,
          18,
          185,
        );
        if (a === p || b === p) snd("shatter", { gain: a === p ? 1 : 0.71 });
      }
    }
    if (a === p && (loss === 0 || !a.shieldBroken))
      snd(loss ? "guard" : "hurt", { pan: cl((b.x - a.x) / 325, -0.68, 0.68) });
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
        if (!control && !objective && !round) score[b.r]++;
        if (a.robot === "boss") b.bosses = (b.bosses ?? 0) + 1;
        b.streak = (b.streak ?? 0) + 1;
        b.chain = b.lastKill != null && b.lastKill - t <= 4 ? b.chain + 1 : 1;
        b.lastKill = t;
        b.combo =
          (b.combo ?? 0) +
          (b.chain >= 2 && b.chain <= 4 ? 7 * (b.chain - 1) : 0) +
          ([5, 10, 15].includes(b.streak) ? b.streak * 7 : 0);
        b.kills++;
        if (head) b.headKills++;
        if (control?.points.some((z) => z.owner === b.r && inside(b, z)))
          b.guards++;
        for (const [other, when] of a.attackers)
          if (other !== b && when - t <= 8) other.assists++;
      } else if (a !== b) b.betrayals++;
      if (a === p) snd("down");
      else if (b === p && !ally) snd("kill");
      feed.unshift({
        txt: b.name + (head ? "   ◎   " : "   ›   ") + a.name,
        l: 4,
        r: b.r,
      });
      feed.length = min(4, feed.length);
      fx(a.x, a.y - 30, gold, 35);
    }
  }
  function boom(b) {
    const scale = ((b.radius ?? 138) / 138) * (b.a.bonus?.radius ?? 1);
    events.push({ x: b.x, y: b.y, age: 0, type: "burst", scale });
    fx(b.x, b.y, gold, 52, 345);
    fx(b.x, b.y, white, 16);
    if (abs(b.x - view.X - 640 / view.zoom) < 770) {
      shake = 6;
      snd("boom", {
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
    for (let a of P)
      if (!a.dead && a.inv <= 0) {
        let dx = a.x - b.x,
          dy = a.y - 34 - b.y,
          r = hypot(dx, dy);
        if (r < 138 * scale && !block(b.x, b.y, a.x, a.y - 34, level)) {
          damage(a, b.a, (b.n || 175) * (1 - r / (150 * scale)), false, b);
          if (b.stunLevel && b.a.r !== a.r && !a.dead)
            a.stun = max(
              a.stun,
              grenadeStun(b.stunLevel, r / (138 * scale), rand()),
            );
          a.u += dx * 3;
          a.v -= 210;
        }
      }
  }
  function shoot(a, wrist) {
    let w = a.gun,
      gun = model(a, w),
      wait = gun.FireRate,
      power = gun.Damage,
      speed = gun.BulletSpeed * unit,
      pl = a === p;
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
      a.ammo[w] = a.reserve[w] > 0 ? 1 : 0;
      if (a.reserve[w] > 0) a.reserve[w]--;
      a.wait = wait;
      if (pl) {
        shots++;
        snd("blade");
      }
      let victim = P.filter(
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
        victim.u +=
          a.face * (gun.BulletDescription.includes("Hammer") ? 465 : 230);
        if (victim.inv <= 0 && gun.BulletDescription.includes("Taser"))
          victim.jam = max(victim.jam, 0.55);
      }
      return;
    }
    if (wrist) {
      power = 175 * (a.bonus?.wristPower ?? 1);
      speed = 740;
    } else {
      a.ammo[w]--;
      a.wait = wait;
    }
    a.flash = 0.06;
    if (!rocket && w !== 5 && w !== 7)
      events.push({
        x: a.x + 10 * a.face,
        y: a.y - lineOfFire(a),
        age: 0,
        type: "case",
        angle: a.ang,
        weapon: w,
        vx: -a.face * (90 + rand() * 65),
        vy: -110 - rand() * 64,
      });
    a.recoil = rocket ? 9 : [5.3, 9, 8.5, 4.45, 5.75, 3.8, 9, 1.5, 4.2, 0][w];
    if (pl) shake = rocket || w === 1 ? 4 : 1.7;
    if (abs(a.x - view.X - 640 / view.zoom) < 810) {
      snd(rocket ? "rocket" : gun.subclass, {
        dx: a.x - p.x,
        dy: a.y - p.y,
        remote: !pl,
        pitch: 1 + ((gun.TypeId % 7) - 3) * 0.013,
      });
    }
    const physics = wrist ? {} : ballistics(gun);
    for (let i = 0; i < (!rocket && w === 2 ? 8 : 1); i++) {
      let ang =
        a.ang +
        ((rand() - 0.5) *
          (w === a.main && !wrist ? (a.bonus?.spread ?? 1) : 1) *
          ((pl ? 0 : 0.14 - 0.003 * (a.botLevel ?? 1)) +
            (wrist ? 0 : scatter(gun)))) /
          1.3078062542 ** stacks(a, "precision");
      if (pl && !wrist) shots++;
      B.push({
        x: a.x,
        y: a.y - lineOfFire(a),
        age: 0,
        a,
        ...physics,
        pierce:
          !rocket && w !== 5 && a.bonus?.pierce && rand() < a.bonus.pierce
            ? 1
            : physics.pierce,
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
  function update(d, command = {}) {
    if (mode !== 1) return;
    let { K = {}, mx = 640, my = 360, fire, shield, jump, swap } = command;
    if (
      !trial &&
      Number.isInteger(command.spawnChoice) &&
      command.spawnChoice >= 0 &&
      command.spawnChoice < level.spawns.length
    ) {
      p.spawnIndex = command.spawnChoice;
      snd("route");
    }
    if (trial) {
      if (K.KeyA || K.KeyD || K.KeyW || K.Space || jump) trial.started = true;
      t = trial.elapsed;
      p.inv = 0;
    } else {
      d = min(d, t);
      t = max(0, t - d);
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
      if (command.order) snd(control.order ? "route" : "clear");
    }
    for (let i = events.length - 1; i >= 0; i--) {
      events[i].age += d;
      if (events[i].age > 1.15) events.splice(i, 1);
    }
    mark -= d;
    shake = max(0, shake - 21 * d);
    hurt -= d;
    feed = feed.filter((m) => (m.l -= d) > 0);
    for (let a of P) {
      for (let index = 0; index < 2; index++)
        a.activeCD[index] = Math.max(0, a.activeCD[index] - d);
      if (a.dead) {
        if (a === p && Number.isInteger(swap) && swap >= 1 && swap <= 3)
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
      for (let key of [
        "wait",
        "delay",
        "inv",
        "dash",
        "rocket",
        "deploy",
        "sphere",
        "guard",
        "snare",
        "root",
        "stun",
        "jam",
        "float",
        "stockTime",
        "slash",
        "hit",
        "shieldFlash",
        "assistTime",
        "land",
        "flash",
        "switchTime",
        "ai",
        "hold",
      ])
        a[key] -= d;
      tickEffects(a, d, damage, fx);
      if (a.dead) continue;
      a.recoil = max(0, a.recoil - d * 65);
      if (a.delay <= 0) a.armor = min(a.cap, a.armor + d * 48);
      let pl = a === p,
        h = a.h,
        dir = +!!K.KeyD - !!K.KeyA,
        j = K.KeyW || K.Space,
        press = jump,
        s = fire,
        q = shield,
        down = K.KeyS,
        dx = view.X + mx / view.zoom - a.x,
        dy = view.Y + my / view.zoom - a.y + lineOfFire(a);
      if (pl && !trial) {
        if (dir || j || press || s || q || K.KeyG || K.KeyF || swap)
          activity = 4;
        if (activity > 0) activeSeconds += d;
        activity = Math.max(0, activity - d);
      }
      if (pl && swap) {
        const slots = rack(a);
        let w =
          slots[
            swap === 6 || swap === -1
              ? (slots.indexOf(a.gun) + (swap === 6 ? 1 : 4)) % 5
              : swap - 1
          ];
        if (slots.includes(w) && w !== a.gun) {
          a.gun = w;
          a.reload = 0;
          a.wait = a.switchTime = a.bonus?.switchDuration ?? 0.25;
          snd("draw");
        }
        swap = false;
      }

      if (!pl) {
        const cmd = think(a, P, t);
        if (objective) guideRunner(objective, a, cmd, score);
        ({ dx, dy, dir, j, press, s, q, down } = control
          ? steer(a, t, cmd)
          : cmd);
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
          : level.spawns.some(
              ([x, y], i) =>
                hypot(a.x - (a.r ? W - x : x), a.y - y) < (i ? 80 : 130),
            );
      a.nearSpawn = nearSpawn;
      if (nearSpawn && a.stockTime <= 0 && (pl ? K.KeyE : !a.reserve[a.main])) {
        replenish(a);
        a.stockTime = 3;
        if (pl) {
          announce("БОЕЗАПАС ПОПОЛНЕН", 0);
          snd("rearm");
        }
      }
      if (a.stun > 0) continue;
      if (pl) {
        for (const [i, key] of ["KeyZ", "KeyX"].entries())
          if (K[key] && activate(a, i)) {
            announce(i ? "ВОССТАНОВЛЕНИЕ" : "ФОРСАЖ ОРУЖИЯ", 0);
            snd(i ? "recover" : "overdrive");
          }
        if (
          K.KeyB &&
          a.nearSpawn &&
          a.stockTime <= 0 &&
          a.bonus?.presets?.length
        ) {
          const sets = a.bonus.presets;
          a.selectedKit = ((a.selectedKit ?? -1) + 1) % sets.length;
          const pack = sets[a.selectedKit];
          const hp = a.hp / a.max,
            shield = a.armor / a.cap;
          const career = validWeaponRole(a.weaponRole);
          const nextRole = career
            ? careerRole(a.h, pack.bonus.role)
            : pack.bonus.role;
          // Real presets were validated and snapshotted in the hangar. Recheck
          // their class before applying so a stale kit cannot bypass the rack.
          if (career && nextRole !== pack.bonus.role) continue;
          Object.assign(
            a,
            career ? classKit(pack.kit, nextRole) : loadout(pack.kit),
          );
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
          announce("КОМПЛЕКТ " + pack.number, 0);
          continue;
        }
      }
      if (a.reload > 0) {
        const duration = gun.ReloadTime * reloadScale(a);
        a.reload -= d;
        if (pl)
          for (const [phase, cue] of [
            [0.28, "out"],
            [0.67, "insert"],
            [0.85, "rack"],
          ]) {
            const point = (1 - phase) * duration;
            if (a.reload <= point && a.reload + d > point) snd(cue);
          }
        if (a.reload <= 0) {
          const count = min(gun.ClipSize - a.ammo[a.gun], a.reserve[a.gun]);
          a.ammo[a.gun] += count;
          a.reserve[a.gun] -= count;
          if (pl) snd("lock");
        }
      } else if (
        a.gun !== 9 &&
        a.reserve[a.gun] > 0 &&
        (!a.ammo[a.gun] || (pl && K.KeyR && a.ammo[a.gun] < gun.ClipSize))
      ) {
        a.reload = gun.ReloadTime * reloadScale(a);
        if (pl) snd("release");
      } else if (a.jam <= 0 && a.wait <= 0 && s && a.ammo[a.gun] > 0)
        shoot(a, false);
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
      const z = checkpoint(trial, control, p, d);
      if (z) {
        snd(trial.finished ? "victory" : "check", {
          pitch: trial.finished ? 1 : 1 + trial.splits.length * 0.06,
        });
        fx(z.x, z.y - 30, blue, 28, 139);
        events.push({
          type: "pulse",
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
    jump = false;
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
      updateControl(control, P, score, d, (z) => {
        const team = z.owner;
        const color = team ? red : blue;
        feed.unshift({
          txt: z.id + (team ? "    ПОТЕРЯНА" : "    ПОД КОНТРОЛЕМ"),
          l: 3.4,
          r: team,
        });
        feed.length = min(4, feed.length);
        snd(team ? "lost" : "capture");
        if (abs(z.x - p.x) < 680) {
          fx(z.x, z.y - 8, color, 16, 112);
          events.push({
            type: "pulse",
            x: z.x,
            y: z.y - 5,
            team,
            age: 0,
            tint: color,
          });
        }
      })
    )
      finish();
    if (control) {
      for (const r of [0, 1]) {
        const percent = score[r] >= 900 ? 90 : score[r] >= 500 ? 50 : 0;
        if (percent > control.milestones[r]) {
          control.milestones[r] = percent;
          announce((r ? "ВРАГ" : "СОЮЗНИКИ") + " • " + percent + "%", r);
          snd(r ? "lost" : "capture");
        }
      }
    }
    if (objective && objectiveStep(objective, P, score, d, announce)) finish();
    if (round && roundStep(round, P, score, d, restart, announce, boom))
      finish();
    if (!trial && t <= 1e-9) {
      if (round?.siege && score[0] < 5) score[1] = 5;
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
    get state() {
      return {
        P,
        B,
        F,
        p,
        score,
        level,
        gameType,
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
        mode,
      };
    },
  };
}
