import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { CAMPAIGN_MISSIONS, campaignOrder, localizedCampaignMissions } from './campaign.data';
import {
  campaignComplete,
  campaignProgressLabel,
  getCampaignMission,
  nextCampaignMission,
  requireCampaignMission,
} from './campaign';
import { CampaignDirector } from './director';
import { createMatch } from '../battle/match/match';
import type { CampaignMission, CampaignMissionId } from './campaign.types';
import { getLocale, resetLocale, setLocale } from '../../i18n';

const CYRILLIC = /[\u0400-\u04FF]/;

/** SHA-256 of the authored Russian text projection before i18n extraction. */
const RU_TEXT_HASHES: Readonly<Record<CampaignMissionId, string>> = {
  'first-watch': 'bf00d307162235467a98b2276e446db164e4eb4bc6939483d1e266e4f1c568b1',
  breach: 'a3bb5e16cfab74d7c73796b6bc984c693182374dd66c7ac38acce14a85845741',
  colossus: 'bdca2a634b3dc971d3a6c7758feb4e5c1a9bfe2ced5ce9b636e3aea3fda75322',
  'quiet-hour': 'd04d28ed21081878493effc9c423c60726157374e098190df001951c5f27a63e',
};

function textOf(mission: CampaignMission) {
  return {
    title: mission.title,
    premise: mission.premise,
    goal: mission.goal,
    opening: mission.opening.map((slide) => ({
      kicker: slide.kicker,
      title: slide.title,
      text: slide.text,
    })),
    lessons: mission.lessons.map((lesson) => ({
      id: lesson.id,
      title: lesson.title,
      keys: lesson.keys,
      body: lesson.body,
    })),
    radio: mission.radio.map((line) => ({ id: line.id, speaker: line.speaker, text: line.text })),
    debrief: mission.debrief,
  };
}

function structureOf(mission: CampaignMission) {
  return {
    id: mission.id,
    index: mission.index,
    mode: mission.mode,
    levelId: mission.levelId,
    rules: mission.rules,
    difficulty: mission.difficulty,
    opening: mission.opening.map((slide) => ({
      backdrop: slide.backdrop,
      hero: slide.hero,
    })),
    lessons: mission.lessons.map((lesson) => ({ id: lesson.id, done: lesson.done })),
    radio: mission.radio.map((line) => ({ id: line.id, when: line.when })),
  };
}

afterEach(() => {
  resetLocale();
});

