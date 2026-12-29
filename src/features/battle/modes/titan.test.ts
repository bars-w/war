import { describe, expect, it } from 'vitest';
import { Rng } from '../../../core/Rng';
import { getLevel } from '../../arena/config';
import { KERNEL_RULESET_VERSION, createMatchKernel, restoreMatchKernel } from '../kernel/match-kernel';
import { projectSnapshot } from '../kernel/projection';
import { createMatchSimulation, type MatchSimulation } from '../kernel/simulation';
import type { Blast, CombatBonus, Fighter } from '../match/model';
import { SIEGE } from './domination';
import {
  TITAN_RULES,
  bossDisplayName,
  bossKindFor,
  configureRobot,
  isBossRobot,
  roundStep,
  rounds,
} from './rounds';
import type { TitanShot } from './rounds';

const STEP = 1 / 180;
const TITAN_HP = 1440;
const TITAN_SHIELD = 927;
const TITAN_FORCE = 1.55 * 1.23;
const TITAN_BONUS: CombatBonus = { role: 0, weaponFactor: 1, max: 300, shieldCap: 250, difficulty: 2 };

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

function ridgeDuo(): { round: NonNullable<ReturnType<typeof rounds>>; player: Fighter; boss: Fighter } {
  const round = rounds(SIEGE, 2, 'titan');
  if (!round) throw new Error('Missing siege round');
  round.index = 5;
  round.alarm = 0;
  return {
    round,
    player: actor(0, { hp: 8000, max: 8000, shield: 8000, shieldCap: 8000, x: 900, y: 820 }),
    boss: actor(1, {
      robot: 'titan',
      hp: TITAN_HP,
      max: TITAN_HP,
      shield: TITAN_SHIELD,
      shieldCap: TITAN_SHIELD,
      x: 1600,
      y: 820,
    }),
  };
}

describe('Titan (Титан) selection, configuration and pure helpers', () => {
  it('selects Titan only for ridge Nightmare and leaves Colossus/Warden/Hydra untouched', () => {
    expect(bossKindFor('ridge', 0)).toBe('boss');
    expect(bossKindFor('ridge', 1)).toBe('boss');
    expect(bossKindFor('ridge', 2)).toBe('titan');
    expect(bossKindFor('foundry', 0)).toBe('boss');
    expect(bossKindFor('foundry', 1)).toBe('warden');
    expect(bossKindFor('foundry', 2)).toBe('warden');
    expect(bossKindFor('reactor', 0)).toBe('boss');
    expect(bossKindFor('reactor', 1)).toBe('boss');
    expect(bossKindFor('reactor', 2)).toBe('hydra');
    expect(bossKindFor('ridge', Number.NaN)).toBe('boss');
    expect(bossKindFor(undefined, 2)).toBe('boss');
    expect(rounds(SIEGE, 2, 'titan')?.bossKind).toBe('titan');
    expect(rounds(SIEGE, 2)?.bossKind).toBe('boss');
    expect(rounds('team', 2, 'titan')).toBeNull();

    // Warden, Hydra and Colossus configurations stay exactly as they were.
    for (const [kind, level, difficulty, name, robot] of [
      ['warden', 'foundry', 2, 'Страж', 'warden'],
      ['hydra', 'reactor', 2, 'Гидра', 'hydra'],
      ['boss', 'ridge', 1, 'Колосс', 'boss'],
    ] as const) {
      const round = rounds(SIEGE, difficulty, kind);
      if (!round) throw new Error('Missing rounds');
      round.index = 5;
      const bot = actor(1, { i: 7 });
      configureRobot(bot, round);
      expect(level).toBeTruthy();
      expect(bot.robot).toBe(robot);
      expect(bot.name).toBe(name);
    }

    // Pure helpers for the future HUD/tactics integration.
    expect(isBossRobot('boss')).toBe(true);
    expect(isBossRobot('warden')).toBe(true);
    expect(isBossRobot('hydra')).toBe(true);
    expect(isBossRobot('titan')).toBe(true);
    for (const regular of ['scout', 'rifle', 'rocket', 'heavy', 'jammer'] as const)
      expect(isBossRobot(regular)).toBe(false);
    expect(isBossRobot(undefined)).toBe(false);
    expect(isBossRobot(null)).toBe(false);
    expect(bossDisplayName('boss')).toBe('Колосс');
    expect(bossDisplayName('warden')).toBe('Страж');
    expect(bossDisplayName('hydra')).toBe('Гидра');
    expect(bossDisplayName('titan')).toBe('Титан');
    expect(bossDisplayName(undefined)).toBe('Колосс');
    expect(bossDisplayName(null)).toBe('Колосс');
  });

  it('turns the fifth-wave boss slot into the siege Titan without touching earlier waves', () => {
    const round = rounds(SIEGE, 2, 'titan');
    if (!round) throw new Error('Missing siege round');
    round.index = 5;
    const wave = [0, 1, 2, 3].map((j) => {
      const bot = actor(1, { i: j + 4 });
      configureRobot(bot, round);
      return bot;
    });
    expect(wave.map((bot) => bot.robot)).toEqual(['heavy', 'scout', 'rocket', 'titan']);
    const titan = wave[3];
    if (!titan) throw new Error('Missing Titan slot');
    expect(titan.name).toBe('Титан');
    expect(titan.h).toBe(3);
    expect(titan.role).toBe(0);
    expect(titan.main).toBe(3);
    expect(titan.wristId).toBe(0);
    expect(titan.deviceId).toBe(0);
    expect(titan.chassis).toEqual([TITAN_HP, TITAN_SHIELD]);
    expect(titan.force).toBeCloseTo(TITAN_FORCE, 10);
    expect(titan.botLevel).toBe(20);

    // Hull sits between Hydra (1989) and Colossus (2562) at Nightmare; power
    // sits between Hydra (1.6605) and Colossus (2.214).
    expect(TITAN_HP + TITAN_SHIELD).toBeGreaterThan(1159 + 830);
    expect(TITAN_HP + TITAN_SHIELD).toBeLessThan(Math.round(1260 * 1.22) + Math.round(840 * 1.22));
    expect(TITAN_FORCE).toBeGreaterThan(1.35 * 1.23);
    expect(TITAN_FORCE).toBeLessThan(1.8 * 1.23);
    // Armor/overheat cycle tuning: three phases, each a little more exposed.
    expect(TITAN_RULES.armor[1]).toBeLessThan(TITAN_RULES.armor[2] ?? 1);
    expect(TITAN_RULES.armor[2]).toBeLessThan(TITAN_RULES.armor[3] ?? 1);
    expect(TITAN_RULES.vent[1]).toBeGreaterThan(TITAN_RULES.vent[2] ?? 0);
    expect(TITAN_RULES.vent[2]).toBeGreaterThan(TITAN_RULES.vent[3] ?? 0);
    expect(TITAN_RULES.sequences[1]).toEqual(['rail', 'rail']);
    expect(TITAN_RULES.sequences[2]).toEqual(['rail', 'seismic']);
    expect(TITAN_RULES.sequences[3]).toEqual(['rail', 'seismic', 'rail']);

    const clues = [1, 2, 3, 4].map((index) => {
      round.index = index;
      const kinds = [0, 1, 2, 3].map((j) => {
        const bot = actor(1, { i: j + 4 });
        configureRobot(bot, round);
        return bot.robot;
      });
      return kinds.join(',');
    });
    expect(clues).toEqual([
      'scout,scout,rifle,scout',
      'rifle,jammer,scout,rocket',
      'rocket,rifle,heavy,scout',
      'heavy,rocket,jammer,heavy',
    ]);
  });
});

