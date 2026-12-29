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
  'iron-tide': 'e9132b83d1db9abb4f1c0d41f7d4b6894c9c6d32fed63feeab3a3bf8009931fc',
  'broken-signal': 'add32dbc3abf4b2e99c5659f7ed8d772b130c0c7b4340616ad61eec68c0d0067',
  'white-heat': '1941d05602c72bb9d529bb152831133d823f1dae45b4897a24b6f050121cb21e',
  'reactor-loop': '184d3dd157ff0e254de86b00276746932440979b879cbe2a36d6dd5a8fef1478',
  'casting-cores': 'bad7707b68ad4fb22924bfa0af76a0bc1e2df963178c2841d0042922a52491e9',
  'core-echo': 'dcb5e48fa0c62966ecc3350f65c9cba33d2db7e6f6e490b5d09adf3313f3182f',
  'foundry-warden': '699238b945aa076d2c03af42e5cafa9def101e93240f85134935ff8c0c76a30d',
  'three-loops': 'b7edcd0eccadaf424e24eb9540067a977eb8aa1d2be396e306e1be8b99250223',
  'heart-mold': 'e88ff7fafe6264333d2bb6ebc1d3f491e2e4b59f3034a2886c906c6fbd0b1b7c',
  'cold-shutdown': '868e89b808705afcb5445f065dd09726f1b9c77c748847a3aa32138c84f9cfe0',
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
    act: mission.act,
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
    expect(CAMPAIGN_MISSIONS).toHaveLength(14);
    expect(campaignOrder).toEqual([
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
    expect(CAMPAIGN_MISSIONS.map((mission) => mission.act)).toEqual([
      1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3,
    ]);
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
    expect(CAMPAIGN_MISSIONS[4]?.title).toBe('Железный прилив');
    expect(CAMPAIGN_MISSIONS[4]?.act).toBe(2);
    expect(CAMPAIGN_MISSIONS[4]?.goal).toContain('45 очков');
    expect(CAMPAIGN_MISSIONS[5]?.title).toBe('Сбитый сигнал');
    expect(CAMPAIGN_MISSIONS[5]?.act).toBe(2);
    expect(CAMPAIGN_MISSIONS[5]?.goal).toContain('пять волн');
    expect(CAMPAIGN_MISSIONS[6]?.title).toBe('Белое каление');
    expect(CAMPAIGN_MISSIONS[6]?.act).toBe(2);
    expect(CAMPAIGN_MISSIONS[6]?.levelId).toBe('foundry');
    expect(CAMPAIGN_MISSIONS[6]?.goal).toContain('240 очков');
    expect(CAMPAIGN_MISSIONS[7]?.title).toBe('Реакторный контур');
    expect(CAMPAIGN_MISSIONS[7]?.act).toBe(3);
    expect(CAMPAIGN_MISSIONS[7]?.levelId).toBe('reactor');
    expect(CAMPAIGN_MISSIONS[7]?.goal).toContain('пять волн');
    expect(CAMPAIGN_MISSIONS[8]?.title).toBe('Литейные ядра');
    expect(CAMPAIGN_MISSIONS[8]?.act).toBe(3);
    expect(CAMPAIGN_MISSIONS[8]?.levelId).toBe('foundry');
    expect(CAMPAIGN_MISSIONS[8]?.goal).toContain('45 очков');
    expect(CAMPAIGN_MISSIONS[9]?.title).toBe('Эхо ядра');
    expect(CAMPAIGN_MISSIONS[9]?.act).toBe(3);
    expect(CAMPAIGN_MISSIONS[9]?.levelId).toBe('reactor');
    expect(CAMPAIGN_MISSIONS[9]?.goal).toContain('32 очка');
    expect(CAMPAIGN_MISSIONS[10]?.title).toBe('Страж горна');
    expect(CAMPAIGN_MISSIONS[10]?.act).toBe(3);
    expect(CAMPAIGN_MISSIONS[10]?.levelId).toBe('foundry');
    expect(CAMPAIGN_MISSIONS[10]?.goal).toContain('Стража');
    expect(CAMPAIGN_MISSIONS[11]?.title).toBe('Три контура');
    expect(CAMPAIGN_MISSIONS[11]?.act).toBe(3);
    expect(CAMPAIGN_MISSIONS[11]?.levelId).toBe('reactor');
    expect(CAMPAIGN_MISSIONS[11]?.goal).toContain('220 очков');
    expect(CAMPAIGN_MISSIONS[12]?.title).toBe('Сердце в форме');
    expect(CAMPAIGN_MISSIONS[12]?.act).toBe(3);
    expect(CAMPAIGN_MISSIONS[12]?.levelId).toBe('foundry');
    expect(CAMPAIGN_MISSIONS[12]?.goal).toContain('30 очков');
    expect(CAMPAIGN_MISSIONS[13]?.title).toBe('Холодный останов');
    expect(CAMPAIGN_MISSIONS[13]?.act).toBe(3);
    expect(CAMPAIGN_MISSIONS[13]?.levelId).toBe('reactor');
    expect(CAMPAIGN_MISSIONS[13]?.goal).toContain('70 очков');
    // The canonical export stays Russian even when another locale is active.
    setLocale('en');
    expect(CAMPAIGN_MISSIONS[0]?.title).toBe('Первая смена');
    expect(campaignProgressLabel({ version: 1, completed: [], seen: [] })).toBe('ACT I · Shift 01 / 14');
  });

  it('exposes complete English missions with identical mechanics, ids, conditions and scene metadata', () => {
    const ru = localizedCampaignMissions('ru');
    const en = localizedCampaignMissions('en');
    expect(en).toHaveLength(14);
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
        expect(['Reef', 'Voss']).toContain(line.speaker);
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
    expect(en[4]?.title).toBe('Iron Tide');
    expect(en[4]?.debrief.victoryTitle).toBe('THE TIDE RECEDES');
    expect(en[4]?.radio[0]?.text).toContain('The lower tier is flooded');
    expect(en[5]?.title).toBe('Broken Signal');
    expect(en[5]?.lessons[4]?.title).toBe('THE COLOSSUS CORE');
    expect(en[5]?.radio[1]?.speaker).toBe('Voss');
    expect(en[5]?.debrief.defeatTitle).toBe('SIGNAL LOST');
    expect(en[6]?.title).toBe('White Heat');
    expect(en[6]?.act).toBe(2);
    expect(en[6]?.lessons.map((lesson) => lesson.id)).toEqual(['floor', 'zone', 'hold', 'heat']);
    expect(en[7]?.title).toBe('Reactor Loop');
    expect(en[7]?.act).toBe(3);
    expect(en[7]?.lessons[4]?.title).toBe('THE COLOSSUS HEART');
    expect(en[7]?.debrief.victoryTitle).toBe('LOOP SHUT DOWN');
    expect(en[8]?.title).toBe('Casting Cores');
    expect(en[8]?.lessons.map((lesson) => lesson.id)).toEqual(['floor', 'crate', 'deliver', 'heat']);
    expect(en[8]?.debrief.victoryTitle).toBe('CORES RECOVERED');
    expect(en[9]?.title).toBe('Core Echo');
    expect(en[9]?.lessons.map((lesson) => lesson.id)).toEqual(['crown', 'echo', 'pulse', 'hold']);
    expect(en[9]?.debrief.victoryTitle).toBe('SILENCE ON AIR');
    expect(en[10]?.title).toBe('Furnace Warden');
    expect(en[10]?.lessons.map((lesson) => lesson.id)).toEqual([
      'line',
      'suppress',
      'overdrive',
      'third-wave',
      'warden',
    ]);
    expect(en[10]?.debrief.victoryTitle).toBe('WARDEN FELLED');
    expect(en[11]?.title).toBe('Three Loops');
    expect(en[11]?.lessons.map((lesson) => lesson.id)).toEqual(['crown', 'zone', 'hold', 'pulse']);
    expect(en[11]?.debrief.victoryTitle).toBe('CIRCUIT BROKEN');
    expect(en[12]?.title).toBe('Heart in the Mold');
    expect(en[12]?.lessons.map((lesson) => lesson.id)).toEqual(['floor', 'mark', 'pulse', 'hold']);
    expect(en[12]?.debrief.victoryTitle).toBe('CODE ASSEMBLED');
    expect(en[13]?.title).toBe('Cold Shutdown');
    expect(en[13]?.lessons.map((lesson) => lesson.id)).toEqual([
      'base',
      'crate',
      'deliver',
      'overheat',
      'last-shift',
    ]);
    expect(en[13]?.debrief.victoryTitle).toBe('THE WATCH IS OVER');
  });

  it('resolves localized missions by id and follows the active locale', () => {
    expect(getLocale()).toBe('ru');
    expect(getCampaignMission('breach')?.title).toBe('Трещина');
    expect(getCampaignMission('breach', 'en')?.title).toBe('The Breach');
    expect(requireCampaignMission('colossus', 'en').title).toBe('Colossus');
    expect(requireCampaignMission('iron-tide', 'en').title).toBe('Iron Tide');
    expect(requireCampaignMission('broken-signal', 'ru').title).toBe('Сбитый сигнал');
    expect(requireCampaignMission('white-heat', 'en').title).toBe('White Heat');
    expect(requireCampaignMission('reactor-loop', 'ru').title).toBe('Реакторный контур');
    expect(requireCampaignMission('casting-cores', 'en').title).toBe('Casting Cores');
    expect(requireCampaignMission('core-echo', 'ru').title).toBe('Эхо ядра');
    expect(requireCampaignMission('foundry-warden', 'en').title).toBe('Furnace Warden');
    expect(requireCampaignMission('three-loops', 'ru').title).toBe('Три контура');
    expect(requireCampaignMission('heart-mold', 'en').title).toBe('Heart in the Mold');
    expect(requireCampaignMission('cold-shutdown', 'ru').title).toBe('Холодный останов');
    expect(getCampaignMission('unknown')).toBeUndefined();

    setLocale('en-US');
    expect(getLocale()).toBe('en');
    expect(getCampaignMission('first-watch')?.title).toBe('First Shift');
    expect(requireCampaignMission('quiet-hour').goal).toContain('60 points');
    expect(requireCampaignMission('iron-tide').goal).toContain('45 points');
    expect(requireCampaignMission('broken-signal').goal).toContain('five waves');
    expect(requireCampaignMission('white-heat').goal).toContain('240 points');
    expect(requireCampaignMission('reactor-loop').goal).toContain('one revive');
    expect(requireCampaignMission('casting-cores').goal).toContain('45 points');
    expect(requireCampaignMission('core-echo').goal).toContain('32 points');
    expect(requireCampaignMission('foundry-warden').goal).toContain('Warden');
    expect(requireCampaignMission('three-loops').goal).toContain('220 points');
    expect(requireCampaignMission('heart-mold').goal).toContain('30 points');
    expect(requireCampaignMission('cold-shutdown').goal).toContain('70 points');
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
    expect(campaignProgressLabel(empty, 'ru')).toBe('Акт I · Смена 01 / 14');
    expect(campaignProgressLabel(empty, 'en')).toBe('ACT I · Shift 01 / 14');
    const done = {
      version: 1 as const,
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
      ] as CampaignMissionId[],
      seen: [] as string[],
    };
    expect(campaignProgressLabel(done, 'ru')).toBe('ВСЕ СМЕНЫ ПРОЙДЕНЫ');
    expect(campaignProgressLabel(done, 'en')).toBe('ALL SHIFTS COMPLETE');
    expect(campaignComplete(done)).toBe(true);
    expect(nextCampaignMission(done, 'en')).toBeNull();
    expect(campaignComplete(empty)).toBe(false);

    const actOneDone = {
      version: 1 as const,
      completed: ['first-watch', 'breach', 'colossus', 'quiet-hour'] as CampaignMissionId[],
      seen: [] as string[],
    };
    expect(campaignComplete(actOneDone)).toBe(false);
    expect(nextCampaignMission(actOneDone, 'ru')?.id).toBe('iron-tide');
    expect(nextCampaignMission(actOneDone, 'en')?.title).toBe('Iron Tide');
    expect(campaignProgressLabel(actOneDone, 'ru')).toBe('Акт II · Смена 05 / 14');
    expect(campaignProgressLabel(actOneDone, 'en')).toBe('ACT II · Shift 05 / 14');
    const midActTwo = {
      ...actOneDone,
      completed: [...actOneDone.completed, 'iron-tide' as CampaignMissionId],
    };
    expect(nextCampaignMission(midActTwo, 'en')?.title).toBe('Broken Signal');
    expect(campaignProgressLabel(midActTwo, 'en')).toBe('ACT II · Shift 06 / 14');
    const actTwoDone = {
      ...actOneDone,
      completed: [...midActTwo.completed, 'broken-signal' as CampaignMissionId],
    };
    expect(nextCampaignMission(actTwoDone, 'ru')?.id).toBe('white-heat');
    expect(nextCampaignMission(actTwoDone, 'en')?.title).toBe('White Heat');
    expect(campaignProgressLabel(actTwoDone, 'ru')).toBe('Акт II · Смена 07 / 14');
    expect(campaignProgressLabel(actTwoDone, 'en')).toBe('ACT II · Shift 07 / 14');
    const actTwoFinaleDone = {
      ...actTwoDone,
      completed: [...actTwoDone.completed, 'white-heat' as CampaignMissionId],
    };
    expect(nextCampaignMission(actTwoFinaleDone, 'ru')?.id).toBe('reactor-loop');
    expect(nextCampaignMission(actTwoFinaleDone, 'en')?.title).toBe('Reactor Loop');
    expect(campaignProgressLabel(actTwoFinaleDone, 'ru')).toBe('Акт III · Смена 08 / 14');
    expect(campaignProgressLabel(actTwoFinaleDone, 'en')).toBe('ACT III · Shift 08 / 14');
    const reactorDone = {
      ...actTwoFinaleDone,
      completed: [...actTwoFinaleDone.completed, 'reactor-loop' as CampaignMissionId],
    };
    expect(nextCampaignMission(reactorDone, 'ru')?.id).toBe('casting-cores');
    expect(nextCampaignMission(reactorDone, 'en')?.title).toBe('Casting Cores');
    expect(campaignProgressLabel(reactorDone, 'ru')).toBe('Акт III · Смена 09 / 14');
    expect(campaignProgressLabel(reactorDone, 'en')).toBe('ACT III · Shift 09 / 14');
    const castingDone = {
      ...reactorDone,
      completed: [...reactorDone.completed, 'casting-cores' as CampaignMissionId],
    };
    expect(nextCampaignMission(castingDone, 'ru')?.id).toBe('core-echo');
    expect(nextCampaignMission(castingDone, 'en')?.title).toBe('Core Echo');
    expect(campaignProgressLabel(castingDone, 'ru')).toBe('Акт III · Смена 10 / 14');
    expect(campaignProgressLabel(castingDone, 'en')).toBe('ACT III · Shift 10 / 14');
    const echoDone = {
      ...castingDone,
      completed: [...castingDone.completed, 'core-echo' as CampaignMissionId],
    };
    expect(nextCampaignMission(echoDone, 'ru')?.id).toBe('foundry-warden');
    expect(nextCampaignMission(echoDone, 'en')?.title).toBe('Furnace Warden');
    expect(campaignProgressLabel(echoDone, 'ru')).toBe('Акт III · Смена 11 / 14');
    expect(campaignProgressLabel(echoDone, 'en')).toBe('ACT III · Shift 11 / 14');
    const wardenDone = {
      ...echoDone,
      completed: [...echoDone.completed, 'foundry-warden' as CampaignMissionId],
    };
    expect(nextCampaignMission(wardenDone, 'ru')?.id).toBe('three-loops');
    expect(nextCampaignMission(wardenDone, 'en')?.title).toBe('Three Loops');
    expect(campaignProgressLabel(wardenDone, 'ru')).toBe('Акт III · Смена 12 / 14');
    expect(campaignProgressLabel(wardenDone, 'en')).toBe('ACT III · Shift 12 / 14');
    const loopsDone = {
      ...wardenDone,
      completed: [...wardenDone.completed, 'three-loops' as CampaignMissionId],
    };
    expect(nextCampaignMission(loopsDone, 'ru')?.id).toBe('heart-mold');
    expect(nextCampaignMission(loopsDone, 'en')?.title).toBe('Heart in the Mold');
    expect(campaignProgressLabel(loopsDone, 'ru')).toBe('Акт III · Смена 13 / 14');
    expect(campaignProgressLabel(loopsDone, 'en')).toBe('ACT III · Shift 13 / 14');
    const moldDone = {
      ...loopsDone,
      completed: [...loopsDone.completed, 'heart-mold' as CampaignMissionId],
    };
    expect(nextCampaignMission(moldDone, 'ru')?.id).toBe('cold-shutdown');
    expect(nextCampaignMission(moldDone, 'en')?.title).toBe('Cold Shutdown');
    expect(campaignProgressLabel(moldDone, 'ru')).toBe('Акт III · Смена 14 / 14');
    expect(campaignProgressLabel(moldDone, 'en')).toBe('ACT III · Shift 14 / 14');

    setLocale('en');
    const active = {
      version: 1 as const,
      completed: ['first-watch'] as CampaignMissionId[],
      seen: [] as string[],
    };
    expect(nextCampaignMission(active)?.index).toBe(2);
    expect(nextCampaignMission(active)?.title).toBe('The Breach');
    expect(campaignProgressLabel(active)).toBe('ACT I · Shift 02 / 14');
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
