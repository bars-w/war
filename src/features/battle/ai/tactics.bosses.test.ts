import { describe, expect, it } from 'vitest';
import { waypoint } from './tactics';
import type { Fighter, RoundState } from '../match/model';

function actor(overrides: Partial<Fighter>): Fighter {
  return {
    x: 500,
    y: 820,
    dead: 0,
    robot: null,
    r: 1,
    ...overrides,
  } as unknown as Fighter;
}

function siegeWaypoint(boss: Fighter | undefined, others: readonly Fighter[] = []): string | null {
  const players = boss === undefined ? others : [boss, ...others];
  const player = actor({ r: 0, x: 120, y: 820 });
  return (
    waypoint({
      p: player,
      P: players,
      round: { siege: true } as unknown as RoundState,
    })?.label ?? null
  );
}

describe('tactics waypoint labels for every siege boss archetype', () => {
  it.each([
    ['boss', 'Колосс'],
    ['warden', 'Страж'],
    ['hydra', 'Гидра'],
    ['titan', 'Титан'],
  ] as const)('targets a living %s boss with its own display name', (robot, label) => {
    const boss = actor({ robot, x: 640, y: 600 });
    const found = waypoint({
      p: actor({ r: 0 }),
      P: [actor({ r: 0 }), boss],
      round: { siege: true } as unknown as RoundState,
    });
    expect(found?.target).toBe(boss);
    expect(found?.label).toBe(label);
  });

  it('skips dead bosses and falls back to remaining drones', () => {
    const deadWarden = actor({ robot: 'warden', dead: 1 });
    const drone = actor({ robot: 'scout', r: 1, x: 800, y: 820 });
    expect(siegeWaypoint(deadWarden, [drone])).toBe('ДРОИДЫ');
  });

  it('treats non-boss robots as drones, never as a boss target', () => {
    const heavy = actor({ robot: 'heavy', r: 1 });
    expect(siegeWaypoint(undefined, [heavy])).toBe('ДРОИДЫ');
  });

  it('does not target bosses outside a siege round', () => {
    const titan = actor({ robot: 'titan' });
    const found = waypoint({
      p: actor({ r: 0 }),
      P: [actor({ r: 0 }), titan],
      round: { siege: false } as unknown as RoundState,
    });
    expect(found).toBeNull();
  });
});