describe('Titan rules: armor -> cool barrage -> overheat window -> next phase', () => {
  it('cycles rail/seismic patterns, opens vents after each cycle and escalates through three phases', () => {
    const { round, player, boss } = ridgeDuo();
    const score = [4, 0];
    const blasts: Blast[] = [];
    const fired: TitanShot[] = [];
    const announcements: string[] = [];
    const step = (dt = STEP) =>
      roundStep(
        round,
        [player, boss],
        score,
        dt,
        () => {},
        (text) => announcements.push(text),
        (blast) => blasts.push(blast),
        () => {},
        () => {},
        (shot) => fired.push(shot),
      );

    // Phase I wakes armored and arms the first railgun lane at the lead player's torso.
    expect(step()).toBe(false);
    expect(round.bossPhase).toBe(1);
    expect(round.titan).toEqual({
      overheated: false,
      vent: 0,
      step: 0,
      pattern: 'rail',
      aimX: 900,
      aimY: 786,
    });
    expect(round.bomb).toEqual({ x: 900, y: 786, time: 1.25 });
    expect(fired).toHaveLength(0);
    expect(blasts).toHaveLength(0);
    expect(announcements.some((text) => text.includes('РЕЛЬСОТРОН · ЗАРЯД'))).toBe(true);
    for (let i = 0; i < 20; i++) step();
    expect(round.bomb).toMatchObject({ x: 900, y: 786 });
    expect(round.bomb?.time ?? 0).toBeCloseTo(1.25 - 20 / 180, 9);

    // First slug fires after the 1.25 s telegraph; the cycle has a second rail.
    const railTicks: number[] = [];
    for (let i = 0; i < 400 && fired.length < 1; i++) {
      step();
      if (fired.length > railTicks.length) railTicks.push(i);
    }
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({ boss, phase: 1, pattern: 'rail', x: 900, y: 786 });
    expect(round.titan).toMatchObject({ overheated: false, step: 1, pattern: 'rail' });
    expect(round.bomb).toBeNull();
    expect(round.alarm).toBeGreaterThan(2.3);
    expect(round.alarm).toBeLessThanOrEqual(2.4);

    // Rest, second lock, second rail, then the forced overheat window.
    for (let i = 0; i < 600 && round.bomb === null; i++) step();
    expect(round.bomb).toEqual({ x: 900, y: 786, time: 1.25 });
    expect(announcements.filter((text) => text.includes('РЕЛЬСОТРОН · ЗАРЯД'))).toHaveLength(2);
    for (let i = 0; i < 400 && fired.length < 2; i++) step();
    expect(fired).toHaveLength(2);
    expect(fired[1]).toMatchObject({ boss, phase: 1, pattern: 'rail', x: 900, y: 786 });
    expect(round.titan).toMatchObject({ overheated: true, vent: 3.2, step: 0 });
    expect(round.bomb).toBeNull();
    expect(announcements.some((text) => text.includes('ПЕРЕГРЕВ · ВЕНТИЛЯЦИЯ ОТКРЫТА'))).toBe(true);
    const ventStart = round.titan?.vent ?? 0;
    for (let i = 0; i < 60; i++) step();
    expect(round.titan?.overheated).toBe(true);
    expect(round.titan?.vent).toBeCloseTo(ventStart - 60 / 180, 8);
    expect(fired).toHaveLength(2);
    expect(round.bomb).toBeNull();
    for (let i = 0; i < 700 && round.titan?.overheated; i++) step();
    expect(round.titan).toMatchObject({ overheated: false, vent: 0, step: 0 });
    expect(round.alarm).toBe(0);
    expect(announcements.some((text) => text.includes('БРОНЯ ЗАКРЫТА · ЗАРЯД'))).toBe(true);

    // Phase II: crossing 67% blasts the vents open immediately and strips plating.
    boss.hp = 800;
    boss.shield = 450;
    step();
    expect(round.bossPhase).toBe(2);
    expect(round.bomb).toBeNull();
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.8, step: 0, pattern: 'rail' });
    expect(blasts).toHaveLength(1);
    expect(blasts[0]).toMatchObject({ x: 1600, y: 790, n: 60, radius: 200, tech: 'plasma', a: boss });
    expect(announcements.some((text) => text.includes('БРОНЯ II · СБРОС ТЕПЛА'))).toBe(true);
    for (let i = 0; i < 700 && round.titan?.overheated; i++) step();
    expect(round.titan?.overheated).toBe(false);
    expect(round.alarm).toBeCloseTo(TITAN_RULES.enter[2] ?? 0, 10);
    for (let i = 0; i < 500 && round.bomb === null; i++) step();
    expect(round.bomb).toEqual({ x: 900, y: 786, time: 1.1 });
    for (let i = 0; i < 400 && fired.length < 3; i++) step();
    expect(fired[2]).toMatchObject({ boss, phase: 2, pattern: 'rail', x: 900, y: 786 });
    expect(round.titan).toMatchObject({ overheated: false, step: 1, pattern: 'rail' });
    expect(round.alarm).toBeGreaterThan(1.9);
    expect(round.alarm).toBeLessThanOrEqual(2.0);

    // Second attack of phase II is the seismic strike telegraphed at the Titan's feet.
    for (let i = 0; i < 500 && round.bomb === null; i++) step();
    expect(round.titan?.pattern).toBe('seismic');
    expect(round.bomb).toEqual({ x: 1600, y: 800, time: 1.15 });
    expect(announcements.some((text) => text.includes('СЕЙСМИЧЕСКИЙ УДАР'))).toBe(true);
    for (let i = 0; i < 400 && fired.length < 4; i++) step();
    expect(fired[3]).toMatchObject({ boss, phase: 2, pattern: 'seismic', x: 1600, y: 800 });
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.8, step: 0 });
    expect(round.bomb).toBeNull();

    // Phase III: crossing 34% opens the core, shortens the vent and adds a third attack.
    boss.hp = 400;
    boss.shield = 250;
    step();
    expect(round.bossPhase).toBe(3);
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.3, step: 0, pattern: 'rail' });
    expect(blasts).toHaveLength(2);
    expect(blasts[1]).toMatchObject({ x: 1600, y: 790, n: 75, radius: 215, tech: 'plasma', a: boss });
    expect(announcements.some((text) => text.includes('ЯДРО III · АВАРИЙНЫЙ СБРОС'))).toBe(true);
    for (let i = 0; i < 700 && round.titan?.overheated; i++) step();
    expect(round.titan?.overheated).toBe(false);
    expect(round.alarm).toBeCloseTo(TITAN_RULES.enter[3] ?? 0, 10);

    const phaseThree: { x: number; y: number; windup: number }[] = [];
    for (let i = 0; i < 2000 && fired.length < 7; i++) {
      const before = fired.length;
      const hadBomb = round.bomb !== null;
      step();
      if (!hadBomb && round.bomb && round.titan?.pattern)
        phaseThree.push({ x: round.bomb.x, y: round.bomb.y, windup: round.bomb.time });
      if (fired.length > before && round.titan?.overheated) {
        // The last attack of the cycle closes the vents immediately.
        expect(round.titan?.step).toBe(0);
      }
    }
    const storm = fired.slice(4);
    expect(storm).toHaveLength(3);
    expect(storm.map((shot) => shot.pattern)).toEqual(['rail', 'seismic', 'rail']);
    expect(storm.map((shot) => shot.phase)).toEqual([3, 3, 3]);
    expect(storm[0]).toMatchObject({ x: 900, y: 786 });
    expect(storm[1]).toMatchObject({ x: 1600, y: 800 });
    expect(storm[2]).toMatchObject({ x: 900, y: 786 });
    expect(phaseThree.slice(0, 3)).toEqual([
      { x: 900, y: 786, windup: 0.95 },
      { x: 1600, y: 800, windup: 0.95 },
      { x: 900, y: 786, windup: 0.95 },
    ]);
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.3, step: 0 });
    expect(round.bomb).toBeNull();
    expect(fired.every((shot) => Number.isFinite(shot.x + shot.y))).toBe(true);

    // Killing the Titan clears wave five and awards the lead player's wave tally.
    boss.dead = 3;
    boss.hp = 0;
    boss.shield = 0;
    expect(step()).toBe(true);
    expect(score).toEqual([5, 0]);
    expect(player.waves).toBe(5);
    expect(round.bomb).toBeNull();
    expect(round.titan).toBeNull();
  });

  it('does not arm a Colossus wave and cleans up when the Titan is dead', () => {
    const { round, player, boss } = ridgeDuo();
    round.bossKind = 'boss';
    boss.robot = 'boss';
    const blasts: Blast[] = [];
    const fired: TitanShot[] = [];
    roundStep(
      round,
      [player, boss],
      [4, 0],
      STEP,
      () => {},
      () => {},
      (blast) => blasts.push(blast),
      () => {},
      () => {},
      (shot) => fired.push(shot),
    );
    expect(round.titan).toBeNull();
    expect(round.bomb).toEqual({ x: 900, y: 808, time: 1.75 });
    expect(fired).toHaveLength(0);

    round.bossKind = 'titan';
    boss.robot = 'titan';
    boss.dead = 4;
    round.bomb = { x: 1, y: 2, time: 3 };
    round.titan = { overheated: true, vent: 1, step: 1, pattern: 'seismic', aimX: 1, aimY: 2 };
    roundStep(
      round,
      [player, boss],
      [4, 0],
      STEP,
      () => {},
      () => {},
      (blast) => blasts.push(blast),
      () => {},
      () => {},
      (shot) => fired.push(shot),
    );
    expect(round.bomb).toBeNull();
    expect(round.titan).toBeNull();
    expect(fired).toHaveLength(0);
  });
});

