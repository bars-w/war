import { describe, expect, it } from 'vitest';
import { Rng } from '../../../core/Rng';
import { getLevel } from '../../arena/config';
import { KERNEL_RULESET_VERSION, createMatchKernel, restoreMatchKernel } from '../kernel/match-kernel';
import { projectSnapshot } from '../kernel/projection';
import { createMatchSimulation, type MatchSimulation } from '../kernel/simulation';
import type { Blast, CombatBonus, Fighter } from '../match/model';
import { SIEGE } from './domination';
import { HYDRA_RULES, bossKindFor, configureRobot, roundStep, rounds } from './rounds';
import type { HydraVolley } from './rounds';

const STEP = 1 / 180;
const HYDRA_HP = 1159;
const HYDRA_SHIELD = 830;
const HYDRA_FORCE = 1.35 * 1.23;
const HYDRA_BONUS: CombatBonus = { role: 0, weaponFactor: 1, max: 300, shieldCap: 250, difficulty: 2 };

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

function reactorDuo(): { round: NonNullable<ReturnType<typeof rounds>>; player: Fighter; boss: Fighter } {
  const round = rounds(SIEGE, 2, 'hydra');
  if (!round) throw new Error('Missing siege round');
  round.index = 5;
  round.alarm = 0;
  return {
    round,
    player: actor(0, { hp: 7000, max: 7000, shield: 7000, shieldCap: 7000, x: 900, y: 840 }),
    boss: actor(1, {
      robot: 'hydra',
      hp: HYDRA_HP,
      max: HYDRA_HP,
      shield: HYDRA_SHIELD,
      shieldCap: HYDRA_SHIELD,
      x: 1500,
      y: 840,
    }),
  };
}

