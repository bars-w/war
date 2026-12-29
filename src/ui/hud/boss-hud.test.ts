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

  it('renders the whole boss panel in English when locale is en', () => {
    expect(bossHudPresentation(round({ bossPhase: 2 }), boss('boss'), 'en')).toMatchObject({
      name: 'Colossus',
      title: 'COLOSSUS   ·   PHASE 2 / 3',
      hpText: '1000 HP',
      hint: 'AIM FOR THE HULL · WATCH THE RED CIRCLE',
    });
    expect(bossHudPresentation(round({ bossPhase: 3 }), boss('boss'), 'en')?.hint).toBe(
      'CORE EXPOSED · LEAVE THE RED CIRCLES',
    );
    expect(
      bossHudPresentation(round({ bossPhase: 1, wardenAegis: 0.67 }), boss('warden'), 'en'),
    ).toMatchObject({
      name: 'Warden',
      title: 'WARDEN   ·   PHASE 1 / 3',
      hint: 'AEGIS 67% · FLANK IT',
      critical: false,
    });
    expect(bossHudPresentation(round({ bossPhase: 1, wardenAegis: 0 }), boss('warden'), 'en')?.hint).toBe(
      'AEGIS BROKEN · FINISH THE HULL',
    );
    expect(bossHudPresentation(round({ bossPhase: 2, wardenAegis: 0 }), boss('warden'), 'en')?.hint).toBe(
      'WATCH THE PLASMA FAN · AIM FOR THE HULL',
    );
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
    expect(bossHudPresentation(round({ bossPhase: 2, hydra }), boss('hydra'), 'en')).toMatchObject({
      name: 'Hydra',
      title: 'HYDRA   ·   PHASE 2 / 3',
      hint: 'HEAD BETA · CARAPACE 188 / 250',
      critical: false,
    });
    expect(
      bossHudPresentation(
        round({ bossPhase: 2, hydra: { ...hydra, exposed: true, carapace: 0 } }),
        boss('hydra'),
        'en',
      ),
    ).toMatchObject({
      hint: 'CORE EXPOSED · ATTACK THE HULL',
      critical: true,
    });
    expect(bossHudPresentation(round({ bossPhase: 1 }), boss('hydra'), 'en')?.hint).toBe(
      'THREE HEADS · HIT THE ACTIVE HEAD',
    );
    const titan = { overheated: false, vent: 0, step: 0, pattern: 'rail' as const, aimX: 100, aimY: 100 };
    expect(bossHudPresentation(round({ bossPhase: 1, titan }), boss('titan'), 'en')).toMatchObject({
      name: 'Titan',
      title: 'TITAN   ·   PHASE 1 / 3',
      hint: 'ARMORED · CLEAR THE RAILGUN LINE',
    });
    expect(
      bossHudPresentation(
        round({ bossPhase: 2, titan: { ...titan, pattern: 'seismic' } }),
        boss('titan'),
        'en',
      )?.hint,
    ).toBe('ARMORED · JUMP OVER THE SEISMIC WAVE');
    expect(
      bossHudPresentation(
        round({ bossPhase: 2, titan: { ...titan, overheated: true, vent: 1.84 } }),
        boss('titan'),
        'en',
      ),
    ).toMatchObject({
      hint: 'OVERHEATED 1.8s · VULNERABLE WINDOW',
      critical: true,
    });
    expect(bossHudPresentation(round({ bossPhase: 1 }), boss('titan'), 'en')?.hint).toBe(
      'ARMORED · DODGE THE RAIL AND SEISMIC WAVES',
    );
  });
});