function createTitanSimulation(seed = 0x717a4): MatchSimulation {
  const rng = new Rng(seed);
  return createMatchSimulation({
    id: 99,
    random: () => rng.next(),
    cls: 0,
    bonus: { ...TITAN_BONUS },
    gameType: 'survival',
    levelId: 'ridge',
    humans: [{ index: 0 }],
    presentation: false,
  });
}

/** Clear waves 1-4 by knocking out every non-lead fighter; wave five respawns intact. */
function reachTitan(sim: MatchSimulation): { p: Fighter; boss: Fighter } {
  const dt = 1 / 30;
  for (let guard = 0; guard < 1200; guard++) {
    const round = sim.state.round;
    if (!round) throw new Error('Survival round missing');
    if (round.index === 5) break;
    for (const a of sim.state.P)
      if (a.i !== 0 && a.dead <= 0 && !a.out) {
        a.dead = 1e9;
        a.out = true;
      }
    sim.step(dt, {});
  }
  const p = sim.state.P[0];
  const boss = sim.state.P[7];
  if (!p || !boss || boss.robot !== 'titan') throw new Error('Titan did not spawn');
  return { p, boss };
}

function stageDuel(sim: MatchSimulation): { p: Fighter; boss: Fighter } {
  const state = sim.state;
  for (const a of state.P)
    if (a.i !== 0 && a.robot !== 'titan') {
      a.dead = 1e9;
      a.out = true;
    }
  const p = state.P[0];
  const boss = state.P[7];
  if (!p || !boss) throw new Error('Missing duel fighters');
  Object.assign(p, {
    max: 10000,
    hp: 10000,
    shieldCap: 10000,
    shield: 10000,
    x: 2000,
    y: 989,
    u: 0,
    v: 0,
    ground: true,
    delay: 0,
    inv: 0,
  });
  Object.assign(boss, {
    x: 2700,
    y: 989,
    u: 0,
    v: 0,
    ground: true,
    delay: 10,
    inv: 0,
    wait: 1e6,
    rocket: 1e6,
    deploy: 1e6,
  });
  state.B.length = 0;
  state.events.length = 0;
  return { p, boss };
}

