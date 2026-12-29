import { getLocale, t } from '../../i18n';
import type { Locale, MessageKey } from '../../i18n';
import type {
  CampaignBackdrop,
  CampaignCondition,
  CampaignMission,
  CampaignMissionId,
} from './campaign.types';

interface CampaignSlideSeed {
  readonly kicker: MessageKey;
  readonly title: MessageKey;
  readonly text: MessageKey;
  readonly backdrop: CampaignBackdrop;
  readonly hero?: number;
}
interface CampaignLessonSeed {
  readonly id: string;
  readonly title: MessageKey;
  readonly keys: MessageKey;
  readonly body: MessageKey;
  readonly done: CampaignCondition;
}
interface CampaignRadioSeed {
  readonly id: string;
  readonly speaker: MessageKey;
  readonly text: MessageKey;
  readonly when: CampaignCondition;
}
interface CampaignDebriefSeed {
  readonly victoryTitle: MessageKey;
  readonly victoryText: MessageKey;
  readonly defeatTitle: MessageKey;
  readonly defeatText: MessageKey;
}
interface CampaignMissionSeed {
  readonly id: CampaignMissionId;
  readonly index: number;
  readonly act: 1 | 2 | 3;
  readonly title: MessageKey;
  readonly mode: CampaignMission['mode'];
  readonly levelId: string;
  readonly rules: CampaignMission['rules'];
  readonly difficulty: 0 | 1 | 2;
  readonly premise: MessageKey;
  readonly goal: MessageKey;
  readonly opening: readonly CampaignSlideSeed[];
  readonly lessons: readonly CampaignLessonSeed[];
  readonly radio: readonly CampaignRadioSeed[];
  readonly debrief: CampaignDebriefSeed;
}

/**
 * Structural campaign definition. Every player-facing string is a typed
 * catalog key resolved at build time by `localizedCampaignMissions(locale)`.
 * Acts I (missions 1–4) keep their authored ids, rules, conditions, scenes
 * and asset paths; Act II adds two sequential ridge missions and the foundry
 * finale; Act III opens on the reactor loop.
 */
