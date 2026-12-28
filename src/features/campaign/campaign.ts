import { CAMPAIGN_MISSIONS, campaignOrder } from './campaign.data';
import type { CampaignMission, CampaignMissionId, CampaignProgress } from './campaign.types';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** One-time dismissal flag for the first-run staging screen. */
export const CAMPAIGN_ENTRY_SCENE = 'sector07:entry';

export function emptyCampaignProgress(): CampaignProgress {
  return { version: 1, completed: [], seen: [] };
}

export function campaignIntroScene(mission: Pick<CampaignMission, 'id'>): string {
  return mission.id + ':intro';
}

export function getCampaignMission(id: unknown): CampaignMission | undefined {
  return CAMPAIGN_MISSIONS.find((mission) => mission.id === id);
}

export function requireCampaignMission(id: unknown): CampaignMission {
  const mission = getCampaignMission(id);
  if (!mission) throw new Error('Unknown campaign mission: ' + String(id));
  return mission;
}

/** Rebuild campaign progress from untrusted data without trusting stored order. */
export function sanitizeCampaign(raw: unknown): CampaignProgress {
  const source = isRecord(raw) ? raw : {};
  const rawCompleted = Array.isArray(source.completed) ? source.completed : [];
  const done = new Set<unknown>(rawCompleted);
  const completed: CampaignMissionId[] = [];
  // Campaign is strictly sequential; a later mission can only count when all
  // previous missions were also completed.
  for (const id of campaignOrder) {
    if (!done.has(id)) break;
    completed.push(id);
  }
  const validScenes = new Set<string>([
    CAMPAIGN_ENTRY_SCENE,
    ...CAMPAIGN_MISSIONS.map((mission) => campaignIntroScene(mission)),
  ]);
  const rawSeen = Array.isArray(source.seen) ? source.seen : [];
  const seen = [
    ...new Set(rawSeen.filter((id): id is string => typeof id === 'string' && validScenes.has(id))),
  ];
  return { version: 1, completed, seen };
}

export function nextCampaignMission(progress: CampaignProgress): CampaignMission | null {
  return CAMPAIGN_MISSIONS.find((mission) => !progress.completed.includes(mission.id)) ?? null;
}

export function campaignComplete(progress: CampaignProgress): boolean {
  return nextCampaignMission(progress) === null;
}

export function campaignSceneSeen(progress: CampaignProgress, scene: string): boolean {
  return progress.seen.includes(scene);
}

/** Returns new progress when the scene was not seen yet, otherwise null. */
export function markCampaignScene(progress: CampaignProgress, scene: string): CampaignProgress | null {
  const valid =
    scene === CAMPAIGN_ENTRY_SCENE ||
    CAMPAIGN_MISSIONS.some((mission) => campaignIntroScene(mission) === scene);
  if (!valid || progress.seen.includes(scene)) return null;
  return { ...progress, seen: [...progress.seen, scene] };
}

/** Complete only the next sequential mission. Returns new progress or null. */
export function completeCampaignMission(progress: CampaignProgress, id: unknown): CampaignProgress | null {
  const next = nextCampaignMission(progress);
  if (!next || next.id !== id) return null;
  return { ...progress, completed: [...progress.completed, next.id] };
}

export function campaignProgressLabel(progress: CampaignProgress): string {
  const next = nextCampaignMission(progress);
  if (next) return 'СМЕНА ' + String(next.index).padStart(2, '0') + ' / 0' + CAMPAIGN_MISSIONS.length;
  return 'ВСЕ СМЕНЫ ПРОЙДЕНЫ';
}
