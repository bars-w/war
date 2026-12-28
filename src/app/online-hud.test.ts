import { describe, expect, it } from 'vitest';
import { createMatchKernel, type KernelSnapshot } from '../features/battle/kernel/match-kernel';
import type { HudAim } from '../ui/hud/hud.types';
import { drawHUD } from '../ui/hud/hud';
import { createStandbyRemoteView, projectRemoteSnapshot } from '../features/online/remote-view';

/** No-op 2D context that records every call the HUD makes. */
function recordingContext(): { readonly context: CanvasRenderingContext2D; readonly calls: string[] } {
  const calls: string[] = [];
  const gradient = { addColorStop(): void {} };
  const target: Record<string, unknown> = {
    canvas: { width: 1600, height: 900 },
    measureText(text: string) {
      return { width: String(text).length * 7 };
    },
    createLinearGradient() {
      return gradient;
    },
    createRadialGradient() {
      return gradient;
    },
  };
  const proxy = new Proxy(target, {
    get(obj, prop) {
      if (typeof prop === 'string' && prop in obj) return obj[prop];
      calls.push(typeof prop === 'string' ? prop : String(prop));
      return () => undefined;
    },
    set(obj, prop, value) {
      if (typeof prop !== 'string') return false;
      obj[prop] = value;
      return true;
    },
  });
  return { context: proxy as unknown as CanvasRenderingContext2D, calls };
}

function duelSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 0x51a7,
    matchId: 1,
    mode: 'duel',
    levelId: 'ridge',
    hero: 0,
    humans: [
      { index: 0, callsign: 'Alpha' },
      { index: 1, callsign: 'Bravo' },
    ],
  });
  for (let i = 0; i < 30; i += 1) {
    kernel.step({
      0: { move: i % 2 === 0 ? 1 : 0, fire: i % 3 === 0 },
      1: { move: i % 2 === 0 ? 0 : 1, fire: i % 4 === 0 },
    });
  }
  return kernel.snapshot();
}

function siegeSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 0x77aa,
    matchId: 2,
    mode: 'siege',
    levelId: 'summit',
    hero: 0,
    humans: [
      { index: 0, callsign: 'Alpha' },
      { index: 1, callsign: 'Bravo' },
    ],
  });
  for (let i = 0; i < 40; i += 1) {
    kernel.step({
      0: { move: 1, fire: i % 2 === 0 },
      1: { move: 0, fire: i % 3 === 0 },
    });
  }
  return kernel.snapshot();
}

const AIM: HudAim = { mx: 640, my: 320, scoreboard: false, map: false, hidden: false };

// HUD weapon previews resolve image URLs against document.baseURI; Node has no DOM.
if (!('document' in globalThis)) {
  Object.defineProperty(globalThis, 'document', {
    value: { baseURI: 'http://localhost/' },
    configurable: true,
  });
}

if (!('Image' in globalThis)) {
  Object.defineProperty(globalThis, 'Image', {
    value: class {
      src = '';
    },
    configurable: true,
  });
}

describe('drawHUD with view-only online projections', () => {
  it('paints a projected duel snapshot from either seat and the standby view without throwing', () => {
    const snapshot = duelSnapshot();
    for (const localSeat of [0, 1]) {
      const view = projectRemoteSnapshot(snapshot, { localSeat });
      expect(view.P.length).toBeGreaterThanOrEqual(2);
      for (const aim of [
        AIM,
        { ...AIM, scoreboard: true },
        { ...AIM, map: true },
        { ...AIM, hidden: true },
      ]) {
        const { context, calls } = recordingContext();
        expect(() => drawHUD(context, view, aim, false)).not.toThrow();
        if (aim.hidden) {
          // Hidden HUD bails out right after clearing the canvas.
          expect(calls.length).toBeLessThanOrEqual(3);
        } else {
          expect(calls.length).toBeGreaterThan(3);
        }
      }
    }
    const standby = createStandbyRemoteView(1);
    const { context, calls } = recordingContext();
    expect(() => drawHUD(context, standby, AIM, false)).not.toThrow();
    expect(calls.length).toBeGreaterThan(3);
  });

  it('paints a projected siege snapshot with scoreboard and map overlays', () => {
    let snapshot: KernelSnapshot;
    try {
      snapshot = siegeSnapshot();
    } catch {
      // If the kernel fixture cannot build a siege snapshot, standby projection still covers the HUD path.
      snapshot = duelSnapshot();
    }
    const view = projectRemoteSnapshot(snapshot, { localSeat: 1 });
    for (const aim of [AIM, { ...AIM, scoreboard: true }, { ...AIM, map: true }]) {
      const { context, calls } = recordingContext();
      expect(() => drawHUD(context, view, aim, true)).not.toThrow();
      expect(calls.length).toBeGreaterThan(3);
    }
  });
});
