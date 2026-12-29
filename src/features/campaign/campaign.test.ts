import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_ENTRY_SCENE,
  campaignComplete,
  campaignIntroScene,
  campaignProgressLabel,
  completeCampaignMission,
  emptyCampaignProgress,
  getCampaignMission,
  markCampaignScene,
  nextCampaignMission,
  sanitizeCampaign,
} from './campaign';
import { CAMPAIGN_MISSIONS } from './campaign.data';
import { freshProfile, restore } from '../career/career';
import { CareerStore } from '../career/career.store';
import type { CareerStorage } from '../career/career.store';

class Memory implements CareerStorage {
  private readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

describe('campaign progression', () => {
  it('defines fourteen ordered authored missions across three acts with explicit rules and presentation', () => {
    expect(CAMPAIGN_MISSIONS.map((m) => m.id)).toEqual([
      'first-watch',
      'breach',
      'colossus',
      'quiet-hour',
      'iron-tide',
      'broken-signal',
      'white-heat',
      'reactor-loop',
      'casting-cores',
      'core-echo',
      'foundry-warden',
      'three-loops',
      'heart-mold',
      'cold-shutdown',
    ]);
    expect(CAMPAIGN_MISSIONS.map((m) => m.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(CAMPAIGN_MISSIONS.map((m) => m.act)).toEqual([1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3]);
    expect(CAMPAIGN_MISSIONS.map((m) => m.mode)).toEqual([
      'domination',
      'artifact',
      'survival',
      'crystal',
      'artifact',
      'survival',
      'domination',
      'survival',
      'crystal',
      'artifact',
      'survival',
      'domination',
      'artifact',
      'crystal',
    ]);
    for (const mission of CAMPAIGN_MISSIONS) {
      const expectedLevel =
        mission.id === 'white-heat' ||
        mission.id === 'casting-cores' ||
        mission.id === 'foundry-warden' ||
        mission.id === 'heart-mold'
          ? 'foundry'
          : mission.id === 'reactor-loop' ||
              mission.id === 'core-echo' ||
              mission.id === 'three-loops' ||
              mission.id === 'cold-shutdown'
            ? 'reactor'
            : 'ridge';
      expect(mission.levelId).toBe(expectedLevel);
      expect(mission.opening.length).toBeGreaterThanOrEqual(2);
      expect(mission.lessons.length).toBeGreaterThanOrEqual(1);
      expect(mission.radio.length).toBeGreaterThanOrEqual(3);
      expect(mission.debrief.victoryTitle.length).toBeGreaterThan(3);
      expect(mission.rules.seconds).toBeGreaterThan(0);
    }
    expect(CAMPAIGN_MISSIONS[0]?.rules.limit).toBe(300);
    expect(CAMPAIGN_MISSIONS[1]?.rules.limit).toBe(40);
    expect(CAMPAIGN_MISSIONS[3]?.rules.limit).toBe(60);
    expect(CAMPAIGN_MISSIONS[4]?.rules).toEqual({
      seconds: 360,
      limit: 45,
      surge: { interval: 12, warning: 2, damage: 34, push: 300 },
    });
    expect(CAMPAIGN_MISSIONS[4]?.difficulty).toBe(1);
    expect(CAMPAIGN_MISSIONS[5]?.rules).toEqual({ seconds: 420 });
    expect(CAMPAIGN_MISSIONS[5]?.difficulty).toBe(1);
    expect(CAMPAIGN_MISSIONS[4]?.lessons.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[5]?.lessons.length).toBe(5);
    expect(CAMPAIGN_MISSIONS[4]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[5]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[6]?.levelId).toBe('foundry');
    expect(CAMPAIGN_MISSIONS[6]?.rules).toEqual({
      seconds: 300,
      limit: 240,
      surge: { interval: 20, warning: 2.4, damage: 22, push: 200 },
    });
    expect(CAMPAIGN_MISSIONS[6]?.difficulty).toBe(1);
    expect(CAMPAIGN_MISSIONS[6]?.lessons.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[6]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[7]?.levelId).toBe('reactor');
    expect(CAMPAIGN_MISSIONS[7]?.rules).toEqual({
      seconds: 540,
      surge: { interval: 18, warning: 2.2, damage: 24, push: 240 },
    });
    expect(CAMPAIGN_MISSIONS[7]?.difficulty).toBe(2);
    expect(CAMPAIGN_MISSIONS[7]?.lessons.length).toBe(5);
    expect(CAMPAIGN_MISSIONS[7]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[8]?.levelId).toBe('foundry');
    expect(CAMPAIGN_MISSIONS[8]?.rules).toEqual({
      seconds: 360,
      limit: 45,
      surge: { interval: 15, warning: 2.1, damage: 26, push: 220 },
    });
    expect(CAMPAIGN_MISSIONS[8]?.difficulty).toBe(2);
    expect(CAMPAIGN_MISSIONS[8]?.lessons.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[8]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[9]?.levelId).toBe('reactor');
    expect(CAMPAIGN_MISSIONS[9]?.rules).toEqual({
      seconds: 300,
      limit: 32,
      surge: { interval: 14, warning: 2, damage: 28, push: 260 },
    });
    expect(CAMPAIGN_MISSIONS[9]?.difficulty).toBe(2);
    expect(CAMPAIGN_MISSIONS[9]?.lessons.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[9]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[10]?.levelId).toBe('foundry');
    expect(CAMPAIGN_MISSIONS[10]?.rules).toEqual({
      seconds: 510,
      surge: { interval: 16, warning: 2, damage: 25, push: 230 },
    });
    expect(CAMPAIGN_MISSIONS[10]?.difficulty).toBe(2);
    expect(CAMPAIGN_MISSIONS[10]?.lessons.length).toBe(5);
    expect(CAMPAIGN_MISSIONS[10]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[11]?.levelId).toBe('reactor');
    expect(CAMPAIGN_MISSIONS[11]?.rules).toEqual({
      seconds: 270,
      limit: 220,
      surge: { interval: 13, warning: 2, damage: 27, push: 250 },
    });
    expect(CAMPAIGN_MISSIONS[11]?.difficulty).toBe(2);
    expect(CAMPAIGN_MISSIONS[11]?.lessons.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[11]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[12]?.levelId).toBe('foundry');
    expect(CAMPAIGN_MISSIONS[12]?.rules).toEqual({
      seconds: 300,
      limit: 30,
      surge: { interval: 11, warning: 1.8, damage: 30, push: 270 },
    });
    expect(CAMPAIGN_MISSIONS[12]?.difficulty).toBe(2);
    expect(CAMPAIGN_MISSIONS[12]?.lessons.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[12]?.radio.length).toBe(4);
    expect(CAMPAIGN_MISSIONS[13]?.levelId).toBe('reactor');
    expect(CAMPAIGN_MISSIONS[13]?.rules).toEqual({
      seconds: 480,
      limit: 70,
      surge: { interval: 12, warning: 1.9, damage: 30, push: 260 },
    });
    expect(CAMPAIGN_MISSIONS[13]?.difficulty).toBe(2);
    expect(CAMPAIGN_MISSIONS[13]?.lessons.length).toBe(5);
    expect(CAMPAIGN_MISSIONS[13]?.radio.length).toBe(4);
  });

  it('completes only the next mission, exactly once and in order', () => {
    let p = emptyCampaignProgress();
    expect(nextCampaignMission(p)?.id).toBe('first-watch');
    expect(campaignProgressLabel(p)).toBe('Акт I · Смена 01 / 14');
    expect(completeCampaignMission(p, 'breach')).toBeNull();
    const next = completeCampaignMission(p, 'first-watch');
    expect(next?.completed).toEqual(['first-watch']);
    p = next ?? p;
    expect(nextCampaignMission(p)?.id).toBe('breach');
    expect(completeCampaignMission(p, 'first-watch')).toBeNull();
    p = completeCampaignMission(p, 'breach') ?? p;
    p = completeCampaignMission(p, 'colossus') ?? p;
    expect(campaignComplete(p)).toBe(false);
    expect(nextCampaignMission(p)?.id).toBe('quiet-hour');
    p = completeCampaignMission(p, 'quiet-hour') ?? p;
    expect(campaignComplete(p)).toBe(false);
    expect(nextCampaignMission(p)?.id).toBe('iron-tide');
    expect(campaignProgressLabel(p)).toBe('Акт II · Смена 05 / 14');
    p = completeCampaignMission(p, 'broken-signal') ?? p;
    expect(campaignComplete(p)).toBe(false);
    p = completeCampaignMission(p, 'iron-tide') ?? p;
    expect(nextCampaignMission(p)?.id).toBe('broken-signal');
    expect(campaignProgressLabel(p)).toBe('Акт II · Смена 06 / 14');
    p = completeCampaignMission(p, 'broken-signal') ?? p;
    expect(campaignComplete(p)).toBe(false);
    expect(nextCampaignMission(p)?.id).toBe('white-heat');
    expect(campaignProgressLabel(p)).toBe('Акт II · Смена 07 / 14');
    p = completeCampaignMission(p, 'reactor-loop') ?? p;
    expect(campaignComplete(p)).toBe(false);
    p = completeCampaignMission(p, 'white-heat') ?? p;
    expect(nextCampaignMission(p)?.id).toBe('reactor-loop');
    expect(campaignProgressLabel(p)).toBe('Акт III · Смена 08 / 14');
    p = completeCampaignMission(p, 'reactor-loop') ?? p;
    expect(campaignComplete(p)).toBe(false);
    expect(nextCampaignMission(p)?.id).toBe('casting-cores');
    expect(campaignProgressLabel(p)).toBe('Акт III · Смена 09 / 14');
    p = completeCampaignMission(p, 'core-echo') ?? p;
    expect(campaignComplete(p)).toBe(false);
    p = completeCampaignMission(p, 'casting-cores') ?? p;
    expect(nextCampaignMission(p)?.id).toBe('core-echo');
    expect(campaignProgressLabel(p)).toBe('Акт III · Смена 10 / 14');
    p = completeCampaignMission(p, 'core-echo') ?? p;
    expect(campaignComplete(p)).toBe(false);
    expect(nextCampaignMission(p)?.id).toBe('foundry-warden');
    expect(campaignProgressLabel(p)).toBe('Акт III · Смена 11 / 14');
    p = completeCampaignMission(p, 'cold-shutdown') ?? p;
    expect(campaignComplete(p)).toBe(false);
    p = completeCampaignMission(p, 'foundry-warden') ?? p;
    expect(nextCampaignMission(p)?.id).toBe('three-loops');
    expect(campaignProgressLabel(p)).toBe('Акт III · Смена 12 / 14');
    p = completeCampaignMission(p, 'three-loops') ?? p;
    expect(nextCampaignMission(p)?.id).toBe('heart-mold');
    expect(campaignProgressLabel(p)).toBe('Акт III · Смена 13 / 14');
    p = completeCampaignMission(p, 'heart-mold') ?? p;
    expect(nextCampaignMission(p)?.id).toBe('cold-shutdown');
    expect(campaignProgressLabel(p)).toBe('Акт III · Смена 14 / 14');
    p = completeCampaignMission(p, 'cold-shutdown') ?? p;
    expect(campaignComplete(p)).toBe(true);
    expect(nextCampaignMission(p)).toBeNull();
    expect(campaignProgressLabel(p)).toBe('ВСЕ СМЕНЫ ПРОЙДЕНЫ');
    expect(completeCampaignMission(p, 'quiet-hour')).toBeNull();
    expect(completeCampaignMission(p, 'broken-signal')).toBeNull();
    expect(completeCampaignMission(p, 'reactor-loop')).toBeNull();
    expect(completeCampaignMission(p, 'core-echo')).toBeNull();
    expect(completeCampaignMission(p, 'foundry-warden')).toBeNull();
    expect(completeCampaignMission(p, 'cold-shutdown')).toBeNull();
  });

  it('sanitizes untrusted progress: sequential prefix only, known seen scenes only', () => {
    expect(sanitizeCampaign(null)).toEqual(emptyCampaignProgress());
    expect(
      sanitizeCampaign({
        version: 99,
        completed: ['colossus', 'breach', 'breach'],
        seen: ['first-watch:intro', 'bogus:intro', 'breach:intro', 42],
      }),
    ).toEqual({
      version: 1,
      completed: [],
      seen: ['first-watch:intro', 'breach:intro'],
    });
    expect(sanitizeCampaign({ completed: ['first-watch', 'colossus'] }).completed).toEqual(['first-watch']);
    expect(
      sanitizeCampaign({
        completed: ['first-watch', 'breach', 'colossus', 'quiet-hour', 'iron-tide', 'broken-signal'],
        seen: [
          'iron-tide:intro',
          'broken-signal:intro',
          'white-heat:intro',
          'reactor-loop:intro',
          'casting-cores:intro',
          'core-echo:intro',
          'foundry-warden:intro',
          'three-loops:intro',
          'heart-mold:intro',
          'cold-shutdown:intro',
          'unknown:intro',
        ],
      }),
    ).toEqual({
      version: 1,
      completed: ['first-watch', 'breach', 'colossus', 'quiet-hour', 'iron-tide', 'broken-signal'],
      seen: [
        'iron-tide:intro',
        'broken-signal:intro',
        'white-heat:intro',
        'reactor-loop:intro',
        'casting-cores:intro',
        'core-echo:intro',
        'foundry-warden:intro',
        'three-loops:intro',
        'heart-mold:intro',
        'cold-shutdown:intro',
      ],
    });
    expect(
      sanitizeCampaign({
        completed: [
          'first-watch',
          'breach',
          'colossus',
          'quiet-hour',
          'iron-tide',
          'broken-signal',
          'white-heat',
          'reactor-loop',
          'casting-cores',
          'core-echo',
          'foundry-warden',
          'three-loops',
          'heart-mold',
          'cold-shutdown',
        ],
      }).completed,
    ).toHaveLength(14);
    const legacy = sanitizeCampaign({
      completed: ['first-watch', 'breach', 'colossus', 'quiet-hour'],
    });
    expect(legacy.completed).toEqual(['first-watch', 'breach', 'colossus', 'quiet-hour']);
    expect(nextCampaignMission(legacy)?.id).toBe('iron-tide');
    expect(getCampaignMission('unknown')).toBeUndefined();
  });

  it('tracks opening scenes as one-time flags', () => {
    const mission = CAMPAIGN_MISSIONS[0];
    if (!mission) throw new Error('missing mission');
    const scene = campaignIntroScene(mission);
    const p = markCampaignScene(emptyCampaignProgress(), scene);
    expect(p?.seen).toEqual(['first-watch:intro']);
    expect(p && markCampaignScene(p, scene)).toBeNull();
    expect(markCampaignScene(emptyCampaignProgress(), 'unknown:intro')).toBeNull();
    const withEntry = markCampaignScene(emptyCampaignProgress(), CAMPAIGN_ENTRY_SCENE);
    expect(withEntry?.seen).toEqual(['sector07:entry']);
    expect(withEntry && markCampaignScene(withEntry, CAMPAIGN_ENTRY_SCENE)).toBeNull();
    const actTwoMission = CAMPAIGN_MISSIONS[4];
    if (!actTwoMission) throw new Error('missing act II mission');
    const actTwoScene = campaignIntroScene(actTwoMission);
    expect(actTwoScene).toBe('iron-tide:intro');
    expect(markCampaignScene(emptyCampaignProgress(), actTwoScene)?.seen).toEqual(['iron-tide:intro']);
    const actThreeMission = CAMPAIGN_MISSIONS[7];
    if (!actThreeMission) throw new Error('missing act III mission');
    const actThreeScene = campaignIntroScene(actThreeMission);
    expect(actThreeScene).toBe('reactor-loop:intro');
    expect(markCampaignScene(emptyCampaignProgress(), actThreeScene)?.seen).toEqual(['reactor-loop:intro']);
  });
});

describe('campaign profile persistence', () => {
  it('restores campaign defaults for legacy v4 profiles without the field', () => {
    const raw = structuredClone(freshProfile());
    delete (raw as Partial<typeof raw>).campaign;
    expect(restore(raw, Date.now()).campaign).toEqual(emptyCampaignProgress());
    expect(freshProfile().campaign).toEqual(emptyCampaignProgress());
  });

  it('preserves only valid campaign progress across import', () => {
    const raw = freshProfile();
    raw.campaign = {
      version: 1,
      completed: ['first-watch'],
      seen: ['first-watch:intro', 'unknown:intro'],
    };
    const restored = restore(raw, Date.now());
    expect(restored.campaign.completed).toEqual(['first-watch']);
    expect(restored.campaign.seen).toEqual(['first-watch:intro']);

    raw.campaign = {
      version: 1,
      completed: ['first-watch', 'breach', 'colossus', 'quiet-hour'],
      seen: ['iron-tide:intro', 'broken-signal:intro'],
    };
    const continued = restore(raw, Date.now());
    expect(continued.campaign.completed).toEqual(['first-watch', 'breach', 'colossus', 'quiet-hour']);
    expect(continued.campaign.seen).toEqual(['iron-tide:intro', 'broken-signal:intro']);
    expect(nextCampaignMission(continued.campaign)?.id).toBe('iron-tide');

    const beforeReactor = restore(
      {
        ...raw,
        campaign: {
          version: 1,
          completed: [
            'first-watch',
            'breach',
            'colossus',
            'quiet-hour',
            'iron-tide',
            'broken-signal',
            'white-heat',
          ],
          seen: [],
        },
      },
      Date.now(),
    );
    expect(beforeReactor.campaign.completed).toHaveLength(7);
    expect(nextCampaignMission(beforeReactor.campaign)?.id).toBe('reactor-loop');
  });

  it('store commands persist progress, update the frozen view, and survive reload', () => {
    const storage = new Memory();
    const store = new CareerStore(storage, { now: () => 1_800_000_000_000, random: () => 0.5 });
    expect(store.view.campaign.completed).toEqual([]);
    expect(store.markCampaignScene('first-watch:intro')).toBe(true);
    expect(store.view.campaign.seen).toEqual(['first-watch:intro']);
    expect(store.completeCampaignMission('breach')).toBe(false);
    expect(store.view.campaign.completed).toEqual([]);
    expect(store.completeCampaignMission('first-watch')).toBe(true);
    expect(store.view.campaign.completed).toEqual(['first-watch']);
    expect(store.completeCampaignMission('first-watch')).toBe(false);
    expect(store.markCampaignScene('first-watch:intro')).toBe(false);

    const saved = JSON.parse(storage.getItem('sector07.career.v14') ?? '{}') as {
      campaign?: unknown;
    };
    expect(saved.campaign).toEqual({
      version: 1,
      completed: ['first-watch'],
      seen: ['first-watch:intro'],
    });

    const reloaded = new CareerStore(storage, { now: () => 1_800_000_000_000, random: () => 0.5 });
    expect(reloaded.view.campaign.completed).toEqual(['first-watch']);
    expect(reloaded.view.campaign.seen).toEqual(['first-watch:intro']);
  });
});
