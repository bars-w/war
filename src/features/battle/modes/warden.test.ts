import { describe, expect, it } from 'vitest';
import { Rng } from '../../../core/Rng';
import { getLevel, levels } from '../../arena/config';
import { KERNEL_RULESET_VERSION, createMatchKernel, restoreMatchKernel } from '../kernel/match-kernel';
import { projectSnapshot } from '../kernel/projection';
import { createMatchSimulation, type MatchSimulation } from '../kernel/simulation';
import { lineOfFire } from '../physics/physics';
import type { Blast, CombatBonus, Fighter } from '../match/model';
import { SIEGE } from './domination';
import { WARDEN_RULES, bossKindFor, configureRobot, roundStep, rounds } from './rounds';
import type { WardenVolley } from './rounds';

const STEP = 1 / 180;

function actor(r: number, extra: Partial<Fighter> = {}): Fighter {
  return {
    r,
    dead: 0,
    out: false,
    hp: 100,
    max: 100,
    shield: 0,
    shieldCap: 0,
    x: 800,
    y: 800,
    guard: 0,
    sphere: 0,
    shieldHP: 0,
    ...extra,
  } as Fighter;
}

function waveFiveWarden(): { round: NonNullable<ReturnType<typeof rounds>>; player: Fighter; boss: Fighter } {
  const round = rounds(SIEGE, 1, 'warden');
  if (!round) throw new Error('Missing siege round');
  round.index = 5;
  round.alarm = 0;
  return {
    round,
    player: actor(0, { hp: 5000, max: 5000, shield: 5000, shieldCap: 5000, x: 700, y: 820 }),
    boss: actor(1, {
      robot: 'warden',
      hp: 1080,
      max: 1080,
      shield: 620,
      shieldCap: 620,
      x: 1500,
      y: 820,
    }),
  };
}

describe('Warden (Страж) selection and configuration', () => {
  it('chooses the Warden deterministically for Hard+ foundry survival only', () => {
    expect(bossKindFor('foundry', 1)).toBe('warden');
    expect(bossKindFor('foundry', 2)).toBe('warden');
    expect(bossKindFor('foundry', 0)).toBe('boss');
    expect(bossKindFor('foundry', Number.NaN)).toBe('boss');
    expect(bossKindFor('ridge', 0)).toBe('boss');
    expect(bossKindFor('ridge', 1)).toBe('boss');
    expect(bossKindFor('ridge', 2)).toBe('titan');
    expect(bossKindFor('reactor', 0)).toBe('boss');
    expect(bossKindFor('reactor', 1)).toBe('boss');
    expect(bossKindFor('reactor', 2)).toBe('hydra');
    expect(bossKindFor(undefined, 2)).toBe('boss');
    expect(rounds(SIEGE, 1, 'warden')?.bossKind).toBe('warden');
    expect(rounds(SIEGE, 1)?.bossKind).toBe('boss');
    expect(rounds('team', 2, 'warden')).toBeNull();
  });

  it('turns the fifth-wave boss slot into a balanced Warden without touching the other waves', () => {
    const round = rounds(SIEGE, 1, 'warden');
    if (!round) throw new Error('Missing siege round');
    round.index = 5;
    const wave = [0, 1, 2, 3].map((j) => {
      const bot = actor(1, { i: j + 4 });
      configureRobot(bot, round);
      return bot;
    });
    expect(wave.map((bot) => bot.robot)).toEqual(['heavy', 'scout', 'rocket', 'warden']);
    const warden = wave[3];
    if (!warden) throw new Error('Missing Warden slot');
    expect(warden.name).toBe('Страж');
    expect(warden.h).toBe(3);
    expect(warden.role).toBe(2);
    expect(warden.main).toBe(3);
    expect(warden.wristId).toBe(2);
    expect(warden.deviceId).toBe(2);
    const chassis = warden.chassis;
    if (!chassis) throw new Error('Missing Warden chassis');
    expect(chassis).toEqual([1080, 620]);
    expect(warden.force).toBeCloseTo(1.45, 10);
    expect(warden.botLevel).toBe(10);
    // Stronger than line droids (350 hp / 330 shield / force 1.1) yet below the
    // Colossus pool (1260 / 840 / 1.8), with the Warden's aegis adding effective durability.
    expect(chassis[0]).toBeGreaterThan(350);
    expect(chassis[0]).toBeLessThan(1260);

    round.difficulty = 2;
    const hard = actor(1, { i: 7 });
    configureRobot(hard, round);
    expect(hard.robot).toBe('warden');
    expect(hard.chassis).toEqual([Math.round(1080 * 1.22), Math.round(620 * 1.22)]);
    expect(hard.force).toBeCloseTo(1.45 * 1.23, 10);
    expect(hard.botLevel).toBe(20);

    // Existing survival missions on ridge/reactor keep the Colossus slot.
    const ridge = rounds(SIEGE, 1);
    if (!ridge) throw new Error('Missing ridge round');
    ridge.index = 5;
    const colossus = actor(1, { i: 7 });
    configureRobot(colossus, ridge);
    expect(colossus.robot).toBe('boss');
    expect(colossus.name).toBe('Колосс');
    expect(colossus.chassis).toEqual([1260, 840]);
    expect(colossus.force).toBeCloseTo(1.8, 10);
  });
});

