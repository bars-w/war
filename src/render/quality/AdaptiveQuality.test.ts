import { describe, expect, it } from 'vitest';
import { AdaptiveQuality, initialAutoProfile } from './AdaptiveQuality';

function runFrames(
  controller: AdaptiveQuality,
  count: number,
  dtMs: number,
  startMs: number,
  stepMs = dtMs,
): number {
  let now = startMs;
  for (let i = 0; i < count; i += 1) {
    now += stepMs;
    controller.sample(dtMs, now);
  }
  return now;
}

describe('AdaptiveQuality', () => {
  it('starts Auto conservatively from feature signals, not user agent', () => {
    expect(initialAutoProfile()).toBe('medium');
    expect(
      initialAutoProfile({ webgl: null, hardwareConcurrency: 8, deviceMemoryGb: 8, coarsePointer: false }),
    ).toBe('low');
    expect(
      initialAutoProfile({
        webgl: {
          version: 'x',
          shadingLanguage: 'x',
          maxTextureSize: 16384,
          maxCubeMapSize: 16384,
          maxRenderbufferSize: 16384,
          maxTextureUnits: 16,
          renderer: 'any',
          extensions: [],
        },
        hardwareConcurrency: 8,
        deviceMemoryGb: 8,
        coarsePointer: false,
      }),
    ).toBe('medium');
  });

  it('ignores warmup and never switches manual profiles', () => {
    const manual = new AdaptiveQuality('high');
    expect(runFrames(manual, 400, 50, 0, 50)).toBeGreaterThan(0);
    expect(manual.snapshot.active).toBe('high');
    expect(manual.snapshot.switches).toBe(0);

    const auto = new AdaptiveQuality('auto');
    for (let i = 1; i <= 30; i += 1) auto.sample(60, i * 60);
    expect(auto.snapshot.active).toBe('medium');
  });

  it('downgrades on sustained slow frames and respects cooldown', () => {
    const controller = new AdaptiveQuality('auto', undefined, { warmupMs: 0, cooldownMs: 5000 });
    let now = 0;
    runFrames(controller, 4, 40, now, 40);
    expect(controller.snapshot.active).toBe('medium');
    // One window of 24 ms frames is not severe enough alone; second triggers downgrade.
    now = runFrames(controller, 55, 24, now + 2000, 24);
    now = runFrames(controller, 55, 24, now, 24);
    expect(controller.snapshot.active).toBe('low');
    // Even perfect frames cannot instantly upgrade during cooldown.
    runFrames(controller, 120, 8, now, 8);
    expect(controller.snapshot.active).toBe('low');
  });

  it('upgrades only after several fast windows and hysteresis prevents oscillation', () => {
    const controller = new AdaptiveQuality('auto', undefined, {
      warmupMs: 0,
      cooldownMs: 1000,
      upgradeWindows: 3,
      windowMs: 200,
      minSamples: 10,
    });
    const start = controller.snapshot.active;
    let now = 0;
    now = runFrames(controller, 32, 8, now, 8); // one fast window
    expect(controller.snapshot.active).toBe(start);
    now = runFrames(controller, 32, 8, now, 8); // two
    expect(controller.snapshot.active).toBe(start);
    now = runFrames(controller, 32, 8, now, 8); // three
    expect(controller.snapshot.active).toBe('high');
    // Mid-band frames reset streaks and do not immediately switch back down.
    now = runFrames(controller, 80, 17, now + 1200, 17);
    expect(controller.snapshot.active).toBe('high');
    expect(controller.snapshot.switches).toBe(1);
    expect(now).toBeGreaterThan(0);
  });

  it('ignores hidden-tab spikes and invalid deltas', () => {
    const controller = new AdaptiveQuality('auto', undefined, { warmupMs: 0, severeAboveMs: 34 });
    controller.sample(Number.NaN, 100);
    controller.sample(-5, 200);
    controller.sample(2500, 300);
    controller.sample(Infinity, 400);
    expect(controller.snapshot.switches).toBe(0);
    expect(controller.snapshot.lastWindowAvgMs).toBeNull();
  });

  it('request switches mode immediately and invalidates old measurements', () => {
    const controller = new AdaptiveQuality('auto');
    expect(controller.request('ultra', 500)).toBe(true);
    expect(controller.snapshot.requested).toBe('ultra');
    expect(controller.snapshot.active).toBe('ultra');
    expect(controller.request('ultra', 600)).toBe(false);
    expect(controller.request('auto', 700)).toBe(true);
    expect(controller.snapshot.auto).toBe(true);
    expect(controller.sample(100, 800)).toBeNull();
  });
});
