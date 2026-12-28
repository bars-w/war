import type {
  OnlineMode,
  OnlineNoticeView,
  OnlinePanelView,
  OnlinePhase,
  OnlineProfileView,
  OnlineResultView,
} from '../components/ui.types';
import { getLocale, t } from '../../i18n';

/** Callbacks wired by the hangar to the app-level online bridge. */
export interface OnlineViewActions {
  selectMode(mode: OnlineMode): void;
  find(): void;
  retry(): void;
  setReady(ready: boolean): void;
  startMatch?(): void;
  leaveRoom(): void;
  returnToLobby(): void;
  /** Close the dialog (the hangar decides how to cancel persistence checks etc.). */
  close(): void;
}

/**
 * Static dialog skeleton for the active locale. Exported as a pure function so
 * the EN/RU markup can be verified without a DOM; ids, classes, data-* hooks
 * and button order are part of the test contract and must not change.
 */
export function onlineSkeletonMarkup(): string {
  const duel = escapeHtml(t('online.mode.duel'));
  const siege = escapeHtml(t('online.mode.siege'));
  return [
    '<div id="onlinePanel" data-phase="idle" data-mode="duel">',
    '  <p id="onlineLead" class="online-lead"></p>',
    '  <section id="onlineProfile" class="online-profile" aria-label="' +
      escapeHtml(t('online.profile.aria')) +
      '" hidden>',
    '    <div class="online-profile-head">',
    '      <small id="onlineProfileLabel" class="online-profile-label"></small>',
    '      <span class="online-profile-score"><b id="onlineProfileRating">—</b><small id="onlineProfileMatches"></small></span>',
    '    </div>',
    '    <p id="onlineProfileNote" class="online-profile-note" hidden></p>',
    '    <div id="onlineLeaderboard" class="online-leaderboard" hidden>',
    '      <small id="onlineLeaderboardLabel" class="online-leaderboard-label"></small>',
    '      <ol id="onlineLeaderboardRows" class="online-leaderboard-rows"></ol>',
    '    </div>',
    '  </section>',
    '  <div id="onlineModes" class="online-modes" role="group" aria-label="' +
      escapeHtml(t('online.mode.groupAria')) +
      '">',
    '    <button id="onlineDuel" type="button" data-mode="duel" aria-pressed="true">',
    '      <span class="online-mode-mark" aria-hidden="true">1×1</span>',
    '      <b>' + duel + '</b>',
    '      <small>' + escapeHtml(t('online.mode.duel.hint')) + '</small>',
    '    </button>',
    '    <button id="onlineSiege" type="button" data-mode="siege" aria-pressed="false">',
    '      <span class="online-mode-mark" aria-hidden="true">2–4</span>',
    '      <b>' + siege + '</b>',
    '      <small>' + escapeHtml(t('online.mode.siege.hint')) + '</small>',
    '    </button>',
    '  </div>',
    '  <div id="onlineStatus" class="online-status" role="status" aria-live="polite"><i aria-hidden="true"></i><span id="onlineStatusText"></span></div>',
    '  <section id="onlineRoom" class="online-room" aria-label="' +
      escapeHtml(t('online.room.aria')) +
      '" hidden>',
    '    <small id="onlineRoomMeta" class="online-room-meta"></small>',
    '    <ul id="onlinePlayers" class="online-players"></ul>',
    '  </section>',
    '  <div id="onlineError" class="online-error" role="alert" hidden>',
    '    <p id="onlineErrorText"></p>',
    '    <code id="onlineErrorCode"></code>',
    '  </div>',
    '  <section id="onlineResult" class="online-result" aria-label="' +
      escapeHtml(t('online.result.aria')) +
      '" hidden></section>',
    '  <div id="onlineActions" class="online-actions">',
    '    <button id="onlineFind" type="button" class="primary">' +
      escapeHtml(t('online.actions.find')) +
      '</button>',
    '    <button id="onlineRetry" type="button" class="primary">' +
      escapeHtml(t('online.actions.retry')) +
      '</button>',
    '    <button id="onlineStart" type="button" class="primary" hidden>' +
      escapeHtml(t('online.actions.startDuel')) +
      '</button>',
    '    <button id="onlineReady" type="button">' + escapeHtml(t('online.actions.ready')) + '</button>',
    '    <button id="onlineLeaveRoom" type="button">' + escapeHtml(t('online.actions.leave')) + '</button>',
    '    <button id="onlineRequeue" type="button" class="primary">' +
      escapeHtml(t('online.actions.toLobby')) +
      '</button>',
    '    <button id="onlineClose" type="button">' + escapeHtml(t('online.actions.toHangar')) + '</button>',
    '  </div>',
    '</div>',
  ].join('');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function closeLabel(phase: OnlinePhase): string {
  if (phase === 'result') return t('online.actions.returnToHangar');
  if (phase === 'searching' || phase === 'preparing') return t('online.actions.cancelSearch');
  return t('online.actions.toHangar');
}

function statusTone(view: OnlinePanelView): string {
  if (view.phase === 'error' || view.phase === 'unavailable') return 'error';
  if (view.phase === 'result') return 'result';
  if (view.phase === 'ready') return 'ready';
  if (view.phase === 'waiting' || view.phase === 'starting') return 'warn';
  return 'busy';
}

function ratingDetails(result: OnlineResultView): { readonly value: string; readonly detail: string } {
  const rating = result.rating;
  const note = typeof rating.note === 'string' && rating.note.length > 0 ? rating.note : null;
  if (rating.status === 'failed') {
    return {
      value: '—',
      detail: note ?? t('online.rating.failed'),
    };
  }
  if (rating.status === 'not_applicable') {
    return {
      value: '—',
      detail:
        note ??
        (result.mode === 'siege'
          ? t('online.rating.notApplicable.siege')
          : t('online.rating.notApplicable.default')),
    };
  }
  const value = rating.delta === null ? '—' : (rating.delta > 0 ? '+' : '') + String(rating.delta);
  const suffix = note === null ? '' : ' ' + note;
  if (rating.status === 'duplicate') {
    return {
      value,
      detail:
        (rating.ratingBefore !== null && rating.ratingAfter !== null
          ? t('online.rating.duplicate.withChange', {
              before: rating.ratingBefore,
              after: rating.ratingAfter,
            })
          : t('online.rating.duplicate.default')) + suffix,
    };
  }
  return {
    value,
    detail:
      (rating.ratingBefore !== null && rating.ratingAfter !== null
        ? t('online.rating.applied.withChange', {
            before: rating.ratingBefore,
            after: rating.ratingAfter,
          })
        : t('online.rating.applied.default')) + suffix,
  };
}

/** Pure result-card HTML for the active locale (exported for i18n tests). */
export function renderOnlineResultMarkup(result: OnlineResultView): string {
  const rating = ratingDetails(result);
  const modeTitle = result.mode === 'duel' ? t('online.mode.duel') : t('online.mode.siege');
  const reason =
    result.reason === 'forfeit'
      ? t('online.result.reason.forfeit')
      : result.reason === 'aborted'
        ? t('online.result.reason.aborted')
        : t('online.result.reason.completed');
  const score =
    (result.ownScore === null ? '—' : String(result.ownScore)) +
    ' : ' +
    (result.opponentScore === null ? '—' : String(result.opponentScore));
  return [
    '<small class="online-result-kicker">' + escapeHtml(modeTitle + ' · ' + reason) + '</small>',
    '<strong id="onlineResultTitle" class="online-result-title" data-outcome="' +
      escapeHtml(result.outcome) +
      '">' +
      escapeHtml(result.title) +
      '</strong>',
    '<p id="onlineResultDetail" class="online-result-detail">' + escapeHtml(result.detail) + '</p>',
    '<div class="online-result-score"><small>' +
      escapeHtml(result.mode === 'duel' ? t('online.result.score.duel') : t('online.result.score.siege')) +
      '</small><b id="onlineResultScore">' +
      escapeHtml(score) +
      '</b></div>',
    '<div id="onlineRating" class="online-rating" data-rating-status="' +
      escapeHtml(result.rating.status) +
      '">',
    '  <div class="online-rating-copy"><small>' +
      escapeHtml(result.ratingLabel ?? t('online.result.rating.defaultLabel')) +
      '</small>',
    '    <b id="onlineRatingValue">' + escapeHtml(rating.value) + '</b>',
    '    <span id="onlineRatingDetail">' + escapeHtml(rating.detail) + '</span>',
    '  </div>',
    '  <code id="onlineRatingStatus" title="' +
      escapeHtml(t('online.result.rating.statusTitle')) +
      '">' +
      escapeHtml(result.rating.status) +
      '</code>',
    '</div>',
  ].join('');
}

/**
 * DOM view of the online dialog. The skeleton is built once per dialog open;
 * render() only patches text, attributes and small inner regions so keyboard
 * focus on action buttons survives status updates.
 */
export class OnlineView {
  private readonly root: HTMLElement;
  private readonly actions: OnlineViewActions;
  private readonly panel: HTMLElement;
  private readonly lead: HTMLElement;
  private readonly modesWrap: HTMLElement;
  private readonly modeButtons: readonly HTMLButtonElement[];
  private readonly status: HTMLElement;
  private readonly statusText: HTMLElement;
  private readonly profile: HTMLElement;
  private readonly profileLabel: HTMLElement;
  private readonly profileRating: HTMLElement;
  private readonly profileMatches: HTMLElement;
  private readonly profileNote: HTMLElement;
  private readonly leaderboard: HTMLElement;
  private readonly leaderboardLabel: HTMLElement;
  private readonly leaderboardRows: HTMLElement;
  private readonly room: HTMLElement;
  private readonly roomMeta: HTMLElement;
  private readonly players: HTMLElement;
  private readonly errorBox: HTMLElement;
  private readonly errorText: HTMLElement;
  private readonly errorCode: HTMLElement;
  private readonly resultBox: HTMLElement;
  private readonly findBtn: HTMLButtonElement;
  private readonly retryBtn: HTMLButtonElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly readyBtn: HTMLButtonElement;
  private readonly leaveBtn: HTMLButtonElement;
  private readonly requeueBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private lastPhase: OnlinePhase | null = null;
  private disposed = false;

  constructor(root: HTMLElement, actions: OnlineViewActions) {
    this.root = root;
    this.actions = actions;
    root.innerHTML = onlineSkeletonMarkup();
    this.panel = this.query('#onlinePanel', HTMLElement);
    this.lead = this.query('#onlineLead', HTMLElement);
    this.modesWrap = this.query('#onlineModes', HTMLElement);
    this.modeButtons = [
      this.query('#onlineDuel', HTMLButtonElement),
      this.query('#onlineSiege', HTMLButtonElement),
    ];
    this.status = this.query('#onlineStatus', HTMLElement);
    this.statusText = this.query('#onlineStatusText', HTMLElement);
    this.profile = this.query('#onlineProfile', HTMLElement);
    this.profileLabel = this.query('#onlineProfileLabel', HTMLElement);
    this.profileRating = this.query('#onlineProfileRating', HTMLElement);
    this.profileMatches = this.query('#onlineProfileMatches', HTMLElement);
    this.profileNote = this.query('#onlineProfileNote', HTMLElement);
    this.leaderboard = this.query('#onlineLeaderboard', HTMLElement);
    this.leaderboardLabel = this.query('#onlineLeaderboardLabel', HTMLElement);
    this.leaderboardRows = this.query('#onlineLeaderboardRows', HTMLElement);
    this.room = this.query('#onlineRoom', HTMLElement);
    this.roomMeta = this.query('#onlineRoomMeta', HTMLElement);
    this.players = this.query('#onlinePlayers', HTMLElement);
    this.errorBox = this.query('#onlineError', HTMLElement);
    this.errorText = this.query('#onlineErrorText', HTMLElement);
    this.errorCode = this.query('#onlineErrorCode', HTMLElement);
    this.resultBox = this.query('#onlineResult', HTMLElement);
    this.findBtn = this.query('#onlineFind', HTMLButtonElement);
    this.retryBtn = this.query('#onlineRetry', HTMLButtonElement);
    this.startBtn = this.query('#onlineStart', HTMLButtonElement);
    this.readyBtn = this.query('#onlineReady', HTMLButtonElement);
    this.leaveBtn = this.query('#onlineLeaveRoom', HTMLButtonElement);
    this.requeueBtn = this.query('#onlineRequeue', HTMLButtonElement);
    this.closeBtn = this.query('#onlineClose', HTMLButtonElement);

    this.findBtn.addEventListener('click', () => this.actions.find());
    this.retryBtn.addEventListener('click', () => this.actions.retry());
    this.startBtn.addEventListener('click', () => {
      this.actions.startMatch?.();
    });
    this.readyBtn.addEventListener('click', () => {
      const ready = this.readyBtn.dataset.ready === 'true';
      this.actions.setReady(!ready);
    });
    this.leaveBtn.addEventListener('click', () => this.actions.leaveRoom());
    this.requeueBtn.addEventListener('click', () => this.actions.returnToLobby());
    this.closeBtn.addEventListener('click', () => this.actions.close());
    for (const button of this.modeButtons) {
      button.addEventListener('click', () => {
        this.actions.selectMode(button.dataset.mode === 'siege' ? 'siege' : 'duel');
      });
    }
  }

  render(view: OnlinePanelView): void {
    if (this.disposed) return;
    const previousPhase = this.lastPhase;
    const advanced = previousPhase !== view.phase;
    this.lastPhase = view.phase;

    this.panel.dataset.phase = view.phase;
    this.panel.dataset.mode = view.mode;
    this.panel.dataset.configured = String(view.configured);
    setText(this.lead, view.leadText);

    for (const button of this.modeButtons) {
      const mode: OnlineMode = button.dataset.mode === 'siege' ? 'siege' : 'duel';
      const selected = view.mode === mode;
      if (button.hasAttribute('aria-pressed') !== selected) {
        button.setAttribute('aria-pressed', String(selected));
      } else if (button.getAttribute('aria-pressed') !== String(selected)) {
        button.setAttribute('aria-pressed', String(selected));
      }
      button.disabled = !view.canSelectMode;
    }
    this.modesWrap.setAttribute('aria-disabled', String(!view.canSelectMode));

    setText(this.statusText, view.statusText);
    this.status.dataset.tone = statusTone(view);
    this.status.hidden = view.phase === 'result' || view.phase === 'playing';
    this.renderProfile(view.profile ?? null, view.phase);

    const showRoom = (view.phase === 'waiting' || view.phase === 'starting') && view.participants.length > 0;
    this.room.hidden = !showRoom;
    if (showRoom) {
      const modeTitle = view.mode === 'duel' ? t('online.mode.duel') : t('online.mode.siege');
      setText(
        this.roomMeta,
        t('online.room.meta', {
          mode: modeTitle,
          count: view.participants.length,
          max: view.maxPlayers,
        }),
      );
      const signature =
        getLocale() +
        '|' +
        view.participants
          .map((participant) => {
            return [participant.label, participant.ready, participant.leader, participant.self].join(':');
          })
          .join('|');
      if (this.players.dataset.signature !== signature) {
        this.players.dataset.signature = signature;
        this.players.innerHTML = view.participants
          .map((participant) => {
            const classes = ['online-player'];
            if (participant.self) classes.push('is-self');
            if (participant.ready) classes.push('is-ready');
            return (
              '<li class="' +
              classes.join(' ') +
              '">' +
              '<span class="online-player-mark" aria-hidden="true">' +
              (participant.self ? '◆' : '◇') +
              '</span>' +
              '<b class="online-player-name">' +
              escapeHtml(participant.label) +
              '</b>' +
              (participant.leader
                ? '<small class="online-player-leader">' + escapeHtml(t('online.room.leader')) + '</small>'
                : '') +
              '<span class="online-player-state">' +
              escapeHtml(participant.ready ? t('online.room.ready') : t('online.room.notReady')) +
              '</span>' +
              '</li>'
            );
          })
          .join('');
      }
    } else {
      this.players.dataset.signature = '';
    }

    this.renderNotice(view.error);

    const result = view.phase === 'result' ? view.result : null;
    this.resultBox.hidden = result === null;
    if (result !== null) {
      const signature =
        getLocale() +
        '|' +
        result.outcome +
        '|' +
        result.reason +
        '|' +
        result.title +
        '|' +
        result.detail +
        '|' +
        String(result.ownScore) +
        '|' +
        String(result.opponentScore) +
        '|' +
        result.rating.status +
        '|' +
        String(result.rating.delta) +
        '|' +
        String(result.rating.ratingBefore) +
        '|' +
        String(result.rating.ratingAfter) +
        '|' +
        String(result.ratingLabel ?? '') +
        '|' +
        String(result.rating.note ?? '');
      if (this.resultBox.dataset.signature !== signature) {
        this.resultBox.dataset.signature = signature;
        this.resultBox.dataset.outcome = result.outcome;
        this.resultBox.innerHTML = renderOnlineResultMarkup(result);
      }
    } else {
      this.resultBox.dataset.signature = '';
    }

    this.findBtn.hidden = view.phase !== 'ready';
    this.findBtn.disabled = !view.canFind;
    this.retryBtn.hidden = !(view.phase === 'error' && view.configured);
    this.retryBtn.disabled = !view.configured;
    this.startBtn.hidden = view.canStart !== true;
    this.startBtn.disabled = view.canStart !== true;
    setText(
      this.startBtn,
      view.mode === 'siege' ? t('online.actions.startSiege') : t('online.actions.startDuel'),
    );
    this.readyBtn.hidden = view.phase !== 'waiting';
    this.readyBtn.disabled = !view.canReady;
    this.readyBtn.dataset.ready = String(view.selfReady);
    setText(this.readyBtn, view.selfReady ? t('online.actions.unready') : t('online.actions.ready'));
    this.readyBtn.classList.toggle('primary', !view.selfReady);
    this.leaveBtn.hidden = !view.canLeave;
    setText(
      this.leaveBtn,
      view.phase === 'starting' ? t('online.actions.cancelStart') : t('online.actions.leave'),
    );
    this.requeueBtn.hidden = view.phase !== 'result';
    const canDismiss = view.phase !== 'syncing' && view.phase !== 'playing';
    this.closeBtn.hidden = !canDismiss;
    setText(this.closeBtn, closeLabel(view.phase));

    this.repairFocus(previousPhase, view.phase, advanced);
  }

  /** Focuses the first available action; used right after opening the dialog. */
  focusPrimary(): void {
    if (this.disposed) return;
    const candidates = [
      this.findBtn,
      this.retryBtn,
      this.startBtn,
      this.readyBtn,
      this.requeueBtn,
      this.leaveBtn,
      this.closeBtn,
    ];
    for (const button of candidates) {
      if (!button.hidden && !button.disabled) {
        button.focus({ preventScroll: true });
        return;
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.panel.parentNode === this.root) this.panel.remove();
  }

  private renderNotice(notice: OnlineNoticeView | null): void {
    this.errorBox.hidden = notice === null;
    if (notice === null) {
      setText(this.errorText, '');
      setText(this.errorCode, '');
      return;
    }
    setText(this.errorText, notice.message);
    setText(this.errorCode, t('online.error.code', { code: notice.code }));
  }

  private renderProfile(profile: OnlineProfileView | null, phase: OnlinePhase): void {
    const visible = profile !== null && phase !== 'error' && phase !== 'result';
    this.profile.hidden = !visible;
    if (profile === null || !visible) {
      this.profile.dataset.signature = '';
      return;
    }
    const leaderboard = profile.leaderboard ?? null;
    const note = typeof profile.note === 'string' && profile.note.length > 0 ? profile.note : '';
    const signature = [
      profile.label,
      String(profile.rating),
      String(profile.matchesPlayed),
      note,
      leaderboard ? leaderboard.label : '',
      ...(leaderboard?.entries ?? []).map((entry) =>
        [entry.rank, entry.name, entry.rating, entry.self].join(':'),
      ),
    ].join('|');
    if (this.profile.dataset.signature === signature) return;
    this.profile.dataset.signature = signature;
    this.profile.setAttribute('aria-label', profile.label);
    setText(this.profileLabel, profile.label);
    setText(this.profileRating, profile.rating === null ? '—' : String(profile.rating));
    setText(
      this.profileMatches,
      profile.matchesPlayed === null ? '' : t('online.profile.matches', { count: profile.matchesPlayed }),
    );
    this.profileNote.hidden = note.length === 0;
    setText(this.profileNote, note);

    const rows = leaderboard?.entries ?? [];
    const showTable = leaderboard !== null && leaderboard.entries.length > 0;
    this.leaderboard.hidden = !showTable;
    if (leaderboard !== null && showTable) {
      setText(this.leaderboardLabel, leaderboard.label);
      this.leaderboardRows.innerHTML = rows
        .map((entry) => {
          const classes = ['online-leaderboard-row'];
          if (entry.self) classes.push('is-self');
          return (
            '<li class="' +
            classes.join(' ') +
            '">' +
            '<span class="online-leaderboard-rank">#' +
            escapeHtml(String(entry.rank)) +
            '</span>' +
            '<b class="online-leaderboard-name">' +
            escapeHtml(entry.name) +
            '</b>' +
            '<span class="online-leaderboard-rating">' +
            escapeHtml(String(entry.rating)) +
            '</span>' +
            '</li>'
          );
        })
        .join('');
    } else {
      this.leaderboardRows.innerHTML = '';
    }
  }

  private repairFocus(previousPhase: OnlinePhase | null, phase: OnlinePhase, advanced: boolean): void {
    const active = document.activeElement;
    const lost =
      active instanceof HTMLElement &&
      this.root.contains(active) &&
      (active.hidden || (active instanceof HTMLButtonElement && active.disabled));
    if (advanced && previousPhase === 'searching' && phase === 'waiting') {
      this.readyBtn.focus({ preventScroll: true });
      return;
    }
    if (
      advanced &&
      phase === 'ready' &&
      (previousPhase === 'preparing' ||
        previousPhase === 'searching' ||
        previousPhase === 'waiting' ||
        previousPhase === 'starting')
    ) {
      this.findBtn.focus({ preventScroll: true });
      return;
    }
    if (advanced && phase === 'error' && !this.retryBtn.hidden && !this.retryBtn.disabled) {
      this.retryBtn.focus({ preventScroll: true });
      return;
    }
    if (lost) this.focusPrimary();
  }

  private query<T extends Element>(selector: string, kind: new () => T): T {
    const found = this.root.querySelector(selector);
    if (!(found instanceof kind)) throw new Error('Missing online UI element: ' + selector);
    return found;
  }
}