describe('Warden rules: aegis, fan telegraphs, sweeps and nova', () => {
  it('escalates through three distinct phases and ends the fifth wave when killed', () => {
    const { round, player, boss } = waveFiveWarden();
    const score = [4, 0];
    const blasts: Blast[] = [];
    const fired: WardenVolley[] = [];
    const announcements: string[] = [];
    const step = (dt = 1 / 180) =>
      roundStep(
        round,
        [player, boss],
        score,
        dt,
        () => {},
        (text) => announcements.push(text),
        (blast) => blasts.push(blast),
        (volley) => fired.push(volley),
      );

    // Phase I: the first live tick raises the finite aegis and locks the lead player.
    expect(step()).toBe(false);
    expect(round.bossPhase).toBe(1);
    expect(round.wardenAegis).toBe(1);
    expect(boss.shieldHP).toBe(WARDEN_RULES.aegis);
    expect(boss.sphere).toBeGreaterThan(0);
    expect(boss.guard).toBeGreaterThan(0);
    expect(round.bomb).toEqual({ x: 700, y: 808, time: 1.25 });
    expect(blasts).toHaveLength(0);
    expect(fired).toHaveLength(0);
    expect(announcements.some((text) => text.includes('БАСТИОН'))).toBe(true);
    expect(announcements.some((text) => text.includes('ВЕЕР ПЛАЗМЫ'))).toBe(true);

    // The aim lock is stable during the telegraph, then one five-bolt fan is released.
    for (let i = 0; i < 20; i++) step();
    expect(round.bomb).toMatchObject({ x: 700, y: 808 });
    expect(round.bomb?.time).toBeCloseTo(1.25 - 20 / 180, 9);
    for (let i = 0; i < 300 && fired.length === 0; i++) step();
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({ boss, phase: 1, pattern: 'sweep', shot: 0, shots: 1, x: 700, y: 808 });
    expect(round.warden).toBeNull();
    expect(round.bomb).toBeNull();
    expect(round.alarm).toBeGreaterThan(3.3);
    expect(round.alarm).toBeLessThanOrEqual(3.4);
    for (let i = 0; i < 300; i++) step();
    expect(fired).toHaveLength(1);
    expect(round.bomb).toBeNull();

    // Breaking the aegis removes both its guard and its bubble while phase I continues.
    boss.shieldHP = 0;
    boss.sphere = 0;
    step();
    expect(round.wardenAegis).toBe(0);
    expect(boss.guard).toBe(0);
    expect(boss.sphere).toBe(0);
    expect(announcements.some((text) => text.includes('АЭГИДА СТРАЖА РАЗБИТА'))).toBe(true);
    step();
    expect(boss.guard).toBe(0);
    expect(boss.sphere).toBe(0);

    // Phase II: the aegis shatters in a shockwave and a slow telegraph becomes a three-fan sweep.
    boss.hp = 600;
    boss.shield = 300;
    boss.sphere = 1;
    boss.guard = 0.05;
    step();
    expect(round.bossPhase).toBe(2);
    expect(round.wardenAegis).toBe(0);
    expect(boss.sphere).toBe(0);
    expect(boss.shieldHP).toBe(0);
    expect(boss.guard).toBe(0);
    expect(round.bomb).toBeNull();
    expect(round.warden).toBeNull();
    expect(round.alarm).toBeCloseTo(WARDEN_RULES.enter[2] ?? 0, 10);
    expect(blasts).toHaveLength(1);
    expect(blasts[0]).toMatchObject({ x: 1500, y: 784, n: 92, radius: 225, tech: 'plasma', a: boss });
    expect(announcements.some((text) => text.includes('ФАЗА II'))).toBe(true);
    round.alarm = 0;
    step();
    expect(round.bomb).toEqual({ x: 700, y: 808, time: 1.05 });
    expect(announcements.some((text) => text.includes('ШКВАЛЬНЫЙ ЗАЛП'))).toBe(true);
    const sweepStart: number[] = [];
    for (let i = 0; i < 500 && fired.length < 4; i++) {
      step();
      if (fired.length > 1 + sweepStart.length) sweepStart.push(i);
    }
    const phaseTwo = fired.slice(1);
    expect(phaseTwo).toHaveLength(3);
    expect(phaseTwo.map((volley) => volley.shot)).toEqual([0, 1, 2]);
    for (const volley of phaseTwo)
      expect(volley).toMatchObject({ boss, phase: 2, pattern: 'sweep', shots: 3, x: 700, y: 808 });
    const gapTwo = (sweepStart[1] ?? 0) - (sweepStart[0] ?? 0);
    const gapTwoNext = (sweepStart[2] ?? 0) - (sweepStart[1] ?? 0);
    expect(gapTwo).toBeGreaterThanOrEqual(28);
    expect(gapTwo).toBeLessThanOrEqual(30);
    expect(gapTwoNext).toBeGreaterThanOrEqual(28);
    expect(gapTwoNext).toBeLessThanOrEqual(30);
    expect(round.warden).toBeNull();
    expect(round.alarm).toBeGreaterThan(2);
    expect(round.alarm).toBeLessThanOrEqual(2.1);

    // Phase III: the core vents a radial nova, then a faster five-fan storm follows.
    boss.hp = 180;
    boss.shield = 100;
    step();
    expect(round.bossPhase).toBe(3);
    expect(round.bomb).toBeNull();
    expect(round.warden).toBeNull();
    expect(round.alarm).toBeCloseTo(WARDEN_RULES.enter[3] ?? 0, 10);
    expect(blasts).toHaveLength(2);
    expect(blasts[1]).toMatchObject({ x: 1500, y: 784, n: 108, radius: 232, tech: 'plasma', a: boss });
    expect(announcements.some((text) => text.includes('ФАЗА III'))).toBe(true);
    const nova = fired.slice(4);
    expect(nova).toHaveLength(WARDEN_RULES.nova);
    expect(nova.map((volley) => volley.shot)).toEqual(Array.from({ length: WARDEN_RULES.nova }, (_, i) => i));
    for (const volley of nova) expect(volley).toMatchObject({ phase: 3, pattern: 'nova', shots: 12 });
    round.alarm = 0;
    step();
    expect(round.bomb).toEqual({ x: 700, y: 808, time: 0.82 });
    expect(announcements.some((text) => text.includes('ПЛАЗМЕННЫЙ ШТОРМ'))).toBe(true);
    const stormStart: number[] = [];
    for (let i = 0; i < 500 && fired.length < 4 + 12 + 5; i++) {
      step();
      if (fired.length > 16 + stormStart.length) stormStart.push(i);
    }
    const storm = fired.slice(16);
    expect(storm).toHaveLength(5);
    expect(storm.map((volley) => volley.shot)).toEqual([0, 1, 2, 3, 4]);
    for (const volley of storm) expect(volley).toMatchObject({ boss, phase: 3, pattern: 'sweep', shots: 5 });
    for (let i = 1; i < stormStart.length; i++) {
      const gap = (stormStart[i] ?? 0) - (stormStart[i - 1] ?? 0);
      expect(gap).toBeGreaterThanOrEqual(18);
      expect(gap).toBeLessThanOrEqual(21);
    }
    expect(round.warden).toBeNull();
    expect(round.alarm).toBeGreaterThan(1.7);
    expect(round.alarm).toBeLessThanOrEqual(1.8);
    expect(fired.every((volley) => Number.isFinite(volley.x) && Number.isFinite(volley.y))).toBe(true);

    // Killing the Warden clears wave five exactly like the Colossus did.
    boss.dead = 3;
    boss.hp = 0;
    boss.shield = 0;
    expect(step()).toBe(true);
    expect(score).toEqual([5, 0]);
    expect(player.waves).toBe(5);
    expect(round.bomb).toBeNull();
    expect(round.warden).toBeNull();
  });

  it('does not touch the aegis of a Colossus wave or a dead Warden', () => {
    const { round, player, boss } = waveFiveWarden();
    round.bossKind = 'boss';
    boss.robot = 'boss';
    const blasts: Blast[] = [];
    const fired: WardenVolley[] = [];
    roundStep(
      round,
      [player, boss],
      [4, 0],
      STEP,
      () => {},
      () => {},
      (blast) => blasts.push(blast),
      (volley) => fired.push(volley),
    );
    expect(round.wardenAegis).toBeUndefined();
    expect(boss.shieldHP).toBe(0);
    expect(boss.sphere).toBe(0);
    expect(round.bomb).toEqual({ x: 700, y: 808, time: 1.75 });
    expect(fired).toHaveLength(0);

    round.bossKind = 'warden';
    boss.robot = 'warden';
    boss.dead = 4;
    round.bomb = { x: 1, y: 2, time: 3 };
    round.warden = { burst: 2, shot: 0, delay: 1, aimX: 1, aimY: 2 };
    round.wardenAegis = 1;
    roundStep(
      round,
      [player, boss],
      [4, 0],
      STEP,
      () => {},
      () => {},
      (blast) => blasts.push(blast),
      (volley) => fired.push(volley),
    );
    expect(round.bomb).toBeNull();
    expect(round.warden).toBeNull();
    expect(round.wardenAegis).toBe(0);
  });
});

