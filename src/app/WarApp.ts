import { PauseState, type PauseReason } from '../core/PauseState';
import { Rng } from '../core/Rng';
import type { AudioSuppressionReason } from '../audio/audio.types';
import { required } from '../features/battle/match/model';
import type { MatchState } from '../features/battle/match/model';
import { CampaignDirector } from '../features/campaign/director';
import { requireCampaignMission } from '../features/campaign/campaign';
import type { CampaignFeedback } from '../features/campaign/campaign.types';
import type { BattleSystem } from '../features/battle/battle.system';
import type { HangarUI } from '../ui/components/ui.types';
import type { OnlineNoticeView } from '../ui/components/ui.types';
import type { drawHUD as DrawHUD } from '../ui/hud/hud';
import type { ViewDraw, ViewState } from './GameView.types';
import {
  FIXED_STEP_SECONDS,
  FixedStepAccumulator,
  MAX_FRAME_SECONDS,
  WarAppState,
  resultCue,
} from './WarApp.state';
import type { WarAppDeps, WarInputBinding, WarLoop } from './WarApp.types';
import { formatOnlineConnectionNotice } from './online-connection';
import type { OnlineMatchConnectionNotice } from './online-connection';
import type { OnlineMatchSession, OnlineMatchTerminal, WarOnlineDriver } from './online-types';
import type { WarCommerce } from './commerce-types';
import { loadKeybinds } from '../input/keybinds';
import { radioLiveCaption } from './live-caption';
import { DEFAULT_LOCALE, setLocale, t, type Locale } from '../i18n';

/**
 * Application runtime: owns the phase/token state, hangar and battle lifetimes,
 * fixed-step frame orchestration, pause semantics and cleanup. Browser-backed
 * collaborators are injected by main.ts; the class itself has no module-level
 * mutable state and can be driven by fakes in Vitest.
 */
export class WarApp {
  private readonly deps: WarAppDeps;
  private readonly state = new WarAppState();
  private readonly pause = new PauseState();
  private readonly accumulator = new FixedStepAccumulator(FIXED_STEP_SECONDS);
  private readonly loop: WarLoop;
  private readonly inputs: WarInputBinding;
  private readonly subscriptions: Array<() => void> = [];
  private match: BattleSystem | undefined;
  private drawHUD: typeof DrawHUD | undefined;
  private director: CampaignDirector | undefined;
  private fieldFeedback: CampaignFeedback | undefined;
  private liveCaption = '';
  private bossActive = false;
  private ui: HangarUI | undefined;
  private render: ViewDraw | undefined;
  private mute = false;
  private time = 0;
  private lost = false;
  private disposed = false;
  private initPromise: Promise<void> | undefined;
  private online: WarOnlineDriver | undefined;
  private commerce: WarCommerce | undefined;
  private adSuppressed = false;
  private hostAudioSuppressed = false;
  private onlineMatch: OnlineMatchSession | undefined;
  private onlinePending: OnlineMatchSession | undefined;
  private onlineConnectionNotice: OnlineMatchConnectionNotice | null = null;
  private locale: Locale = DEFAULT_LOCALE;

  constructor(deps: WarAppDeps) {
    this.deps = deps;
    this.loop = deps.createLoop({
      onTick: this.frame,
      onError: this.frameFailed,
      maxDeltaSeconds: MAX_FRAME_SECONDS,
    });
    this.inputs = deps.createInput({
      toggle: (code) => {
        this.toggle(code);
      },
      sound: () => {
        this.handleAudio();
      },
      playing: () => this.isPlaying(),
      state: () => this.match?.snapshot,
    });
    this.subscriptions.push(
      deps.dom.onContextLost(() => {
        this.contextLost();
      }),
      deps.dom.onContextRestored(() => {
        this.contextRestored();
      }),
    );
  }

  /** Boots platform, fonts, career store and hangar once. Never rejects on boot errors. */
  init(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.boot();
    return this.initPromise;
  }

  /** Starts the RAF loop. The first successful hangar view creation calls this itself. */
  start(): void {
    if (this.disposed) return;
    this.loop.start();
  }