function stageFighters(p: Fighter, boss: Fighter): void {
  // Both fighters stand on ridge's continuous base (y=989) in the open centre.
  Object.assign(p, { x: 2000, y: 989, u: 0, v: 0, ground: true, hp: 10000, shield: 10000, delay: 0, inv: 0 });
  Object.assign(boss, { x: 2700, y: 989, u: 0, v: 0, ground: true, delay: 10, inv: 0 });
  boss.wait = 1e6;
  boss.rocket = 1e6;
  boss.deploy = 1e6;
}

function firePlayerShot(sim: MatchSimulation, shooter: Fighter, target: Fighter, n: number): void {
  sim.state.B.push({
    a: shooter,
    x: target.x - 45,
    y: target.y - 30,
    u: 900,
    v: 0,
    age: 0,
    l: 1,
    n,
    weapon: 0,
  });
}

function advanceUntil(sim: MatchSimulation, done: () => boolean, maxTicks = 80): void {
  for (let i = 0; i < maxTicks && !done(); i++) sim.step(STEP, {});
}

function titanShots(sim: MatchSimulation, boss: Fighter) {
  return sim.state.B.filter((shot) => shot.a === boss && shot.weapon === 8);
}

describe('Titan in a real ridge survival simulation', () => {
  it('spawns as the wave-five boss on ridge Nightmare and nowhere else', () => {
    const sim = createTitanSimulation();
    expect(sim.state.round?.bossKind).toBe('titan');
    const { boss } = reachTitan(sim);
    const state = sim.state;
    expect(state.round?.index).toBe(5);
    expect(state.round?.difficulty).toBe(2);
    expect(state.round?.bossKind).toBe('titan');
    expect(state.round?.titan).toBeNull();
    expect(state.P.filter((a) => a.robot).map((a) => a.robot)).toEqual(['heavy', 'scout', 'rocket', 'titan']);
    expect(boss.name).toBe('Титан');
    expect(boss.robot).toBe('titan');
    expect(boss.gun).toBe(3);
    expect(boss.h).toBe(3);
    expect(boss.role).toBe(0);
    expect(boss.max).toBe(TITAN_HP);
    expect(boss.hp).toBe(TITAN_HP);
    expect(boss.shieldCap).toBe(TITAN_SHIELD);
    expect(boss.shield).toBe(TITAN_SHIELD);
    expect(boss.force).toBeCloseTo(TITAN_FORCE, 10);
    expect(boss.x).toBeGreaterThan(0);
    expect(boss.x).toBeLessThan(getLevel('ridge').width);
    for (const value of [boss.x, boss.y, boss.max, boss.shieldCap, boss.force])
      expect(Number.isFinite(value)).toBe(true);

    // Kernel-level selection mirrors the rule: every arena has its own Nightmare boss.
    for (const [levelId, difficulty, expected] of [
      ['ridge', 2, 'titan'],
      ['ridge', 1, 'boss'],
      ['ridge', 0, 'boss'],
      ['foundry', 2, 'warden'],
      ['foundry', 1, 'warden'],
      ['reactor', 2, 'hydra'],
      ['reactor', 1, 'boss'],
    ] as const) {
      const kernel = createMatchKernel({
        seed: 4,
        mode: 'survival',
        levelId,
        bonus: { ...TITAN_BONUS, difficulty },
      });
      expect(kernel.snapshot().round?.bossKind, `${levelId}/${difficulty}`).toBe(expected);
    }
  });

  it('halves direct damage while cool, amplifies damage while overheated, and burns through phases', () => {
    const sim = createTitanSimulation();
    const { p, boss } = reachTitan(sim);
    const { p: player } = stageDuel(sim);
    expect(player).toBe(p);
    const round = sim.state.round;
    if (!round) throw new Error('Missing round');
    sim.step(STEP, {});
    expect(round.titan).toMatchObject({
      overheated: false,
      vent: 0,
      step: 0,
      pattern: 'rail',
      aimY: 955,
    });
    expect(Math.abs((round.titan?.aimX ?? 0) - 2700)).toBeLessThan(2);
    expect(round.bossPhase).toBe(1);
    expect(boss.guard).toBeLessThanOrEqual(0);
    expect(boss.sphere).toBeLessThanOrEqual(0);

    // Cool phase I armor: 100 raw damage becomes 45 on the hull pool.
    const coolPool = boss.hp + boss.shield;
    const horizonShield = boss.shield;
    p.damage = 0;
    firePlayerShot(sim, p, boss, 100);
    advanceUntil(sim, () => p.damage >= 45);
    expect(p.damage).toBeCloseTo(45, 6);
    expect(coolPool - (boss.hp + boss.shield)).toBeCloseTo(45, 6);
    expect(boss.shield).toBeCloseTo(horizonShield - 45, 6);
    expect(boss.hp).toBe(TITAN_HP);

    // Start a clean cool cycle and let the first rail fire.
    stageFighters(p, boss);
    boss.hp = TITAN_HP;
    boss.shield = TITAN_SHIELD;
    round.alarm = 0;
    sim.state.B.length = 0;
    sim.state.events.length = 0;
    sim.step(STEP, {});
    expect(round.bomb).toMatchObject({ x: 2000, y: 955, time: 1.25 });
    expect(round.titan).toMatchObject({ overheated: false, step: 0, pattern: 'rail', aimX: 2000, aimY: 955 });
    expect(sim.state.feed.some((message) => message.txt.includes('РЕЛЬСОТРОН · ЗАРЯД'))).toBe(true);
    expect(titanShots(sim, boss)).toHaveLength(0);

    let rail: (typeof sim.state.B)[number] | null = null;
    for (let tick = 0; tick < 400 && rail === null; tick++) {
      sim.step(STEP, {});
      rail = titanShots(sim, boss).find((shot) => shot.n === 85) ?? null;
    }
    if (!rail) throw new Error('Rail slug was not fired');
    expect(rail.weapon).toBe(8);
    expect(rail.tracer).toBe(1);
    expect(rail.device).toBe(true);
    expect(rail.rocket).toBeFalsy();
    expect(rail.n).toBe(85);
    expect(rail.pierce).toBe(10);
    expect(rail.v).toBe(0);
    expect(rail.u).toBe(-2400);
    expect(rail.l).toBeCloseTo(1.6, 8);
    expect(rail.y).toBe(955);
    expect(rail.x).toBeCloseTo(boss.x - 24, 8);
    expect(round.titan).toMatchObject({ overheated: false, step: 1, pattern: 'rail' });
    expect(round.alarm).toBeGreaterThan(2.3);
    expect(sim.state.events.some((event) => event.type === 'pulse' && event.tint === '#ffd36b')).toBe(true);

    // The rail crosses the player's locked torso lane for 85 × force damage.
    const railPool = p.hp + p.shield;
    for (let tick = 0; tick < 90; tick++) sim.step(STEP, {});
    expect(p.hp + p.shield).toBeLessThan(railPool - 100);
    expect(railPool - (p.hp + p.shield)).toBeCloseTo(85 * TITAN_FORCE, 3);

    // Second rail completes the phase-I cool cycle and forces the vent window.
    for (let tick = 0; tick < 700 && round.bomb === null; tick++) sim.step(STEP, {});
    expect(round.titan?.pattern).toBe('rail');
    expect(round.bomb).toMatchObject({ x: 2000, y: 955, time: 1.25 });
    for (let tick = 0; tick < 400 && !round.titan?.overheated; tick++) sim.step(STEP, {});
    expect(round.titan).toMatchObject({ overheated: true, vent: 3.2, step: 0 });
    expect(round.bomb).toBeNull();
    expect(sim.state.feed.some((message) => message.txt.includes('ПЕРЕГРЕВ · ВЕНТИЛЯЦИЯ ОТКРЫТА'))).toBe(
      true,
    );

    // Overheat phase I: the same 100 raw hit now applies 125 damage.
    stageFighters(p, boss);
    boss.hp = TITAN_HP;
    boss.shield = TITAN_SHIELD;
    p.damage = 0;
    firePlayerShot(sim, p, boss, 100);
    advanceUntil(sim, () => p.damage >= 125);
    expect(p.damage).toBeCloseTo(125, 6);
    expect(TITAN_HP + TITAN_SHIELD - (boss.hp + boss.shield)).toBeCloseTo(125, 6);
    expect(boss.shield).toBeCloseTo(TITAN_SHIELD - 125, 6);
    expect(round.titan?.overheated).toBe(true);

    // Vent expires, armor recloses and the next phase transition opens it again.
    for (let tick = 0; tick < 700 && round.titan?.overheated; tick++) sim.step(STEP, {});
    expect(round.titan).toMatchObject({ overheated: false, vent: 0, step: 0 });
    boss.hp = 800;
    boss.shield = 450;
    sim.state.events.length = 0;
    sim.step(STEP, {});
    expect(round.bossPhase).toBe(2);
    expect(round.bomb).toBeNull();
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.8, step: 0, pattern: 'rail' });
    expect(sim.state.events.some((event) => event.type === 'burst')).toBe(true);
    expect(sim.state.feed.some((message) => message.txt.includes('БРОНЯ II · СБРОС ТЕПЛА'))).toBe(true);

    // Phase II overheat applies 1.3×; its cool armor allows 0.55×.
    boss.delay = 10;
    p.damage = 0;
    const phaseTwoPool = boss.hp + boss.shield;
    firePlayerShot(sim, p, boss, 100);
    advanceUntil(sim, () => p.damage >= 130);
    expect(p.damage).toBeCloseTo(130, 6);
    expect(phaseTwoPool - (boss.hp + boss.shield)).toBeCloseTo(130, 6);

    // Wait out the vent, the 1.8 s enter delay and the 1.1 s rail telegraph.
    for (let tick = 0; tick < 700 && round.titan?.overheated; tick++) sim.step(STEP, {});
    expect(round.titan?.overheated).toBe(false);
    expect(round.alarm).toBeCloseTo(TITAN_RULES.enter[2] ?? 0, 8);
    for (let tick = 0; tick < 600 && round.bomb === null; tick++) sim.step(STEP, {});
    expect(round.bomb).toMatchObject({ x: p.x, y: p.y - 34, time: 1.1 });
    expect(round.titan?.pattern).toBe('rail');
    for (let tick = 0; tick < 400 && round.titan?.step !== 1; tick++) sim.step(STEP, {});
    expect(round.titan).toMatchObject({ overheated: false, step: 1, pattern: 'rail' });

    // Cool phase II armor: 100 raw damage becomes 55.
    stageFighters(p, boss);
    boss.hp = 800;
    boss.shield = 450;
    p.damage = 0;
    firePlayerShot(sim, p, boss, 100);
    advanceUntil(sim, () => p.damage >= 55);
    expect(p.damage).toBeCloseTo(55, 6);
    expect(boss.shield).toBeCloseTo(450 - 55, 6);

    // Next telegraph in the sequence is the seismic strike at the Titan's feet.
    for (let tick = 0; tick < 600 && round.bomb === null; tick++) sim.step(STEP, {});
    expect(round.titan?.pattern).toBe('seismic');
    expect(round.bomb).toMatchObject({ x: boss.x, y: boss.y - 20, time: 1.15 });
    expect(sim.state.feed.some((message) => message.txt.includes('СЕЙСМИЧЕСКИЙ УДАР'))).toBe(true);
    for (let tick = 0; tick < 400 && !round.titan?.overheated; tick++) sim.step(STEP, {});
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.8, step: 0 });
    expect(sim.state.events.some((event) => event.type === 'pulse' && event.tint === '#ffb347')).toBe(true);
    const shockwave = titanShots(sim, boss).filter((shot) => shot.n === 40);
    expect(shockwave).toHaveLength(2);
    expect(shockwave.map((shot) => shot.u).sort((a, b) => a - b)).toEqual([-560, 560]);
    for (const wave of shockwave) {
      expect(wave.weapon).toBe(8);
      expect(wave.tracer).toBe(1);
      expect(wave.device).toBe(true);
      expect(wave.v).toBe(0);
      expect(wave.y).toBeCloseTo(boss.y - 9, 8);
      expect(wave.l).toBeCloseTo(2.5, 8);
    }

    // Phase III transition: 2.3 s vent, 1.5 s enter delay, then rail → seismic → rail.
    boss.hp = 400;
    boss.shield = 250;
    sim.state.events.length = 0;
    sim.step(STEP, {});
    expect(round.bossPhase).toBe(3);
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.3, step: 0, pattern: 'rail' });
    expect(round.bomb).toBeNull();
    expect(sim.state.feed.some((message) => message.txt.includes('ЯДРО III · АВАРИЙНЫЙ СБРОС'))).toBe(true);
    for (let tick = 0; tick < 700 && round.titan?.overheated; tick++) sim.step(STEP, {});
    expect(round.titan?.overheated).toBe(false);
    expect(round.alarm).toBeCloseTo(TITAN_RULES.enter[3] ?? 0, 8);
    const phaseThree: { x: number; y: number; windup: number }[] = [];
    let guard = 0;
    while (guard < 3000 && !round.titan?.overheated) {
      const hadBomb = round.bomb !== null;
      sim.step(STEP, {});
      guard++;
      if (!hadBomb && round.bomb && phaseThree.length < 3)
        phaseThree.push({ x: round.bomb.x, y: round.bomb.y, windup: round.bomb.time });
    }
    expect(phaseThree.map((entry) => entry.windup)).toEqual([0.95, 0.95, 0.95]);
    expect(phaseThree.map((entry) => entry.y)).toEqual([955, 969, 955]);
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.3, step: 0 });

    // Overheat phase III applies 1.35×.
    stageFighters(p, boss);
    boss.hp = 350;
    boss.shield = 200;
    p.damage = 0;
    firePlayerShot(sim, p, boss, 100);
    advanceUntil(sim, () => p.damage >= 135);
    expect(p.damage).toBeCloseTo(135, 6);
    const phaseThreePool = 350 + 200;
    expect(phaseThreePool - (boss.hp + boss.shield)).toBeCloseTo(135, 6);

    // Kill the exposed Titan with a real player projectile: boss-down is generic.
    const beforeKills = p.bosses ?? 0;
    sim.state.B.length = 0;
    firePlayerShot(sim, p, boss, 100000);
    advanceUntil(sim, () => sim.finished, 60);
    expect(boss.dead).toBeGreaterThan(0);
    expect(boss.out).toBe(true);
    expect(p.bosses).toBe(beforeKills + 1);
    expect(sim.finished).toBe(true);
    expect(sim.state.mode).toBe(3);
    expect(sim.state.score).toEqual([5, 0]);
    expect(p.waves).toBe(5);
    expect(round.bomb).toBeNull();
    expect(round.titan).toBeNull();
    for (const value of [p.x, p.y, p.hp, p.shield, boss.hp, boss.shield])
      expect(Number.isFinite(value)).toBe(true);
  });

  it('fires real pierce railgun slugs and ground-hugging seismic waves that hurt a standing player', () => {
    // Seismic probe on a clean base lane: the Titan starts 700 px away, so its
    // foot blast cannot reach the player and only the travelling wave can.
    const sim = createTitanSimulation();
    const { p, boss } = reachTitan(sim);
    const round = sim.state.round;
    if (!round) throw new Error('Missing round');
    sim.step(STEP, {});
    stageDuel(sim);
    stageFighters(p, boss);
    expect(round.titan).toBeTruthy();
    if (!round.titan) throw new Error('Missing Titan state');
    const probe = round.titan;
    if (!probe) throw new Error('Missing Titan probe state');
    // Phase II's cool sequence is [rail, seismic]; point it at the second entry.
    boss.hp = 800;
    boss.shield = 450;
    round.bossPhase = 2;
    probe.step = 1;
    probe.pattern = 'seismic';
    probe.overheated = false;
    round.alarm = 0;
    sim.state.B.length = 0;
    sim.state.events.length = 0;
    sim.step(STEP, {});
    expect(round.titan?.pattern).toBe('seismic');
    expect(round.bomb).toMatchObject({ x: boss.x, y: boss.y - 20, time: 1.15 });
    expect(titanShots(sim, boss)).toHaveLength(0);
    let waves: typeof sim.state.B = [];
    for (let tick = 0; tick < 400 && waves.length < 2; tick++) {
      sim.step(STEP, {});
      waves = titanShots(sim, boss).filter((shot) => shot.n === 40);
    }
    expect(waves).toHaveLength(2);
    expect(round.titan).toMatchObject({ overheated: true, vent: 2.8, step: 0 });
    expect(sim.state.events.some((event) => event.type === 'burst')).toBe(true);
    const poolBefore = p.hp + p.shield;
    for (let tick = 0; tick < 220; tick++) sim.step(STEP, {});
    expect(p.hp + p.shield).toBeLessThan(poolBefore - 20);
    // One ground wave crosses the standing player: 40 × force; the boom is far away.
    expect(poolBefore - (p.hp + p.shield)).toBeCloseTo(40 * TITAN_FORCE, 2);
    expect(Number.isFinite(p.x + p.y + p.hp + p.shield)).toBe(true);
  });

  it('is deterministic for equal seeds and projects live Titan state through detached plain snapshots', () => {
    interface Captured {
      readonly tick: number;
      readonly snapshot: ReturnType<typeof projectSnapshot>;
    }
    const run = (seed: number): { plain: string; idle: Captured; attack: Captured } => {
      const sim = createTitanSimulation(seed);
      const { p, boss } = reachTitan(sim);
      const round = sim.state.round;
      if (!round) throw new Error('Missing round');
      stageDuel(sim);
      sim.step(STEP, {});
      const idleTick = 1000;
      const idle = {
        tick: idleTick,
        snapshot: projectSnapshot(sim.state, idleTick, new Set([0]), KERNEL_RULESET_VERSION),
      };
      expect(idle.snapshot.round?.titan).toMatchObject({
        overheated: false,
        vent: 0,
        step: 0,
        pattern: 'rail',
        aimY: 955,
      });
      expect(Math.abs((idle.snapshot.round?.titan?.aimX ?? 0) - 2700)).toBeLessThan(2);
      stageFighters(p, boss);
      round.alarm = 0;
      let attack: Captured | null = null;
      for (let tick = 0; tick < 500; tick++) {
        sim.step(STEP, {});
        if (!attack && round.titan && titanShots(sim, boss).some((shot) => shot.n === 85)) {
          const tickNumber = 2000 + tick;
          const snapshot = projectSnapshot(sim.state, tickNumber, new Set([0]), KERNEL_RULESET_VERSION);
          attack = { tick: tickNumber, snapshot };
          const liveCopy = structuredClone(snapshot);
          const mutated = structuredClone(snapshot) as unknown as {
            round: {
              titan: {
                overheated: boolean;
                vent: number;
                step: number;
                pattern: string;
                aimX: number;
                aimY: number;
              } | null;
            } | null;
          };
          const titanView = mutated.round?.titan;
          expect(titanView).toMatchObject({ overheated: false, step: 1, pattern: 'rail' });
          if (titanView) {
            titanView.overheated = true;
            titanView.vent = 99;
            titanView.aimX = 1;
          }
          const again = projectSnapshot(sim.state, tickNumber, new Set([0]), KERNEL_RULESET_VERSION);
          expect(again).toEqual(liveCopy);
          expect(again).not.toEqual(mutated);
          expect(again.round?.titan).toMatchObject({
            overheated: false,
            vent: 0,
            step: 1,
            pattern: 'rail',
            aimX: 2000,
            aimY: 955,
          });
        }
      }
      if (!attack) throw new Error('Titan rail attack was not captured');
      const plain = JSON.stringify(projectSnapshot(sim.state, 3000, new Set([0]), KERNEL_RULESET_VERSION));
      return { plain, idle, attack };
    };
    const first = run(0x717a4);
    const second = run(0x717a4);
    expect(first.plain).toBe(second.plain);
    expect(first.idle.snapshot).toEqual(second.idle.snapshot);

    const idleRound = first.idle.snapshot.round;
    if (!idleRound) throw new Error('Missing projected idle round');
    expect(idleRound.bossKind).toBe('titan');
    expect(idleRound.bossPhase).toBe(1);
    expect(idleRound.titan).toMatchObject({ overheated: false, vent: 0, step: 0, pattern: 'rail' });
    const titanFighter = first.idle.snapshot.fighters[7];
    expect(titanFighter?.bot).toBe('titan');
    expect(titanFighter?.name).toBe('Титан');
    expect(titanFighter?.maxHp).toBe(TITAN_HP);
    expect(titanFighter?.shieldCap).toBe(TITAN_SHIELD);

    const attackRound = first.attack.snapshot.round;
    if (!attackRound) throw new Error('Missing projected attack round');
    expect(attackRound.bossKind).toBe('titan');
    expect(attackRound.titan).toMatchObject({
      overheated: false,
      vent: 0,
      step: 1,
      pattern: 'rail',
      aimX: 2000,
      aimY: 955,
    });
    const shot = first.attack.snapshot.projectiles.find(
      (projectile) => projectile.owner === 7 && projectile.weapon === 8,
    );
    expect(shot).toBeDefined();
    if (shot) {
      expect(shot.weapon).toBe(8);
      expect(shot.damage).toBe(85);
      expect(shot.rocket).toBe(false);
      expect(Number.isFinite(shot.x + shot.y + shot.vx + shot.vy + shot.remainingLife)).toBe(true);
    }
    expect(JSON.parse(JSON.stringify(attackRound))).toEqual(attackRound);
    expect(JSON.parse(JSON.stringify(idleRound))).toEqual(idleRound);
    for (const captured of [first.idle.snapshot, first.attack.snapshot]) {
      const visit = (value: unknown): void => {
        if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
        else if (Array.isArray(value)) for (const child of value) visit(child);
        else if (value && typeof value === 'object') for (const child of Object.values(value)) visit(child);
      };
      visit(captured);
    }
  });
});