describe('campaign localization', () => {
  it('keeps canonical CAMPAIGN_MISSIONS Russian text and structure identical to the pre-i18n snapshot', () => {
    expect(CAMPAIGN_MISSIONS).toHaveLength(4);
    expect(campaignOrder).toEqual(['first-watch', 'breach', 'colossus', 'quiet-hour']);
    for (const mission of CAMPAIGN_MISSIONS) {
      const hash = createHash('sha256')
        .update(JSON.stringify(textOf(mission)))
        .digest('hex');
      expect(hash, mission.id).toBe(RU_TEXT_HASHES[mission.id]);
    }
    expect(CAMPAIGN_MISSIONS[0]?.title).toBe('Первая смена');
    expect(CAMPAIGN_MISSIONS[0]?.goal).toContain('300 очков');
    expect(CAMPAIGN_MISSIONS[1]?.title).toBe('Трещина');
    expect(CAMPAIGN_MISSIONS[2]?.lessons.map((lesson) => lesson.title)).toEqual(['ОБОРОНА', 'КОЛОСС']);
    expect(CAMPAIGN_MISSIONS[3]?.radio.map((line) => line.id)).toEqual([
      'welcome',
      'first-core',
      'half',
      'almost',
    ]);
    expect(CAMPAIGN_MISSIONS[3]?.radio[0]?.speaker).toBe('Риф');
    // The canonical export stays Russian even when another locale is active.
    setLocale('en');
    expect(CAMPAIGN_MISSIONS[0]?.title).toBe('Первая смена');
    expect(campaignProgressLabel({ version: 1, completed: [], seen: [] })).toBe('SHIFT 01 / 04');
  });

  it('exposes complete English missions with identical mechanics, ids, conditions and scene metadata', () => {
    const ru = localizedCampaignMissions('ru');
    const en = localizedCampaignMissions('en');
    expect(en).toHaveLength(4);
    expect(en.map((mission) => mission.id)).toEqual(ru.map((mission) => mission.id));
    for (let index = 0; index < ru.length; index += 1) {
      const ruMission = ru[index];
      const enMission = en[index];
      if (!ruMission || !enMission) throw new Error('missing mission');
      expect(structureOf(enMission)).toEqual(structureOf(ruMission));
      const text = textOf(enMission);
      expect(JSON.stringify(text)).not.toMatch(CYRILLIC);
      for (const value of [
        enMission.title,
        enMission.premise,
        enMission.goal,
        enMission.debrief.victoryTitle,
        enMission.debrief.victoryText,
        enMission.debrief.defeatTitle,
        enMission.debrief.defeatText,
      ]) {
        expect(value.trim().length).toBeGreaterThan(0);
      }
      for (const slide of enMission.opening) {
        expect(slide.kicker).toMatch(/[A-Z]/);
        expect(slide.title.length).toBeGreaterThan(0);
        expect(slide.text.length).toBeGreaterThan(0);
        expect(CYRILLIC.test(JSON.stringify(slide))).toBe(false);
      }
      for (const lesson of enMission.lessons) {
        expect(lesson.title.length).toBeGreaterThan(0);
        expect(lesson.keys.length).toBeGreaterThan(0);
        expect(lesson.body.length).toBeGreaterThan(0);
        expect(CYRILLIC.test(JSON.stringify(lesson))).toBe(false);
      }
      for (const line of enMission.radio) {
        expect(line.speaker).toBe('Reef');
        expect(line.text.length).toBeGreaterThan(0);
        expect(CYRILLIC.test(JSON.stringify(line))).toBe(false);
      }
    }
    const first = en[0];
    expect(first?.title).toBe('First Shift');
    expect(first?.lessons[1]?.keys).toBe('SPACE');
    expect(first?.lessons[2]?.keys).toBe('LMB');
    expect(first?.radio[0]?.text).toContain('Shift, this is Reef.');
    expect(en[2]?.debrief.victoryTitle).toBe('SHIFT CLOSED');
    expect(en[3]?.lessons[0]?.title).toBe('DATA CORES');
  });

  it('resolves localized missions by id and follows the active locale', () => {
    expect(getLocale()).toBe('ru');
    expect(getCampaignMission('breach')?.title).toBe('Трещина');
    expect(getCampaignMission('breach', 'en')?.title).toBe('The Breach');
    expect(requireCampaignMission('colossus', 'en').title).toBe('Colossus');
    expect(getCampaignMission('unknown')).toBeUndefined();

    setLocale('en-US');
    expect(getLocale()).toBe('en');
    expect(getCampaignMission('first-watch')?.title).toBe('First Shift');
    expect(requireCampaignMission('quiet-hour').goal).toContain('60 points');
    expect(nextCampaignMission({ version: 1, completed: ['first-watch', 'breach'], seen: [] })?.title).toBe(
      'Colossus',
    );

    setLocale('ru');
    expect(getCampaignMission('first-watch')?.title).toBe('Первая смена');
    expect(CAMPAIGN_MISSIONS[0]).toBe(localizedCampaignMissions('ru')[0]);
    expect(enAndRuDiffer()).toBe(true);
  });

  it('localizes campaign progress labels, completion and next-mission accessors', () => {
    const empty = { version: 1 as const, completed: [] as CampaignMissionId[], seen: [] as string[] };
    expect(campaignProgressLabel(empty, 'ru')).toBe('СМЕНА 01 / 04');
    expect(campaignProgressLabel(empty, 'en')).toBe('SHIFT 01 / 04');
    const done = {
      version: 1 as const,
      completed: ['first-watch', 'breach', 'colossus', 'quiet-hour'] as CampaignMissionId[],
      seen: [] as string[],
    };
    expect(campaignProgressLabel(done, 'ru')).toBe('ВСЕ СМЕНЫ ПРОЙДЕНЫ');
    expect(campaignProgressLabel(done, 'en')).toBe('ALL SHIFTS COMPLETE');
    expect(campaignComplete(done)).toBe(true);
    expect(nextCampaignMission(done, 'en')).toBeNull();
    expect(campaignComplete(empty)).toBe(false);

    setLocale('en');
    const active = {
      version: 1 as const,
      completed: ['first-watch'] as CampaignMissionId[],
      seen: [] as string[],
    };
    expect(nextCampaignMission(active)?.index).toBe(2);
    expect(nextCampaignMission(active)?.title).toBe('The Breach');
    expect(campaignProgressLabel(active)).toBe('SHIFT 02 / 04');
  });

  it('delivers English mission title, goal, lessons and radio in CampaignDirector feedback', () => {
    const mission = requireCampaignMission('first-watch', 'en');
    const state = createMatch(0, () => {}, undefined, undefined, mission.mode, 'ridge', [], null, {
      random: () => 0.5,
      now: () => 1000,
    }).state;
    const director = new CampaignDirector(mission, state);
    const initial = director.update(state);
    expect(initial.missionTitle).toBe('First Shift');
    expect(initial.goal).toContain('300 points');
    expect(initial.lesson?.title).toBe('MOVEMENT');
    expect(initial.lesson?.body).toBe('Move right toward the weather station.');
    expect(JSON.stringify(initial)).not.toMatch(CYRILLIC);

    state.t -= 1.2;
    const withRadio = director.update(state);
    expect(withRadio.radio?.speaker).toBe('Reef');
    expect(withRadio.radio?.text).toContain('The marker at node A is your first target.');
    expect(director.log.map((line) => line.text)).toEqual([withRadio.radio?.text]);
    expect(JSON.stringify(withRadio)).not.toMatch(CYRILLIC);
  });
});

function enAndRuDiffer(): boolean {
  const en = localizedCampaignMissions('en')[0];
  const ru = localizedCampaignMissions('ru')[0];
  return en?.title !== ru?.title;
}
