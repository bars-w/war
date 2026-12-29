import { bossDisplayName, isBossRobot } from '../../features/battle/modes/rounds';
import { getLocale, t, type Locale } from '../../i18n';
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

function bossName(kind: BossKind, locale: Locale): string {
  switch (kind) {
    case 'warden':
      return t('boss.name.warden', undefined, locale);
    case 'hydra':
      return t('boss.name.hydra', undefined, locale);
    case 'titan':
      return t('boss.name.titan', undefined, locale);
    default:
      return t('boss.name.boss', undefined, locale);
  }
}

function hydraHead(head: number, locale: Locale): string {
  switch (Math.max(0, Math.min(2, Math.trunc(head)))) {
    case 1:
      return t('boss.hydra.head.beta', undefined, locale);
    case 2:
      return t('boss.hydra.head.gamma', undefined, locale);
    default:
      return t('boss.hydra.head.alpha', undefined, locale);
  }
}

function clampPhase(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(3, Math.trunc(value)));
}

function bossKindOf(robot: Fighter['robot']): BossKind {
  return robot === 'warden' || robot === 'hydra' || robot === 'titan' ? robot : 'boss';
}

function hintFor(kind: BossKind, phase: number, round: RoundState, locale: Locale): string {
  if (kind === 'warden') {
    const aegis = round.wardenAegis ?? 0;
    if (phase === 1 && aegis > 0) {
      return t('boss.warden.aegis', { percent: Math.round(aegis * 100) }, locale);
    }
    if (phase === 1) return t('boss.warden.broken', undefined, locale);
    return t('boss.warden.sweep', undefined, locale);
  }
  if (kind === 'hydra') {
    const hydra = round.hydra;
    if (!hydra) return t('boss.hydra.fallback', undefined, locale);
    if (hydra.exposed) return t('boss.hydra.exposed', undefined, locale);
    return t(
      'boss.hydra.head',
      {
        head: hydraHead(hydra.head, locale),
        carapace: Math.max(0, Math.ceil(hydra.carapace)),
        max: Math.max(1, Math.ceil(hydra.carapaceMax)),
      },
      locale,
    );
  }
  if (kind === 'titan') {
    const titan = round.titan;
    if (!titan) return t('boss.titan.fallback', undefined, locale);
    if (titan.overheated) {
      return t('boss.titan.overheated', { seconds: Math.max(0, titan.vent).toFixed(1) }, locale);
    }
    return t(titan.pattern === 'seismic' ? 'boss.titan.seismic' : 'boss.titan.rail', undefined, locale);
  }
  return t(phase === 3 ? 'boss.boss.core' : 'boss.boss.armor', undefined, locale);
}

/**
 * Pure presentation for the wave-five siege boss HUD. Returns null for regular
 * robots so the caller can keep the old behavior without drawing a boss panel.
 * Text follows the active UI locale unless an explicit locale is supplied.
 */
export function bossHudPresentation(
  round: RoundState,
  boss: Pick<Fighter, 'robot' | 'hp' | 'shield'>,
  locale: Locale = getLocale(),
): BossHudPresentation | null {
  if (!isBossRobot(boss.robot)) return null;
  const kind = bossKindOf(boss.robot);
  const name = bossName(kind, locale) || bossDisplayName(kind);
  const phase = clampPhase(round.bossPhase);
  const hp =
    Math.max(0, Math.ceil(Number.isFinite(boss.hp) ? boss.hp : 0)) +
    Math.max(0, Math.ceil(Number.isFinite(boss.shield) ? boss.shield : 0));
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
    title: t('boss.title', { name: name.toUpperCase(), phase, max: 3 }, locale),
    hpText: t('boss.hp', { hp }, locale),
    hint: hintFor(kind, phase, round, locale),
    critical,
  };
}
