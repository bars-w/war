import { describe, expect, it } from 'vitest';
import { rounds, roundStep, configureRobot } from './rounds';
import { SIEGE } from './domination';
import type { Blast, Fighter } from '../match/model';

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
    ...extra,
  } as Fighter;
}

describe('Colossus phase escalation', () => {
  it('introduces the suppressor in the second and fourth siege waves', () => {
    const round = rounds(SIEGE, 0);
    if (!round) throw new Error('Missing siege rounds');
    round.index = 2;
    const waveTwo = [0, 1, 2, 3].map((j) => {
      const bot = actor(1, { i: j + 4 });
      configureRobot(bot, round);
      return bot.robot;
    });
    expect(waveTwo).toContain('jammer');
    expect(waveTwo).toHaveLength(4);
    round.index = 4;
    const waveFour = [0, 1, 2, 3].map((j) => {
      const bot = actor(1, { i: j + 4 });
      configureRobot(bot, round);
      return bot;
    });
    const jammer = waveFour.find((bot) => bot.robot === 'jammer');
    expect(jammer?.name).toContain('Глушитель');
    expect(jammer?.h).toBe(1);
  });

  it('keeps the first strike telegraph intact and escalates through three phases', () => {
    const round = rounds(SIEGE, 0);
    if (!round) throw new Error('Missing siege round state');
    expect(round.bossPhase).toBe(1);
    round.index = 5;
    const player = actor(0);
    const boss = actor(1, {
      robot: 'boss',
      hp: 1400,
      max: 1400,
      shield: 700,
      shieldCap: 700,
      x: 1200,
    });
    const score = [4, 0];
    const blasts: Blast[] = [];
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
      );

    round.alarm = 0;
    expect(step()).toBe(false);
    expect(round.bossPhase).toBe(1);
    expect(round.bomb).not.toBeNull();
    expect(blasts).toHaveLength(0);

    // Health alone stays above 67%, but health plus shield drops to 61.9% of the pool:
    // the Colossus phase ratio always includes both bars.
    boss.hp = 1000;
    boss.shield = 300;
    step();
    expect(round.bossPhase).toBe(2);
    expect(round.bomb).toBeNull();
    expect(blasts).toHaveLength(1);
    expect(blasts[0]?.radius).toBe(235);
    expect(round.alarm).toBeGreaterThan(2);
    expect(announcements.some((text) => text.includes('ФАЗА II'))).toBe(true);

    // The second stage fires sooner and with a different strike payload.
    round.alarm = 0;
    step();
    expect(round.bomb).not.toBeNull();
    const stageTwoDelay = round.alarm;
    if (!round.bomb) throw new Error('Missing phase two bomb');
    round.bomb.time = 0;
    step();
    expect(blasts).toHaveLength(2);
    expect(blasts[1]).toMatchObject({ n: 215, radius: 176 });
    expect(stageTwoDelay).toBe(4.6);

    // Health alone is still above 34% (37.1%); the combined pool is 29.5%, so the core opens.
    boss.hp = 520;
    boss.shield = 100;
    round.alarm = 0;
    step();
    expect(round.bossPhase).toBe(3);
    expect(blasts).toHaveLength(3);
    expect(announcements.some((text) => text.includes('ЯДРО'))).toBe(true);
    expect(round.bomb).toBeNull();
    round.alarm = 0;
    step();
    expect(round.alarm).toBe(3.8);
    if (!round.bomb) throw new Error('Missing phase three bomb');
    expect(round.bomb.time).toBeLessThan(1.75);
    expect(round.bomb.time).toBeGreaterThan(1.2);
    round.bomb.time = 0;
    step();
    expect(blasts[3]).toMatchObject({ n: 265, radius: 190 });
  });
});