describe('Titan in the deterministic kernel and replay', () => {
  it('round-trips the ridge Nightmare config and Titan snapshot fields through exportReplay/restoreMatchKernel', () => {
    const config = {
      seed: 0x51ee9,
      matchId: 4545,
      mode: 'survival',
      levelId: 'ridge',
      bonus: { ...TITAN_BONUS },
      humans: [{ index: 0 }],
    };
    const original = createMatchKernel(config);
    const start = original.snapshot();
    expect(start.round?.bossKind).toBe('titan');
    expect(start.round?.bossPhase).toBe(1);
    expect(start.round?.titan).toBeNull();
    expect(start.round?.hydra).toBeNull();
    expect(start.round?.warden).toBeNull();
    for (let tick = 0; tick < 240; tick++)
      original.step({
        0: {
          move: Math.sin(tick / 19),
          aimX: 1200 + Math.cos(tick / 16) * 220,
          aimY: 780 + Math.sin(tick / 12) * 40,
          fire: tick % 5 === 0,
          jump: tick === 48,
        },
      });
    const snapshot = original.snapshot();
    expect(snapshot.round?.bossKind).toBe('titan');
    expect(snapshot.round?.titan).toBeNull();
    expect(snapshot.finished).toBe(false);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
    const replay = original.exportReplay();
    expect(replay.config.levelId).toBe('ridge');
    expect(replay.config.bonus?.difficulty).toBe(2);
    const restored = restoreMatchKernel(JSON.parse(JSON.stringify(replay)) as typeof replay);
    expect(restored.snapshot()).toEqual(snapshot);
    for (let tick = 240; tick < 420; tick++) {
      const input = { 0: { move: tick % 80 < 40 ? 1 : -1, aimX: 1600, aimY: 780, fire: tick % 4 === 0 } };
      original.step(input);
      restored.step(input);
      if (tick % 13 === 0) expect(restored.snapshot()).toEqual(original.snapshot());
    }
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.snapshot().round?.bossKind).toBe('titan');
    for (const fighter of restored.snapshot().fighters)
      for (const value of [fighter.x, fighter.y, fighter.hp, fighter.shield, fighter.angle])
        expect(Number.isFinite(value)).toBe(true);
  });
});
