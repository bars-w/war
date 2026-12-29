import { describe, expect, it } from 'vitest';
import { bossHudPresentation } from './boss-hud';
import type { BossKind, Fighter, RoundState } from '../../features/battle/match/model';

function round(overrides: Partial<RoundState> = {}): RoundState {
  return {
    siege: true,
    index: 5,
    rest: 0,
    waiting: false,
    difficulty: 2,
    revives: 0,
    bomb: null,
    alarm: 0,
    ...overrides,
  };
}

function boss(robot: Fighter['robot'], hp = 800, shield = 200): Pick<Fighter, 'robot' | 'hp' | 'shield'> {
  return { robot, hp, shield };
}

const KIND: Readonly<Record<string, BossKind>> = {
  Колосс: 'boss',
  Страж: 'warden',
  Гидра: 'hydra',
  Титан: 'titan',
};

describe('boss HUD presentation', () => {
  it.each([
    ['boss', 'Колосс'],
    ['warden', 'Страж'],
    ['hydra', 'Гидра'],
    ['titan', 'Титан'],
  ] as const)('shows the correct name for a %s boss', (robot, name) => {
    const ui = bossHudPresentation(round({ bossPhase: 1 }), boss(robot));
    expect(ui).not.toBeNull();
    expect(ui?.kind).toBe(KIND[name]);
    expect(ui?.name).toBe(name);
    expect(ui?.title).toBe(`${name.toUpperCase()}   ·   ФАЗА 1 / 3`);
    expect(ui?.hpText).toBe('1000 HP');
  });

  it('keeps the familiar Colossus phase guidance', () => {
    expect(bossHudPresentation(round({ bossPhase: 2 }), boss('boss'))).toMatchObject({
      hint: 'ЦЕЛЬТЕСЬ В КОРПУС · СЛЕДИТЕ ЗА КРАСНЫМ КРУГОМ',
      critical: false,
    });
    expect(bossHudPresentation(round({ bossPhase: 3 }), boss('boss'))).toMatchObject({
      hint: 'ЯДРО ОТКРЫТО · УХОДИТЕ ИЗ КРАСНЫХ КРУГОВ',
      critical: true,
    });
  });

  it('explains the Warden aegis, its break and later plasma phases', () => {
    expect(bossHudPresentation(round({ bossPhase: 1, wardenAegis: 0.67 }), boss('warden'))).toMatchObject({
      hint: 'АЭГИДА 67% · ОБОЙДИТЕ С ФЛАНГА',
      critical: false,
    });
    expect(bossHudPresentation(round({ bossPhase: 1, wardenAegis: 0 }), boss('warden'))).toMatchObject({
      hint: 'АЭГИДА РАЗБИТА · ДОБИВАЙТЕ КОРПУС',
      critical: true,
    });
    expect(bossHudPresentation(round({ bossPhase: 2, wardenAegis: 0 }), boss('warden'))).toMatchObject({
      hint: 'СЛЕДИТЕ ЗА ВЕЕРОМ ПЛАЗМЫ · ЦЕЛЬТЕСЬ В КОРПУС',
      critical: false,
    });
  });

  it('shows the active Hydra head and carapace, then the exposed core', () => {
    const hydra = {
      head: 1,
      exposed: false,
      carapace: 187.2,
      carapaceMax: 250,
      pattern: 'rockets' as const,
      burst: 3,
      shot: 0,
      delay: 0.8,
      aimX: 100,
      aimY: 100,
    };
    expect(bossHudPresentation(round({ bossPhase: 2, hydra }), boss('hydra'))).toMatchObject({
      title: 'ГИДРА   ·   ФАЗА 2 / 3',
      hint: 'ГОЛОВА БЕТА · ПАНЦИРЬ 188 / 250',
      critical: false,
    });
    expect(
      bossHudPresentation(
        round({ bossPhase: 2, hydra: { ...hydra, exposed: true, carapace: 0 } }),
        boss('hydra'),
      ),
    ).toMatchObject({
      hint: 'ЯДРО ОТКРЫТО · АТАКУЙТЕ КОРПУС',
      critical: true,
    });
    expect(bossHudPresentation(round({ bossPhase: 1 }), boss('hydra'))?.hint).toBe(
      'ТРИ ГОЛОВЫ · БЕЙТЕ ПО АКТИВНОЙ ГОЛОВЕ',
    );
  });

  it('shows Titan armor guidance by pattern and the overheat window', () => {
    const titan = {
      overheated: false,
      vent: 0,
      step: 0,
      pattern: 'rail' as const,
      aimX: 100,
      aimY: 100,
    };
    expect(bossHudPresentation(round({ bossPhase: 1, titan }), boss('titan'))?.hint).toBe(
      'БРОНЯ · УХОДИТЕ С ЛИНИИ РЕЛЬСОТРОНА',
    );
    expect(
      bossHudPresentation(round({ bossPhase: 2, titan: { ...titan, pattern: 'seismic' } }), boss('titan'))
        ?.hint,
    ).toBe('БРОНЯ · ПРЫГАЙТЕ ЧЕРЕЗ СЕЙСМИЧЕСКУЮ ВОЛНУ');
    expect(
      bossHudPresentation(
        round({ bossPhase: 2, titan: { ...titan, overheated: true, vent: 1.84 } }),
        boss('titan'),
      ),
    ).toMatchObject({
      hint: 'ПЕРЕГРЕВ 1.8с · ОКНО УЯЗВИМОСТИ',
      critical: true,
    });
    expect(bossHudPresentation(round({ bossPhase: 1 }), boss('titan'))?.hint).toBe(
      'БРОНЯ · УКЛОНЯЙТЕСЬ ОТ РЕЛЬСЫ И СЕЙСМИКИ',
    );
  });

  it('returns null for regular robots and clamps malformed phase values', () => {
    expect(bossHudPresentation(round(), boss('heavy'))).toBeNull();
    expect(bossHudPresentation(round(), boss(undefined))).toBeNull();
    expect(bossHudPresentation(round({ bossPhase: 9 }), boss('titan'))?.phase).toBe(3);
    expect(bossHudPresentation(round({ bossPhase: Number.NaN }), boss('warden'))?.phase).toBe(1);
    expect(bossHudPresentation(round({ bossPhase: 1 }), boss('warden', Number.NaN, Number.NaN))?.hpText).toBe(
      '0 HP',
    );
  });
});
