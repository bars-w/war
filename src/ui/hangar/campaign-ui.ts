import { button, fmt } from '../components/dom';
import { url } from '../../resources/images';
import { rules } from '../../features/battle/modes/domination';
import { localizedCampaignMissions } from '../../features/campaign/campaign.data';
import {
  CAMPAIGN_ENTRY_SCENE,
  campaignComplete,
  campaignIntroScene,
  campaignProgressLabel,
  campaignSceneSeen,
  nextCampaignMission,
  requireCampaignMission,
} from '../../features/campaign/campaign';
import type {
  CampaignBackdrop,
  CampaignMission,
  CampaignSlide,
} from '../../features/campaign/campaign.types';
import type { MatchReport } from '../../features/career/career.types';
import type { PlayHandler, TrainingActions } from '../components/ui.types';
import { t, type MessageKey } from '../../i18n';

export interface CampaignActions extends TrainingActions {
  readonly portrait: readonly string[];
  readonly play: PlayHandler;
}

export interface CampaignView {
  drawLauncher(): void;
  /** Show the one-time staging screen for a fresh profile, unless a blocking dialog is open. */
  maybeShowEntry(): void;
  open(): void;
  debrief(missionId: string, report: MatchReport | null, victory: boolean): void;
}

const backdrops: Readonly<Record<CampaignBackdrop, string>> = {
  summit: 'textures/summit',
  station: 'textures/station',
  rooms: 'textures/rooms',
  hangar: 'textures/hangar',
  ridge: 'maps/map-ridge',
};

const MODE_KEYS: Partial<Record<CampaignMission['mode'], MessageKey>> = {
  domination: 'campaign.mode.domination',
  artifact: 'campaign.mode.artifact',
  survival: 'campaign.mode.survival',
  crystal: 'campaign.mode.crystal',
};

function missionCount(): string {
  return String(localizedCampaignMissions().length).padStart(2, '0');
}

function shiftIndex(mission: Pick<CampaignMission, 'index'>): string {
  return String(mission.index).padStart(2, '0');
}

function actLabel(act: CampaignMission['act']): string {
  return t('campaign.act.label', { roman: act === 1 ? 'I' : act === 2 ? 'II' : 'III' });
}

function modeLabel(mode: CampaignMission['mode']): string {
  const key = MODE_KEYS[mode];
  return key ? t(key) : rules[mode].name;
}

function difficultyLabel(difficulty: CampaignMission['difficulty']): string {
  if (difficulty === 0) return t('common.difficulty.normal');
  if (difficulty === 1) return t('common.difficulty.hard');
  return t('common.difficulty.nightmare');
}

const modeDuration = (mission: CampaignMission): string =>
  t('campaign.duration.minutes', {
    minutes: Math.round((mission.rules.seconds ?? rules[mission.mode].seconds) / 60),
  });

function missionPath(completed: readonly string[]): string {
  const missions = localizedCampaignMissions();
  return (
    '<div class="campaign-path" aria-label="' +
    t('campaign.path.aria') +
    '">' +
    missions
      .map((mission, i) => {
        const done = completed.includes(mission.id);
        return (
          '<span class="campaign-step' +
          (done ? ' done' : '') +
          '" data-act="' +
          mission.act +
          '"><i>' +
          (done ? '✓' : '0' + mission.index) +
          '</i><b>' +
          mission.title +
          '</b></span>' +
          (i < missions.length - 1 ? '<em>›</em>' : '')
        );
      })
      .join('') +
    '</div>'
  );
}

function slideHtml(slide: CampaignSlide, portrait: readonly string[], index: number, total: number): string {
  const hero = slide.hero === undefined ? undefined : portrait[slide.hero];
  return (
    '<div class="campaign-scene" style="--scene-bg:url(\'' +
    url(backdrops[slide.backdrop]) +
    '\')">' +
    '<div class="scene-shade" aria-hidden="true"></div>' +
    (hero ? '<img class="scene-hero" src="' + hero + '" alt="">' : '') +
    '<div class="scene-copy"><small>' +
    slide.kicker +
    '</small><h3>' +
    slide.title +
    '</h3><p>' +
    slide.text +
    '</p></div>' +
    '<div class="scene-count">' +
    String(index + 1).padStart(2, '0') +
    ' / ' +
    String(total).padStart(2, '0') +
    '</div></div>'
  );
}

