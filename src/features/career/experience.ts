import { TEAM, TEAM3, SIEGE, DUEL, DOMINATION, ELIM } from '../battle/modes/domination';
import type { GameMode } from '../battle/match/model';
import type { ExperienceInput, ObjectiveXPInput } from './career.types';

const tiers = [1, 1.2385, 1.5171, 1.6409, 1.7833, 1.9256, 2.0894, 2.2531] as const;

export const tierOf = (level: number): number => Math.min(8, Math.ceil(level / 2));

export function objectiveXP(r: ObjectiveXPInput): number {
  return (
    10 * (r.small ?? 0) +
    30 * (r.large ?? 0) +
    20 * (r.returns ?? 0) +
    (r.escort ?? 0) +
    (r.carryArtifact ?? 0) +
    Math.floor((r.guardArtifact ?? 0) / 10) +
    10 * (r.waves ?? 0) +
    50 * (r.bosses ?? 0)
  );
}

export function experience(mode: GameMode, r: ExperienceInput, tier = 1): number {
  if (mode === DUEL) return 0;
  const [kill, head, assist, damage, heal] =
    mode === SIEGE
      ? [14, 1.4, 4.9, 0.007813953, 0.01172093]
      : [TEAM, TEAM3, ELIM].includes(mode)
        ? [70, 7, 24.5, 0.039069767, 0.058604651]
        : [52.5, 5.25, 18.375, 0.029302326, 0.043953488];
  return Math.max(
    0,
    Math.round(
      (kill * r.kills +
        head * r.headKills +
        assist * r.assists +
        damage * r.damage +
        heal * r.support +
        (mode === DOMINATION ? 10 * r.captures + 4 * r.guards : 0) +
        objectiveXP(r) +
        ((r.combo ?? 0) * kill) / 70 -
        0.111627907 * r.friendly -
        70 * r.betrayals) *
        (tiers[tier - 1] ?? 1),
    ),
  );
}
