import { bossDisplayName, isBossRobot } from '../../features/battle/modes/rounds';
import type { BossKind, Fighter, RoundState } from '../../features/battle/match/model';

/** Canvas-ready text for the siege boss panel; all fields are plain strings. */
export interface BossHudPresentation {
  readonly kind: BossKind;
  readonly name: string;
  readonly phase: number;
  readonly title: string;
  readonly hpText: string;
  readonly hint: string;
  /** True when the last phase is exposed / overheated and the accent should be gold. */
  readonly critical: boolean;
}

const HYDRA_HEADS = ['АЛЬФА', 'БЕТА', 'ГАММА'] as const;

function clampPhase(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(3, Math.trunc(value)));
}

function bossKindOf(robot: Fighter['robot']): BossKind {
  return robot === 'warden' || robot === 'hydra' || robot === 'titan' ? robot : 'boss';
}

function hintFor(kind: BossKind, phase: number, round: RoundState): string {
  if (kind === 'warden') {
    const aegis = round.wardenAegis ?? 0;
    if (phase === 1 && aegis > 0) {
      return `АЭГИДА ${Math.round(aegis * 100)}% · ОБОЙДИТЕ С ФЛАНГА`;
    }
    if (phase === 1) return 'АЭГИДА РАЗБИТА · ДОБИВАЙТЕ КОРПУС';
    return 'СЛЕДИТЕ ЗА ВЕЕРОМ ПЛАЗМЫ · ЦЕЛЬТЕСЬ В КОРПУС';
  }
  if (kind === 'hydra') {
    const hydra = round.hydra;
    if (!hydra) return 'ТРИ ГОЛОВЫ · БЕЙТЕ ПО АКТИВНОЙ ГОЛОВЕ';
    if (hydra.exposed) return 'ЯДРО ОТКРЫТО · АТАКУЙТЕ КОРПУС';
    const head = HYDRA_HEADS[Math.max(0, Math.min(2, Math.trunc(hydra.head)))] ?? 'АЛЬФА';
    const carapace = Math.max(0, Math.ceil(hydra.carapace));
    const cap = Math.max(1, Math.ceil(hydra.carapaceMax));
    return `ГОЛОВА ${head} · ПАНЦИРЬ ${carapace} / ${cap}`;
  }
  if (kind === 'titan') {
    const titan = round.titan;
    if (!titan) return 'БРОНЯ · УКЛОНЯЙТЕСЬ ОТ РЕЛЬСЫ И СЕЙСМИКИ';
    if (titan.overheated) {
      return `ПЕРЕГРЕВ ${Math.max(0, titan.vent).toFixed(1)}с · ОКНО УЯЗВИМОСТИ`;
    }
    return titan.pattern === 'seismic'
      ? 'БРОНЯ · ПРЫГАЙТЕ ЧЕРЕЗ СЕЙСМИЧЕСКУЮ ВОЛНУ'
      : 'БРОНЯ · УХОДИТЕ С ЛИНИИ РЕЛЬСОТРОНА';
  }
  return phase === 3
    ? 'ЯДРО ОТКРЫТО · УХОДИТЕ ИЗ КРАСНЫХ КРУГОВ'
    : 'ЦЕЛЬТЕСЬ В КОРПУС · СЛЕДИТЕ ЗА КРАСНЫМ КРУГОМ';
}

/**
 * Pure presentation for the wave-five siege boss HUD. Returns null for regular
 * robots so the caller can keep the old behavior without drawing a boss panel.
 */
export function bossHudPresentation(
  round: RoundState,
  boss: Pick<Fighter, 'robot' | 'hp' | 'shield'>,
): BossHudPresentation | null {
  if (!isBossRobot(boss.robot)) return null;
  const kind = bossKindOf(boss.robot);
  const name = bossDisplayName(kind);
  const phase = clampPhase(round.bossPhase);
  const hp = Math.max(
    0,
    Math.ceil(Number.isFinite(boss.hp) ? boss.hp : 0) +
      Math.ceil(Number.isFinite(boss.shield) ? boss.shield : 0),
  );
  const critical =
    kind === 'titan'
      ? round.titan?.overheated === true
      : kind === 'hydra'
        ? round.hydra?.exposed === true
        : kind === 'warden'
          ? phase === 3 || (phase === 1 && (round.wardenAegis ?? 0) === 0)
          : phase === 3;
  return {
    kind,
    name,
    phase,
    title: `${name.toUpperCase()}   ·   ФАЗА ${phase} / 3`,
    hpText: `${hp} HP`,
    hint: hintFor(kind, phase, round),
    critical,
  };
}