/**
 * Campaign entry, opening scenes, briefings and authored debriefs.
 * Uses the existing modal controller (pop/close) and never mutates profile data directly.
 */
export function campaignViews(actions: CampaignActions): CampaignView {
  const { career, pop, close, panel } = actions;
  let entryDismissed = false;
  const ENTRY_SESSION_KEY = 'sector07.entry.dismissed';

  function entryDismissedThisSession(): boolean {
    try {
      return sessionStorage.getItem(ENTRY_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  }

  function rememberEntryDismissal(): void {
    try {
      sessionStorage.setItem(ENTRY_SESSION_KEY, '1');
    } catch {
      // The in-memory flag still hides the entry for the current page lifetime.
    }
    entryDismissed = true;
  }

  function entryNeeded(): boolean {
    const view = career.view;
    return (
      view.stats.matches === 0 &&
      view.history.length === 0 &&
      view.campaign.completed.length === 0 &&
      !view.campaign.seen.includes(CAMPAIGN_ENTRY_SCENE)
    );
  }

  function leaveEntry(startCampaign: boolean): void {
    const staging = $('staging');
    const base = $('base');
    if (startCampaign) {
      rememberEntryDismissal();
      career.markCampaignScene(CAMPAIGN_ENTRY_SCENE);
    } else {
      // Looking around the hangar is not progress: remember it for this tab
      // session without touching the stored profile or rotating its backup.
      rememberEntryDismissal();
    }
    if (staging) staging.hidden = true;
    if (base) {
      base.hidden = false;
      base.inert = false;
      base.removeAttribute('aria-hidden');
    }
  }

  function maybeShowEntry(): void {
    if (entryDismissed || entryDismissedThisSession() || !entryNeeded()) return;
    const staging = $('staging');
    const base = $('base');
    const overlay = $('overlay');
    if (!staging || !base || (overlay && !overlay.hidden)) return;
    rememberEntryDismissal();
    staging.hidden = false;
    base.hidden = true;
    base.inert = true;
    base.setAttribute('aria-hidden', 'true');
    // The hangar preview temporarily marks <main> inert while it loads. Defer
    // initial focus until that overlay releases the main region so Enter and
    // screen-reader users land on the dialog's primary action.
    let attempts = 0;
    const focusWhenReady = (): void => {
      if (staging.hidden) return;
      const main = document.querySelector<HTMLElement>('main');
      if (main?.inert && attempts++ < 1800) {
        requestAnimationFrame(focusWhenReady);
        return;
      }
      if (!staging.contains(document.activeElement)) {
        requiredButton('stagingBegin').focus({ preventScroll: true });
      }
    };
    requestAnimationFrame(focusWhenReady);
  }

  function beginFromEntry(): void {
    leaveEntry(true);
    open();
  }

  function skipEntry(): void {
    leaveEntry(false);
    drawLauncher();
    requiredButton('campaignStart').focus({ preventScroll: true });
  }

  function drawLauncher(): void {
    const view = career.view;
    const next = nextCampaignMission(view.campaign);
    const total = missionCount();
    const host = document.getElementById('campaignStart');
    if (!(host instanceof HTMLButtonElement)) return;
    host.classList.toggle('complete', campaignComplete(view.campaign));
    if (next) {
      host.innerHTML =
        '<small>' +
        campaignProgressLabel(view.campaign) +
        '</small><b>' +
        (view.campaign.completed.length ? t('campaign.launcher.continue') : t('campaign.launcher.start')) +
        '</b><span>' +
        next.title +
        '</span><i aria-hidden="true">→</i>';
      host.setAttribute(
        'aria-label',
        t('campaign.launcher.aria', {
          act: actLabel(next.act),
          index: next.index,
          title: next.title,
        }),
      );
    } else {
      host.innerHTML =
        '<small>' +
        t('campaign.launcher.completeKicker', { done: total, total }) +
        '</small><b>' +
        t('campaign.launcher.completeTitle') +
        '</b><span>' +
        t('campaign.launcher.archive') +
        '</span><i aria-hidden="true">→</i>';
      host.setAttribute('aria-label', t('campaign.launcher.completeAria'));
    }
  }

  function open(): void {
    const view = career.view;
    const next = nextCampaignMission(view.campaign);
    if (!next) {
      archive();
      return;
    }
    if (!campaignSceneSeen(view.campaign, campaignIntroScene(next))) scene(next);
    else briefing(next);
  }

  function scene(mission: CampaignMission): void {
    let index = Math.max(0, Math.min(mission.opening.length - 1, 0));
    const finish = (): void => {
      career.markCampaignScene(campaignIntroScene(mission));
      briefing(mission);
    };
    const draw = (): void => {
      const slide = mission.opening[index];
      if (!slide) {
        finish();
        return;
      }
      pop(
        'campaignScene',
        t('campaign.modal.shiftTitle', {
          act: actLabel(mission.act),
          index: shiftIndex(mission),
          total: missionCount(),
          title: mission.title,
        }),
        slideHtml(slide, actions.portrait, index, mission.opening.length),
      );
      panel.append(
        button(
          'campaignSkip',
          t('campaign.scene.skip'),
          () => {
            career.markCampaignScene(campaignIntroScene(mission));
            briefing(mission);
          },
          'campaign-quiet',
        ),
        button(
          'campaignNext',
          index === mission.opening.length - 1 ? t('campaign.scene.toBriefing') : t('campaign.scene.next'),
          () => {
            index += 1;
            if (index >= mission.opening.length) finish();
            else draw();
          },
          'primary',
        ),
      );
      requiredButton('campaignSkip').hidden = mission.opening.length < 2;
      requiredButton('campaignNext').focus({ preventScroll: true });
    };
    draw();
  }

  function briefing(mission: CampaignMission): void {
    const done = career.view.campaign.completed.includes(mission.id);
    const secondaries = mission.opening.length > 1 ? mission.opening[1] : undefined;
    pop(
      'campaignBriefing',
      t('campaign.modal.shift', {
        act: actLabel(mission.act),
        index: shiftIndex(mission),
        total: missionCount(),
      }),
      '<div class="campaign-brief">' +
        '<div class="campaign-kicker">' +
        t('campaign.briefing.kicker', { act: actLabel(mission.act) }) +
        '</div>' +
        '<h3>' +
        mission.title +
        '</h3>' +
        '<p class="campaign-lead">' +
        mission.premise +
        '</p>' +
        '<div class="campaign-brief-grid">' +
        '<section class="campaign-objective"><small>' +
        t('campaign.briefing.objective') +
        '</small><b>' +
        mission.goal +
        '</b><div class="campaign-meta"><span>' +
        modeLabel(mission.mode) +
        '</span><span>' +
        modeDuration(mission) +
        '</span><span>' +
        difficultyLabel(mission.difficulty) +
        '</span></div></section>' +
        '<section class="campaign-intel"><small>' +
        t('campaign.briefing.intel') +
        '</small>' +
        (secondaries ? '<p>«' + secondaries.text.replace(/[«»]/g, '') + '»</p>' : '') +
        '<p class="campaign-tip">' +
        t('campaign.briefing.tip') +
        '</p></section>' +
        '</div>' +
        missionPath(career.view.campaign.completed) +
        '</div>',
    );
    panel.append(
      button(
        'campaignLaunch',
        done ? t('campaign.briefing.replay') : t('campaign.briefing.start'),
        () => actions.play('campaign', mission.id),
        'primary',
      ),
      button('campaignBack', t('common.toHangar'), () => close(), 'campaign-quiet'),
    );
    requiredButton('campaignLaunch').focus({ preventScroll: true });
  }

  function debrief(missionId: string, report: MatchReport | null, victory: boolean): void {
    const mission = requireCampaignMission(missionId);
    const next = nextCampaignMission(career.view.campaign);
    const lines =
      report === null
        ? ''
        : '<div class="campaign-result-grid">' +
          '<div><small>' +
          t('reports.score') +
          '</small><b>' +
          report.score.join(' : ') +
          '</b></div><div><small>' +
          t('reports.eliminations') +
          '</small><b>' +
          report.kills +
          '</b></div><div><small>' +
          t('reports.damage') +
          '</small><b>' +
          fmt(report.damage) +
          '</b></div><div><small>' +
          t('reports.reward') +
          '</small><b>' +
          t('campaign.debrief.reward', { xp: report.xp, credits: report.credits }) +
          '</b></div></div>';
    pop(
      victory ? 'campaignVictory' : 'campaignDefeat',
      t('campaign.modal.shiftTitle', {
        act: actLabel(mission.act),
        index: shiftIndex(mission),
        total: missionCount(),
        title: mission.title,
      }),
      '<div class="campaign-debrief ' +
        (victory ? 'won' : 'lost') +
        '"><div class="campaign-kicker">' +
        (victory ? t('campaign.debrief.reportAccepted') : t('campaign.debrief.signalLost')) +
        '</div><h3>' +
        (victory ? mission.debrief.victoryTitle : mission.debrief.defeatTitle) +
        '</h3><p class="campaign-story">' +
        (victory ? mission.debrief.victoryText : mission.debrief.defeatText) +
        '</p>' +
        (victory ? lines + missionPath(career.view.campaign.completed) : '') +
        '</div>',
    );
    if (victory && next) {
      panel.append(
        button(
          'campaignNext',
          t('campaign.debrief.nextShift'),
          () => {
            const view = career.view;
            if (!campaignSceneSeen(view.campaign, campaignIntroScene(next))) scene(next);
            else briefing(next);
          },
          'primary',
        ),
        button('campaignClose', t('common.toHangar'), () => close(), 'campaign-quiet'),
      );
    } else if (victory) {
      panel.append(
        button('campaignArchive', t('campaign.archive.title'), () => archive(), 'primary'),
        button('campaignClose', t('common.toHangar'), () => close(), 'campaign-quiet'),
      );
    } else {
      panel.append(
        button(
          'campaignRetry',
          t('campaign.briefing.replay'),
          () => actions.play('campaign', mission.id),
          'primary',
        ),
        button('campaignBack', t('common.toHangar'), () => close(), 'campaign-quiet'),
      );
    }
    const lead = $('campaignNext') ?? $('campaignRetry') ?? $('campaignArchive');
    if (lead) lead.focus({ preventScroll: true });
  }

  function archive(): void {
    const missions = localizedCampaignMissions();
    pop(
      'campaignArchive',
      t('campaign.archive.title'),
      '<div class="campaign-brief"><div class="campaign-kicker">' +
        t('campaign.archive.kicker') +
        '</div><h3>' +
        t('campaign.archive.heading') +
        '</h3>' +
        '<p class="campaign-lead">' +
        t('campaign.archive.lead') +
        '</p>' +
        missionPath(career.view.campaign.completed) +
        '<div class="campaign-archive">' +
        missions
          .map((m) => {
            const done = career.view.campaign.completed.includes(m.id);
            return (
              '<article class="' +
              (done ? 'done' : '') +
              '" data-act="' +
              m.act +
              '"><div><small>' +
              t('campaign.archive.cardKicker', {
                act: actLabel(m.act),
                index: shiftIndex(m),
                mode: modeLabel(m.mode),
              }) +
              '</small><h4>' +
              m.title +
              '</h4><p>' +
              m.premise +
              '</p></div>' +
              '<span>' +
              (done ? t('campaign.archive.done') : t('campaign.archive.locked')) +
              '</span><button data-campaign-replay="' +
              m.id +
              '" ' +
              (done ? '' : 'disabled') +
              '>' +
              t('campaign.archive.replay') +
              '</button></article>'
            );
          })
          .join('') +
        '</div></div>',
    );
    panel.querySelectorAll<HTMLButtonElement>('[data-campaign-replay]').forEach((btn) => {
      btn.onclick = () => {
        const mission = requireCampaignMission(btn.dataset.campaignReplay);
        if (mission.opening.length && !campaignSceneSeen(career.view.campaign, campaignIntroScene(mission)))
          scene(mission);
        else briefing(mission);
      };
    });
    panel.append(button('campaignClose', t('common.toHangar'), () => close(), 'primary'));
  }

  function $(id: string): HTMLElement | null {
    return document.getElementById(id);
  }

  function requiredButton(id: string): HTMLButtonElement {
    const el = document.getElementById(id);
    if (!(el instanceof HTMLButtonElement)) throw new Error('Missing campaign button #' + id);
    return el;
  }

  const campaignStart = document.getElementById('campaignStart');
  if (campaignStart instanceof HTMLButtonElement) campaignStart.onclick = open;
  const stagingBegin = document.getElementById('stagingBegin');
  if (stagingBegin instanceof HTMLButtonElement) stagingBegin.onclick = beginFromEntry;
  const stagingSkip = document.getElementById('stagingSkip');
  if (stagingSkip instanceof HTMLButtonElement) stagingSkip.onclick = skipEntry;

  return { drawLauncher, maybeShowEntry, open, debrief };
}