const WARDEN_BONUS: CombatBonus = {
  role: 0,
  weaponFactor: 1,
  max: 300,
  shieldCap: 250,
  difficulty: 1,
};

function createWardenSimulation(seed = 0x77a2d, levelId = 'foundry'): MatchSimulation {
  const rng = new Rng(seed);
  return createMatchSimulation({
    id: 77,
    random: () => rng.next(),
    cls: 0,
    bonus: { ...WARDEN_BONUS },
    gameType: 'survival',
    levelId,
    humans: [{ index: 0 }],
    presentation: false,
  });
}

/** Clear waves 1-4 by knocking out every non-lead fighter; wave five respawns intact. */
function reachWarden(sim: MatchSimulation): void {
  const dt = 1 / 30;
  for (let guard = 0; guard < 1200; guard++) {
    const round = sim.state.round;
    if (!round) throw new Error('Survival round missing');
    if (round.index === 5) return;
    for (const a of sim.state.P)
      if (a.i !== 0 && a.dead <= 0 && !a.out) {
        a.dead = 1e9;
        a.out = true;
      }
    sim.step(dt, {});
  }
  throw new Error('Warden wave was not reached');
}

function stageDuel(sim: MatchSimulation): { p: Fighter; boss: Fighter } {
  const state = sim.state;
  for (const a of state.P)
    if (a.i !== 0 && a.robot !== 'warden') {
      a.dead = 1e9;
      a.out = true;
    }
  const p = state.P[0];
  const boss = state.P[7];
  if (!p || !boss) throw new Error('Missing duel fighters');
  Object.assign(p, {
    max: 6000,
    hp: 6000,
    shieldCap: 6000,
    shield: 6000,
    x: 700,
    y: 820,
    u: 0,
    v: 0,
    ground: true,
    delay: 0,
    inv: 0,
  });
  Object.assign(boss, { x: 1120, y: 820, u: 0, v: 0, ground: true, delay: 10, inv: 0 });
  state.B.length = 0;
  state.events.length = 0;
  return { p, boss };
}

