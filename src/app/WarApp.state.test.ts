import { describe, expect, it } from 'vitest';
import {
  FIXED_STEP_SECONDS,
  FixedStepAccumulator,
  MAX_FRAME_SECONDS,
  WarAppState,
  hudSize,
  resultCue,
} from './WarApp.state';

describe('WarAppState', () => {
  it('starts in the menu with no preview and tracks mode transitions', () => {
    const state = new WarAppState();
    expect(state.mode).toBe('menu');
    expect(state.previewAssetKey).toBe('');
    expect(state.isPreviewReady).toBe(false);
    state.enterMatch();
    expect(state.mode).toBe('match');
    state.enterMenu();
    expect(state.mode).toBe('menu');
  });

  it('invalidates stale match tokens on leave or a newer request', () => {
    const state = new WarAppState();
    const first = state.beginMatchLoad();
    expect(state.mode).toBe('loading');
    expect(state.isCurrent(first)).toBe(true);
    state.invalidate();
    expect(state.isCurrent(first)).toBe(false);
    const second = state.beginMatchLoad();
    expect(second).toBeGreaterThan(first);
    const third = state.beginPreviewLoad();
    expect(third).toBeGreaterThan(second);
    expect(state.isCurrent(second)).toBe(false);
    expect(state.completePreview(second, 'stale')).toBe(false);
    expect(state.isPreviewReady).toBe(false);
  });

  it('shares one generation between preview and match loads', () => {
    const state = new WarAppState();
    const preview = state.beginPreviewLoad();
    expect(state.isPreviewReady).toBe(false);
    expect(state.completePreview(preview, 'a|b')).toBe(true);
    expect(state.isPreviewReady).toBe(true);
    expect(state.previewAssetKey).toBe('a|b');
    expect(state.isPreviewCurrent('a|b')).toBe(true);
    expect(state.isPreviewCurrent('a|c')).toBe(false);
    const match = state.beginMatchLoad();
    expect(state.isCurrent(preview)).toBe(false);
    expect(state.completePreview(preview, 'a|c')).toBe(false);
    expect(state.previewAssetKey).toBe('a|b');
    expect(state.isPreviewReady).toBe(true);
    expect(state.isCurrent(match)).toBe(true);
  });

  it('drops preview readiness while reloading and clears it on dispose', () => {
    const state = new WarAppState();
    const ready = state.beginPreviewLoad();
    expect(state.completePreview(ready, 'key')).toBe(true);
    const reload = state.beginPreviewLoad();
    expect(state.isPreviewReady).toBe(false);
    expect(state.isPreviewCurrent('key')).toBe(false);
    expect(state.completePreview(reload, 'key')).toBe(true);
    expect(state.isPreviewCurrent('key')).toBe(true);
    state.dispose();
    expect(state.isCurrent(reload)).toBe(false);
    expect(state.isPreviewReady).toBe(false);
    expect(state.previewAssetKey).toBe('');
    expect(state.completePreview(reload, 'later')).toBe(false);
  });
});

describe('FixedStepAccumulator', () => {
  it('uses the 1/180 s simulation step and 120 ms frame clamp', () => {
    expect(FIXED_STEP_SECONDS).toBe(1 / 180);
    expect(MAX_FRAME_SECONDS).toBe(0.12);
    const accumulator = new FixedStepAccumulator();
    expect(accumulator.advance(MAX_FRAME_SECONDS)).toBe(21);
    expect(accumulator.remainder).toBeCloseTo(0.12 - 21 / 180, 12);
    expect(accumulator.advance(0.001)).toBe(0);
    expect(accumulator.advance(FIXED_STEP_SECONDS - 0.001)).toBe(1);
  });

  it('retains sub-step time and matches the original while-loop arithmetic', () => {
    const accumulator = new FixedStepAccumulator();
    let steps = 0;
    let referenceSteps = 0;
    let referenceAcc = 0;
    for (const elapsed of [1 / 60, 1 / 60, 1 / 144, 0.12, 1 / 60]) {
      steps += accumulator.advance(elapsed);
      referenceAcc += elapsed;
      while (referenceAcc >= FIXED_STEP_SECONDS) {
        referenceAcc -= FIXED_STEP_SECONDS;
        referenceSteps += 1;
      }
    }
    expect(steps).toBe(referenceSteps);
    // Same float arithmetic as the pre-refactor accumulator: 1/60 leaves a tiny residue.
    expect(accumulator.remainder).toBe(referenceAcc);
    accumulator.reset();
    expect(accumulator.remainder).toBe(0);
    expect(accumulator.advance(FIXED_STEP_SECONDS * 2.5)).toBe(2);
    expect(accumulator.remainder).toBeCloseTo(FIXED_STEP_SECONDS * 0.5, 12);
  });

  it('supports an explicit step size for callers', () => {
    const accumulator = new FixedStepAccumulator(0.01);
    expect(accumulator.advance(0.035)).toBe(3);
    expect(accumulator.remainder).toBeCloseTo(0.005, 12);
  });
});

describe('resultCue', () => {
  it('compares the player score with the best rival and falls back to check', () => {
    expect(resultCue([10, 5, 3])).toBe('victory');
    expect(resultCue([5, 10, 3])).toBe('defeat');
    expect(resultCue([5, 5, 3])).toBe('check');
    expect(resultCue([7, 5, 7])).toBe('check');
    expect(resultCue([7, 5, 8])).toBe('defeat');
    expect(resultCue([5])).toBe('victory');
    expect(resultCue([])).toBe('check');
    expect(resultCue([Number.NaN, 1])).toBe('check');
  });
});

describe('hudSize', () => {
  it('clamps the backing store to 1280..2560 and keeps 16:9 height', () => {
    expect(hudSize(800, 1)).toEqual({ width: 1280, height: 720 });
    expect(hudSize(4000, 2)).toEqual({ width: 2560, height: 1440 });
    expect(hudSize(1440, 1)).toEqual({ width: 1440, height: 810 });
  });

  it('rounds to 16 px, applies devicePixelRatio and falls back to 1', () => {
    expect(hudSize(1300, 1).width).toBe(1296);
    expect(hudSize(1300, 1).height).toBe(729);
    expect(hudSize(1440, 1.25).width).toBe(1808);
    expect(hudSize(1440, 1.25).height).toBe(1017);
    expect(hudSize(1600, 0)).toEqual({ width: 1600, height: 900 });
  });
});
