import { describe, expect, it } from 'vitest';
import { JAMMER_COOLDOWN, JAMMER_DURATION, JAMMER_RADIUS, JAMMER_RETRY, jammerPulse } from './jammer';
import type { Fighter } from '../match/model';

const unit = (r: number, x: number, extra: Partial<Fighter> = {}): Fighter =>
  ({ r, x, y: 820, inv: 0, dead: 0, ...extra }) as Fighter;

describe('jammer pulse', () => {
  it('waits for its windup, then jams only living vulnerable opponents in range', () => {
    const jammer = unit(1, 1000);
    const near = unit(0, 1000 + JAMMER_RADIUS - 1);
    const shielded = unit(0, 1100, { inv: 0.4 });
    const dead = unit(0, 1100, { dead: 0.1 });
    const far = unit(0, 1000 + JAMMER_RADIUS + 1);
    const ally = unit(1, 1100);
    const players = [near, shielded, dead, far, ally];

    const windup = jammerPulse(jammer, players, 0.5, 0.2);
    expect(windup.targets).toEqual([]);
    expect(windup.timer).toBeCloseTo(0.3, 6);

    const fired = jammerPulse(jammer, players, windup.timer, 0.4);
    expect(fired.targets).toEqual([near]);
    expect(fired.timer).toBe(JAMMER_COOLDOWN);
  });

  it('retries soon when nobody is in the field instead of burning its cooldown', () => {
    const jammer = unit(1, 1000);
    const far = unit(0, 2000);
    const idle = jammerPulse(jammer, [far], 0.1, 0.2);
    expect(idle.targets).toEqual([]);
    expect(idle.timer).toBe(JAMMER_RETRY);
  });

  it('exposes constants usable by the HUD and docs', () => {
    expect(JAMMER_DURATION).toBeGreaterThan(2);
    expect(JAMMER_COOLDOWN).toBeGreaterThan(JAMMER_DURATION);
    expect(JAMMER_RADIUS).toBeGreaterThan(400);
  });
});