function plasmaShots(sim: MatchSimulation, boss: Fighter) {
  return sim.state.B.filter((shot) => shot.a === boss && shot.tech === 'plasma');
}

describe('Warden in a real foundry survival simulation', () => {
  it('appears as wave-five boss on foundry Hard with finite stats and the expected wave roster', () => {
    const sim = createWardenSimulation();
    expect(sim.state.round?.bossKind).toBe('warden');
    reachWarden(sim);
    const state = sim.state;
    expect(state.round?.index).toBe(5);
    expect(state.round?.difficulty).toBe(1);
    expect(state.round?.bossKind).toBe('warden');
    expect(state.P.filter((a) => a.robot).map((a) => a.robot)).toEqual([
      'heavy',
      'scout',
      'rocket',
      'warden',
    ]);
    const boss = state.P[7];
    if (!boss) throw new Error('Missing Warden');
    expect(boss.name).toBe('Страж');
    expect(boss.robot).toBe('warden');
    expect(boss.gun).toBe(3);
    expect(boss.h).toBe(3);
    expect(boss.role).toBe(2);
    expect(boss.max).toBe(1080);
    expect(boss.hp).toBe(1080);
    expect(boss.shieldCap).toBe(620);
    expect(boss.shield).toBe(620);
    expect(boss.x).toBeGreaterThan(0);
    expect(boss.x).toBeLessThan(getLevel('foundry').width);
    for (const value of [boss.x, boss.y, boss.max, boss.shieldCap, boss.force])
      expect(Number.isFinite(value)).toBe(true);

    // The same selection works through the public kernel config.
    const ridge = createMatchKernel({
      seed: 1,
      mode: 'survival',
      levelId: 'ridge',
      bonus: { ...WARDEN_BONUS },
    });
    expect(ridge.snapshot().round?.bossKind).toBe('boss');
    const reactorHard = createMatchKernel({
      seed: 1,
      mode: 'survival',
      levelId: 'reactor',
      bonus: { ...WARDEN_BONUS, difficulty: 1 },
    });
    expect(reactorHard.snapshot().round?.bossKind).toBe('boss');
    const reactorNightmare = createMatchKernel({
      seed: 1,
      mode: 'survival',
      levelId: 'reactor',
      bonus: { ...WARDEN_BONUS, difficulty: 2 },
    });
    expect(reactorNightmare.snapshot().round?.bossKind).toBe('hydra');
    const normal = createMatchKernel({
      seed: 1,
      mode: 'survival',
      levelId: 'foundry',
      bonus: { ...WARDEN_BONUS, difficulty: 0 },
    });
    expect(normal.snapshot().round?.bossKind).toBe('boss');
    const wardenKernel = createMatchKernel({
      seed: 1,
      mode: 'survival',
      levelId: 'foundry',
      bonus: { ...WARDEN_BONUS, difficulty: 1 },
    });
    expect(wardenKernel.snapshot().round?.bossKind).toBe('warden');
    for (const level of levels) {
      const kernel = createMatchKernel({
        seed: 2,
        mode: 'survival',
        levelId: level.id,
        bonus: { ...WARDEN_BONUS, difficulty: 1 },
      });
      const snapshot = kernel.snapshot();
      expect(snapshot.levelId).toBe(level.id);
      expect(snapshot.projectiles).toHaveLength(0);
    }
  });

  it('absorbs frontal shots with the aegis, lets flanking shots through at guarded damage, and shatters', () => {
    const sim = createWardenSimulation();
    reachWarden(sim);
    const { p, boss } = stageDuel(sim);
    const round = sim.state.round;
    if (!round) throw new Error('Missing round');

    sim.step(STEP, {});
    expect(round.wardenAegis).toBe(1);
    expect(boss.shieldHP).toBe(WARDEN_RULES.aegis);
    expect(boss.sphere).toBeGreaterThan(0);
    expect(boss.guard).toBeGreaterThan(0);
    expect(sim.state.P[7]).toBe(boss);

    // Frontal projectile: absorbed by the directional aegis for its full damage.
    const beforeAbsorb = { hp: boss.hp, shield: boss.shield, shieldHP: boss.shieldHP };
    boss.delay = 10;
    const front = boss.ang;
    sim.state.B.push({
      a: p,
      x: boss.x + Math.cos(front) * 54,
      y: boss.y - 32 + Math.sin(front) * 54,
      u: -Math.cos(front) * 720,
      v: -Math.sin(front) * 720,
      age: 0,
      l: 1,
      n: 100,
      weapon: 0,
    });
    sim.step(STEP, {});
    expect(boss.shieldHP).toBeCloseTo(beforeAbsorb.shieldHP - 100, 8);
    expect(boss.hp).toBe(beforeAbsorb.hp);
    expect(boss.shield).toBeCloseTo(beforeAbsorb.shield, 8);
    expect(round.wardenAegis).toBeCloseTo(200 / WARDEN_RULES.aegis, 8);

    // Flanking projectile: bypasses the frontal absorb and loses 45% to the guard aura.
    const beforeFlank = { hp: boss.hp, shield: boss.shield, shieldHP: boss.shieldHP };
    const behind = boss.ang;
    sim.state.B.push({
      a: p,
      x: boss.x - Math.cos(behind) * 26,
      y: boss.y - 32 - Math.sin(behind) * 26,
      u: Math.cos(behind) * 900,
      v: Math.sin(behind) * 900,
      age: 0,
      l: 1,
      n: 100,
      weapon: 0,
    });
    for (let i = 0; i < 10 && beforeFlank.hp + beforeFlank.shield - (boss.hp + boss.shield) < 1; i++)
      sim.step(STEP, {});
    const flankDamage = beforeFlank.hp + beforeFlank.shield - (boss.hp + boss.shield);
    expect(flankDamage).toBeGreaterThan(50);
    expect(flankDamage).toBeLessThan(60);
    expect(boss.shieldHP).toBeCloseTo(beforeFlank.shieldHP, 8);
    expect(round.wardenAegis).toBeGreaterThan(0);

    // One more heavy frontal hit breaks the aegis: the bubble and guard both disappear.
    const breaker = boss.ang;
    sim.state.B.push({
      a: p,
      x: boss.x + Math.cos(breaker) * 54,
      y: boss.y - 32 + Math.sin(breaker) * 54,
      u: -Math.cos(breaker) * 720,
      v: -Math.sin(breaker) * 720,
      age: 0,
      l: 1,
      n: 600,
      weapon: 0,
    });
    for (let i = 0; i < 4 && round.wardenAegis !== 0; i++) sim.step(STEP, {});
    expect(boss.shieldHP).toBeLessThanOrEqual(0);
    expect(boss.sphere).toBe(0);
    expect(boss.guard).toBe(0);
    expect(round.wardenAegis).toBe(0);
    const guardedFlank = beforeFlank.hp + beforeFlank.shield - (boss.hp + boss.shield);
    expect(guardedFlank).toBeGreaterThan(50);
  });

  it('telegraphs, fires five real plasma bolts that hurt the player, then escalates to nova and death', () => {
    const sim = createWardenSimulation();
    reachWarden(sim);
    const { p, boss } = stageDuel(sim);
    const round = sim.state.round;
    if (!round) throw new Error('Missing round');
    sim.step(STEP, {});
    // Break the aegis so the whole plasma fan is measured against the open core phase I.
    boss.shieldHP = 0;
    boss.sphere = 0;
    sim.step(STEP, {});
    expect(round.wardenAegis).toBe(0);
    // Silence the Warden's regular gun, grenades and mines so only the plasma
    // fan can damage the player during the probe.
    boss.wait = 1e6;
    boss.rocket = 1e6;
    boss.deploy = 1e6;

    Object.assign(p, { x: 700, y: 820, u: 0, v: 0, ground: true, hp: 6000, shield: 6000, delay: 0 });
    Object.assign(boss, { x: 1120, y: 820, u: 0, v: 0, ground: true, delay: 10 });
    sim.state.B.length = 0;
    sim.state.events.length = 0;
    round.alarm = 0;
    sim.step(STEP, {});
    expect(round.bomb).toEqual({ x: 700, y: 808, time: 1.25 });
    expect(round.bossPhase).toBe(1);
    expect(plasmaShots(sim, boss)).toHaveLength(0);

    let sweepTick = -1;
    for (let tick = 0; tick < 400 && sweepTick < 0; tick++) {
      sim.step(STEP, {});
      if (plasmaShots(sim, boss).length > 0) sweepTick = tick;
    }
    expect(sweepTick).toBeGreaterThanOrEqual(0);
    const firstFan = plasmaShots(sim, boss);
    expect(firstFan).toHaveLength(5);
    expect(round.bomb).toBeNull();
    expect(round.warden).toBeNull();
    const muzzleY = boss.y - lineOfFire(boss);
    const base = Math.atan2(808 - muzzleY, 700 - boss.x);
    const offsets = firstFan
      .map((shot) =>
        Math.atan2(Math.sin(Math.atan2(shot.v, shot.u) - base), Math.cos(Math.atan2(shot.v, shot.u) - base)),
      )
      .sort((a, b) => a - b);
    const lowest = offsets[0] ?? Number.NaN;
    const highest = offsets[4] ?? Number.NaN;
    expect(highest - lowest).toBeCloseTo(0.44, 6);
    expect(lowest).toBeCloseTo(-0.22, 6);
    expect(highest).toBeCloseTo(0.22, 6);
    for (let i = 1; i < offsets.length; i++)
      expect((offsets[i] ?? Number.NaN) - (offsets[i - 1] ?? Number.NaN)).toBeCloseTo(0.11, 6);
    for (const shot of firstFan) {
      expect(shot.n).toBe(30);
      expect(shot.l).toBeCloseTo(1.5, 6);
      expect(shot.device).toBe(true);
      expect(shot.weapon).toBe(0);
      expect(shot.rocket).toBeFalsy();
      expect(Number.isFinite(shot.u + shot.v + shot.x + shot.y)).toBe(true);
    }
    expect(sim.state.events.some((event) => event.type === 'pulse' && event.tint === '#62f4de')).toBe(true);

    // Standing on the locked point costs real health: the centre bolt crosses the torso.
    const poolBefore = p.hp + p.shield;
    for (let tick = 0; tick < 150; tick++) sim.step(STEP, {});
    expect(p.hp + p.shield).toBeLessThan(poolBefore - 20);
    for (const value of [p.x, p.y, p.hp, p.shield, boss.hp, boss.shield, round.alarm])
      expect(Number.isFinite(value)).toBe(true);

    // Force the pool across the thresholds in the live simulation.
    boss.hp = 600;
    boss.shield = 300;
    sim.state.B.length = 0;
    sim.state.events.length = 0;
    sim.step(STEP, {});
    expect(round.bossPhase).toBe(2);
    expect(round.wardenAegis).toBe(0);
    expect(boss.sphere).toBe(0);
    expect(boss.guard).toBe(0);
    expect(sim.state.events.some((event) => event.type === 'burst')).toBe(true);

    boss.hp = 180;
    boss.shield = 100;
    sim.state.B.length = 0;
    sim.state.events.length = 0;
    sim.step(STEP, {});
    expect(round.bossPhase).toBe(3);
    expect(sim.state.events.some((event) => event.type === 'burst')).toBe(true);
    const nova = plasmaShots(sim, boss);
    expect(nova).toHaveLength(WARDEN_RULES.nova);
    const novaAngles = nova
      .map((shot) => (Math.atan2(shot.v, shot.u) + Math.PI * 2) % (Math.PI * 2))
      .sort((a, b) => a - b);
    for (const shot of nova) {
      expect(shot.n).toBe(22);
      expect(shot.l).toBeCloseTo(1.15, 6);
      expect(shot.device).toBe(true);
    }
    for (let i = 1; i < novaAngles.length; i++)
      expect((novaAngles[i] ?? Number.NaN) - (novaAngles[i - 1] ?? Number.NaN)).toBeCloseTo(
        (Math.PI * 2) / WARDEN_RULES.nova,
        6,
      );

    // Kill the boss from behind with a real player projectile: the boss counter
    // moves, the fifth wave clears and the survival match finishes.
    const beforeKills = p.bosses ?? 0;
    const behind = boss.ang;
    sim.state.B.length = 0;
    sim.state.B.push({
      a: p,
      x: boss.x - Math.cos(behind) * 24,
      y: boss.y - 32 - Math.sin(behind) * 24,
      u: Math.cos(behind) * 900,
      v: Math.sin(behind) * 900,
      age: 0,
      l: 1,
      n: 100000,
      weapon: 0,
    });
    for (let i = 0; i < 12 && !sim.finished; i++) sim.step(STEP, {});
    expect(boss.dead).toBeGreaterThan(0);
    expect(boss.out).toBe(true);
    expect(p.bosses).toBe(beforeKills + 1);
    expect(sim.finished).toBe(true);
    expect(sim.state.mode).toBe(3);
    expect(sim.state.score).toEqual([5, 0]);
    expect(p.waves).toBe(5);
    expect(round.bomb).toBeNull();
    expect(round.warden).toBeNull();
    expect(round.wardenAegis).toBe(0);
  });

  it('is deterministic for equal seeds and projects live Warden state into a detached plain snapshot', () => {
    interface Captured {
      readonly tick: number;
      readonly snapshot: ReturnType<typeof projectSnapshot>;
    }
    const run = (seed: number): { plain: string; aegis: Captured; sweep: Captured } => {
      const sim = createWardenSimulation(seed);
      reachWarden(sim);
      const { boss } = stageDuel(sim);
      const round = sim.state.round;
      if (!round) throw new Error('Missing round');
      sim.step(STEP, {});
      const aegisTick = 1000;
      const aegis = {
        tick: aegisTick,
        snapshot: projectSnapshot(sim.state, aegisTick, new Set([0]), KERNEL_RULESET_VERSION),
      };
      // Force phase II so the three-volley sweep stays active between shots.
      boss.hp = 600;
      boss.shield = 300;
      sim.step(STEP, {});
      round.alarm = 0;
      let sweep: Captured | null = null;
      for (let tick = 0; tick < 600; tick++) {
        sim.step(STEP, {});
        if (!sweep && round.warden && round.warden.shot === 1) {
          const tickNumber = 2000 + tick;
          const snapshot = projectSnapshot(sim.state, tickNumber, new Set([0]), KERNEL_RULESET_VERSION);
          sweep = { tick: tickNumber, snapshot };
          // Mutating the detached snapshot must not reach live state or a later projection.
          const liveCopy = structuredClone(snapshot);
          const mutated = structuredClone(snapshot);
          const roundView = mutated.round as {
            wardenAegis?: number;
            warden?: { burst: number } | null;
          };
          expect(roundView.wardenAegis).toBe(0);
          expect(roundView.warden?.burst).toBe(2);
          roundView.wardenAegis = 0.123;
          if (roundView.warden) roundView.warden.burst = 99;
          const again = projectSnapshot(sim.state, tickNumber, new Set([0]), KERNEL_RULESET_VERSION);
          expect(again).toEqual(liveCopy);
          expect(again).not.toEqual(mutated);
          expect(again.round?.wardenAegis).toBe(0);
          expect(again.round?.warden?.burst).toBe(2);
        }
      }
      if (!sweep) throw new Error('Sweep was never captured');
      const plain = JSON.stringify(projectSnapshot(sim.state, 3000, new Set([0]), KERNEL_RULESET_VERSION));
      expect(boss.name).toBe('Страж');
      return { plain, aegis, sweep };
    };
    const first = run(0xabc);
    const second = run(0xabc);
    expect(first.plain).toBe(second.plain);
    expect(first.aegis.snapshot).toEqual(second.aegis.snapshot);
    const aegisRound = first.aegis.snapshot.round;
    if (!aegisRound) throw new Error('Missing projected round');
    expect(aegisRound.bossKind).toBe('warden');
    expect(aegisRound.bossPhase).toBe(1);
    expect(aegisRound.wardenAegis).toBe(1);
    expect(aegisRound.warden).toBeNull();
    const wardenFighter = first.aegis.snapshot.fighters[7];
    expect(wardenFighter?.bot).toBe('warden');
    expect(wardenFighter?.name).toBe('Страж');
    const sweepRound = first.sweep.snapshot.round;
    if (!sweepRound) throw new Error('Missing projected sweep round');
    expect(sweepRound.bossKind).toBe('warden');
    expect(sweepRound.bossPhase).toBe(2);
    expect(sweepRound.wardenAegis).toBe(0);
    expect(sweepRound.warden).toMatchObject({ burst: 2, shot: 1 });
    if (sweepRound.warden) {
      expect(sweepRound.warden.delay).toBeGreaterThan(0);
      expect(Number.isFinite(sweepRound.warden.aimX + sweepRound.warden.aimY)).toBe(true);
    }
    expect(first.sweep.snapshot.projectiles.some((shot) => shot.owner === 7 && shot.weapon === 0)).toBe(true);
    expect(JSON.parse(JSON.stringify(aegisRound))).toEqual(aegisRound);
    expect(JSON.parse(JSON.stringify(sweepRound))).toEqual(sweepRound);
  });
});