describe('Hydra (Гидра) selection and configuration', () => {
  it('selects Hydra only for reactor Nightmare and leaves Colossus/Warden untouched', () => {
    expect(bossKindFor('reactor', 2)).toBe('hydra');
    expect(bossKindFor('reactor', 0)).toBe('boss');
    expect(bossKindFor('reactor', 1)).toBe('boss');
    expect(bossKindFor('reactor', Number.NaN)).toBe('boss');
    expect(bossKindFor('ridge', 0)).toBe('boss');
    expect(bossKindFor('ridge', 1)).toBe('boss');
    expect(bossKindFor('ridge', 2)).toBe('titan');
    expect(bossKindFor('foundry', 0)).toBe('boss');
    expect(bossKindFor('foundry', 1)).toBe('warden');
    expect(bossKindFor('foundry', 2)).toBe('warden');
    expect(bossKindFor(undefined, 2)).toBe('boss');
    expect(rounds(SIEGE, 2, 'hydra')?.bossKind).toBe('hydra');
    expect(rounds(SIEGE, 2)?.bossKind).toBe('boss');
    expect(rounds('team', 2, 'hydra')).toBeNull();

    // Warden and Colossus configurations stay exactly as they were.
    const foundry = rounds(SIEGE, 2, 'warden');
    const ridge = rounds(SIEGE, 2, 'boss');
    if (!foundry || !ridge) throw new Error('Missing rounds');
    foundry.index = 5;
    ridge.index = 5;
    const warden = actor(1, { i: 7 });
    const colossus = actor(1, { i: 7 });
    configureRobot(warden, foundry);
    configureRobot(colossus, ridge);
    expect(warden.robot).toBe('warden');
    expect(warden.name).toBe('Страж');
    expect(colossus.robot).toBe('boss');
    expect(colossus.name).toBe('Колосс');
  });

  it('turns the fifth-wave boss slot into the three-headed Hydra without touching earlier waves', () => {
    const round = rounds(SIEGE, 2, 'hydra');
    if (!round) throw new Error('Missing siege round');
    round.index = 5;
    const wave = [0, 1, 2, 3].map((j) => {
      const bot = actor(1, { i: j + 4 });
      configureRobot(bot, round);
      return bot;
    });
    expect(wave.map((bot) => bot.robot)).toEqual(['heavy', 'scout', 'rocket', 'hydra']);
    const hydra = wave[3];
    if (!hydra) throw new Error('Missing Hydra slot');
    expect(hydra.name).toBe('Гидра');
    expect(hydra.h).toBe(3);
    expect(hydra.role).toBe(1);
    expect(hydra.main).toBe(3);
    expect(hydra.wristId).toBe(1);
    expect(hydra.deviceId).toBe(1);
    expect(hydra.chassis).toEqual([HYDRA_HP, HYDRA_SHIELD]);
    expect(hydra.force).toBeCloseTo(HYDRA_FORCE, 10);
    expect(hydra.botLevel).toBe(20);

    // Lighter hull than the Colossus at the same difficulty, with carapaces adding
    // staged durability: 1989 hull + 750 carapace vs 2562 Colossus hull.
    expect(HYDRA_HP + HYDRA_SHIELD).toBeLessThan(Math.round(1260 * 1.22) + Math.round(840 * 1.22));
    expect(HYDRA_RULES.carapace.reduce((a, b) => a + b, 0)).toBe(750);
    expect(HYDRA_FORCE).toBeLessThan(1.8 * 1.23);
    expect(HYDRA_HP).toBeGreaterThan(350);
    expect(HYDRA_SHIELD).toBeGreaterThan(330);

    // Each wave is still four droids; earlier waves are byte-for-byte the old archetypes.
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

describe('Hydra rules: carapace, exposed windows, three heads and their attacks', () => {
  it('runs Alpha rings, Beta rockets and Gamma spiral with deterministic telegraphs and breaks', () => {
    const { round, player, boss } = reactorDuo();
    const score = [4, 0];
    const blasts: Blast[] = [];
    const fired: HydraVolley[] = [];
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
        (volley) => fired.push(volley),
      );

    // Head Alpha wakes on the first live tick and immediately arms a ring attack.
    expect(step()).toBe(false);
    expect(round.bossPhase).toBe(1);
    expect(round.hydra).toMatchObject({
      head: 0,
      exposed: false,
      carapace: 200,
      carapaceMax: 200,
      pattern: 'ring',
      burst: 0,
      shot: 0,
      delay: 0,
      aimX: 1500,
      aimY: 804,
    });
    expect(round.bomb).toEqual({ x: 1500, y: 804, time: 1.1 });
    expect(blasts).toHaveLength(0);
    expect(fired).toHaveLength(0);
    expect(announcements.some((text) => text.includes('ГОЛОВА АЛЬФА'))).toBe(true);
    expect(announcements.some((text) => text.includes('КОЛЬЦА ПЛАЗМЫ'))).toBe(true);

    // Telegraph holds the aim point for 1.1 s, then two rings leave 0.34 s apart.
    for (let i = 0; i < 180; i++) step();
    expect(round.bomb).toMatchObject({ x: 1500, y: 804 });
    expect(round.bomb?.time ?? 0).toBeGreaterThan(0);
    expect(fired).toHaveLength(0);
    const alphaTicks: number[] = [];
    for (let i = 0; i < 400 && fired.length < 2; i++) {
      step();
      if (fired.length > alphaTicks.length) alphaTicks.push(i);
    }
    const alpha = fired.slice(0, 2);
    expect(alpha).toHaveLength(2);
    for (const volley of alpha)
      expect(volley).toMatchObject({ boss, head: 0, pattern: 'ring', shots: 2, x: 1500, y: 804 });
    expect(alpha.map((volley) => volley.shot)).toEqual([0, 1]);
    const alphaGap = (alphaTicks[1] ?? 0) - (alphaTicks[0] ?? 0);
    expect(alphaGap).toBeGreaterThanOrEqual(60);
    expect(alphaGap).toBeLessThanOrEqual(63);
    expect(round.hydra?.burst).toBe(0);
    expect(round.hydra?.shot).toBe(2);
    expect(round.bomb).toBeNull();
    expect(round.hydra?.carapace).toBe(200);
    expect(round.alarm).toBeGreaterThan(2.9);
    expect(round.alarm).toBeLessThanOrEqual(3.0);
    for (let i = 0; i < 180; i++) step();
    expect(fired).toHaveLength(2);
    expect(round.bomb).toBeNull();

    // Breaking Alpha's carapace interrupts the fight and exposes the hull.
    if (!round.hydra) throw new Error('Missing Hydra state');
    round.hydra.carapace = 0;
    step();
    expect(round.hydra).toMatchObject({ head: 0, exposed: true, carapace: 0, burst: 0, shot: 0, delay: 0 });
    expect(round.bomb).toBeNull();
    expect(announcements.some((text) => text.includes('ГОЛОВА АЛЬФА РАЗБИТА'))).toBe(true);
    expect(announcements.some((text) => text.includes('ЯДРО ГИДРЫ ОТКРЫТО'))).toBe(true);
    for (let i = 0; i < 120; i++) step();
    expect(fired).toHaveLength(2);
    expect(round.bomb).toBeNull();
    expect(round.hydra.head).toBe(0);
    expect(round.hydra.exposed).toBe(true);
    expect(round.bossPhase).toBe(1);

    // Crossing 67% of the hull pool wakes Beta with its rocket salvo.
    boss.hp = 800;
    boss.shield = 500;
    step();
    expect(round.hydra).toMatchObject({
      head: 1,
      exposed: false,
      carapace: 250,
      carapaceMax: 250,
      pattern: 'rockets',
      burst: 0,
      shot: 0,
      delay: 0,
    });
    expect(round.bossPhase).toBe(2);
    expect(round.alarm).toBeCloseTo(HYDRA_RULES.enter[2] ?? 0, 10);
    expect(round.bomb).toBeNull();
    expect(blasts).toHaveLength(1);
    expect(blasts[0]).toMatchObject({ x: 1500, y: 804, n: 70, radius: 210, tech: 'plasma', a: boss });
    expect(announcements.some((text) => text.includes('ГОЛОВА БЕТА ПРОБУДИЛАСЬ'))).toBe(true);
    expect(fired).toHaveLength(2);

    round.alarm = 0;
    step();
    expect(round.bomb).toEqual({ x: 900, y: 828, time: 1.15 });
    expect(announcements.some((text) => text.includes('РАКЕТНЫЙ ЗАЛП'))).toBe(true);
    const betaTicks: number[] = [];
    for (let i = 0; i < 400 && fired.length < 5; i++) {
      step();
      if (fired.length > 2 + betaTicks.length) betaTicks.push(i);
    }
    const beta = fired.slice(2);
    expect(beta).toHaveLength(3);
    expect(beta.map((volley) => volley.shot)).toEqual([0, 1, 2]);
    for (const volley of beta)
      expect(volley).toMatchObject({ boss, head: 1, pattern: 'rockets', shots: 3, x: 900, y: 828 });
    expect((betaTicks[1] ?? 0) - (betaTicks[0] ?? 0)).toBeGreaterThanOrEqual(27);
    expect((betaTicks[1] ?? 0) - (betaTicks[0] ?? 0)).toBeLessThanOrEqual(30);
    expect((betaTicks[2] ?? 0) - (betaTicks[1] ?? 0)).toBeGreaterThanOrEqual(27);
    expect((betaTicks[2] ?? 0) - (betaTicks[1] ?? 0)).toBeLessThanOrEqual(30);
    expect(round.hydra?.burst).toBe(0);
    expect(round.bomb).toBeNull();
    expect(round.alarm).toBeGreaterThan(2.8);
    expect(round.alarm).toBeLessThanOrEqual(2.9);

    // Breaking Beta exposes the hull again; Gamma stays asleep above 34%.
    round.hydra.carapace = 0;
    step();
    expect(round.hydra).toMatchObject({ head: 1, exposed: true, carapace: 0 });
    expect(announcements.some((text) => text.includes('ГОЛОВА БЕТА РАЗБИТА'))).toBe(true);
    for (let i = 0; i < 90; i++) step();
    expect(fired).toHaveLength(5);
    expect(round.hydra.head).toBe(1);
    expect(round.hydra.exposed).toBe(true);

    // Crossing 34% wakes Gamma with the rotating spiral.
    boss.hp = 350;
    boss.shield = 200;
    step();
    expect(round.hydra).toMatchObject({
      head: 2,
      exposed: false,
      carapace: 300,
      carapaceMax: 300,
      pattern: 'spiral',
      burst: 0,
      shot: 0,
      delay: 0,
    });
    expect(round.bossPhase).toBe(3);
    expect(round.alarm).toBeCloseTo(HYDRA_RULES.enter[3] ?? 0, 10);
    expect(blasts).toHaveLength(2);
    expect(blasts[1]).toMatchObject({ x: 1500, y: 804, n: 85, radius: 220, tech: 'plasma', a: boss });
    expect(announcements.some((text) => text.includes('ГОЛОВА ГАММА ПРОБУДИЛАСЬ'))).toBe(true);
    expect(fired).toHaveLength(5);

    round.alarm = 0;
    step();
    expect(round.bomb).toEqual({ x: 1500, y: 804, time: 0.9 });
    expect(announcements.some((text) => text.includes('СПИРАЛЬ'))).toBe(true);
    const gammaTicks: number[] = [];
    for (let i = 0; i < 500 && fired.length < 9; i++) {
      step();
      if (fired.length > 5 + gammaTicks.length) gammaTicks.push(i);
    }
    const gamma = fired.slice(5);
    expect(gamma).toHaveLength(4);
    expect(gamma.map((volley) => volley.shot)).toEqual([0, 1, 2, 3]);
    for (const volley of gamma)
      expect(volley).toMatchObject({ boss, head: 2, pattern: 'spiral', shots: 4, x: 1500, y: 804 });
    for (let i = 1; i < gammaTicks.length; i++) {
      const gap = (gammaTicks[i] ?? 0) - (gammaTicks[i - 1] ?? 0);
      expect(gap).toBeGreaterThanOrEqual(34);
      expect(gap).toBeLessThanOrEqual(37);
    }
    expect(round.hydra?.burst).toBe(0);
    expect(round.bomb).toBeNull();
    expect(round.alarm).toBeGreaterThan(2.1);
    expect(round.alarm).toBeLessThanOrEqual(2.2);

    // Gamma is the last head: breaking it exposes the core permanently.
    round.hydra.carapace = 0;
    step();
    expect(round.hydra).toMatchObject({ head: 2, exposed: true, carapace: 0, burst: 0 });
    expect(announcements.some((text) => text.includes('ГОЛОВА ГАММА РАЗБИТА'))).toBe(true);
    for (let i = 0; i < 200; i++) step();
    expect(fired).toHaveLength(9);
    expect(round.bomb).toBeNull();
    expect(round.hydra.head).toBe(2);
    expect(round.hydra.exposed).toBe(true);
    expect(round.bossPhase).toBe(3);

    // Killing the Hydra clears wave five and awards the lead player's wave tally.
    boss.dead = 3;
    boss.hp = 0;
    boss.shield = 0;
    expect(step()).toBe(true);
    expect(score).toEqual([5, 0]);
    expect(player.waves).toBe(5);
    expect(round.bomb).toBeNull();
    expect(round.hydra).toBeNull();
    expect(fired.every((volley) => Number.isFinite(volley.x + volley.y))).toBe(true);
  });

  it('does not arm a Colossus/Warden wave and cleans up when the Hydra is dead', () => {
    const { round, player, boss } = reactorDuo();
    round.bossKind = 'boss';
    boss.robot = 'boss';
    const blasts: Blast[] = [];
    const fired: HydraVolley[] = [];
    roundStep(
      round,
      [player, boss],
      [4, 0],
      STEP,
      () => {},
      () => {},
      (blast) => blasts.push(blast),
      () => {},
      (volley) => fired.push(volley),
    );
    expect(round.hydra).toBeNull();
    expect(round.bomb).toEqual({ x: 900, y: 828, time: 1.75 });
    expect(fired).toHaveLength(0);

    round.bossKind = 'hydra';
    boss.robot = 'hydra';
    boss.dead = 4;
    round.bomb = { x: 1, y: 2, time: 3 };
    round.hydra = {
      head: 1,
      exposed: false,
      carapace: 100,
      carapaceMax: 250,
      pattern: 'rockets',
      burst: 2,
      shot: 1,
      delay: 0.1,
      aimX: 1,
      aimY: 2,
    };
    roundStep(
      round,
      [player, boss],
      [4, 0],
      STEP,
      () => {},
      () => {},
      (blast) => blasts.push(blast),
      () => {},
      (volley) => fired.push(volley),
    );
    expect(round.bomb).toBeNull();
    expect(round.hydra).toBeNull();
    expect(fired).toHaveLength(0);
  });
});

function createHydraSimulation(seed = 0x48d7a): MatchSimulation {
  const rng = new Rng(seed);
  return createMatchSimulation({
    id: 88,
    random: () => rng.next(),
    cls: 0,
    bonus: { ...HYDRA_BONUS },
    gameType: 'survival',
    levelId: 'reactor',
    humans: [{ index: 0 }],
    presentation: false,
  });
}

/** Clear waves 1-4 by knocking out every non-lead fighter; wave five respawns intact. */
function reachHydra(sim: MatchSimulation): void {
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
  throw new Error('Hydra wave was not reached');
}

function stageDuel(sim: MatchSimulation): { p: Fighter; boss: Fighter } {
  const state = sim.state;
  for (const a of state.P)
    if (a.i !== 0 && a.robot !== 'hydra') {
      a.dead = 1e9;
      a.out = true;
    }
  const p = state.P[0];
  const boss = state.P[7];
  if (!p || !boss) throw new Error('Missing duel fighters');
  Object.assign(p, {
    max: 8000,
    hp: 8000,
    shieldCap: 8000,
    shield: 8000,
    x: 2200,
    y: 989,
    u: 0,
    v: 0,
    ground: true,
    delay: 0,
    inv: 0,
  });
  Object.assign(boss, { x: 2800, y: 989, u: 0, v: 0, ground: true, delay: 10, inv: 0 });
  state.B.length = 0;
  state.events.length = 0;
  return { p, boss };
}

function silenceWeapons(boss: Fighter): void {
  boss.wait = 1e6;
  boss.rocket = 1e6;
  boss.deploy = 1e6;
}

function stageFighters(p: Fighter, boss: Fighter): void {
  // Both fighters stand on the continuous reactor base (y=989): no pit or
  // ledge lies between them, so the Hydra walks level ground during probes.
  Object.assign(p, { x: 2200, y: 989, u: 0, v: 0, ground: true, hp: 8000, shield: 8000, delay: 0, inv: 0 });
  Object.assign(boss, { x: 2800, y: 989, u: 0, v: 0, ground: true, delay: 10, inv: 0 });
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

function advanceUntil(sim: MatchSimulation, done: () => boolean, maxTicks = 60): void {
  for (let i = 0; i < maxTicks && !done(); i++) sim.step(STEP, {});
}

function energyBolts(sim: MatchSimulation, boss: Fighter) {
  return sim.state.B.filter((shot) => shot.a === boss && shot.tech === 'energy');
}

function fabricateRoundHits(actual: readonly number[], expected: readonly number[], tolerance: number): void {
  expect(actual).toHaveLength(expected.length);
  const sortedActual = [...actual].sort((a, b) => a - b);
  const sortedExpected = [...expected].sort((a, b) => a - b);
  for (let i = 0; i < sortedActual.length; i++) {
    const a = sortedActual[i] ?? Number.NaN;
    const e = sortedExpected[i] ?? Number.NaN;
    const diff = Math.abs(Math.atan2(Math.sin(a - e), Math.cos(a - e)));
    expect(diff).toBeLessThan(tolerance);
  }
}

function wrapAngle(angle: number): number {
  const turn = Math.PI * 2;
  return ((angle % turn) + turn) % turn;
}

describe('Hydra in a real reactor survival simulation', () => {
  it('spawns as the wave-five boss on reactor Nightmare and nowhere else', () => {
    const sim = createHydraSimulation();
    expect(sim.state.round?.bossKind).toBe('hydra');
    reachHydra(sim);
    const state = sim.state;
    expect(state.round?.index).toBe(5);
    expect(state.round?.difficulty).toBe(2);
    expect(state.round?.bossKind).toBe('hydra');
    expect(state.round?.hydra).toBeNull();
    expect(state.P.filter((a) => a.robot).map((a) => a.robot)).toEqual(['heavy', 'scout', 'rocket', 'hydra']);
    const boss = state.P[7];
    if (!boss) throw new Error('Missing Hydra');
    expect(boss.name).toBe('Гидра');
    expect(boss.robot).toBe('hydra');
    expect(boss.gun).toBe(3);
    expect(boss.h).toBe(3);
    expect(boss.role).toBe(1);
    expect(boss.max).toBe(HYDRA_HP);
    expect(boss.hp).toBe(HYDRA_HP);
    expect(boss.shieldCap).toBe(HYDRA_SHIELD);
    expect(boss.shield).toBe(HYDRA_SHIELD);
    expect(boss.force).toBeCloseTo(HYDRA_FORCE, 10);
    expect(boss.x).toBeGreaterThan(0);
    expect(boss.x).toBeLessThan(getLevel('reactor').width);
    for (const value of [boss.x, boss.y, boss.max, boss.shieldCap, boss.force])
      expect(Number.isFinite(value)).toBe(true);

    // Kernel-level selection mirrors the rule: Hydra only on reactor Nightmare.
    for (const [levelId, difficulty, expected] of [
      ['reactor', 2, 'hydra'],
      ['reactor', 1, 'boss'],
      ['reactor', 0, 'boss'],
      ['foundry', 2, 'warden'],
      ['foundry', 1, 'warden'],
      ['ridge', 2, 'titan'],
      ['ridge', 1, 'boss'],
    ] as const) {
      const kernel = createMatchKernel({
        seed: 3,
        mode: 'survival',
        levelId,
        bonus: { ...HYDRA_BONUS, difficulty },
      });
      expect(kernel.snapshot().round?.bossKind, `${levelId}/${difficulty}`).toBe(expected);
    }
  });

  it('absorbs hits with the active head carapace, exposes the hull, and wakes Beta then Gamma at thresholds', () => {
    const sim = createHydraSimulation();
    reachHydra(sim);
    const { p, boss } = stageDuel(sim);
    const round = sim.state.round;
    if (!round) throw new Error('Missing round');
    sim.step(STEP, {});
    expect(round.hydra).toMatchObject({
      head: 0,
      exposed: false,
      carapace: 200,
      carapaceMax: 200,
      pattern: 'ring',
      burst: 0,
      shot: 0,
    });
    expect(round.bossPhase).toBe(1);
    expect(boss.shieldHP).toBe(0);
    expect(boss.sphere).toBeLessThanOrEqual(0);
    expect(boss.guard).toBeLessThanOrEqual(0);
    const h = round.hydra;
    if (!h) throw new Error('Hydra state missing');

    // Alpha's carapace eats three player hits; the hull pool does not move.
    const poolBefore = boss.hp + boss.shield;
    firePlayerShot(sim, p, boss, 80);
    advanceUntil(sim, () => (round.hydra?.carapace ?? 200) < 200);
    expect(round.hydra?.carapace).toBe(120);
    expect(boss.hp + boss.shield).toBe(poolBefore);
    expect(p.damage).toBeGreaterThanOrEqual(80);
    firePlayerShot(sim, p, boss, 80);
    advanceUntil(sim, () => (round.hydra?.carapace ?? 200) < 120);
    expect(round.hydra?.carapace).toBe(40);
    expect(boss.hp + boss.shield).toBe(poolBefore);
    firePlayerShot(sim, p, boss, 80);
    advanceUntil(sim, () => (round.hydra?.carapace ?? 200) <= 0);
    expect(round.hydra).toMatchObject({ head: 0, exposed: true, carapace: 0, burst: 0, shot: 0 });
    expect(boss.hp + boss.shield).toBe(poolBefore);
    expect(sim.state.feed.some((message) => message.txt.includes('ГОЛОВА АЛЬФА РАЗБИТА'))).toBe(true);
    for (let tick = 0; tick < 6; tick++) sim.step(STEP, {});
    expect(h.exposed).toBe(true);
    expect(round.bossPhase).toBe(1);

    // Exposed hull: a normal shot now lands on the body shield.
    p.damage = 0;
    firePlayerShot(sim, p, boss, 100);
    advanceUntil(sim, () => p.damage >= 100);
    expect(boss.shield).toBeCloseTo(HYDRA_SHIELD - 100, 6);
    expect(boss.hp).toBe(HYDRA_HP);
    expect(p.damage).toBeGreaterThanOrEqual(100);
    expect(h.head).toBe(0);
    expect(h.exposed).toBe(true);
    // 730 + 1159 = 1889 of 1989 (94.9%) is still above the 67% wake threshold.
    for (let tick = 0; tick < 5; tick++) sim.step(STEP, {});
    expect(h.head).toBe(0);
    expect(h.exposed).toBe(true);

    // Cross 67%: Beta wakes with a fresh 250 carapace and absorbs hits again.
    boss.hp = 700;
    boss.shield = 500;
    sim.state.events.length = 0;
    boss.delay = 10;
    sim.step(STEP, {});
    expect(round.hydra).toMatchObject({
      head: 1,
      exposed: false,
      carapace: 250,
      carapaceMax: 250,
      pattern: 'rockets',
      burst: 0,
      shot: 0,
    });
    expect(round.bossPhase).toBe(2);
    expect(sim.state.events.some((event) => event.type === 'burst')).toBe(true);
    expect(sim.state.feed.some((message) => message.txt.includes('ГОЛОВА БЕТА ПРОБУДИЛАСЬ'))).toBe(true);
    boss.delay = 10;
    const betaPool = boss.hp + boss.shield;
    firePlayerShot(sim, p, boss, 100);
    advanceUntil(sim, () => (round.hydra?.carapace ?? 250) < 250);
    expect(h.carapace).toBe(150);
    expect(boss.hp + boss.shield).toBe(betaPool);
    firePlayerShot(sim, p, boss, 1000);
    advanceUntil(sim, () => (round.hydra?.carapace ?? 250) <= 0);
    expect(round.hydra).toMatchObject({ head: 1, exposed: true, carapace: 0 });
    expect(boss.hp + boss.shield).toBe(betaPool);
    expect(sim.state.feed.some((message) => message.txt.includes('ГОЛОВА БЕТА РАЗБИТА'))).toBe(true);
    for (let tick = 0; tick < 5; tick++) sim.step(STEP, {});
    expect(h.head).toBe(1);
    expect(h.exposed).toBe(true);

    // Still above 34% (1200/1989 = 60.3%): Gamma stays asleep.
    // Cross 34%: Gamma wakes with 300 carapace and the spiral pattern.
    boss.hp = 320;
    boss.shield = 240;
    sim.state.events.length = 0;
    sim.step(STEP, {});
    expect(round.hydra).toMatchObject({
      head: 2,
      exposed: false,
      carapace: 300,
      carapaceMax: 300,
      pattern: 'spiral',
      burst: 0,
      shot: 0,
    });
    expect(round.bossPhase).toBe(3);
    expect(sim.state.events.some((event) => event.type === 'burst')).toBe(true);
    expect(sim.state.feed.some((message) => message.txt.includes('ГОЛОВА ГАММА ПРОБУДИЛАСЬ'))).toBe(true);
    boss.delay = 10;
    const gammaPool = boss.hp + boss.shield;
    firePlayerShot(sim, p, boss, 300);
    advanceUntil(sim, () => (round.hydra?.carapace ?? 300) <= 0);
    expect(round.hydra).toMatchObject({ head: 2, exposed: true, carapace: 0 });
    expect(boss.hp + boss.shield).toBe(gammaPool);
    expect(sim.state.feed.some((message) => message.txt.includes('ГОЛОВА ГАММА РАЗБИТА'))).toBe(true);
    for (let tick = 0; tick < 10; tick++) sim.step(STEP, {});
    expect(h.head).toBe(2);
    expect(h.exposed).toBe(true);
    expect(round.bossPhase).toBe(3);

    // Kill the exposed Hydra with a real player projectile: boss-down is generic.
    const beforeKills = p.bosses ?? 0;
    sim.state.B.length = 0;
    firePlayerShot(sim, p, boss, 100000);
    advanceUntil(sim, () => sim.finished, 40);
    expect(boss.dead).toBeGreaterThan(0);
    expect(boss.out).toBe(true);
    expect(p.bosses).toBe(beforeKills + 1);
    expect(sim.finished).toBe(true);
    expect(sim.state.mode).toBe(3);
    expect(sim.state.score).toEqual([5, 0]);
    expect(p.waves).toBe(5);
    expect(round.bomb).toBeNull();
    expect(round.hydra).toBeNull();
    for (const value of [p.x, p.y, p.hp, p.shield, boss.hp, boss.shield])
      expect(Number.isFinite(value)).toBe(true);
  });

  it('fires real rings, homing-free arc rockets and a rotating spiral that damage the player', () => {
    const sim = createHydraSimulation();
    reachHydra(sim);
    const { p, boss } = stageDuel(sim);
    const round = sim.state.round;
    if (!round) throw new Error('Missing round');
    sim.step(STEP, {});
    const h = round.hydra;
    if (!h) throw new Error('Hydra state missing');
    silenceWeapons(boss);
    stageFighters(p, boss);
    sim.state.B.length = 0;
    sim.state.events.length = 0;
    round.alarm = 0;
    sim.step(STEP, {});
    expect(round.bomb).toMatchObject({ x: boss.x, y: boss.y - 36, time: 1.1 });
    expect(sim.state.feed.some((message) => message.txt.includes('КОЛЬЦА ПЛАЗМЫ'))).toBe(true);
    expect(energyBolts(sim, boss)).toHaveLength(0);

    let ringTicks = -1;
    for (let tick = 0; tick < 400 && ringTicks < 0; tick++) {
      sim.step(STEP, {});
      if (energyBolts(sim, boss).length > 0) ringTicks = tick;
    }
    expect(ringTicks).toBeGreaterThanOrEqual(0);
    const firstRing = energyBolts(sim, boss);
    expect(firstRing).toHaveLength(10);
    for (const shot of firstRing) {
      expect(shot.n).toBe(20);
      expect(shot.l).toBeCloseTo(1.5, 6);
      expect(shot.weapon).toBe(4);
      expect(shot.tech).toBe('energy');
      expect(shot.device).toBe(true);
      expect(shot.rocket).toBeFalsy();
      expect(shot.wrist).toBeFalsy();
      expect(Number.isFinite(shot.u + shot.v + shot.x + shot.y)).toBe(true);
    }
    const ringOneAngles = firstRing.map((shot) => wrapAngle(Math.atan2(shot.v, shot.u)));
    fabricateRoundHits(
      ringOneAngles,
      Array.from({ length: 10 }, (_, i) => (Math.PI * 2 * i) / 10 + Math.PI / 10),
      1e-6,
    );
    const ringPoolBefore = p.hp + p.shield;

    // Second ring fires 0.34 s later rotated by half a step (18 degrees).
    let secondAfter = -1;
    for (let tick = 1; tick <= 120 && secondAfter < 0; tick++) {
      sim.step(STEP, {});
      if (round.hydra?.shot === 2) secondAfter = tick;
    }
    expect(secondAfter).toBeGreaterThanOrEqual(58);
    expect(secondAfter).toBeLessThanOrEqual(65);
    const ringStep = Math.PI / 5;
    const ringTwoAngles = energyBolts(sim, boss)
      .map((shot) => wrapAngle(Math.atan2(shot.v, shot.u)))
      .filter((angle) => {
        const nearest = Math.round(angle / ringStep) * ringStep;
        return Math.abs(Math.atan2(Math.sin(angle - nearest), Math.cos(angle - nearest))) < 1e-4;
      });
    expect(ringTwoAngles).toHaveLength(10);
    fabricateRoundHits(
      ringTwoAngles,
      Array.from({ length: 10 }, (_, i) => i * ringStep),
      1e-5,
    );
    expect(sim.state.events.some((event) => event.type === 'pulse' && event.tint === '#c28bff')).toBe(true);
    expect(round.hydra?.burst).toBe(0);
    expect(round.hydra?.shot).toBe(2);
    // The second ring's horizontal bolt crosses the stationary player's torso.
    for (let tick = 0; tick < 220; tick++) sim.step(STEP, {});
    expect(p.hp + p.shield).toBeLessThan(ringPoolBefore - 20);
    expect(ringPoolBefore - (p.hp + p.shield)).toBeCloseTo(20 * HYDRA_FORCE, 3);

    // Break Alpha and cross 67% to wake Beta with its three-rocket salvo.
    h.carapace = 0;
    sim.step(STEP, {});
    expect(h.exposed).toBe(true);
    boss.hp = 700;
    boss.shield = 500;
    sim.step(STEP, {});
    expect(round.hydra).toMatchObject({ head: 1, pattern: 'rockets', exposed: false, carapace: 250 });
    silenceWeapons(boss);
    stageFighters(p, boss);
    boss.delay = 10;
    sim.state.B.length = 0;
    sim.state.events.length = 0;
    round.alarm = 0;
    sim.step(STEP, {});
    expect(round.bomb).toMatchObject({ x: 2200, y: 977, time: 1.15 });
    expect(sim.state.feed.some((message) => message.txt.includes('РАКЕТНЫЙ ЗАЛП'))).toBe(true);
    let rockets: typeof sim.state.B = [];
    let rocketTicks = 0;
    for (let tick = 0; tick < 360 && rockets.length < 3; tick++) {
      sim.step(STEP, {});
      rockets = sim.state.B.filter((shot) => shot.a === boss && shot.rocket === true);
      if (rockets.length >= 3) rocketTicks = tick;
    }
    expect(rockets).toHaveLength(3);
    expect(rocketTicks).toBeGreaterThanOrEqual(255);
    expect(rocketTicks).toBeLessThanOrEqual(275);
    for (const rocket of rockets) {
      expect(rocket.n).toBe(70);
      expect(rocket.weapon).toBe(6);
      expect(rocket.arc).toBe(true);
      expect(rocket.device).toBe(true);
      expect(rocket.tech).toBe('plasma');
      const flight = rocket.age + rocket.l;
      expect(flight).toBeGreaterThanOrEqual(0.94 - 1e-6);
      expect(flight).toBeLessThanOrEqual(1.06 + 1e-6);
      expect(Number.isFinite(rocket.u + rocket.v + rocket.x + rocket.y)).toBe(true);
    }
    const rocketPoolBefore = p.hp + p.shield;
    const expected = [
      { flight: 0.94, x: 2200 - 110 },
      { flight: 1, x: 2200 },
      { flight: 1.06, x: 2200 + 110 },
    ];
    for (const rocket of rockets) {
      const aim = expected.find((entry) => Math.abs(entry.flight - (rocket.age + rocket.l)) < 1e-6);
      if (!aim) throw new Error('Unexpected rocket flight time');
      const landX = rocket.x + rocket.u * rocket.l;
      const landY = rocket.y + rocket.v * rocket.l + 0.5 * 860 * rocket.l * rocket.l;
      expect(Math.abs(landX - aim.x)).toBeLessThan(4);
      expect(Math.abs(landY - 977)).toBeLessThan(4);
    }
    for (let tick = 0; tick < 230; tick++) sim.step(STEP, {});
    expect(sim.state.events.filter((event) => event.type === 'burst').length).toBeGreaterThanOrEqual(1);
    expect(p.hp + p.shield).toBeLessThan(rocketPoolBefore - 20);
    // Partial rocket hits always come from the regular explosion falloff.
    expect(rocketPoolBefore - (p.hp + p.shield)).toBeGreaterThan(20);
    expect(rocketPoolBefore - (p.hp + p.shield)).toBeLessThan(3 * 70 * HYDRA_FORCE);
    expect(round.hydra?.burst).toBe(0);
    expect(round.hydra?.shot).toBe(3);

    // Break Beta and cross 34% to wake Gamma with the rotating spiral.
    h.carapace = 0;
    sim.step(STEP, {});
    expect(h.head).toBe(1);
    expect(h.exposed).toBe(true);
    boss.hp = 320;
    boss.shield = 240;
    sim.step(STEP, {});
    expect(round.hydra).toMatchObject({ head: 2, pattern: 'spiral', exposed: false, carapace: 300 });
    silenceWeapons(boss);
    stageFighters(p, boss);
    boss.delay = 10;
    sim.state.B.length = 0;
    sim.state.events.length = 0;
    round.alarm = 0;
    sim.step(STEP, {});
    expect(round.bomb).toMatchObject({ x: boss.x, y: boss.y - 36, time: 0.9 });
    expect(sim.state.feed.some((message) => message.txt.includes('СПИРАЛЬ'))).toBe(true);
    let spiralAt = -1;
    for (let tick = 0; tick < 420 && spiralAt < 0; tick++) {
      sim.step(STEP, {});
      if (energyBolts(sim, boss).length > 0) spiralAt = tick;
    }
    expect(spiralAt).toBeGreaterThanOrEqual(0);
    const spiralFirst = energyBolts(sim, boss);
    expect(spiralFirst).toHaveLength(8);
    for (const shot of spiralFirst) {
      expect(shot.n).toBe(22);
      expect(shot.l).toBeCloseTo(1.45, 6);
      expect(shot.weapon).toBe(4);
      expect(shot.tech).toBe('energy');
      expect(shot.device).toBe(true);
    }
    const spiralFirstAngles = spiralFirst.map((shot) => wrapAngle(Math.atan2(shot.v, shot.u)));
    fabricateRoundHits(
      spiralFirstAngles,
      Array.from({ length: 8 }, (_, i) => (Math.PI * 2 * i) / 8 + Math.PI / 12),
      1e-6,
    );
    const spiralPoolBefore = p.hp + p.shield;
    let spiralSecondAfter = -1;
    for (let tick = 1; tick <= 100 && spiralSecondAfter < 0; tick++) {
      sim.step(STEP, {});
      if (round.hydra?.shot === 2) spiralSecondAfter = tick;
    }
    expect(spiralSecondAfter).toBeGreaterThanOrEqual(33);
    expect(spiralSecondAfter).toBeLessThanOrEqual(38);
    const spiralSecondExpected = Array.from({ length: 8 }, (_, i) =>
      wrapAngle((Math.PI * 2 * i) / 8 + Math.PI / 6),
    );
    const spiralSecondAngles = energyBolts(sim, boss)
      .map((shot) => wrapAngle(Math.atan2(shot.v, shot.u)))
      .filter((angle) =>
        spiralSecondExpected.some(
          (expected) => Math.abs(Math.atan2(Math.sin(angle - expected), Math.cos(angle - expected))) < 1e-4,
        ),
      );
    expect(spiralSecondAngles).toHaveLength(8);
    fabricateRoundHits(spiralSecondAngles, spiralSecondExpected, 1e-5);
    // Third spiral ring (shot 2) contains the horizontal bolt that reaches the player.
    for (let tick = 0; tick < 460; tick++) sim.step(STEP, {});
    expect(round.hydra?.burst).toBe(0);
    expect(round.hydra?.shot).toBe(4);
    expect(p.hp + p.shield).toBeLessThan(spiralPoolBefore - 20);
    expect(spiralPoolBefore - (p.hp + p.shield)).toBeGreaterThanOrEqual(22 * HYDRA_FORCE - 0.01);

    // Break Gamma: the exposed hull stays open, then dies to one more real shot.
    h.carapace = 0;
    sim.step(STEP, {});
    expect(round.hydra).toMatchObject({ head: 2, exposed: true, carapace: 0 });
    sim.state.B.length = 0;
    for (let tick = 0; tick < 200; tick++) sim.step(STEP, {});
    expect(round.bomb).toBeNull();
    expect(energyBolts(sim, boss)).toHaveLength(0);
    const beforeKills = p.bosses ?? 0;
    sim.state.B.length = 0;
    firePlayerShot(sim, p, boss, 100000);
    advanceUntil(sim, () => sim.finished, 40);
    expect(sim.finished).toBe(true);
    expect(sim.state.score).toEqual([5, 0]);
    expect(p.bosses).toBe(beforeKills + 1);
    expect(round.hydra).toBeNull();
  });

  it('is deterministic for equal seeds and projects live Hydra state through detached plain snapshots', () => {
    interface Captured {
      readonly tick: number;
      readonly snapshot: ReturnType<typeof projectSnapshot>;
    }
    const run = (seed: number): { plain: string; idle: Captured; attack: Captured } => {
      const sim = createHydraSimulation(seed);
      reachHydra(sim);
      const { p, boss } = stageDuel(sim);
      const round = sim.state.round;
      if (!round) throw new Error('Missing round');
      sim.step(STEP, {});
      const idleTick = 1000;
      const idle = {
        tick: idleTick,
        snapshot: projectSnapshot(sim.state, idleTick, new Set([0]), KERNEL_RULESET_VERSION),
      };
      expect(idle.snapshot.round?.hydra).toMatchObject({
        head: 0,
        exposed: false,
        carapace: 200,
        carapaceMax: 200,
        pattern: 'ring',
        burst: 0,
        shot: 0,
      });
      silenceWeapons(boss);
      stageFighters(p, boss);
      sim.state.B.length = 0;
      round.alarm = 0;
      let attack: Captured | null = null;
      for (let tick = 0; tick < 500; tick++) {
        sim.step(STEP, {});
        if (!attack && round.hydra && round.hydra.shot === 1) {
          const tickNumber = 2000 + tick;
          const snapshot = projectSnapshot(sim.state, tickNumber, new Set([0]), KERNEL_RULESET_VERSION);
          attack = { tick: tickNumber, snapshot };
          const liveCopy = structuredClone(snapshot);
          const mutated = structuredClone(snapshot) as unknown as {
            round: { hydra: { head: number; carapace: number; burst: number; shot: number } | null } | null;
          };
          const hydraView = mutated.round?.hydra;
          expect(hydraView?.burst).toBe(1);
          expect(hydraView?.shot).toBe(1);
          if (hydraView) {
            hydraView.head = 2;
            hydraView.carapace = 1;
            hydraView.burst = 99;
          }
          const again = projectSnapshot(sim.state, tickNumber, new Set([0]), KERNEL_RULESET_VERSION);
          expect(again).toEqual(liveCopy);
          expect(again).not.toEqual(mutated);
          expect(again.round?.hydra).toMatchObject({ head: 0, carapace: 200, burst: 1, shot: 1 });
        }
      }
      if (!attack) throw new Error('Hydra attack was not captured');
      const plain = JSON.stringify(projectSnapshot(sim.state, 3000, new Set([0]), KERNEL_RULESET_VERSION));
      return { plain, idle, attack };
    };
    const first = run(0x48d7a);
    const second = run(0x48d7a);
    expect(first.plain).toBe(second.plain);
    expect(first.idle.snapshot).toEqual(second.idle.snapshot);

    const idleRound = first.idle.snapshot.round;
    if (!idleRound) throw new Error('Missing projected idle round');
    expect(idleRound.bossKind).toBe('hydra');
    expect(idleRound.bossPhase).toBe(1);
    expect(idleRound.hydra?.head).toBe(0);
    const bossFighter = first.idle.snapshot.fighters[7];
    expect(bossFighter?.bot).toBe('hydra');
    expect(bossFighter?.name).toBe('Гидра');
    expect(bossFighter?.maxHp).toBe(HYDRA_HP);
    expect(bossFighter?.shieldCap).toBe(HYDRA_SHIELD);

    const attackRound = first.attack.snapshot.round;
    if (!attackRound) throw new Error('Missing projected attack round');
    expect(attackRound.bossKind).toBe('hydra');
    expect(attackRound.hydra).toMatchObject({
      head: 0,
      exposed: false,
      carapace: 200,
      pattern: 'ring',
      burst: 1,
      shot: 1,
    });
    const hydraState = attackRound.hydra;
    if (!hydraState) throw new Error('Missing projected Hydra state');
    expect(hydraState.delay).toBeGreaterThan(0);
    expect(Number.isFinite(hydraState.aimX + hydraState.aimY)).toBe(true);
    const energy = first.attack.snapshot.projectiles.filter((shot) => shot.owner === 7 && shot.weapon === 4);
    expect(energy.length).toBeGreaterThanOrEqual(10);
    for (const shot of energy)
      for (const value of [shot.x, shot.y, shot.damage, shot.remainingLife])
        expect(Number.isFinite(value)).toBe(true);
    expect(JSON.parse(JSON.stringify(attackRound))).toEqual(attackRound);
    expect(JSON.parse(JSON.stringify(idleRound))).toEqual(idleRound);
    // All numeric snapshot leaves stay finite for both captured states.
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

describe('Hydra in the deterministic kernel and replay', () => {
  it('round-trips the reactor Nightmare config and Hydra snapshot fields through exportReplay/restoreMatchKernel', () => {
    const config = {
      seed: 0x51ee8,
      matchId: 4343,
      mode: 'survival',
      levelId: 'reactor',
      bonus: { ...HYDRA_BONUS },
      humans: [{ index: 0 }],
    };
    const original = createMatchKernel(config);
    const start = original.snapshot();
    expect(start.round?.bossKind).toBe('hydra');
    expect(start.round?.bossPhase).toBe(1);
    expect(start.round?.hydra).toBeNull();
    expect(start.round?.warden).toBeNull();
    expect(start.round?.wardenAegis).toBe(0);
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
    expect(snapshot.round?.bossKind).toBe('hydra');
    expect(snapshot.round?.hydra).toBeNull();
    expect(snapshot.finished).toBe(false);
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
    const replay = original.exportReplay();
    expect(replay.config.levelId).toBe('reactor');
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
    expect(restored.snapshot().round?.bossKind).toBe('hydra');
    for (const fighter of restored.snapshot().fighters)
      for (const value of [fighter.x, fighter.y, fighter.hp, fighter.shield, fighter.angle])
        expect(Number.isFinite(value)).toBe(true);
  });
});