  /** Idempotent teardown: loop, owned listeners, input handlers, battle and UI refs. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.onlineConnectionNotice = null;
    this.syncNetworkNotice();
    this.state.dispose();
    this.loop.stop();
    for (const unsubscribe of this.subscriptions.splice(0)) {
      try {
        unsubscribe();
      } catch (error: unknown) {
        console.error(error);
      }
    }
    try {
      this.inputs.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
    this.pause.clear();
    const active = this.match;
    this.match = undefined;
    this.drawHUD = undefined;
    this.director = undefined;
    this.fieldFeedback = undefined;
    try {
      active?.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
    this.onlinePending = undefined;
    const onlineMatch = this.onlineMatch;
    this.onlineMatch = undefined;
    try {
      onlineMatch?.playback.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
    const online = this.online;
    this.online = undefined;
    try {
      online?.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
    const ui = this.ui;
    this.ui = undefined;
    try {
      ui?.dispose?.();
    } catch (error: unknown) {
      console.error(error);
    }
    const commerce = this.commerce;
    this.commerce = undefined;
    try {
      commerce?.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
    this.clearAdSuppression();
    this.clearHostAudioSuppression();
    this.liveCaption = '';
    this.deps.dom.setLiveCaption?.('');
    const view = this.render;
    this.render = undefined;
    try {
      view?.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
    try {
      this.deps.resources.disposeAll?.();
    } catch (error: unknown) {
      console.error(error);
    }
    try {
      this.setBossMusic(false);
      this.deps.audio.dispose?.();
    } catch (error: unknown) {
      console.error(error);
    }
    try {
      this.deps.platform.dispose?.();
    } catch (error: unknown) {
      console.error(error);
    }
    this.accumulator.reset();
    try {
      this.deps.loading.hide();
    } catch (error: unknown) {
      console.error(error);
    }
    try {
      this.deps.dom.setGoDisabled(true);
      this.deps.dom.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private async boot(): Promise<void> {
    if (this.disposed) return;
    const { dom, loading } = this.deps;
    dom.setGoDisabled(true);
    try {
      await this.deps.platform.init();
      if (this.disposed) return;
      // The host language is available only after init; normalize it once
      // before any UI/controller is composed, so every child reads the same locale.
      this.locale = setLocale(this.deps.platform.locale);
      // Platform storage is ready only after init: preload the player's key layout before the hangar.
      loadKeybinds(this.deps.platform.storage);
      this.attachHostAudioState();
      this.deps.installFonts();
      const careerRandom = new Rng(this.deps.randomSeed());
      const career = this.deps.createCareer(this.deps.platform.storage, {
        now: () => this.deps.now(),
        random: () => careerRandom.next(),
      });
      // The own-server online driver is composed first so the VK commerce
      // composition can reuse its in-memory session (never a second VK auth).
      if (this.deps.online) {
        const platform = this.deps.platform;
        const vkLaunchParams =
          typeof platform.getOnlineLaunchParams === 'function'
            ? platform.getOnlineLaunchParams.bind(platform)
            : undefined;
        this.online = this.deps.online({
          storage: this.deps.platform.storage,
          host: {
            onMatchStart: (session) => {
              void this.beginOnlineMatch(session);
            },
            onMatchTerminal: (session, terminal) => {
              this.onlineTerminal(session, terminal);
            },
            onMatchConnection: (session, notice) => {
              this.onMatchConnection(session, notice);
            },
          },
          ...(vkLaunchParams !== undefined ? { vkLaunchParams } : {}),
        });
      }
      if (this.deps.commerce) {
        try {
          const sessionAccess = this.online?.sessionAccess;
          const commerce = this.deps.commerce({
            career,
            storage: this.deps.platform.storage,
            ...(sessionAccess !== undefined
              ? {
                  serverUrl: sessionAccess.serverUrl,
                  getSessionToken: () => sessionAccess.getSessionToken(),
                }
              : {}),
            isSafeToShowRewarded: () => !this.disposed && this.state.mode === 'menu' && !this.pause.isPaused,
            isSafeToShowInterstitial: () =>
              !this.disposed && this.state.mode === 'menu' && !this.pause.isPaused,
            onAdActivity: (active) => {
              this.handleAdActivity(active);
            },
          });
          if (commerce) {
            this.commerce = commerce;
            void commerce.start().catch((error: unknown) => {
              console.error(error);
            });
          }
        } catch (error: unknown) {
          // Optional commerce must never prevent the game from booting.
          console.error(error);
        }
      }
      this.ui = this.deps.createHangar({
        play: (kind, campaignMissionId) => {
          void this.play(kind, campaignMissionId);
        },
        leave: () => {
          this.leave();
        },
        resume: () => {
          this.resume();
        },
        audio: () => {
          this.handleAudio();
        },
        platform: this.deps.platform,
        career,
        onPreview: () => {
          void this.onPreview();
        },
        online: this.online,
        ...(this.commerce !== undefined ? { commerce: this.commerce.ui } : {}),
      });
      this.subscriptions.push(
        dom.onPosesClick(() => {
          void this.onPreview();
        }),
        this.deps.platform.lifecycle.onPause(() => {
          this.toggle('blur');
        }),
      );
    } catch (error: unknown) {
      if (this.disposed) return;
      loading.failure(error, () => {
        this.deps.reload();
      });
    }
  }

  private isPlaying(): boolean {
    return this.state.mode === 'match' && !this.pause.isPaused;
  }

  private setBossMusic(active: boolean): void {
    if (this.bossActive === active) return;
    this.bossActive = active;
    try {
      this.deps.audio.boss?.(active);
    } catch (error) {
      console.error(error);
    }
  }

  private handleAudio(): void {
    if (this.disposed) return;
    this.mute = this.deps.audio.toggleMute();
    required(this.ui, 'hangar UI').setMute(this.mute);
  }

  /**
   * Optional host audio port (absent on web/VK): the initial value is read
   * right after platform init, then updates are applied as temporary
   * suppression without touching the user's mute preference.
   */
  private attachHostAudioState(): void {
    const port = this.deps.platform.audioState;
    if (!port) return;
    let enabled = true;
    try {
      const initial: unknown = port.isEnabled();
      if (typeof initial === 'boolean') enabled = initial;
    } catch (error: unknown) {
      console.error(error);
    }
    this.applyHostAudio(enabled);
    try {
      const unsubscribe = port.subscribe((next) => {
        if (this.disposed) return;
        if (typeof next === 'boolean') this.applyHostAudio(next);
      });
      this.subscriptions.push(unsubscribe);
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private applyHostAudio(enabled: boolean): void {
    const suppress = enabled === false;
    if (this.hostAudioSuppressed === suppress) return;
    this.hostAudioSuppressed = suppress;
    this.setAudioSuppressed('host', suppress);
  }

  private clearHostAudioSuppression(): void {
    if (!this.hostAudioSuppressed) return;
    this.hostAudioSuppressed = false;
    this.setAudioSuppressed('host', false);
  }

  /** Mirror the canvas radio line into the DOM only when the spoken message changes. */
  private syncLiveCaption(): void {
    const caption = radioLiveCaption(this.fieldFeedback);
    if (caption === this.liveCaption) return;
    this.liveCaption = caption;
    this.deps.dom.setLiveCaption?.(caption);
  }

  /** Commerce reported a fullscreen ad start/end; idempotent and failure-safe. */
  private handleAdActivity(active: boolean): void {
    if (this.disposed) return;
    const next = active === true;
    if (this.adSuppressed === next) return;
    this.adSuppressed = next;
    this.setAudioSuppressed('ad', next);
  }

  private clearAdSuppression(): void {
    if (!this.adSuppressed) return;
    this.adSuppressed = false;
    this.setAudioSuppressed('ad', false);
  }

  private setAudioSuppressed(reason: AudioSuppressionReason, suppressed: boolean): void {
    try {
      this.deps.audio.setSuppressed?.(reason, suppressed);
    } catch (error: unknown) {
      console.error(error);
    }
  }

  /**
   * The only interstitial trigger: a match ended and the app is in the menu.
   * Never fired on boot, loading, entering a match or pausing.
   */
  private notifyNaturalBreak(): void {
    if (this.disposed || this.state.mode !== 'menu' || this.pause.isPaused) return;
    const commerce = this.commerce;
    if (!commerce) return;
    try {
      commerce.notifyNaturalBreak?.();
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private resume(): void {
    if (this.disposed) return;
    this.pause.clear();
    this.state.enterMatch();
    this.deps.audio.enable();
    this.deps.audio.audioScene('match');
    this.inputs.commands.clear();
    required(this.ui, 'hangar UI').hide();
    this.syncNetworkNotice();
  }

  private leave(): void {
    if (this.disposed) return;
    this.clearAdSuppression();
    this.state.invalidate();
    this.pause.clear();
    this.match?.dispose();
    this.director = undefined;
    this.fieldFeedback = undefined;
    this.setBossMusic(false);
    this.deps.loading.hide();
    this.deps.dom.setGoDisabled(this.lost);
    this.deps.audio.audioScene('lobby');
    this.state.enterMenu();
    this.onlineConnectionNotice = null;
    this.syncNetworkNotice();
    this.inputs.commands.clear();
    this.accumulator.reset();
    this.onlinePending = undefined;
    this.onlineMatch = undefined;
    try {
      this.online?.abandon();
    } catch (error: unknown) {
      console.error(error);
    }
    required(this.ui, 'hangar UI').lobby();
  }

  private pauseMatch(reason: PauseReason): void {
    if (this.disposed || this.state.mode !== 'match' || this.pause.isPaused) return;
    this.pause.set(reason, true);
    this.deps.audio.audioScene('pause');
    this.inputs.commands.clear();
    const mission = this.director?.mission;
    const onlineMatch = this.onlineMatch;
    const trial = onlineMatch
      ? (onlineMatch.playback.snapshot.trial ?? null)
      : required(this.match, 'match').snapshot.trial;
    required(this.ui, 'hangar UI').pause(
      trial,
      mission ? { title: mission.title, goal: mission.goal, log: this.director?.log ?? [] } : undefined,
      Boolean(onlineMatch),
    );
    this.syncNetworkNotice();
  }

  private toggle(key: string): void {
    if (this.disposed) return;
    const mode = this.state.mode;
    if (mode === 'match' && this.pause.isPaused) {
      if (key === 'Enter' || key === 'Escape') this.resume();
      return;
    }
    if (mode === 'match' && key === 'KeyT') {
      const trial = this.onlineMatch ? this.onlineMatch.playback.snapshot.trial : this.match?.snapshot.trial;
      if (trial) {
        void this.play('trial');
        return;
      }
    }
    if (mode === 'menu') {
      required(this.ui, 'hangar UI').key(key);
    } else if (mode === 'match' && (key === 'Escape' || key === 'blur')) {
      this.pauseMatch(key === 'blur' ? 'focus' : 'user');
    }
  }

  private async play(kind?: 'trial' | 'campaign', campaignMissionId?: string): Promise<void> {
    if (this.disposed) return;
    const { dom, audio, loading } = this.deps;
    if (!this.render || this.lost || this.state.mode === 'loading' || dom.goDisabled) return;
    this.setBossMusic(false);
    const mission = kind === 'campaign' ? requireCampaignMission(campaignMissionId) : undefined;
    audio.enable();
    const token = this.state.beginMatchLoad();
    loading.show(t('app.loading.combat'));
    dom.setGoDisabled(true);
    let next: BattleSystem | undefined;
    try {
      const combat = await this.deps.loadCombat();
      if (!this.state.isCurrent(token)) return;
      const hangarUi = required(this.ui, 'hangar UI');
      const rng = new Rng(this.deps.randomSeed());
      const bonus = mission ? { ...hangarUi.bonus, difficulty: mission.difficulty } : hangarUi.bonus;
      next = this.deps.createBattle(
        {
          hero: hangarUi.hero,
          kit: hangarUi.kit,
          bonus,
          gameType: mission?.mode ?? hangarUi.gameType,
          levelId: mission?.levelId ?? hangarUi.levelId,
          history: hangarUi.history,
          course: kind === 'trial' ? { best: hangarUi.trialBest } : null,
          modifiers: mission?.rules,
        },
        {
          sound: (cue, options) => {
            audio.snd(cue, options);
          },
          environment: { random: () => rng.next(), now: () => this.deps.now() },
        },
      );
      const director = mission ? new CampaignDirector(mission, next.snapshot) : undefined;
      const ids = this.deps.matchAssets(next.snapshot);
      await this.deps.resources.loadGroup('match', ids, (progress) => {
        loading.update(progress);
      });
      if (!this.state.isCurrent(token)) {
        next.dispose();
        return;
      }
      required(this.render, 'render view').prepare(combat);
      this.match = next;
      this.director = director;
      this.fieldFeedback = director?.update(next.snapshot);
      next = undefined;
      this.drawHUD = combat.drawHUD;
      this.accumulator.reset();
      dom.setGoDisabled(false);
      loading.hide();
      this.resume();
      if (dom.documentHidden) this.toggle('blur');
    } catch (error: unknown) {
      next?.dispose();
      if (this.state.isCurrent(token)) {
        loading.failure(
          error,
          () => {
            if (this.disposed) return;
            this.state.enterMenu();
            dom.setGoDisabled(false);
            void this.play(kind, campaignMissionId);
          },
          () => {
            this.leave();
          },
        );
      }
    }
  }

  private isOnlineLoadCurrent(session: OnlineMatchSession, token: number): boolean {
    return !this.disposed && this.onlinePending === session && this.state.isCurrent(token);
  }

  private onMatchConnection(session: OnlineMatchSession, notice: OnlineMatchConnectionNotice | null): void {
    if (this.disposed) return;
    if (this.onlineMatch?.id !== session.id && this.onlinePending?.id !== session.id) return;
    this.onlineConnectionNotice = notice;
    this.syncNetworkNotice();
  }

  /**
   * Mirrors the stored connection notice into the DOM only while the online
   * match is actually being played. Pause, loading, menu and offline play
   * always hide it; leaving the match restores it on resume if still relevant.
   */
  private syncNetworkNotice(): void {
    const active =
      !this.disposed &&
      this.onlineMatch !== undefined &&
      this.state.mode === 'match' &&
      !this.pause.isPaused &&
      this.onlineConnectionNotice !== null;
    const text =
      active && this.onlineConnectionNotice !== null
        ? formatOnlineConnectionNotice(this.onlineConnectionNotice, this.locale)
        : null;
    this.deps.dom.setNetworkNotice?.(text);
  }

  /** Loads combat assets for an authoritative match and enters the online match mode. */
  private async beginOnlineMatch(session: OnlineMatchSession): Promise<void> {
    if (this.disposed) return;
    const { dom, loading } = this.deps;
    if (
      !this.render ||
      this.lost ||
      this.state.mode === 'loading' ||
      this.state.mode === 'match' ||
      dom.goDisabled
    ) {
      this.online?.failMatch(session, {
        code: 'match_start_failed',
        message: t('online.notice.hangarNotReady'),
      });
      return;
    }
    this.onlinePending = session;
    this.onlineConnectionNotice = null;
    const token = this.state.beginMatchLoad();
    this.setBossMusic(false);
    this.deps.audio.enable();
    loading.show(t('app.loading.onlineCombat'));
    dom.setGoDisabled(true);
    try {
      const combat = await this.deps.loadCombat();
      if (!this.isOnlineLoadCurrent(session, token)) return;
      const live: 'ready' | 'timeout' | 'interrupted' | undefined =
        await this.online?.waitForFirstSnapshot(session);
      if (!this.isOnlineLoadCurrent(session, token)) return;
      if (live !== 'ready') {
        if (live === 'timeout') {
          this.failOnlineLoad(session, {
            code: 'snapshot_timeout',
            message: t('online.notice.snapshotTimeout'),
          });
        } else {
          // The session ended or was abandoned while loading. If no terminal
          // callback cleaned up yet, fail safely instead of hanging in loading.
          this.failOnlineLoad(session, {
            code: 'match_interrupted',
            message: t('online.notice.matchInterrupted'),
          });
        }
        return;
      }
      // Load against the first authoritative snapshot: the standby view only
      // contains one placeholder fighter, while the real roster can include
      // every hero and bot model. Loading before this point leaves some rigs
      // missing when the frame renderer creates actors.
      const ids = this.deps.matchAssets(session.playback.snapshot);
      await this.deps.resources.loadGroup('match', ids, (progress) => {
        if (this.isOnlineLoadCurrent(session, token)) loading.update(progress);
      });
      if (!this.isOnlineLoadCurrent(session, token)) return;
      const render = this.render;
      if (!render) throw new Error('Render view is not available');
      render.prepare(combat);
      if (!this.isOnlineLoadCurrent(session, token)) return;
      this.onlinePending = undefined;
      this.onlineMatch = session;
      this.match = undefined;
      this.drawHUD = combat.drawHUD;
      this.director = undefined;
      this.fieldFeedback = undefined;
      this.accumulator.reset();
      dom.setGoDisabled(false);
      loading.hide();
      this.resume();
      this.online?.markPlaying(session);
      if (dom.documentHidden) this.toggle('blur');
    } catch (error: unknown) {
      if (!this.isOnlineLoadCurrent(session, token)) return;
      console.error(error);
      this.failOnlineLoad(session, {
        code: 'combat_load_failed',
        message: t('online.notice.combatAssetsFailed'),
      });
    }
  }

  /** Aborts asset loading / first-snapshot wait and reports the notice in the dialog. */
  private failOnlineLoad(session: OnlineMatchSession, notice: OnlineNoticeView): void {
    if (this.disposed || this.onlinePending !== session) return;
    this.onlinePending = undefined;
    this.onlineConnectionNotice = null;
    this.state.invalidate();
    this.state.enterMenu();
    this.syncNetworkNotice();
    this.pause.clear();
    this.deps.loading.hide();
    this.deps.dom.setGoDisabled(this.lost);
    this.inputs.commands.clear();
    this.accumulator.reset();
    try {
      this.online?.failMatch(session, notice);
    } catch (error: unknown) {
      console.error(error);
    }
    try {
      this.ui?.showOnline?.();
    } catch (error: unknown) {
      console.error(error);
    }
  }

  private onlineTerminal(session: OnlineMatchSession, terminal: OnlineMatchTerminal): void {
    if (this.disposed) return;
    if (this.onlinePending?.id === session.id) {
      this.onlinePending = undefined;
      this.onlineConnectionNotice = null;
      this.state.invalidate();
      this.state.enterMenu();
      this.syncNetworkNotice();
      this.pause.clear();
      this.deps.loading.hide();
      this.deps.dom.setGoDisabled(this.lost);
      this.inputs.commands.clear();
      this.accumulator.reset();
      try {
        this.ui?.showOnline?.();
      } catch (error: unknown) {
        console.error(error);
      }
      return;
    }
    if (this.onlineMatch?.id !== session.id) return;
    if (terminal.kind === 'ended') this.finishOnlineMatch(session);
    else this.abortOnlineMatch(session);
  }

  /** Presentational teardown for an authoritative match_end (no local career side effects). */
  private finishOnlineMatch(session: OnlineMatchSession): void {
    if (this.disposed || this.onlineMatch?.id !== session.id) return;
    this.onlineMatch = undefined;
    this.onlineConnectionNotice = null;
    this.syncNetworkNotice();
    const playback = session.playback;
    const end = playback.end;
    try {
      playback.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
    this.setBossMusic(false);
    this.state.enterMenu();
    this.deps.audio.audioScene('lobby');
    this.inputs.commands.clear();
    this.accumulator.reset();
    this.drawHUD = undefined;
    this.deps.loading.hide();
    this.deps.dom.clearHud();
    this.deps.dom.setGoDisabled(this.lost);
    if (end !== null) {
      try {
        const score =
          end.mode === 'duel' && session.selfSeat === 1
            ? [end.score[1] ?? 0, end.score[0] ?? 0]
            : [...end.score];
        this.deps.audio.snd(resultCue(score));
      } catch (error: unknown) {
        console.error(error);
      }
    }
    const ui = this.ui;
    if (ui === undefined) return;
    ui.lobby();
    ui.showOnline?.();
    this.notifyNaturalBreak();
  }

  /** Presentational teardown for aborted/failed/disconnected matches (no fake result). */
  private abortOnlineMatch(session: OnlineMatchSession): void {
    if (this.disposed || this.onlineMatch?.id !== session.id) return;
    this.onlineMatch = undefined;
    this.onlineConnectionNotice = null;
    this.syncNetworkNotice();
    try {
      session.playback.dispose();
    } catch (error: unknown) {
      console.error(error);
    }
    this.setBossMusic(false);
    this.state.enterMenu();
    this.deps.audio.audioScene('lobby');
    this.inputs.commands.clear();
    this.accumulator.reset();
    this.drawHUD = undefined;
    this.deps.loading.hide();
    this.deps.dom.clearHud();
    this.deps.dom.setGoDisabled(this.lost);
    const ui = this.ui;
    if (ui === undefined) return;
    ui.lobby();
    ui.showOnline?.();
  }

  private async onPreview(): Promise<void> {
    if (this.disposed || !this.ui || this.lost || this.state.mode !== 'menu') return;
    const hangarUi = this.ui;
    const ids = this.deps.hangarAssets(
      hangarUi.hero,
      hangarUi.options,
      this.deps.dom.isRailPreviewSelected(),
    );
    const key = ids.join('|');
    if (this.state.isPreviewCurrent(key)) return;
    const token = this.state.beginPreviewLoad();
    const { loading } = this.deps;
    this.deps.dom.setGoDisabled(true);
    this.deps.dom.setBodyLoading(true);
    if (!this.render) loading.show(t('app.loading.hangar'));
    try {
      await this.deps.resources.loadGroup('preview', ids, (progress) => {
        loading.update(progress);
      });
      if (!this.state.isCurrent(token)) return;
      if (!this.render) {
        try {
          this.render = this.deps.createView();
        } catch (error: unknown) {
          console.error(error);
          loading.hide();
          this.deps.dom.showTip(t('app.tip.webglRequired'));
          return;
        }
        this.start();
        this.deps.platform.ready();
      }
      if (this.disposed) return;
      this.state.completePreview(token, key);
      this.deps.dom.setGoDisabled(false);
      this.deps.dom.setBodyLoading(false);
      loading.hide();
    } catch (error: unknown) {
      if (this.state.isCurrent(token)) {
        loading.failure(error, () => {
          void this.onPreview();
        });
      }
    }
  }

  private contextLost(): void {
    if (this.disposed) return;
    this.lost = true;
    this.leave();
    this.deps.dom.setGoDisabled(true);
    this.deps.dom.showTip(t('app.tip.contextLost'));
  }

  private contextRestored(): void {
    if (this.disposed) return;
    this.lost = false;
    this.deps.dom.setGoDisabled(false);
    this.leave();
  }

  private readonly frame = (elapsed: number): void => {
    if (this.disposed) return;
    const mode = this.state.mode;
    const playing = mode === 'match' && !this.pause.isPaused;
    const render = this.render;
    if (!this.lost && render && (playing || (mode === 'menu' && this.state.isPreviewReady))) {
      this.time += elapsed;
      const onlineMatch = this.onlineMatch;
      if (playing && onlineMatch) {
        const playback = onlineMatch.playback;
        const steps = this.accumulator.advance(elapsed);
        for (let i = 0; i < steps; i += 1) {
          playback.step(FIXED_STEP_SECONDS, this.inputs.commands.consume());
        }
        this.setBossMusic(false);
        if (playback.finished) {
          this.finishOnlineMatch(onlineMatch);
          return;
        }
        const status = playback.status;
        if (
          status === 'aborted' ||
          status === 'failed' ||
          status === 'disconnected' ||
          status === 'disposed'
        ) {
          this.abortOnlineMatch(onlineMatch);
          return;
        }
      } else if (playing) {
        const active = required(this.match, 'match');
        const steps = this.accumulator.advance(elapsed);
        for (let i = 0; i < steps; i += 1) active.step(FIXED_STEP_SECONDS, this.inputs.commands.consume());
        const inBossFight = Boolean(
          active.snapshot.round?.siege &&
          active.snapshot.round.index === 5 &&
          active.snapshot.P.some((a) => a.robot === 'boss' && !a.dead),
        );
        this.setBossMusic(inBossFight);
        if (this.director) this.fieldFeedback = this.director.update(active.snapshot);
        if (active.finished) {
          this.state.enterMenu();
          this.setBossMusic(false);
          this.deps.audio.audioScene('lobby');
          this.inputs.commands.clear();
          const { score, trial } = active.snapshot;
          if (!trial) this.deps.audio.snd(resultCue(score));
          required(this.ui, 'hangar UI').finish(active.snapshot);
          this.director = undefined;
          this.fieldFeedback = undefined;
          active.dispose();
          this.notifyNaturalBreak();
        }
      }
      const state: ViewState = this.match?.snapshot ?? {};
      if (playing) {
        const battle: MatchState = this.onlineMatch
          ? this.onlineMatch.playback.snapshot
          : required(this.match, 'match').snapshot;
        const stride = render(battle, this.time, null);
        this.deps.audio.movement(battle.p, stride);
        const drawHUD = required(this.drawHUD, 'HUD painter');
        this.deps.dom.paintHud((context) => {
          drawHUD(context, battle, this.inputs.commands.aim, this.mute, this.fieldFeedback);
        });
      } else {
        const hangarUi = required(this.ui, 'hangar UI');
        render(state, this.time, hangarUi.hero, hangarUi.options);
        this.deps.dom.clearHud();
      }
      this.syncLiveCaption();
    }
  };

  private readonly frameFailed = (error: unknown): void => {
    if (this.disposed) return;
    console.error(error);
    this.leave();
    this.deps.dom.showTip(t('app.tip.graphicsError'));
    this.deps.dom.setGoDisabled(true);
  };
}
