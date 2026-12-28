import { describe, expect, it } from 'vitest';
import { createMatch } from './match';

describe('player hit and kill confirmation', () => {
  it('sets a short kill pulse only when the player eliminates an enemy and then decays it', () => {
    const match = createMatch(0, () => {}, undefined, undefined, 'team', 'ridge', [], null, {
      random: () => 0.5,
      now: () => 1000,
    });
    const state = match.state;
    const p = state.p;
    const enemy = state.P.find((a) => a.r === 1);
    if (!enemy) throw new Error('Missing enemy fighter');
    expect(state.killMark ?? 0).toBe(0);

    // Melee at spawn is deterministic and does not depend on projectile travel.
    Object.assign(p, { gun: 9, face: 1, ang: 0, wait: 0 });
    Object.assign(enemy, {
      x: p.x + 24,
      y: p.y,
      ground: true,
      dead: 0,
      out: false,
      inv: 0,
      shield: 0,
      hp: 1,
      stun: 999,
    });
    let eliminated = false;
    for (let i = 0; i < 12; i++) {
      match.step(1 / 180, { fire: true, mx: 1200, my: 360 });
      if (enemy.dead > 0) {
        eliminated = true;
        break;
      }
    }
    expect(eliminated).toBe(true);
    expect(match.state.kills).toBe(1);
    expect(match.state.killMark).toBeGreaterThan(0.3);
    for (let i = 0; i < 100; i++) match.step(1 / 180);
    expect(match.state.killMark).toBe(0);
  });
});