describe('Warden in the deterministic kernel and replay', () => {
  it('round-trips the Warden config and its snapshot fields through exportReplay/restoreMatchKernel', () => {
    const config = {
      seed: 0x51ee7,
      matchId: 4242,
      mode: 'survival',
      levelId: 'foundry',
      bonus: { ...WARDEN_BONUS },
      humans: [{ index: 0 }],
    };
    const original = createMatchKernel(config);
    const start = original.snapshot();
    expect(start.round?.bossKind).toBe('warden');
    expect(start.round?.wardenAegis).toBe(0);
    expect(start.round?.warden).toBeNull();
    expect(start.round?.bossPhase).toBe(1);
    for (let tick = 0; tick < 240; tick++)
      original.step({
        0: {
          move: Math.sin(tick / 20),
          aimX: 1200 + Math.cos(tick / 17) * 200,
          aimY: 760 + Math.sin(tick / 13) * 40,
          fire: tick % 5 === 0,
          jump: tick === 40,
        },
      });
    const snapshot = original.snapshot();
    expect(snapshot.round?.bossKind).toBe('warden');
    expect(snapshot.round?.warden).toBeNull();
    expect(snapshot.finished).toBe(false);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
    const replay = original.exportReplay();
    expect(replay.config.levelId).toBe('foundry');
    expect(replay.config.bonus?.difficulty).toBe(1);
    const restored = restoreMatchKernel(JSON.parse(JSON.stringify(replay)) as typeof replay);
    expect(restored.snapshot()).toEqual(snapshot);
    for (let tick = 240; tick < 420; tick++) {
      const input = { 0: { move: tick % 80 < 40 ? 1 : -1, aimX: 1600, aimY: 760, fire: tick % 4 === 0 } };
      original.step(input);
      restored.step(input);
      if (tick % 13 === 0) expect(restored.snapshot()).toEqual(original.snapshot());
    }
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.snapshot().round?.bossKind).toBe('warden');
    for (const fighter of restored.snapshot().fighters)
      for (const value of [fighter.x, fighter.y, fighter.hp, fighter.shield, fighter.angle])
        expect(Number.isFinite(value)).toBe(true);
  });
});