const MISSION_SEEDS: readonly CampaignMissionSeed[] = [
  {
    id: 'first-watch',
    index: 1,
    act: 1,
    title: 'campaign.mission.first-watch.title',
    mode: 'domination',
    levelId: 'ridge',
    rules: { seconds: 360, limit: 300 },
    difficulty: 0,
    premise: 'campaign.mission.first-watch.premise',
    goal: 'campaign.mission.first-watch.goal',
    opening: [
      {
        kicker: 'campaign.mission.first-watch.opening.0.kicker',
        title: 'campaign.mission.first-watch.opening.0.title',
        text: 'campaign.mission.first-watch.opening.0.text',
        backdrop: 'summit',
      },
      {
        kicker: 'campaign.mission.first-watch.opening.1.kicker',
        title: 'campaign.mission.first-watch.opening.1.title',
        text: 'campaign.mission.first-watch.opening.1.text',
        backdrop: 'station',
        hero: 0,
      },
      {
        kicker: 'campaign.mission.first-watch.opening.2.kicker',
        title: 'campaign.mission.first-watch.opening.2.title',
        text: 'campaign.mission.first-watch.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'move',
        title: 'campaign.mission.first-watch.lesson.move.title',
        keys: 'campaign.mission.first-watch.lesson.move.keys',
        body: 'campaign.mission.first-watch.lesson.move.body',
        done: { kind: 'moved', distance: 110 },
      },
      {
        id: 'jump',
        title: 'campaign.mission.first-watch.lesson.jump.title',
        keys: 'campaign.mission.first-watch.lesson.jump.keys',
        body: 'campaign.mission.first-watch.lesson.jump.body',
        done: { kind: 'airborne' },
      },
      {
        id: 'fire',
        title: 'campaign.mission.first-watch.lesson.fire.title',
        keys: 'campaign.mission.first-watch.lesson.fire.keys',
        body: 'campaign.mission.first-watch.lesson.fire.body',
        done: { kind: 'shots', count: 1 },
      },
      {
        id: 'ability',
        title: 'campaign.mission.first-watch.lesson.ability.title',
        keys: 'campaign.mission.first-watch.lesson.ability.keys',
        body: 'campaign.mission.first-watch.lesson.ability.body',
        done: { kind: 'ability' },
      },
      {
        id: 'zone',
        title: 'campaign.mission.first-watch.lesson.zone.title',
        keys: 'campaign.mission.first-watch.lesson.zone.keys',
        body: 'campaign.mission.first-watch.lesson.zone.body',
        done: { kind: 'captures', count: 1 },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.first-watch.radio.welcome.speaker',
        text: 'campaign.mission.first-watch.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'moved',
        speaker: 'campaign.mission.first-watch.radio.moved.speaker',
        text: 'campaign.mission.first-watch.radio.moved.text',
        when: { kind: 'moved', distance: 170 },
      },
      {
        id: 'first-capture',
        speaker: 'campaign.mission.first-watch.radio.first-capture.speaker',
        text: 'campaign.mission.first-watch.radio.first-capture.text',
        when: { kind: 'captures', count: 1 },
      },
      {
        id: 'third',
        speaker: 'campaign.mission.first-watch.radio.third.speaker',
        text: 'campaign.mission.first-watch.radio.third.text',
        when: { kind: 'score-ratio', ratio: 0.34 },
      },
      {
        id: 'final-push',
        speaker: 'campaign.mission.first-watch.radio.final-push.speaker',
        text: 'campaign.mission.first-watch.radio.final-push.text',
        when: { kind: 'score-ratio', ratio: 0.68 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.first-watch.debrief.victoryTitle',
      victoryText: 'campaign.mission.first-watch.debrief.victoryText',
      defeatTitle: 'campaign.mission.first-watch.debrief.defeatTitle',
      defeatText: 'campaign.mission.first-watch.debrief.defeatText',
    },
  },
  {
    id: 'breach',
    index: 2,
    act: 1,
    title: 'campaign.mission.breach.title',
    mode: 'artifact',
    levelId: 'ridge',
    rules: { seconds: 480, limit: 40, surge: { interval: 16, warning: 2.6, damage: 28, push: 240 } },
    difficulty: 0,
    premise: 'campaign.mission.breach.premise',
    goal: 'campaign.mission.breach.goal',
    opening: [
      {
        kicker: 'campaign.mission.breach.opening.0.kicker',
        title: 'campaign.mission.breach.opening.0.title',
        text: 'campaign.mission.breach.opening.0.text',
        backdrop: 'rooms',
      },
      {
        kicker: 'campaign.mission.breach.opening.1.kicker',
        title: 'campaign.mission.breach.opening.1.title',
        text: 'campaign.mission.breach.opening.1.text',
        backdrop: 'station',
        hero: 2,
      },
    ],
    lessons: [
      {
        id: 'artifact',
        title: 'campaign.mission.breach.lesson.artifact.title',
        keys: 'campaign.mission.breach.lesson.artifact.keys',
        body: 'campaign.mission.breach.lesson.artifact.body',
        done: { kind: 'score-ratio', ratio: 0.05 },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.breach.radio.welcome.speaker',
        text: 'campaign.mission.breach.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-point',
        speaker: 'campaign.mission.breach.radio.first-point.speaker',
        text: 'campaign.mission.breach.radio.first-point.text',
        when: { kind: 'score-ratio', ratio: 0.22 },
      },
      {
        id: 'surge',
        speaker: 'campaign.mission.breach.radio.surge.speaker',
        text: 'campaign.mission.breach.radio.surge.text',
        when: { kind: 'score-ratio', ratio: 0.64 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.breach.debrief.victoryTitle',
      victoryText: 'campaign.mission.breach.debrief.victoryText',
      defeatTitle: 'campaign.mission.breach.debrief.defeatTitle',
      defeatText: 'campaign.mission.breach.debrief.defeatText',
    },
  },
  {
    id: 'colossus',
    index: 3,
    act: 1,
    title: 'campaign.mission.colossus.title',
    mode: 'survival',
    levelId: 'ridge',
    rules: { seconds: 480 },
    difficulty: 0,
    premise: 'campaign.mission.colossus.premise',
    goal: 'campaign.mission.colossus.goal',
    opening: [
      {
        kicker: 'campaign.mission.colossus.opening.0.kicker',
        title: 'campaign.mission.colossus.opening.0.title',
        text: 'campaign.mission.colossus.opening.0.text',
        backdrop: 'rooms',
      },
      {
        kicker: 'campaign.mission.colossus.opening.1.kicker',
        title: 'campaign.mission.colossus.opening.1.title',
        text: 'campaign.mission.colossus.opening.1.text',
        backdrop: 'summit',
        hero: 3,
      },
    ],
    lessons: [
      {
        id: 'hold',
        title: 'campaign.mission.colossus.lesson.hold.title',
        keys: 'campaign.mission.colossus.lesson.hold.keys',
        body: 'campaign.mission.colossus.lesson.hold.body',
        done: { kind: 'wave', index: 5 },
      },
      {
        id: 'core',
        title: 'campaign.mission.colossus.lesson.core.title',
        keys: 'campaign.mission.colossus.lesson.core.keys',
        body: 'campaign.mission.colossus.lesson.core.body',
        done: { kind: 'boss-down' },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.colossus.radio.welcome.speaker',
        text: 'campaign.mission.colossus.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'third-wave',
        speaker: 'campaign.mission.colossus.radio.third-wave.speaker',
        text: 'campaign.mission.colossus.radio.third-wave.text',
        when: { kind: 'wave', index: 3 },
      },
      {
        id: 'last-wave',
        speaker: 'campaign.mission.colossus.radio.last-wave.speaker',
        text: 'campaign.mission.colossus.radio.last-wave.text',
        when: { kind: 'wave', index: 5 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.colossus.debrief.victoryTitle',
      victoryText: 'campaign.mission.colossus.debrief.victoryText',
      defeatTitle: 'campaign.mission.colossus.debrief.defeatTitle',
      defeatText: 'campaign.mission.colossus.debrief.defeatText',
    },
  },
  {
    id: 'quiet-hour',
    index: 4,
    act: 1,
    title: 'campaign.mission.quiet-hour.title',
    mode: 'crystal',
    levelId: 'ridge',
    rules: { seconds: 420, limit: 60 },
    difficulty: 0,
    premise: 'campaign.mission.quiet-hour.premise',
    goal: 'campaign.mission.quiet-hour.goal',
    opening: [
      {
        kicker: 'campaign.mission.quiet-hour.opening.0.kicker',
        title: 'campaign.mission.quiet-hour.opening.0.title',
        text: 'campaign.mission.quiet-hour.opening.0.text',
        backdrop: 'station',
      },
      {
        kicker: 'campaign.mission.quiet-hour.opening.1.kicker',
        title: 'campaign.mission.quiet-hour.opening.1.title',
        text: 'campaign.mission.quiet-hour.opening.1.text',
        backdrop: 'rooms',
        hero: 1,
      },
    ],
    lessons: [
      {
        id: 'data',
        title: 'campaign.mission.quiet-hour.lesson.data.title',
        keys: 'campaign.mission.quiet-hour.lesson.data.keys',
        body: 'campaign.mission.quiet-hour.lesson.data.body',
        done: { kind: 'score-ratio', ratio: 0.04 },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.quiet-hour.radio.welcome.speaker',
        text: 'campaign.mission.quiet-hour.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-core',
        speaker: 'campaign.mission.quiet-hour.radio.first-core.speaker',
        text: 'campaign.mission.quiet-hour.radio.first-core.text',
        when: { kind: 'score-ratio', ratio: 0.2 },
      },
      {
        id: 'half',
        speaker: 'campaign.mission.quiet-hour.radio.half.speaker',
        text: 'campaign.mission.quiet-hour.radio.half.text',
        when: { kind: 'score-ratio', ratio: 0.5 },
      },
      {
        id: 'almost',
        speaker: 'campaign.mission.quiet-hour.radio.almost.speaker',
        text: 'campaign.mission.quiet-hour.radio.almost.text',
        when: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.quiet-hour.debrief.victoryTitle',
      victoryText: 'campaign.mission.quiet-hour.debrief.victoryText',
      defeatTitle: 'campaign.mission.quiet-hour.debrief.defeatTitle',
      defeatText: 'campaign.mission.quiet-hour.debrief.defeatText',
    },
  },
  {
    id: 'iron-tide',
    index: 5,
    act: 2,
    title: 'campaign.mission.iron-tide.title',
    mode: 'artifact',
    levelId: 'ridge',
    rules: { seconds: 360, limit: 45, surge: { interval: 12, warning: 2, damage: 34, push: 300 } },
    difficulty: 1,
    premise: 'campaign.mission.iron-tide.premise',
    goal: 'campaign.mission.iron-tide.goal',
    opening: [
      {
        kicker: 'campaign.mission.iron-tide.opening.0.kicker',
        title: 'campaign.mission.iron-tide.opening.0.title',
        text: 'campaign.mission.iron-tide.opening.0.text',
        backdrop: 'rooms',
      },
      {
        kicker: 'campaign.mission.iron-tide.opening.1.kicker',
        title: 'campaign.mission.iron-tide.opening.1.title',
        text: 'campaign.mission.iron-tide.opening.1.text',
        backdrop: 'station',
        hero: 2,
      },
      {
        kicker: 'campaign.mission.iron-tide.opening.2.kicker',
        title: 'campaign.mission.iron-tide.opening.2.title',
        text: 'campaign.mission.iron-tide.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'wade',
        title: 'campaign.mission.iron-tide.lesson.wade.title',
        keys: 'campaign.mission.iron-tide.lesson.wade.keys',
        body: 'campaign.mission.iron-tide.lesson.wade.body',
        done: { kind: 'moved', distance: 140 },
      },
      {
        id: 'mark',
        title: 'campaign.mission.iron-tide.lesson.mark.title',
        keys: 'campaign.mission.iron-tide.lesson.mark.keys',
        body: 'campaign.mission.iron-tide.lesson.mark.body',
        done: { kind: 'score-ratio', ratio: 0.08 },
      },
      {
        id: 'surge',
        title: 'campaign.mission.iron-tide.lesson.surge.title',
        keys: 'campaign.mission.iron-tide.lesson.surge.keys',
        body: 'campaign.mission.iron-tide.lesson.surge.body',
        done: { kind: 'ability' },
      },
      {
        id: 'hold',
        title: 'campaign.mission.iron-tide.lesson.hold.title',
        keys: 'campaign.mission.iron-tide.lesson.hold.keys',
        body: 'campaign.mission.iron-tide.lesson.hold.body',
        done: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.iron-tide.radio.welcome.speaker',
        text: 'campaign.mission.iron-tide.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-pulse',
        speaker: 'campaign.mission.iron-tide.radio.first-pulse.speaker',
        text: 'campaign.mission.iron-tide.radio.first-pulse.text',
        when: { kind: 'score-ratio', ratio: 0.22 },
      },
      {
        id: 'pressure',
        speaker: 'campaign.mission.iron-tide.radio.pressure.speaker',
        text: 'campaign.mission.iron-tide.radio.pressure.text',
        when: { kind: 'score-ratio', ratio: 0.55 },
      },
      {
        id: 'tide',
        speaker: 'campaign.mission.iron-tide.radio.tide.speaker',
        text: 'campaign.mission.iron-tide.radio.tide.text',
        when: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.iron-tide.debrief.victoryTitle',
      victoryText: 'campaign.mission.iron-tide.debrief.victoryText',
      defeatTitle: 'campaign.mission.iron-tide.debrief.defeatTitle',
      defeatText: 'campaign.mission.iron-tide.debrief.defeatText',
    },
  },
  {
    id: 'broken-signal',
    index: 6,
    act: 2,
    title: 'campaign.mission.broken-signal.title',
    mode: 'survival',
    levelId: 'ridge',
    rules: { seconds: 420 },
    difficulty: 1,
    premise: 'campaign.mission.broken-signal.premise',
    goal: 'campaign.mission.broken-signal.goal',
    opening: [
      {
        kicker: 'campaign.mission.broken-signal.opening.0.kicker',
        title: 'campaign.mission.broken-signal.opening.0.title',
        text: 'campaign.mission.broken-signal.opening.0.text',
        backdrop: 'station',
      },
      {
        kicker: 'campaign.mission.broken-signal.opening.1.kicker',
        title: 'campaign.mission.broken-signal.opening.1.title',
        text: 'campaign.mission.broken-signal.opening.1.text',
        backdrop: 'rooms',
        hero: 3,
      },
      {
        kicker: 'campaign.mission.broken-signal.opening.2.kicker',
        title: 'campaign.mission.broken-signal.opening.2.title',
        text: 'campaign.mission.broken-signal.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'reposition',
        title: 'campaign.mission.broken-signal.lesson.reposition.title',
        keys: 'campaign.mission.broken-signal.lesson.reposition.keys',
        body: 'campaign.mission.broken-signal.lesson.reposition.body',
        done: { kind: 'moved', distance: 120 },
      },
      {
        id: 'suppress',
        title: 'campaign.mission.broken-signal.lesson.suppress.title',
        keys: 'campaign.mission.broken-signal.lesson.suppress.keys',
        body: 'campaign.mission.broken-signal.lesson.suppress.body',
        done: { kind: 'shots', count: 1 },
      },
      {
        id: 'overdrive',
        title: 'campaign.mission.broken-signal.lesson.overdrive.title',
        keys: 'campaign.mission.broken-signal.lesson.overdrive.keys',
        body: 'campaign.mission.broken-signal.lesson.overdrive.body',
        done: { kind: 'ability' },
      },
      {
        id: 'third-wave',
        title: 'campaign.mission.broken-signal.lesson.third-wave.title',
        keys: 'campaign.mission.broken-signal.lesson.third-wave.keys',
        body: 'campaign.mission.broken-signal.lesson.third-wave.body',
        done: { kind: 'wave', index: 3 },
      },
      {
        id: 'core',
        title: 'campaign.mission.broken-signal.lesson.core.title',
        keys: 'campaign.mission.broken-signal.lesson.core.keys',
        body: 'campaign.mission.broken-signal.lesson.core.body',
        done: { kind: 'boss-down' },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.broken-signal.radio.welcome.speaker',
        text: 'campaign.mission.broken-signal.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'second-wave',
        speaker: 'campaign.mission.broken-signal.radio.second-wave.speaker',
        text: 'campaign.mission.broken-signal.radio.second-wave.text',
        when: { kind: 'wave', index: 2 },
      },
      {
        id: 'third-wave',
        speaker: 'campaign.mission.broken-signal.radio.third-wave.speaker',
        text: 'campaign.mission.broken-signal.radio.third-wave.text',
        when: { kind: 'wave', index: 3 },
      },
      {
        id: 'last-wave',
        speaker: 'campaign.mission.broken-signal.radio.last-wave.speaker',
        text: 'campaign.mission.broken-signal.radio.last-wave.text',
        when: { kind: 'wave', index: 5 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.broken-signal.debrief.victoryTitle',
      victoryText: 'campaign.mission.broken-signal.debrief.victoryText',
      defeatTitle: 'campaign.mission.broken-signal.debrief.defeatTitle',
      defeatText: 'campaign.mission.broken-signal.debrief.defeatText',
    },
  },
  {
    id: 'white-heat',
    index: 7,
    act: 2,
    title: 'campaign.mission.white-heat.title',
    mode: 'domination',
    levelId: 'foundry',
    rules: { seconds: 300, limit: 240, surge: { interval: 20, warning: 2.4, damage: 22, push: 200 } },
    difficulty: 1,
    premise: 'campaign.mission.white-heat.premise',
    goal: 'campaign.mission.white-heat.goal',
    opening: [
      {
        kicker: 'campaign.mission.white-heat.opening.0.kicker',
        title: 'campaign.mission.white-heat.opening.0.title',
        text: 'campaign.mission.white-heat.opening.0.text',
        backdrop: 'rooms',
      },
      {
        kicker: 'campaign.mission.white-heat.opening.1.kicker',
        title: 'campaign.mission.white-heat.opening.1.title',
        text: 'campaign.mission.white-heat.opening.1.text',
        backdrop: 'station',
        hero: 2,
      },
      {
        kicker: 'campaign.mission.white-heat.opening.2.kicker',
        title: 'campaign.mission.white-heat.opening.2.title',
        text: 'campaign.mission.white-heat.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'floor',
        title: 'campaign.mission.white-heat.lesson.floor.title',
        keys: 'campaign.mission.white-heat.lesson.floor.keys',
        body: 'campaign.mission.white-heat.lesson.floor.body',
        done: { kind: 'moved', distance: 160 },
      },
      {
        id: 'zone',
        title: 'campaign.mission.white-heat.lesson.zone.title',
        keys: 'campaign.mission.white-heat.lesson.zone.keys',
        body: 'campaign.mission.white-heat.lesson.zone.body',
        done: { kind: 'captures', count: 1 },
      },
      {
        id: 'hold',
        title: 'campaign.mission.white-heat.lesson.hold.title',
        keys: 'campaign.mission.white-heat.lesson.hold.keys',
        body: 'campaign.mission.white-heat.lesson.hold.body',
        done: { kind: 'in-point' },
      },
      {
        id: 'heat',
        title: 'campaign.mission.white-heat.lesson.heat.title',
        keys: 'campaign.mission.white-heat.lesson.heat.keys',
        body: 'campaign.mission.white-heat.lesson.heat.body',
        done: { kind: 'ability' },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.white-heat.radio.welcome.speaker',
        text: 'campaign.mission.white-heat.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-point',
        speaker: 'campaign.mission.white-heat.radio.first-point.speaker',
        text: 'campaign.mission.white-heat.radio.first-point.text',
        when: { kind: 'captures', count: 1 },
      },
      {
        id: 'heat',
        speaker: 'campaign.mission.white-heat.radio.heat.speaker',
        text: 'campaign.mission.white-heat.radio.heat.text',
        when: { kind: 'score-ratio', ratio: 0.45 },
      },
      {
        id: 'final',
        speaker: 'campaign.mission.white-heat.radio.final.speaker',
        text: 'campaign.mission.white-heat.radio.final.text',
        when: { kind: 'score-ratio', ratio: 0.8 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.white-heat.debrief.victoryTitle',
      victoryText: 'campaign.mission.white-heat.debrief.victoryText',
      defeatTitle: 'campaign.mission.white-heat.debrief.defeatTitle',
      defeatText: 'campaign.mission.white-heat.debrief.defeatText',
    },
  },
  {
    id: 'reactor-loop',
    index: 8,
    act: 3,
    title: 'campaign.mission.reactor-loop.title',
    mode: 'survival',
    levelId: 'reactor',
    rules: { seconds: 540, surge: { interval: 18, warning: 2.2, damage: 24, push: 240 } },
    difficulty: 2,
    premise: 'campaign.mission.reactor-loop.premise',
    goal: 'campaign.mission.reactor-loop.goal',
    opening: [
      {
        kicker: 'campaign.mission.reactor-loop.opening.0.kicker',
        title: 'campaign.mission.reactor-loop.opening.0.title',
        text: 'campaign.mission.reactor-loop.opening.0.text',
        backdrop: 'station',
      },
      {
        kicker: 'campaign.mission.reactor-loop.opening.1.kicker',
        title: 'campaign.mission.reactor-loop.opening.1.title',
        text: 'campaign.mission.reactor-loop.opening.1.text',
        backdrop: 'rooms',
        hero: 3,
      },
      {
        kicker: 'campaign.mission.reactor-loop.opening.2.kicker',
        title: 'campaign.mission.reactor-loop.opening.2.title',
        text: 'campaign.mission.reactor-loop.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'crown',
        title: 'campaign.mission.reactor-loop.lesson.crown.title',
        keys: 'campaign.mission.reactor-loop.lesson.crown.keys',
        body: 'campaign.mission.reactor-loop.lesson.crown.body',
        done: { kind: 'moved', distance: 120 },
      },
      {
        id: 'suppress',
        title: 'campaign.mission.reactor-loop.lesson.suppress.title',
        keys: 'campaign.mission.reactor-loop.lesson.suppress.keys',
        body: 'campaign.mission.reactor-loop.lesson.suppress.body',
        done: { kind: 'shots', count: 1 },
      },
      {
        id: 'pulse',
        title: 'campaign.mission.reactor-loop.lesson.pulse.title',
        keys: 'campaign.mission.reactor-loop.lesson.pulse.keys',
        body: 'campaign.mission.reactor-loop.lesson.pulse.body',
        done: { kind: 'ability' },
      },
      {
        id: 'overload',
        title: 'campaign.mission.reactor-loop.lesson.overload.title',
        keys: 'campaign.mission.reactor-loop.lesson.overload.keys',
        body: 'campaign.mission.reactor-loop.lesson.overload.body',
        done: { kind: 'wave', index: 3 },
      },
      {
        id: 'heart',
        title: 'campaign.mission.reactor-loop.lesson.heart.title',
        keys: 'campaign.mission.reactor-loop.lesson.heart.keys',
        body: 'campaign.mission.reactor-loop.lesson.heart.body',
        done: { kind: 'boss-down' },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.reactor-loop.radio.welcome.speaker',
        text: 'campaign.mission.reactor-loop.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'second-wave',
        speaker: 'campaign.mission.reactor-loop.radio.second-wave.speaker',
        text: 'campaign.mission.reactor-loop.radio.second-wave.text',
        when: { kind: 'wave', index: 2 },
      },
      {
        id: 'third-wave',
        speaker: 'campaign.mission.reactor-loop.radio.third-wave.speaker',
        text: 'campaign.mission.reactor-loop.radio.third-wave.text',
        when: { kind: 'wave', index: 3 },
      },
      {
        id: 'last-wave',
        speaker: 'campaign.mission.reactor-loop.radio.last-wave.speaker',
        text: 'campaign.mission.reactor-loop.radio.last-wave.text',
        when: { kind: 'wave', index: 5 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.reactor-loop.debrief.victoryTitle',
      victoryText: 'campaign.mission.reactor-loop.debrief.victoryText',
      defeatTitle: 'campaign.mission.reactor-loop.debrief.defeatTitle',
      defeatText: 'campaign.mission.reactor-loop.debrief.defeatText',
    },
  },
  {
    id: 'casting-cores',
    index: 9,
    act: 3,
    title: 'campaign.mission.casting-cores.title',
    mode: 'crystal',
    levelId: 'foundry',
    rules: { seconds: 360, limit: 45, surge: { interval: 15, warning: 2.1, damage: 26, push: 220 } },
    difficulty: 2,
    premise: 'campaign.mission.casting-cores.premise',
    goal: 'campaign.mission.casting-cores.goal',
    opening: [
      {
        kicker: 'campaign.mission.casting-cores.opening.0.kicker',
        title: 'campaign.mission.casting-cores.opening.0.title',
        text: 'campaign.mission.casting-cores.opening.0.text',
        backdrop: 'rooms',
      },
      {
        kicker: 'campaign.mission.casting-cores.opening.1.kicker',
        title: 'campaign.mission.casting-cores.opening.1.title',
        text: 'campaign.mission.casting-cores.opening.1.text',
        backdrop: 'station',
        hero: 1,
      },
      {
        kicker: 'campaign.mission.casting-cores.opening.2.kicker',
        title: 'campaign.mission.casting-cores.opening.2.title',
        text: 'campaign.mission.casting-cores.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'floor',
        title: 'campaign.mission.casting-cores.lesson.floor.title',
        keys: 'campaign.mission.casting-cores.lesson.floor.keys',
        body: 'campaign.mission.casting-cores.lesson.floor.body',
        done: { kind: 'moved', distance: 160 },
      },
      {
        id: 'crate',
        title: 'campaign.mission.casting-cores.lesson.crate.title',
        keys: 'campaign.mission.casting-cores.lesson.crate.keys',
        body: 'campaign.mission.casting-cores.lesson.crate.body',
        done: { kind: 'shots', count: 1 },
      },
      {
        id: 'deliver',
        title: 'campaign.mission.casting-cores.lesson.deliver.title',
        keys: 'campaign.mission.casting-cores.lesson.deliver.keys',
        body: 'campaign.mission.casting-cores.lesson.deliver.body',
        done: { kind: 'score-ratio', ratio: 0.05 },
      },
      {
        id: 'heat',
        title: 'campaign.mission.casting-cores.lesson.heat.title',
        keys: 'campaign.mission.casting-cores.lesson.heat.keys',
        body: 'campaign.mission.casting-cores.lesson.heat.body',
        done: { kind: 'ability' },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.casting-cores.radio.welcome.speaker',
        text: 'campaign.mission.casting-cores.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-core',
        speaker: 'campaign.mission.casting-cores.radio.first-core.speaker',
        text: 'campaign.mission.casting-cores.radio.first-core.text',
        when: { kind: 'score-ratio', ratio: 0.18 },
      },
      {
        id: 'half',
        speaker: 'campaign.mission.casting-cores.radio.half.speaker',
        text: 'campaign.mission.casting-cores.radio.half.text',
        when: { kind: 'score-ratio', ratio: 0.5 },
      },
      {
        id: 'almost',
        speaker: 'campaign.mission.casting-cores.radio.almost.speaker',
        text: 'campaign.mission.casting-cores.radio.almost.text',
        when: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.casting-cores.debrief.victoryTitle',
      victoryText: 'campaign.mission.casting-cores.debrief.victoryText',
      defeatTitle: 'campaign.mission.casting-cores.debrief.defeatTitle',
      defeatText: 'campaign.mission.casting-cores.debrief.defeatText',
    },
  },
  {
    id: 'core-echo',
    index: 10,
    act: 3,
    title: 'campaign.mission.core-echo.title',
    mode: 'artifact',
    levelId: 'reactor',
    rules: { seconds: 300, limit: 32, surge: { interval: 14, warning: 2, damage: 28, push: 260 } },
    difficulty: 2,
    premise: 'campaign.mission.core-echo.premise',
    goal: 'campaign.mission.core-echo.goal',
    opening: [
      {
        kicker: 'campaign.mission.core-echo.opening.0.kicker',
        title: 'campaign.mission.core-echo.opening.0.title',
        text: 'campaign.mission.core-echo.opening.0.text',
        backdrop: 'station',
      },
      {
        kicker: 'campaign.mission.core-echo.opening.1.kicker',
        title: 'campaign.mission.core-echo.opening.1.title',
        text: 'campaign.mission.core-echo.opening.1.text',
        backdrop: 'rooms',
        hero: 2,
      },
      {
        kicker: 'campaign.mission.core-echo.opening.2.kicker',
        title: 'campaign.mission.core-echo.opening.2.title',
        text: 'campaign.mission.core-echo.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'crown',
        title: 'campaign.mission.core-echo.lesson.crown.title',
        keys: 'campaign.mission.core-echo.lesson.crown.keys',
        body: 'campaign.mission.core-echo.lesson.crown.body',
        done: { kind: 'moved', distance: 160 },
      },
      {
        id: 'echo',
        title: 'campaign.mission.core-echo.lesson.echo.title',
        keys: 'campaign.mission.core-echo.lesson.echo.keys',
        body: 'campaign.mission.core-echo.lesson.echo.body',
        done: { kind: 'score-ratio', ratio: 0.07 },
      },
      {
        id: 'pulse',
        title: 'campaign.mission.core-echo.lesson.pulse.title',
        keys: 'campaign.mission.core-echo.lesson.pulse.keys',
        body: 'campaign.mission.core-echo.lesson.pulse.body',
        done: { kind: 'ability' },
      },
      {
        id: 'hold',
        title: 'campaign.mission.core-echo.lesson.hold.title',
        keys: 'campaign.mission.core-echo.lesson.hold.keys',
        body: 'campaign.mission.core-echo.lesson.hold.body',
        done: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.core-echo.radio.welcome.speaker',
        text: 'campaign.mission.core-echo.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-pulse',
        speaker: 'campaign.mission.core-echo.radio.first-pulse.speaker',
        text: 'campaign.mission.core-echo.radio.first-pulse.text',
        when: { kind: 'score-ratio', ratio: 0.22 },
      },
      {
        id: 'pressure',
        speaker: 'campaign.mission.core-echo.radio.pressure.speaker',
        text: 'campaign.mission.core-echo.radio.pressure.text',
        when: { kind: 'score-ratio', ratio: 0.55 },
      },
      {
        id: 'final',
        speaker: 'campaign.mission.core-echo.radio.final.speaker',
        text: 'campaign.mission.core-echo.radio.final.text',
        when: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.core-echo.debrief.victoryTitle',
      victoryText: 'campaign.mission.core-echo.debrief.victoryText',
      defeatTitle: 'campaign.mission.core-echo.debrief.defeatTitle',
      defeatText: 'campaign.mission.core-echo.debrief.defeatText',
    },
  },
  {
    id: 'foundry-warden',
    index: 11,
    act: 3,
    title: 'campaign.mission.foundry-warden.title',
    mode: 'survival',
    levelId: 'foundry',
    rules: { seconds: 510, surge: { interval: 16, warning: 2, damage: 25, push: 230 } },
    difficulty: 2,
    premise: 'campaign.mission.foundry-warden.premise',
    goal: 'campaign.mission.foundry-warden.goal',
    opening: [
      {
        kicker: 'campaign.mission.foundry-warden.opening.0.kicker',
        title: 'campaign.mission.foundry-warden.opening.0.title',
        text: 'campaign.mission.foundry-warden.opening.0.text',
        backdrop: 'rooms',
      },
      {
        kicker: 'campaign.mission.foundry-warden.opening.1.kicker',
        title: 'campaign.mission.foundry-warden.opening.1.title',
        text: 'campaign.mission.foundry-warden.opening.1.text',
        backdrop: 'station',
        hero: 3,
      },
      {
        kicker: 'campaign.mission.foundry-warden.opening.2.kicker',
        title: 'campaign.mission.foundry-warden.opening.2.title',
        text: 'campaign.mission.foundry-warden.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'line',
        title: 'campaign.mission.foundry-warden.lesson.line.title',
        keys: 'campaign.mission.foundry-warden.lesson.line.keys',
        body: 'campaign.mission.foundry-warden.lesson.line.body',
        done: { kind: 'moved', distance: 140 },
      },
      {
        id: 'suppress',
        title: 'campaign.mission.foundry-warden.lesson.suppress.title',
        keys: 'campaign.mission.foundry-warden.lesson.suppress.keys',
        body: 'campaign.mission.foundry-warden.lesson.suppress.body',
        done: { kind: 'shots', count: 1 },
      },
      {
        id: 'overdrive',
        title: 'campaign.mission.foundry-warden.lesson.overdrive.title',
        keys: 'campaign.mission.foundry-warden.lesson.overdrive.keys',
        body: 'campaign.mission.foundry-warden.lesson.overdrive.body',
        done: { kind: 'ability' },
      },
      {
        id: 'third-wave',
        title: 'campaign.mission.foundry-warden.lesson.third-wave.title',
        keys: 'campaign.mission.foundry-warden.lesson.third-wave.keys',
        body: 'campaign.mission.foundry-warden.lesson.third-wave.body',
        done: { kind: 'wave', index: 3 },
      },
      {
        id: 'warden',
        title: 'campaign.mission.foundry-warden.lesson.warden.title',
        keys: 'campaign.mission.foundry-warden.lesson.warden.keys',
        body: 'campaign.mission.foundry-warden.lesson.warden.body',
        done: { kind: 'boss-down' },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.foundry-warden.radio.welcome.speaker',
        text: 'campaign.mission.foundry-warden.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'second-wave',
        speaker: 'campaign.mission.foundry-warden.radio.second-wave.speaker',
        text: 'campaign.mission.foundry-warden.radio.second-wave.text',
        when: { kind: 'wave', index: 2 },
      },
      {
        id: 'third-wave',
        speaker: 'campaign.mission.foundry-warden.radio.third-wave.speaker',
        text: 'campaign.mission.foundry-warden.radio.third-wave.text',
        when: { kind: 'wave', index: 3 },
      },
      {
        id: 'last-wave',
        speaker: 'campaign.mission.foundry-warden.radio.last-wave.speaker',
        text: 'campaign.mission.foundry-warden.radio.last-wave.text',
        when: { kind: 'wave', index: 5 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.foundry-warden.debrief.victoryTitle',
      victoryText: 'campaign.mission.foundry-warden.debrief.victoryText',
      defeatTitle: 'campaign.mission.foundry-warden.debrief.defeatTitle',
      defeatText: 'campaign.mission.foundry-warden.debrief.defeatText',
    },
  },
  {
    id: 'three-loops',
    index: 12,
    act: 3,
    title: 'campaign.mission.three-loops.title',
    mode: 'domination',
    levelId: 'reactor',
    rules: { seconds: 270, limit: 220, surge: { interval: 13, warning: 2, damage: 27, push: 250 } },
    difficulty: 2,
    premise: 'campaign.mission.three-loops.premise',
    goal: 'campaign.mission.three-loops.goal',
    opening: [
      {
        kicker: 'campaign.mission.three-loops.opening.0.kicker',
        title: 'campaign.mission.three-loops.opening.0.title',
        text: 'campaign.mission.three-loops.opening.0.text',
        backdrop: 'rooms',
      },
      {
        kicker: 'campaign.mission.three-loops.opening.1.kicker',
        title: 'campaign.mission.three-loops.opening.1.title',
        text: 'campaign.mission.three-loops.opening.1.text',
        backdrop: 'station',
        hero: 0,
      },
      {
        kicker: 'campaign.mission.three-loops.opening.2.kicker',
        title: 'campaign.mission.three-loops.opening.2.title',
        text: 'campaign.mission.three-loops.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'crown',
        title: 'campaign.mission.three-loops.lesson.crown.title',
        keys: 'campaign.mission.three-loops.lesson.crown.keys',
        body: 'campaign.mission.three-loops.lesson.crown.body',
        done: { kind: 'moved', distance: 160 },
      },
      {
        id: 'zone',
        title: 'campaign.mission.three-loops.lesson.zone.title',
        keys: 'campaign.mission.three-loops.lesson.zone.keys',
        body: 'campaign.mission.three-loops.lesson.zone.body',
        done: { kind: 'captures', count: 1 },
      },
      {
        id: 'hold',
        title: 'campaign.mission.three-loops.lesson.hold.title',
        keys: 'campaign.mission.three-loops.lesson.hold.keys',
        body: 'campaign.mission.three-loops.lesson.hold.body',
        done: { kind: 'in-point' },
      },
      {
        id: 'pulse',
        title: 'campaign.mission.three-loops.lesson.pulse.title',
        keys: 'campaign.mission.three-loops.lesson.pulse.keys',
        body: 'campaign.mission.three-loops.lesson.pulse.body',
        done: { kind: 'ability' },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.three-loops.radio.welcome.speaker',
        text: 'campaign.mission.three-loops.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-point',
        speaker: 'campaign.mission.three-loops.radio.first-point.speaker',
        text: 'campaign.mission.three-loops.radio.first-point.text',
        when: { kind: 'captures', count: 1 },
      },
      {
        id: 'half',
        speaker: 'campaign.mission.three-loops.radio.half.speaker',
        text: 'campaign.mission.three-loops.radio.half.text',
        when: { kind: 'score-ratio', ratio: 0.45 },
      },
      {
        id: 'final',
        speaker: 'campaign.mission.three-loops.radio.final.speaker',
        text: 'campaign.mission.three-loops.radio.final.text',
        when: { kind: 'score-ratio', ratio: 0.8 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.three-loops.debrief.victoryTitle',
      victoryText: 'campaign.mission.three-loops.debrief.victoryText',
      defeatTitle: 'campaign.mission.three-loops.debrief.defeatTitle',
      defeatText: 'campaign.mission.three-loops.debrief.defeatText',
    },
  },
  {
    id: 'heart-mold',
    index: 13,
    act: 3,
    title: 'campaign.mission.heart-mold.title',
    mode: 'artifact',
    levelId: 'foundry',
    rules: { seconds: 300, limit: 30, surge: { interval: 11, warning: 1.8, damage: 30, push: 270 } },
    difficulty: 2,
    premise: 'campaign.mission.heart-mold.premise',
    goal: 'campaign.mission.heart-mold.goal',
    opening: [
      {
        kicker: 'campaign.mission.heart-mold.opening.0.kicker',
        title: 'campaign.mission.heart-mold.opening.0.title',
        text: 'campaign.mission.heart-mold.opening.0.text',
        backdrop: 'rooms',
      },
      {
        kicker: 'campaign.mission.heart-mold.opening.1.kicker',
        title: 'campaign.mission.heart-mold.opening.1.title',
        text: 'campaign.mission.heart-mold.opening.1.text',
        backdrop: 'station',
        hero: 2,
      },
      {
        kicker: 'campaign.mission.heart-mold.opening.2.kicker',
        title: 'campaign.mission.heart-mold.opening.2.title',
        text: 'campaign.mission.heart-mold.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'floor',
        title: 'campaign.mission.heart-mold.lesson.floor.title',
        keys: 'campaign.mission.heart-mold.lesson.floor.keys',
        body: 'campaign.mission.heart-mold.lesson.floor.body',
        done: { kind: 'moved', distance: 160 },
      },
      {
        id: 'mark',
        title: 'campaign.mission.heart-mold.lesson.mark.title',
        keys: 'campaign.mission.heart-mold.lesson.mark.keys',
        body: 'campaign.mission.heart-mold.lesson.mark.body',
        done: { kind: 'score-ratio', ratio: 0.07 },
      },
      {
        id: 'pulse',
        title: 'campaign.mission.heart-mold.lesson.pulse.title',
        keys: 'campaign.mission.heart-mold.lesson.pulse.keys',
        body: 'campaign.mission.heart-mold.lesson.pulse.body',
        done: { kind: 'ability' },
      },
      {
        id: 'hold',
        title: 'campaign.mission.heart-mold.lesson.hold.title',
        keys: 'campaign.mission.heart-mold.lesson.hold.keys',
        body: 'campaign.mission.heart-mold.lesson.hold.body',
        done: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.heart-mold.radio.welcome.speaker',
        text: 'campaign.mission.heart-mold.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-pulse',
        speaker: 'campaign.mission.heart-mold.radio.first-pulse.speaker',
        text: 'campaign.mission.heart-mold.radio.first-pulse.text',
        when: { kind: 'score-ratio', ratio: 0.2 },
      },
      {
        id: 'half',
        speaker: 'campaign.mission.heart-mold.radio.half.speaker',
        text: 'campaign.mission.heart-mold.radio.half.text',
        when: { kind: 'score-ratio', ratio: 0.55 },
      },
      {
        id: 'almost',
        speaker: 'campaign.mission.heart-mold.radio.almost.speaker',
        text: 'campaign.mission.heart-mold.radio.almost.text',
        when: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.heart-mold.debrief.victoryTitle',
      victoryText: 'campaign.mission.heart-mold.debrief.victoryText',
      defeatTitle: 'campaign.mission.heart-mold.debrief.defeatTitle',
      defeatText: 'campaign.mission.heart-mold.debrief.defeatText',
    },
  },
  {
    id: 'cold-shutdown',
    index: 14,
    act: 3,
    title: 'campaign.mission.cold-shutdown.title',
    mode: 'crystal',
    levelId: 'reactor',
    rules: { seconds: 480, limit: 70, surge: { interval: 12, warning: 1.9, damage: 30, push: 260 } },
    difficulty: 2,
    premise: 'campaign.mission.cold-shutdown.premise',
    goal: 'campaign.mission.cold-shutdown.goal',
    opening: [
      {
        kicker: 'campaign.mission.cold-shutdown.opening.0.kicker',
        title: 'campaign.mission.cold-shutdown.opening.0.title',
        text: 'campaign.mission.cold-shutdown.opening.0.text',
        backdrop: 'station',
      },
      {
        kicker: 'campaign.mission.cold-shutdown.opening.1.kicker',
        title: 'campaign.mission.cold-shutdown.opening.1.title',
        text: 'campaign.mission.cold-shutdown.opening.1.text',
        backdrop: 'rooms',
        hero: 1,
      },
      {
        kicker: 'campaign.mission.cold-shutdown.opening.2.kicker',
        title: 'campaign.mission.cold-shutdown.opening.2.title',
        text: 'campaign.mission.cold-shutdown.opening.2.text',
        backdrop: 'ridge',
      },
    ],
    lessons: [
      {
        id: 'base',
        title: 'campaign.mission.cold-shutdown.lesson.base.title',
        keys: 'campaign.mission.cold-shutdown.lesson.base.keys',
        body: 'campaign.mission.cold-shutdown.lesson.base.body',
        done: { kind: 'moved', distance: 160 },
      },
      {
        id: 'crate',
        title: 'campaign.mission.cold-shutdown.lesson.crate.title',
        keys: 'campaign.mission.cold-shutdown.lesson.crate.keys',
        body: 'campaign.mission.cold-shutdown.lesson.crate.body',
        done: { kind: 'shots', count: 1 },
      },
      {
        id: 'deliver',
        title: 'campaign.mission.cold-shutdown.lesson.deliver.title',
        keys: 'campaign.mission.cold-shutdown.lesson.deliver.keys',
        body: 'campaign.mission.cold-shutdown.lesson.deliver.body',
        done: { kind: 'score-ratio', ratio: 0.05 },
      },
      {
        id: 'overheat',
        title: 'campaign.mission.cold-shutdown.lesson.overheat.title',
        keys: 'campaign.mission.cold-shutdown.lesson.overheat.keys',
        body: 'campaign.mission.cold-shutdown.lesson.overheat.body',
        done: { kind: 'ability' },
      },
      {
        id: 'last-shift',
        title: 'campaign.mission.cold-shutdown.lesson.last-shift.title',
        keys: 'campaign.mission.cold-shutdown.lesson.last-shift.keys',
        body: 'campaign.mission.cold-shutdown.lesson.last-shift.body',
        done: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    radio: [
      {
        id: 'welcome',
        speaker: 'campaign.mission.cold-shutdown.radio.welcome.speaker',
        text: 'campaign.mission.cold-shutdown.radio.welcome.text',
        when: { kind: 'elapsed', seconds: 1 },
      },
      {
        id: 'first-core',
        speaker: 'campaign.mission.cold-shutdown.radio.first-core.speaker',
        text: 'campaign.mission.cold-shutdown.radio.first-core.text',
        when: { kind: 'score-ratio', ratio: 0.18 },
      },
      {
        id: 'half',
        speaker: 'campaign.mission.cold-shutdown.radio.half.speaker',
        text: 'campaign.mission.cold-shutdown.radio.half.text',
        when: { kind: 'score-ratio', ratio: 0.5 },
      },
      {
        id: 'almost',
        speaker: 'campaign.mission.cold-shutdown.radio.almost.speaker',
        text: 'campaign.mission.cold-shutdown.radio.almost.text',
        when: { kind: 'score-ratio', ratio: 0.85 },
      },
    ],
    debrief: {
      victoryTitle: 'campaign.mission.cold-shutdown.debrief.victoryTitle',
      victoryText: 'campaign.mission.cold-shutdown.debrief.victoryText',
      defeatTitle: 'campaign.mission.cold-shutdown.debrief.defeatTitle',
      defeatText: 'campaign.mission.cold-shutdown.debrief.defeatText',
    },
  },
];

function buildMission(seed: CampaignMissionSeed, locale: Locale): CampaignMission {
  return {
    id: seed.id,
    index: seed.index,
    act: seed.act,
    title: t(seed.title, undefined, locale),
    mode: seed.mode,
    levelId: seed.levelId,
    rules: { ...seed.rules },
    difficulty: seed.difficulty,
    premise: t(seed.premise, undefined, locale),
    goal: t(seed.goal, undefined, locale),
    opening: seed.opening.map((slide) => ({
      kicker: t(slide.kicker, undefined, locale),
      title: t(slide.title, undefined, locale),
      text: t(slide.text, undefined, locale),
      backdrop: slide.backdrop,
      ...(slide.hero !== undefined ? { hero: slide.hero } : {}),
    })),
    lessons: seed.lessons.map((lesson) => ({
      id: lesson.id,
      title: t(lesson.title, undefined, locale),
      keys: t(lesson.keys, undefined, locale),
      body: t(lesson.body, undefined, locale),
      done: { ...lesson.done },
    })),
    radio: seed.radio.map((line) => ({
      id: line.id,
      speaker: t(line.speaker, undefined, locale),
      text: t(line.text, undefined, locale),
      when: { ...line.when },
    })),
    debrief: {
      victoryTitle: t(seed.debrief.victoryTitle, undefined, locale),
      victoryText: t(seed.debrief.victoryText, undefined, locale),
      defeatTitle: t(seed.debrief.defeatTitle, undefined, locale),
      defeatText: t(seed.debrief.defeatText, undefined, locale),
    },
  };
}

const missionCache: Partial<Record<Locale, readonly CampaignMission[]>> = {};

/** Localized mission list for an explicit locale or the active app locale. */
export function localizedCampaignMissions(locale: Locale = getLocale()): readonly CampaignMission[] {
  const cached = missionCache[locale];
  if (cached) return cached;
  const built = Object.freeze(MISSION_SEEDS.map((seed) => Object.freeze(buildMission(seed, locale))));
  missionCache[locale] = built;
  return built;
}

/** Canonical Russian campaign data (the historical export shape). */
export const CAMPAIGN_MISSIONS: readonly CampaignMission[] = localizedCampaignMissions('ru');

export const campaignOrder: readonly CampaignMission['id'][] = MISSION_SEEDS.map((seed) => seed.id);
