import { button, fmt } from '../components/dom';
import { url } from '../../resources/images';
import { rules } from '../../features/battle/modes/domination';
import { CAMPAIGN_MISSIONS } from '../../features/campaign/campaign.data';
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
const missionCount = String(CAMPAIGN_MISSIONS.length).padStart(2, '0');

const modeDuration = (mission: CampaignMission): string =>
  Math.round((mission.rules.seconds ?? rules[mission.mode].seconds) / 60) + ' мин';

function missionPath(completed: readonly string[]): string {
  return (
    '<div class="campaign-path" aria-label="Прогресс смены">' +
    CAMPAIGN_MISSIONS.map((mission, i) => {
      const done = completed.includes(mission.id);
      return (
        '<span class="campaign-step' +
        (done ? ' done' : '') +
        '"><i>' +
        (done ? '✓' : '0' + mission.index) +
        '</i><b>' +
        mission.title +
        '</b></span>' +
        (i < CAMPAIGN_MISSIONS.length - 1 ? '<em>›</em>' : '')
      );
    }).join('') +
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
    const host = document.getElementById('campaignStart');
    if (!(host instanceof HTMLButtonElement)) return;
    host.classList.toggle('complete', campaignComplete(view.campaign));
    if (next) {
      host.innerHTML =
        '<small>' +
        campaignProgressLabel(view.campaign) +
        '</small><b>' +
        (view.campaign.completed.length ? 'ПРОДОЛЖИТЬ СМЕНУ' : 'НАЧАТЬ СМЕНУ') +
        '</b><span>' +
        next.title +
        '</span><i aria-hidden="true">→</i>';
      host.setAttribute('aria-label', 'Смена ' + next.index + ': ' + next.title + '. Открыть брифинг');
    } else {
      host.innerHTML =
        '<small>СЮЖЕТНАЯ АРКА · ' +
        missionCount +
        ' / ' +
        missionCount +
        '</small><b>СМЕНЫ ПРОЙДЕНЫ</b><span>Архив операций</span><i aria-hidden="true">→</i>';
      host.setAttribute('aria-label', 'Все смены пройдены. Открыть архив операций');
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
        'Смена 0' + mission.index + ' / ' + missionCount + ' · ' + mission.title,
        slideHtml(slide, actions.portrait, index, mission.opening.length),
      );
      panel.append(
        button(
          'campaignSkip',
          'Пропустить',
          () => {
            career.markCampaignScene(campaignIntroScene(mission));
            briefing(mission);
          },
          'campaign-quiet',
        ),
        button(
          'campaignNext',
          index === mission.opening.length - 1 ? 'К брифингу' : 'Далее',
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
    const rule = rules[mission.mode];
    const secondaries = mission.opening.length > 1 ? mission.opening[1] : undefined;
    pop(
      'campaignBriefing',
      'Смена 0' + mission.index + ' / ' + missionCount,
      '<div class="campaign-brief">' +
        '<div class="campaign-kicker">ОПЕРАЦИЯ «ВАХТА» · НЕБЕСНЫЙ РУБЕЖ</div>' +
        '<h3>' +
        mission.title +
        '</h3>' +
        '<p class="campaign-lead">' +
        mission.premise +
        '</p>' +
        '<div class="campaign-brief-grid">' +
        '<section class="campaign-objective"><small>ЗАДАЧА</small><b>' +
        mission.goal +
        '</b><div class="campaign-meta"><span>' +
        rule.name +
        '</span><span>' +
        modeDuration(mission) +
        '</span><span>' +
        (mission.difficulty === 0 ? 'Обычная' : mission.difficulty === 1 ? 'Тяжёлая' : 'Кошмар') +
        '</span></div></section>' +
        '<section class="campaign-intel"><small>ВХОДЯЩИЕ ДАННЫЕ</small>' +
        (secondaries ? '<p>«' + secondaries.text.replace(/[«»]/g, '') + '»</p>' : '') +
        '<p class="campaign-tip">В бою подсказки появляются по одной. Полная справка — в паузе.</p></section>' +
        '</div>' +
        missionPath(career.view.campaign.completed) +
        '</div>',
    );
    panel.append(
      button(
        'campaignLaunch',
        done ? 'Повторить смену' : 'Начать смену',
        () => actions.play('campaign', mission.id),
        'primary',
      ),
      button('campaignBack', 'В ангар', () => close(), 'campaign-quiet'),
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
          '<div><small>Счёт</small><b>' +
          report.score.join(' : ') +
          '</b></div><div><small>Устранения</small><b>' +
          report.kills +
          '</b></div><div><small>Урон</small><b>' +
          fmt(report.damage) +
          '</b></div><div><small>Награда</small><b>+' +
          report.xp +
          ' XP · +' +
          report.credits +
          ' К</b></div></div>';
    pop(
      victory ? 'campaignVictory' : 'campaignDefeat',
      'Смена 0' + mission.index + ' / ' + missionCount + ' · ' + mission.title,
      '<div class="campaign-debrief ' +
        (victory ? 'won' : 'lost') +
        '"><div class="campaign-kicker">' +
        (victory ? 'ОТЧЁТ ПРИНЯТ' : 'СВЯЗЬ ПРЕРВАНА') +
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
          'Следующая смена',
          () => {
            const view = career.view;
            if (!campaignSceneSeen(view.campaign, campaignIntroScene(next))) scene(next);
            else briefing(next);
          },
          'primary',
        ),
        button('campaignClose', 'В ангар', () => close(), 'campaign-quiet'),
      );
    } else if (victory) {
      panel.append(
        button('campaignArchive', 'Архив операций', () => archive(), 'primary'),
        button('campaignClose', 'В ангар', () => close(), 'campaign-quiet'),
      );
    } else {
      panel.append(
        button('campaignRetry', 'Повторить смену', () => actions.play('campaign', mission.id), 'primary'),
        button('campaignBack', 'В ангар', () => close(), 'campaign-quiet'),
      );
    }
    const lead = $('campaignNext') ?? $('campaignRetry') ?? $('campaignArchive');
    if (lead) lead.focus({ preventScroll: true });
  }

  function archive(): void {
    pop(
      'campaignArchive',
      'Архив операций',
      '<div class="campaign-brief"><div class="campaign-kicker">ОПЕРАЦИЯ «ВАХТА» · ИТОГИ</div><h3>Сектор 07</h3>' +
        '<p class="campaign-lead">Все смены первого акта пройдены. Вы можете перечитать входящие данные и повторить любую завершённую операцию.</p>' +
        missionPath(career.view.campaign.completed) +
        '<div class="campaign-archive">' +
        CAMPAIGN_MISSIONS.map((m) => {
          const done = career.view.campaign.completed.includes(m.id);
          return (
            '<article class="' +
            (done ? 'done' : '') +
            '"><div><small>СМЕНА 0' +
            m.index +
            ' · ' +
            rules[m.mode].name +
            '</small><h4>' +
            m.title +
            '</h4><p>' +
            m.premise +
            '</p></div>' +
            '<span>' +
            (done ? 'ПРОЙДЕНО' : 'ЗАКРЫТО') +
            '</span><button data-campaign-replay="' +
            m.id +
            '" ' +
            (done ? '' : 'disabled') +
            '>Брифинг и повтор</button></article>'
          );
        }).join('') +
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
    panel.append(button('campaignClose', 'В ангар', () => close(), 'primary'));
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
