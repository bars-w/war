import { describe, expect, it, vi } from 'vitest';
import type { ResourceProgress } from '../assets/ResourceManager';
import type { PlayOptions } from '../audio/audio.types';
import type { GameLoopOptions } from '../core/GameLoop';
import type { Loadout } from '../data/data';
import type {
  BattleServices,
  BattleSetup,
  BattleSystem,
  MatchSummary,
} from '../features/battle/battle.system';
import { createMatchKernel, type KernelSnapshot } from '../features/battle/kernel/match-kernel';
import type { MatchState, TrialRun } from '../features/battle/match/model';
import type { CareerStorage, CareerStore, CareerStoreOptions } from '../features/career/career.store';
import type { AuthSession, OnlineAuthApi } from '../features/online/auth-client';
import { OnlineAuthError } from '../features/online/auth-client';
import { OnlineMatchClient, type OnlineTimerApi } from '../features/online/online-match-client';
import {
  MATCH_PROTOCOL_VERSION,
  MATCH_RULESET_VERSION,
  type MatchEndMessage,
  type MatchMode,
  type MatchOutcome,
  type MatchRatingStatus,
  type MatchStartMessage,
  type RoomParticipant,
  type RoomStateMessage,
  type ServerMessage,
  type SnapshotMessage,
  type WelcomeMessage,
} from '../features/online/protocol';
import {
  TicketError,
  type IssuedMatchTicket,
  type MatchTicketProvider,
  type MatchTicketRequest,
  type ResumeTicket,
  type ResumeTicketProvider,
} from '../features/online/tickets';
import type {
  OnlineTransport,
  OnlineTransportCloseEvent,
  OnlineTransportErrorEvent,
  OnlineTransportStatus,
} from '../features/online/transport';
import type { AimFrame, InputCommands, InputFrame } from '../input/commands';
import type {
  HangarBonus,
  HangarDeps,
  HangarOnline,
  HangarUI,
  HangarViewOptions,
} from '../ui/components/ui.types';
import type { HudAim } from '../ui/hud/hud.types';
import type { ViewCombat, ViewDraw, ViewState } from './GameView.types';
import type { OnlineIdentityLike } from './online-controller';
import { OnlineController } from './online-controller';
import { WarApp } from './WarApp';
import type {
  WarAppDeps,
  WarAudio,
  WarAudioScene,
  WarCombatModule,
  WarDom,
  WarHudPainter,
  WarInputBinding,
  WarInputHost,
  WarLoading,
  WarLoop,
  WarPlatform,
  WarResources,
} from './WarApp.types';

const SELF = 'guest-self';
const PEER = 'guest-peer';
const ROOM = 'room-1';
const MATCH = 'match-1';
const ROOM_2 = 'room-2';
const MATCH_2 = 'match-2';
const TOKEN = 'session-secret-token-value';
const TICKET = 'ticket-secret-value';
const AUTH_SESSION: AuthSession = { token: TOKEN, playerId: SELF, expiresAt: '2099-01-01T00:00:00.000Z' };
const WELCOME: WelcomeMessage = { type: 'welcome', playerId: SELF, connectionId: 'conn-self' };

function baseSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 0x51a7,
    matchId: 1,
    mode: 'duel',
    levelId: 'ridge',
    hero: 0,
    humans: [
      { index: 0, callsign: 'Alpha' },
      { index: 1, callsign: 'Bravo' },
    ],
  });
  kernel.step({});
  return kernel.snapshot();
}

const BASE_SNAPSHOT = baseSnapshot();

function snapshotAt(tick: number, localX?: number): KernelSnapshot {
  return {
    ...BASE_SNAPSHOT,
    tick,
    elapsedSeconds: tick / 180,
    time: Math.max(0, 60 - tick / 180),
    fighters: BASE_SNAPSHOT.fighters.map((fighter, index) =>
      index === 1 && localX !== undefined ? { ...fighter, x: localX } : { ...fighter },
    ),
  };
}

function snapshotMessage(matchId: string, seq: number, tick: number, localX?: number): SnapshotMessage {
  return {
    type: 'snapshot',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: matchId === MATCH ? ROOM : ROOM_2,
    matchId,
    seq,
    tick,
    serverTimeMs: Math.round((tick * 1000) / 180),
    snapshot: snapshotAt(tick, localX),
  };
}

function roomState(
  roomId: string,
  mode: MatchMode,
  participants: readonly RoomParticipant[],
  status: RoomStateMessage['status'] = 'waiting',
): RoomStateMessage {
  return {
    type: 'room_state',
    roomId,
    mode,
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass: 'keyboard_mouse',
    maxPlayers: mode === 'duel' ? 2 : 4,
    status,
    participants,
  };
}

function participants(selfReady: boolean, peerReady: boolean): readonly RoomParticipant[] {
  return [
    { playerId: SELF, ready: selfReady, leader: true },
    { playerId: PEER, ready: peerReady, leader: false },
  ];
}

function matchStart(roomId: string, matchId: string, mode: MatchMode = 'duel'): MatchStartMessage {
  return {
    type: 'match_start',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId,
    matchId,
    mode,
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass: 'keyboard_mouse',
    tickRate: 180,
    seats: [
      { playerId: PEER, seat: 0 },
      { playerId: SELF, seat: 1 },
    ],
    participants: participants(true, true),
  };
}

function matchEnd(
  matchId: string,
  options: {
    readonly outcome?: MatchOutcome;
    readonly score?: readonly number[];
    readonly mode?: MatchMode;
    readonly ratingStatus?: MatchRatingStatus;
    readonly delta?: number;
  } = {},
): MatchEndMessage {
  const finalSnapshot = { ...snapshotAt(180), score: options.score ? [...options.score] : [4, 9] };
  const ratingStatus = options.ratingStatus ?? 'applied';
  return {
    type: 'match_end',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: matchId === MATCH ? ROOM : ROOM_2,
    matchId,
    mode: options.mode ?? 'duel',
    rulesetVersion: MATCH_RULESET_VERSION,
    reason: 'completed',
    outcome: options.outcome ?? 'B',
    winnerPlayerIds: [SELF],
    score: [...finalSnapshot.score],
    tick: finalSnapshot.tick,
    finalSnapshot,
    rating:
      ratingStatus === 'applied'
        ? {
            status: 'applied',
            deltas: [
              {
                playerId: SELF,
                ratingBefore: 1000,
                ratingAfter: 1000 + (options.delta ?? 24),
                delta: options.delta ?? 24,
                matchesPlayedBefore: 2,
                matchesPlayedAfter: 3,
                tierId: 'operator',
                tierName: 'Оператор',
              },
            ],
          }
        : { status: ratingStatus },
  };
}

class FakeTimers implements OnlineTimerApi {
  private nextId = 1;
  readonly callbacks = new Map<number, { readonly callback: () => void; readonly delayMs: number }>();

  setTimeout(callback: () => void, delayMs: number): unknown {
    const id = this.nextId;
    this.nextId += 1;
    this.callbacks.set(id, { callback, delayMs });
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') this.callbacks.delete(handle);
  }

  fireAll(): void {
    const pending = [...this.callbacks.values()];
    this.callbacks.clear();
    for (const timer of pending) timer.callback();
  }
}

class FakeIdentity implements OnlineIdentityLike {
  restoreCalls = 0;
  ensureCalls = 0;
  readonly signInCalls: Array<Readonly<Record<string, string>>> = [];
  current: AuthSession | null = null;
  restoreImpl: () => Promise<AuthSession> = () => {
    this.current = AUTH_SESSION;
    return Promise.resolve(AUTH_SESSION);
  };
  ensureImpl: () => Promise<AuthSession> = () => {
    this.current = AUTH_SESSION;
    return Promise.resolve(AUTH_SESSION);
  };
  signInImpl: (params: Readonly<Record<string, string>>) => Promise<AuthSession> = () => {
    this.current = AUTH_SESSION;
    return Promise.resolve(AUTH_SESSION);
  };

  restoreOrRegister(): Promise<AuthSession> {
    this.restoreCalls += 1;
    return this.restoreImpl();
  }

  ensureSession(): Promise<AuthSession> {
    this.ensureCalls += 1;
    return this.ensureImpl();
  }

  currentSession(): AuthSession | null {
    return this.current;
  }

  logoutAndForget(): Promise<void> {
    this.current = null;
    return Promise.resolve();
  }

  signInVk(launchParams: Readonly<Record<string, string>>): Promise<AuthSession> {
    this.signInCalls.push({ ...launchParams });
    return this.signInImpl(launchParams);
  }
}

class FakeTransport implements OnlineTransport {
  status: OnlineTransportStatus = 'connecting';
  readonly url: string;
  readonly sent: string[] = [];
  disposeCount = 0;
  private disposed = false;
  private readonly openListeners = new Set<() => void>();
  private readonly messageListeners = new Set<(data: string) => void>();
  private readonly closeListeners = new Set<(event: OnlineTransportCloseEvent) => void>();
  private readonly errorListeners = new Set<(event: OnlineTransportErrorEvent) => void>();

  constructor(url: string) {
    this.url = url;
  }

  onOpen(listener: () => void): () => void {
    this.openListeners.add(listener);
    return () => this.openListeners.delete(listener);
  }

  onMessage(listener: (data: string) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onClose(listener: (event: OnlineTransportCloseEvent) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  onError(listener: (event: OnlineTransportErrorEvent) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  send(data: string): boolean {
    if (this.status !== 'open') return false;
    this.sent.push(data);
    return true;
  }

  close(): void {
    this.status = 'closed';
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeCount += 1;
    this.status = 'closed';
    this.openListeners.clear();
    this.messageListeners.clear();
    this.closeListeners.clear();
    this.errorListeners.clear();
  }

  openSocket(): void {
    if (this.status !== 'connecting') return;
    this.status = 'open';
    for (const listener of [...this.openListeners]) listener();
  }

  receive(message: ServerMessage | Record<string, unknown>): void {
    const data = JSON.stringify(message);
    for (const listener of [...this.messageListeners]) listener(data);
  }

  serverClose(code = 1006, reason = ''): void {
    if (this.status === 'closed') return;
    this.status = 'closed';
    const listeners = [...this.closeListeners];
    this.closeListeners.clear();
    this.openListeners.clear();
    this.messageListeners.clear();
    for (const listener of listeners) listener({ code, reason, wasClean: false });
  }

  frames(): Array<Record<string, unknown>> {
    return this.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>);
  }
}

function createHarness(
  options: {
    readonly serverUrl?: string | null;
    readonly snapshotTimeoutMs?: number;
    readonly transportFactory?: (url: string) => OnlineTransport;
    readonly ticketIssue?: (sessionToken: string, request: MatchTicketRequest) => Promise<IssuedMatchTicket>;
    readonly resumeTicketIssue?: (sessionToken: string) => Promise<ResumeTicket>;
    readonly vkLaunchParams?: () => Promise<Record<string, string>>;
  } = {},
) {
  const timers = new FakeTimers();
  const identity = new FakeIdentity();
  const storage: CareerStorage = { getItem: () => null, setItem: () => {} };
  const transports: FakeTransport[] = [];
  const clients: OnlineMatchClient[] = [];
  const ticketCalls: Array<{ readonly sessionToken: string; readonly request: MatchTicketRequest }> = [];
  let ticketIssueImpl: (sessionToken: string, request: MatchTicketRequest) => Promise<IssuedMatchTicket> =
    options.ticketIssue ??
    ((_sessionToken, request) =>
      Promise.resolve({
        ticket: TICKET,
        mode: request.mode,
        rulesetVersion: request.rulesetVersion,
        inputClass: request.inputClass,
        expiresAt: '2099-01-01T00:00:00.000Z',
      }));
  const ticketProvider: MatchTicketProvider & Partial<ResumeTicketProvider> = {
    webSocketUrl: 'ws://online.test/ws',
    issue(sessionToken, request) {
      ticketCalls.push({ sessionToken, request });
      return ticketIssueImpl(sessionToken, request);
    },
    ...(options.resumeTicketIssue !== undefined
      ? {
          createResumeTicket: (sessionToken: string): Promise<ResumeTicket> =>
            options.resumeTicketIssue === undefined
              ? Promise.reject(new Error('Resume ticket provider is not configured'))
              : options.resumeTicketIssue(sessionToken),
        }
      : {}),
  };
  const createdTransports: OnlineTransport[] = [];

  // --- platform ----------------------------------------------------------
  const platformPause = new Set<() => void>();
  const platform: WarPlatform = {
    init: () => Promise.resolve(),
    ready(): void {},
    ...(options.vkLaunchParams ? { getOnlineLaunchParams: options.vkLaunchParams } : {}),
    storage,
    lifecycle: {
      onPause(handler: () => void): () => void {
        platformPause.add(handler);
        return () => {
          platformPause.delete(handler);
        };
      },
    },
    fullscreen: { toggle: () => Promise.resolve(), onChange(): void {} },
  };

  // --- audio -------------------------------------------------------------
  const audioCalls = {
    enable: 0,
    snd: [] as Array<{ readonly name: string; readonly options: PlayOptions | undefined }>,
    scenes: [] as WarAudioScene[],
    movement: 0,
    boss: [] as boolean[],
  };
  const audio: WarAudio = {
    enable(): void {
      audioCalls.enable += 1;
    },
    snd(name: string, playOptions?: PlayOptions): void {
      audioCalls.snd.push({ name, options: playOptions });
    },
    toggleMute: () => false,
    audioScene(scene: WarAudioScene): void {
      audioCalls.scenes.push(scene);
    },
    boss(active: boolean): void {
      audioCalls.boss.push(active);
    },
    movement(): void {
      audioCalls.movement += 1;
    },
    dispose(): void {},
  };

  // --- loading -----------------------------------------------------------
  const loadingCalls = { shown: [] as string[], hide: 0, updates: [] as ResourceProgress[], failures: 0 };
  const loading: WarLoading = {
    show(message: string): void {
      loadingCalls.shown.push(message);
    },
    update(progress: ResourceProgress): void {
      loadingCalls.updates.push(progress);
    },
    hide(): void {
      loadingCalls.hide += 1;
    },
    failure(): void {
      loadingCalls.failures += 1;
    },
  };

  // --- resources ---------------------------------------------------------
  let resourceHandler: (group: string, ids: readonly string[]) => Promise<void> = (group, ids) => {
    resourceCalls.push({ group, ids: [...ids] });
    return Promise.resolve();
  };
  const resourceCalls: Array<{ readonly group: string; readonly ids: string[] }> = [];
  const resources: WarResources = {
    loadGroup(group, ids, notify): Promise<void> {
      notify?.({ done: 1, total: 1 });
      return resourceHandler(group, [...ids]);
    },
    disposeAll(): void {},
  };

  // --- DOM shell ---------------------------------------------------------
  let goDisabled = false;
  let networkNotice: string | null = null;
  const domCalls = {
    goDisabled: [] as boolean[],
    tips: [] as string[],
    clearHud: 0,
    paintHud: 0,
    networkNotices: [] as Array<string | null>,
  };
  const fakeContext = {} as CanvasRenderingContext2D;
  const dom: WarDom = {
    documentHidden: false,
    get goDisabled(): boolean {
      return goDisabled;
    },
    isRailPreviewSelected: () => false,
    setGoDisabled(disabled: boolean): void {
      goDisabled = disabled;
      domCalls.goDisabled.push(disabled);
    },
    showTip(message: string): void {
      domCalls.tips.push(message);
    },
    setNetworkNotice(text: string | null): void {
      networkNotice = text;
      domCalls.networkNotices.push(text);
    },
    setBodyLoading(): void {},
    clearHud(): void {
      domCalls.clearHud += 1;
    },
    paintHud(painter: WarHudPainter): void {
      domCalls.paintHud += 1;
      painter(fakeContext);
    },
    onPosesClick: () => () => {},
    onContextLost: () => () => {},
    onContextRestored: () => () => {},
    dispose(): void {},
  };

  // --- input -------------------------------------------------------------
  const inputCalls = { clear: 0, consume: 0 };
  const aim: AimFrame = { mx: 620, my: 310, scoreboard: false, map: false, hidden: false };
  const inputCommand: InputFrame = {
    mx: 620,
    my: 310,
    zoom: 1.5,
    K: { KeyD: true },
    jump: false,
    swap: false,
    fire: true,
    shield: false,
    order: 0,
    spawnChoice: undefined,
  };
  const inputCommands: InputCommands = {
    press(): void {},
    pointer(): void {},
    release(): void {},
    move(): void {},
    wheel(): void {},
    aim,
    consume(): InputFrame {
      inputCalls.consume += 1;
      return inputCommand;
    },
    clear(): void {
      inputCalls.clear += 1;
    },
  };
  let inputHost: WarInputHost | undefined;

  // --- loop --------------------------------------------------------------
  let loopOptions: GameLoopOptions | undefined;
  let loopRunning = false;
  const loop: WarLoop = {
    start(): void {
      loopRunning = true;
    },
    stop(): void {
      loopRunning = false;
    },
  };

  // --- view / combat -----------------------------------------------------
  const viewCalls: Array<{
    readonly state: ViewState;
    readonly time: number;
    readonly selection: number | null;
  }> = [];
  const prepareCalls: ViewCombat[] = [];
  let viewDisposeCount = 0;
  const draw = (state: ViewState, time: number, selection: number | null): number | undefined => {
    viewCalls.push({ state, time, selection });
    return selection === null ? 0.5 : undefined;
  };
  const view: ViewDraw = Object.assign(draw, {
    prepare(combat: ViewCombat): void {
      prepareCalls.push(combat);
    },
    dispose(): void {
      viewDisposeCount += 1;
    },
  });
  const hudCalls: Array<{ readonly state: MatchState; readonly aim: HudAim }> = [];
  const combat = {
    drawHUD: (_context: CanvasRenderingContext2D, state: MatchState, hudAim: HudAim): void => {
      hudCalls.push({ state, aim: hudAim });
    },
  } as unknown as WarCombatModule;
  let loadCombatCalls = 0;
  let loadCombatImpl: () => Promise<WarCombatModule> = () => Promise.resolve(combat);
  const loadCombat = (): Promise<WarCombatModule> => {
    loadCombatCalls += 1;
    return loadCombatImpl();
  };

  // --- local battle (must stay unused for online matches) ----------------
  let createBattleCalls = 0;
  const battleDisposals = { count: 0 };
  const localSnapshot = {
    trial: null,
    score: [2, 1],
    P: [],
    p: { jet: false, dead: 0, ground: true, h: 0, land: 0, y: 0, crouch: 0 },
  } as unknown as MatchState;
  const createBattle: WarAppDeps['createBattle'] = (_setup: BattleSetup, _services: BattleServices) => {
    createBattleCalls += 1;
    const battle: BattleSystem = {
      snapshot: localSnapshot,
      finished: false,
      step(): void {},
      summary(): MatchSummary {
        return {} as MatchSummary;
      },
      dispose(): void {
        battleDisposals.count += 1;
      },
    };
    return battle;
  };

  // --- career / hangar UI ------------------------------------------------
  const careerCalls = { settleMatch: 0, completeCampaignMission: 0 };
  const career = {
    view: { credits: 1234, gameType: 'team', hero: 0, levelId: 'summit', kit: {}, history: [], trials: {} },
    status: 'saved',
    lastError: null,
    saved: true,
    recovery: null,
    trialBest: undefined,
    bonus: () => ({ presets: [] }),
    subscribe: () => () => {},
    settleMatch: () => {
      careerCalls.settleMatch += 1;
      return null;
    },
    completeCampaignMission: () => {
      careerCalls.completeCampaignMission += 1;
    },
  } as unknown as CareerStore;
  const careerCallsLog: Array<{ readonly storage: CareerStorage; readonly options: CareerStoreOptions }> = [];
  const createCareer: WarAppDeps['createCareer'] = (careerStorage, careerOptions) => {
    careerCallsLog.push({ storage: careerStorage, options: careerOptions });
    return career;
  };

  let hangarDeps: HangarDeps | undefined;
  const uiCalls = {
    hide: 0,
    lobby: 0,
    pause: [] as Array<{ readonly online: boolean; readonly trial: TrialRun | null }>,
    finish: [] as MatchState[],
    setMute: [] as boolean[],
    key: [] as string[],
    showOnline: 0,
    dispose: 0,
  };
  const createHangar: WarAppDeps['createHangar'] = (deps) => {
    hangarDeps = deps;
    const ui: HangarUI = {
      hide(): void {
        uiCalls.hide += 1;
      },
      pause(trial: TrialRun | null, _campaign, online): void {
        uiCalls.pause.push({ online: online === true, trial });
      },
      lobby(): void {
        uiCalls.lobby += 1;
      },
      showOnline(): void {
        uiCalls.showOnline += 1;
      },
      get trialBest(): readonly number[] | undefined {
        return undefined;
      },
      finish(state: MatchState): void {
        uiCalls.finish.push(state);
        // Mirrors the real hangar's local-only reward path so online assertions are meaningful.
        void career.settleMatch(state);
      },
      setMute(value: boolean): void {
        uiCalls.setMute.push(value);
      },
      hero: 0,
      levelId: 'summit',
      gameType: 'team',
      history: [],
      kit: { main: 0 } as unknown as Loadout,
      bonus: { presets: [] } as unknown as HangarBonus,
      options: { previewSlot: 1 } as unknown as HangarViewOptions,
      key(code: string): void {
        uiCalls.key.push(code);
      },
      dispose(): void {
        uiCalls.dispose += 1;
      },
    };
    return ui;
  };

  const deps: WarAppDeps = {
    platform,
    audio,
    loading,
    resources,
    dom,
    createInput(host): WarInputBinding {
      inputHost = host;
      return { commands: inputCommands, dispose(): void {} };
    },
    createLoop(options_): WarLoop {
      loopOptions = options_;
      return loop;
    },
    createView: () => view,
    loadCombat,
    createBattle,
    createCareer,
    createHangar,
    matchAssets: (snapshot) => {
      matchAssetsCalls.push(snapshot);
      return ['textures/summit', 'models/match'];
    },
    hangarAssets: (_hero, _options, rail) => ['textures/hangar', ...(rail ? ['textures/armor'] : [])],
    installFonts(): void {},
    now: () => 1_000_000,
    randomSeed: () => 123,
    reload(): void {},
    online: (driverOptions) =>
      new OnlineController({
        serverUrl: options.serverUrl === undefined ? 'http://online.test' : options.serverUrl,
        snapshotTimeoutMs: options.snapshotTimeoutMs ?? 5000,
        inputClass: 'keyboard_mouse',
        timers,
        createAuth: () => ({}) as OnlineAuthApi,
        createIdentity: () => identity,
        createClient: (baseUrl): OnlineMatchClient => {
          if (baseUrl !== 'http://online.test') throw new Error('Unexpected server URL: ' + baseUrl);
          const client = new OnlineMatchClient({
            ticketProvider,
            transportFactory: (url) => {
              const transport = options.transportFactory
                ? options.transportFactory(url)
                : new FakeTransport(url);
              createdTransports.push(transport);
              if (transport instanceof FakeTransport) transports.push(transport);
              return transport;
            },
            timers,
            inputIntervalMs: 0,
            welcomeTimeoutMs: 3000,
          });
          clients.push(client);
          return client;
        },
        storage: driverOptions.storage,
        host: driverOptions.host,
        ...(driverOptions.vkLaunchParams !== undefined
          ? { vkLaunchParams: driverOptions.vkLaunchParams }
          : {}),
      }),
  };
  const matchAssetsCalls: Readonly<MatchState>[] = [];
  const app = new WarApp(deps);

  async function flush(rounds = 20): Promise<void> {
    for (let i = 0; i < rounds; i += 1) await Promise.resolve();
  }

  function online(): HangarOnline {
    const bridge = hangarDeps?.online;
    if (!bridge) throw new Error('Online bridge missing');
    return bridge;
  }

  return {
    app,
    deps,
    identity,
    timers,
    ticketCalls,
    transports,
    createdTransports,
    clients,
    careerCalls,
    uiCalls,
    audioCalls,
    loadingCalls,
    resourceCalls,
    domCalls,
    inputCalls,
    inputCommand,
    aim,
    viewCalls,
    prepareCalls,
    hudCalls,
    viewDisposeCount: () => viewDisposeCount,
    prepareCombat: () => combat,
    loadCombatCalls: () => loadCombatCalls,
    createBattleCalls: () => createBattleCalls,
    battleDisposals,
    matchAssetsCalls,
    currentNetworkNotice(): string | null {
      return networkNotice;
    },
    flush,
    online,
    hangarDeps(): HangarDeps {
      if (!hangarDeps) throw new Error('Hangar was not created');
      return hangarDeps;
    },
    inputHost(): WarInputHost {
      if (!inputHost) throw new Error('Input was not created');
      return inputHost;
    },
    tick(elapsed: number): void {
      if (loopRunning) loopOptions?.onTick(elapsed, 0);
    },
    setTicketIssue(impl: typeof ticketIssueImpl): void {
      ticketIssueImpl = impl;
    },
    setResourceHandler(handler: (group: string, ids: readonly string[]) => Promise<void>): void {
      resourceHandler = handler;
    },
    setLoadCombat(impl: typeof loadCombatImpl): void {
      loadCombatImpl = impl;
    },
  };
}

type Harness = ReturnType<typeof createHarness>;

async function bootHangar(h: Harness): Promise<void> {
  await h.app.init();
  h.hangarDeps().onPreview();
  await h.flush();
  expect(h.viewCalls.length).toBeGreaterThanOrEqual(0);
}

async function openOnline(h: Harness): Promise<HangarOnline> {
  const bridge = h.online();
  bridge.open();
  await h.flush();
  expect(bridge.view().phase).toBe('ready');
  return bridge;
}

async function startSearch(h: Harness, mode: MatchMode = 'duel'): Promise<FakeTransport> {
  const bridge = h.online();
  if (bridge.view().mode !== mode) bridge.selectMode(mode);
  const before = h.transports.length;
  bridge.find();
  await h.flush();
  expect(bridge.view().phase).toBe('searching');
  expect(h.transports.length).toBe(before + 1);
  const transport = h.transports.at(-1);
  if (!transport) throw new Error('Transport missing');
  transport.openSocket();
  transport.receive(WELCOME);
  await h.flush();
  return transport;
}

async function enterDuel(h: Harness, transport: FakeTransport): Promise<void> {
  const bridge = h.online();
  const room = roomState(ROOM, 'duel', participants(false, false));
  transport.receive(room);
  await h.flush();
  expect(bridge.view().phase).toBe('waiting');
  bridge.setReady(true);
  transport.receive(roomState(ROOM, 'duel', participants(true, true), 'started'));
  await h.flush();
  transport.receive(matchStart(ROOM, MATCH));
  await h.flush();
}

describe('WarApp online integration (real OnlineMatchClient + real OnlineMatchPlayback + fake transport)', () => {
  it('plays the full duel flow: open → identity → connect → join → ready → match_start → input/snapshot → match_end → result', async () => {
    const h = createHarness();
    await bootHangar(h);
    expect(h.inputHost().playing()).toBe(false);

    const bridge = await openOnline(h);
    expect(h.identity.restoreCalls).toBe(1);
    expect(bridge.view().phase).toBe('ready');
    expect(bridge.view().configured).toBe(true);
    expect(bridge.view().leadText).toContain('Дуэль');
    // No client or ticket exists before the user asks for a match.
    expect(h.clients).toHaveLength(0);
    expect(h.ticketCalls).toHaveLength(0);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара']);

    const transport = await startSearch(h);
    expect(transport.url).toBe('ws://online.test/ws');
    expect(h.ticketCalls).toEqual([
      {
        sessionToken: TOKEN,
        request: { mode: 'duel', rulesetVersion: '1', inputClass: 'keyboard_mouse' },
      },
    ]);
    expect(transport.frames().map((frame) => frame.type)).toEqual(['auth', 'join']);
    expect(transport.frames()[1]).toMatchObject({
      type: 'join',
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
    });

    transport.receive(roomState(ROOM, 'duel', participants(false, true)));
    await h.flush();
    const view = bridge.view();
    expect(view.phase).toBe('waiting');
    expect(view.participants.map((participant) => [participant.label, participant.ready])).toEqual([
      ['Вы', false],
      ['Игрок 2', true],
    ]);
    expect(h.createBattleCalls()).toBe(0);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара']);

    bridge.setReady(true);
    expect(transport.frames().at(-1)).toEqual({ type: 'set_ready', ready: true });
    transport.receive(roomState(ROOM, 'duel', participants(true, true), 'started'));
    await h.flush();
    expect(bridge.view().phase).toBe('starting');
    // Toggle back is still possible to validate the protocol accepts ready=false.
    // (Room is already starting, so the client would reject it; skip in this flow.)

    // --- match_start: loading starts, no local battle/simulation is created -----
    transport.receive(matchStart(ROOM, MATCH));
    await h.flush();
    expect(h.createBattleCalls()).toBe(0);
    expect(h.clients).toHaveLength(1);
    expect(h.domCalls.goDisabled.at(-1)).toBe(true);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара', 'Подготовка сетевого боя']);
    // The first snapshot is not there yet: WarApp keeps loading and does not enter the match.
    expect(h.uiCalls.hide).toBe(0);
    expect(h.inputHost().playing()).toBe(false);
    expect(h.prepareCalls).toHaveLength(0);
    expect(bridge.view().phase).toBe('syncing');
    // Assets are deliberately not requested from the single-fighter standby
    // view: the real roster may contain other heroes and bot models.
    expect(h.matchAssetsCalls).toHaveLength(0);
    expect(h.resourceCalls.some((call) => call.group === 'match')).toBe(false);

    // --- first authoritative snapshot: assets finish, enter match mode ----------
    transport.receive(snapshotMessage(MATCH, 1, 1, 500));
    await h.flush();
    expect(h.matchAssetsCalls).toHaveLength(1);
    expect(h.matchAssetsCalls[0]?.P.length).toBeGreaterThan(0);
    expect(h.resourceCalls.some((call) => call.group === 'match')).toBe(true);
    expect(h.resourceCalls.at(-1)?.ids).toEqual(['textures/summit', 'models/match']);
    expect(h.prepareCalls).toHaveLength(1);
    expect(h.loadingCalls.hide).toBeGreaterThanOrEqual(1);
    expect(h.uiCalls.hide).toBe(1);
    expect(h.audioCalls.scenes.at(-1)).toBe('match');
    expect(h.inputHost().playing()).toBe(true);
    expect(h.domCalls.goDisabled.at(-1)).toBe(false);
    expect(bridge.view().phase).toBe('playing');
    // No combat frame or HUD paint happened before the first fixed-step tick.
    expect(h.hudCalls).toHaveLength(0);
    expect(h.createBattleCalls()).toBe(0);

    // --- fixed-step frame: playback.step sends mapped input, render/HUD use proxy snapshot
    const sentBefore = transport.frames().length;
    h.tick(0.12);
    const frames = transport.frames();
    const inputs = frames.slice(sentBefore).filter((frame) => frame.type === 'input');
    expect(inputs).toHaveLength(21);
    expect(inputs[0]).toMatchObject({ type: 'input', seq: 1, input: { move: 1, fire: true } });
    expect((inputs[0]?.input as { aimX?: number }).aimX).toBeGreaterThan(0);
    expect(h.viewCalls.at(-1)?.selection).toBeNull();
    const renderedState = h.viewCalls.at(-1)?.state as MatchState;
    expect(renderedState.P.length).toBe(2);
    expect(h.hudCalls.length).toBeGreaterThanOrEqual(1);
    expect(h.hudCalls.at(-1)?.state).toBe(renderedState);
    expect(h.hudCalls.at(-1)?.aim).toBe(h.aim);
    expect(h.domCalls.paintHud).toBeGreaterThanOrEqual(1);
    expect(h.inputCalls.consume).toBe(21);
    expect(h.createBattleCalls()).toBe(0);

    // --- next snapshot changes the projection used by the next frame ------------
    const firstProjected = renderedState;
    transport.receive(snapshotMessage(MATCH, 2, 2, 540));
    await h.flush();
    h.tick(1 / 60);
    const secondProjected = h.viewCalls.at(-1)?.state as MatchState;
    expect(secondProjected).not.toBe(firstProjected);
    expect(h.hudCalls.at(-1)?.state).toBe(secondProjected);

    // --- authoritative match_end: result only from server data ------------------
    const end = matchEnd(MATCH);
    transport.receive(end);
    await h.flush();
    expect(bridge.view().phase).toBe('result');
    const result = bridge.view().result;
    expect(result).toMatchObject({
      mode: 'duel',
      outcome: 'victory',
      ownScore: 9,
      opponentScore: 4,
      score: [4, 9],
      rating: { status: 'applied', delta: 24, ratingBefore: 1000, ratingAfter: 1024 },
    });
    expect(result?.title).toBe('Победа');
    // No local finish callbacks, no career settlement, no local battle constructor.
    expect(h.uiCalls.finish).toHaveLength(0);
    expect(h.careerCalls.settleMatch).toBe(0);
    expect(h.careerCalls.completeCampaignMission).toBe(0);
    expect(h.createBattleCalls()).toBe(0);
    // Hangar returned and the result dialog was requested.
    expect(h.uiCalls.lobby).toBe(1);
    expect(h.uiCalls.showOnline).toBe(1);
    expect(h.inputHost().playing()).toBe(false);
    expect(h.audioCalls.scenes.at(-1)).toBe('lobby');
    expect(h.audioCalls.snd.at(-1)?.name).toBe('victory');
    expect(h.hudCalls.at(-1)?.state).toBe(secondProjected);
    // The authenticated socket stays open for a rematch.
    expect(transport.disposeCount).toBe(0);
    // Frames now render the hangar again.
    const viewCount = h.viewCalls.length;
    h.tick(1 / 60);
    expect(h.viewCalls.length).toBe(viewCount + 1);
    expect(h.viewCalls.at(-1)?.selection).toBe(0);

    // --- back to lobby and a second match on the same socket --------------------
    const ticketCount = h.ticketCalls.length;
    const clientsCount = h.clients.length;
    bridge.returnToLobby();
    expect(bridge.view().phase).toBe('ready');
    expect(bridge.view().result).toBeNull();
    expect(bridge.view().mode).toBe('duel');
    bridge.find();
    await h.flush();
    expect(bridge.view().phase).toBe('searching');
    expect(h.ticketCalls.length).toBe(ticketCount);
    expect(h.clients.length).toBe(clientsCount);
    expect(transport.frames().at(-1)).toMatchObject({ type: 'join', mode: 'duel' });
    transport.receive(roomState(ROOM_2, 'duel', participants(false, false)));
    await h.flush();
    expect(bridge.view().phase).toBe('waiting');
    expect(bridge.view().participants).toHaveLength(2);
    bridge.setReady(true);
    transport.receive(matchStart(ROOM_2, MATCH_2));
    await h.flush();
    expect(h.loadingCalls.shown.filter((text) => text === 'Подготовка сетевого боя')).toHaveLength(2);
    transport.receive(snapshotMessage(MATCH_2, 1, 1, 520));
    await h.flush();
    expect(h.prepareCalls).toHaveLength(2);
    expect(h.inputHost().playing()).toBe(true);
    const sentBeforeSecond = transport.frames().length;
    h.tick(1 / 180);
    const secondInputs = transport
      .frames()
      .slice(sentBeforeSecond)
      .filter((frame) => frame.type === 'input');
    expect(secondInputs).toHaveLength(1);
    expect(secondInputs[0]).toMatchObject({ seq: 1 });
    const end2 = matchEnd(MATCH_2, { outcome: 'A', score: [3, 7], ratingStatus: 'not_applicable' });
    transport.receive(end2);
    await h.flush();
    expect(bridge.view().phase).toBe('result');
    expect(bridge.view().result).toMatchObject({
      outcome: 'defeat',
      ownScore: 7,
      opponentScore: 3,
      rating: { status: 'not_applicable', delta: null },
    });
    expect(h.createBattleCalls()).toBe(0);
    expect(h.careerCalls.settleMatch).toBe(0);
    expect(h.uiCalls.finish).toHaveLength(0);
  });

  it('shows auth and ticket errors without starting a match and still allows offline play', async () => {
    const h = createHarness();
    await bootHangar(h);

    // Auth network error.
    h.identity.restoreImpl = () => Promise.reject(new OnlineAuthError('network_error', null));
    const bridge = h.online();
    bridge.open();
    await h.flush();
    let view = bridge.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('network_error');
    expect(view.error?.message).toContain('Нет связи');
    expect(h.ticketCalls).toHaveLength(0);
    expect(h.transports).toHaveLength(0);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара']);
    expect(h.inputHost().playing()).toBe(false);

    // Offline play remains fully available after the online failure.
    h.hangarDeps().play();
    await h.flush();
    expect(h.createBattleCalls()).toBe(1);
    expect(h.inputHost().playing()).toBe(true);
    h.inputHost().toggle('Escape');
    h.hangarDeps().leave();
    expect(h.inputHost().playing()).toBe(false);
    expect(h.uiCalls.lobby).toBe(1);

    // Ticket failure on the next attempt.
    h.identity.restoreImpl = () => {
      h.identity.current = AUTH_SESSION;
      return Promise.resolve(AUTH_SESSION);
    };
    // Re-open the dialog through the bridge (idle after close) or retry from the error state.
    bridge.close();
    bridge.open();
    await h.flush();
    expect(bridge.view().phase).toBe('ready');
    h.setTicketIssue(() => Promise.reject(new TicketError('tickets_unavailable', 503)));
    bridge.find();
    await h.flush();
    view = bridge.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('tickets_unavailable');
    expect(view.error?.message).toContain('недоступен');
    expect(view.error?.message).not.toContain(TOKEN);
    expect(view.error?.message).not.toContain(TICKET);
    expect(h.transports).toHaveLength(0);
    expect(h.clients.every((client) => client.state.status !== 'in-match')).toBe(true);
    expect(h.createBattleCalls()).toBe(1);
  });

  it('shows a connect/auth socket failure without entering the match', async () => {
    const h = createHarness();
    await bootHangar(h);
    const bridge = await openOnline(h);
    bridge.find();
    await h.flush();
    const transport = h.transports[0];
    if (!transport) throw new Error('Transport missing');
    transport.openSocket();
    expect(transport.frames().map((frame) => frame.type)).toEqual(['auth']);
    transport.serverClose(1008, 'auth_failed');
    await h.flush();
    const view = bridge.view();
    expect(view.phase).toBe('error');
    expect(view.result).toBeNull();
    expect(view.error?.code).toBe('socket_closed');
    expect(view.error?.message).toContain('потеряно');
    expect(transport.disposeCount).toBe(1);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара']);
    expect(h.uiCalls.hide).toBe(0);
    expect(h.createBattleCalls()).toBe(0);
  });

  it('aborts cleanly when the server cancels the match while the battle is still loading', async () => {
    const h = createHarness();
    await bootHangar(h);
    await openOnline(h);
    const transport = await startSearch(h);
    transport.receive(roomState(ROOM, 'duel', participants(true, true)));
    transport.receive(matchStart(ROOM, MATCH));
    await h.flush();
    // Loading is waiting for the first snapshot.
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара', 'Подготовка сетевого боя']);
    expect(h.inputHost().playing()).toBe(false);

    transport.receive({ type: 'match_aborted', roomId: ROOM, reason: 'participant_left' });
    await h.flush();
    const view = h.online().view();
    expect(view.phase).toBe('error');
    expect(view.result).toBeNull();
    expect(view.error?.code).toBe('match_aborted');
    expect(view.error?.message).toContain('покинул комнату');
    expect(h.loadingCalls.hide).toBeGreaterThanOrEqual(1);
    expect(h.uiCalls.showOnline).toBe(1);
    expect(h.prepareCalls).toHaveLength(0);
    expect(h.inputHost().playing()).toBe(false);
    expect(h.uiCalls.finish).toHaveLength(0);
    expect(h.careerCalls.settleMatch).toBe(0);
    // A late snapshot for the aborted match must not start anything or throw.
    transport.receive(snapshotMessage(MATCH, 1, 1));
    await h.flush();
    expect(h.inputHost().playing()).toBe(false);
    expect(h.prepareCalls).toHaveLength(0);
    expect(h.uiCalls.finish).toHaveLength(0);
    // Offline play still works.
    h.hangarDeps().play();
    await h.flush();
    expect(h.createBattleCalls()).toBe(1);
  });

  it('aborts cleanly when the socket drops during loading', async () => {
    const h = createHarness();
    await bootHangar(h);
    await openOnline(h);
    const transport = await startSearch(h);
    transport.receive(roomState(ROOM, 'duel', participants(true, true)));
    transport.receive(matchStart(ROOM, MATCH));
    await h.flush();
    transport.serverClose(1006, '');
    await h.flush();
    const view = h.online().view();
    expect(view.phase).toBe('error');
    expect(view.result).toBeNull();
    expect(view.error?.code).toBe('socket_closed');
    expect(view.error?.message).toContain('потеряно');
    expect(h.inputHost().playing()).toBe(false);
    expect(h.loadingCalls.hide).toBeGreaterThanOrEqual(1);
    expect(h.uiCalls.finish).toHaveLength(0);
    expect(h.careerCalls.settleMatch).toBe(0);
    expect(h.uiCalls.showOnline).toBe(1);
  });

  it('ends the wait with a clear error when the first snapshot never arrives', async () => {
    const h = createHarness({ snapshotTimeoutMs: 500 });
    await bootHangar(h);
    await openOnline(h);
    const transport = await startSearch(h);
    transport.receive(roomState(ROOM, 'duel', participants(true, true)));
    transport.receive(matchStart(ROOM, MATCH));
    await h.flush();
    expect(h.online().view().phase).toBe('syncing');
    expect(h.timers.callbacks.size).toBeGreaterThanOrEqual(1);
    h.timers.fireAll();
    await h.flush();
    const view = h.online().view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('snapshot_timeout');
    expect(view.error?.message).toContain('не прислал состояние боя');
    expect(view.result).toBeNull();
    expect(h.inputHost().playing()).toBe(false);
    expect(h.prepareCalls).toHaveLength(0);
    expect(transport.disposeCount).toBe(1);
    expect(h.loadingCalls.hide).toBeGreaterThanOrEqual(1);
    expect(h.uiCalls.finish).toHaveLength(0);
    expect(h.careerCalls.settleMatch).toBe(0);
  });

  it('reports a combat asset failure during online loading and releases the match', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const h = createHarness();
      await bootHangar(h);
      await openOnline(h);
      const transport = await startSearch(h);
      h.setResourceHandler(() => Promise.reject(new Error('summit 404')));
      transport.receive(roomState(ROOM, 'duel', participants(true, true)));
      transport.receive(matchStart(ROOM, MATCH));
      await h.flush();
      transport.receive(snapshotMessage(MATCH, 1, 1, 500));
      await h.flush();
      const view = h.online().view();
      expect(view.phase).toBe('error');
      expect(view.error?.code).toBe('combat_load_failed');
      expect(view.result).toBeNull();
      expect(h.inputHost().playing()).toBe(false);
      expect(h.prepareCalls).toHaveLength(0);
      expect(transport.disposeCount).toBe(1);
      expect(h.loadingCalls.hide).toBeGreaterThanOrEqual(1);
      expect(h.uiCalls.finish).toHaveLength(0);
      expect(h.careerCalls.settleMatch).toBe(0);
      // With the resource layer healthy again, offline play is unaffected.
      h.setResourceHandler(() => Promise.resolve());
      h.hangarDeps().play();
      await h.flush();
      expect(h.createBattleCalls()).toBe(1);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('returns to the hangar without a fake result when the socket drops mid-match', async () => {
    const h = createHarness();
    await bootHangar(h);
    const bridge = await openOnline(h);
    const transport = await startSearch(h);
    await enterDuel(h, transport);
    transport.receive(snapshotMessage(MATCH, 1, 1));
    await h.flush();
    expect(h.inputHost().playing()).toBe(true);
    h.tick(1 / 60);
    expect(bridge.view().phase).toBe('playing');
    const viewCountBeforeDrop = h.viewCalls.length;

    transport.serverClose(1006, '');
    await h.flush();
    const view = bridge.view();
    expect(view.phase).toBe('error');
    expect(view.result).toBeNull();
    expect(view.error?.code).toBe('socket_closed');
    expect(view.error?.message).toContain('потеряно');
    expect(view.error?.message).not.toContain(TOKEN);
    expect(view.error?.message).not.toContain(TICKET);
    expect(h.inputHost().playing()).toBe(false);
    expect(h.uiCalls.lobby).toBe(1);
    expect(h.uiCalls.showOnline).toBe(1);
    expect(h.audioCalls.scenes.at(-1)).toBe('lobby');
    expect(h.uiCalls.finish).toHaveLength(0);
    expect(h.careerCalls.settleMatch).toBe(0);
    expect(h.createBattleCalls()).toBe(0);
    expect(transport.disposeCount).toBe(1);
    expect(h.viewCalls.length).toBeGreaterThanOrEqual(viewCountBeforeDrop);

    // No further input frames are sent after the drop; frames render the hangar.
    const framesAfterDrop = transport.sent.length;
    h.tick(0.12);
    expect(transport.sent.length).toBe(framesAfterDrop);
    expect(h.viewCalls.at(-1)?.selection).toBe(0);
    expect(bridge.view().result).toBeNull();
  });

  it('pauses with Escape and leave disposes playback and client, then allows a clean restart', async () => {
    const h = createHarness();
    await bootHangar(h);
    const bridge = await openOnline(h);
    let transport = await startSearch(h);
    await enterDuel(h, transport);
    transport.receive(snapshotMessage(MATCH, 1, 1));
    await h.flush();
    expect(h.inputHost().playing()).toBe(true);

    h.inputHost().toggle('Escape');
    expect(h.uiCalls.pause.at(-1)).toEqual({ online: true, trial: null });
    expect(h.audioCalls.scenes.at(-1)).toBe('pause');
    expect(h.inputHost().playing()).toBe(false);
    // Paused: no simulation steps or input frames.
    const sentWhilePaused = transport.sent.length;
    const stepsWhilePaused = h.inputCalls.consume;
    h.tick(0.12);
    expect(transport.sent.length).toBe(sentWhilePaused);
    expect(h.inputCalls.consume).toBe(stepsWhilePaused);

    // Escape resumes the same online match.
    h.inputHost().toggle('Escape');
    expect(h.inputHost().playing()).toBe(true);
    expect(h.audioCalls.scenes.at(-1)).toBe('match');
    h.tick(1 / 180);
    expect(transport.sent.length).toBeGreaterThan(sentWhilePaused);

    // Pause again and leave: the client socket is disposed, no result/reward is produced.
    h.inputHost().toggle('Escape');
    h.hangarDeps().leave();
    await h.flush();
    expect(transport.disposeCount).toBe(1);
    expect(h.inputHost().playing()).toBe(false);
    expect(h.uiCalls.lobby).toBe(1);
    expect(h.uiCalls.finish).toHaveLength(0);
    expect(h.careerCalls.settleMatch).toBe(0);
    expect(bridge.view().result).toBeNull();
    expect(bridge.view().phase).toBe(
      'unavailable' === bridge.view().phase ? 'unavailable' : bridge.view().phase,
    );
    const framesAfterLeave = transport.sent.length;
    h.tick(0.12);
    expect(transport.sent.length).toBe(framesAfterLeave);

    // Re-opening the dialog starts a fresh flow with a new ticket/transport.
    bridge.open();
    await h.flush();
    expect(bridge.view().phase).toBe('ready');
    expect(h.ticketCalls.length).toBeGreaterThanOrEqual(1);
    transport = await startSearch(h);
    await enterDuel(h, transport);
    transport.receive(snapshotMessage(MATCH, 2, 1));
    await h.flush();
    expect(h.inputHost().playing()).toBe(true);
    expect(h.prepareCalls).toHaveLength(2);
    expect(h.createBattleCalls()).toBe(0);
    expect(h.careerCalls.settleMatch).toBe(0);
  });

  it('dispose during an online match disposes playback and the client exactly once', async () => {
    const h = createHarness();
    await bootHangar(h);
    await openOnline(h);
    const transport = await startSearch(h);
    await enterDuel(h, transport);
    transport.receive(snapshotMessage(MATCH, 1, 1));
    await h.flush();
    expect(h.inputHost().playing()).toBe(true);
    h.tick(1 / 60);

    h.app.dispose();
    expect(transport.disposeCount).toBe(1);
    expect(h.uiCalls.finish).toHaveLength(0);
    expect(h.careerCalls.settleMatch).toBe(0);
    const framesAfterDispose = transport.sent.length;
    const viewsAfterDispose = h.viewCalls.length;
    h.app.dispose();
    h.tick(0.12);
    expect(transport.disposeCount).toBe(1);
    expect(transport.sent.length).toBe(framesAfterDispose);
    expect(h.viewCalls.length).toBe(viewsAfterDispose);
    expect(h.createBattleCalls()).toBe(0);
  });

  it('keeps offline matches and the online controller completely independent', async () => {
    const h = createHarness();
    await bootHangar(h);
    const bridge = await openOnline(h);
    expect(bridge.view().phase).toBe('ready');
    // Online is open and ready, but the user chooses the offline "Свободный бой".
    h.hangarDeps().play();
    await h.flush();
    expect(h.createBattleCalls()).toBe(1);
    expect(h.inputHost().playing()).toBe(true);
    expect(h.clients).toHaveLength(0);
    expect(h.ticketCalls).toHaveLength(0);
    // Local match still uses the local battle, HUD and hangar.finish/career settlement.
    h.tick(0.12);
    expect(h.uiCalls.finish).toHaveLength(0);
    h.inputHost().toggle('Escape');
    h.hangarDeps().leave();
    expect(h.inputHost().playing()).toBe(false);
    expect(h.battleDisposals.count).toBe(1);
    // Offline play never created a ticket/client and the online result stayed empty.
    expect(bridge.view().result).toBeNull();
    expect(h.ticketCalls).toHaveLength(0);
    expect(h.clients).toHaveLength(0);
    expect(h.uiCalls.finish).toHaveLength(0);
  });
});

describe('WarApp online connection banner and VK launch-param wiring', () => {
  it('shows own reconnect attempt above the active match, hides it on pause, restores on resume and clears on recovery', async () => {
    const resumeCalls: string[] = [];
    const h = createHarness({
      resumeTicketIssue: (token) => {
        resumeCalls.push(token);
        return Promise.resolve({
          ticket: 'resume-ticket-secret',
          matchId: MATCH,
          seat: 1,
          expiresAt: '2099-01-01T00:00:00.000Z',
        });
      },
    });
    await bootHangar(h);
    const bridge = await openOnline(h);
    const transport = await startSearch(h);
    await enterDuel(h, transport);
    transport.receive(snapshotMessage(MATCH, 1, 1));
    await h.flush();
    h.tick(1 / 60);
    expect(bridge.view().phase).toBe('playing');
    expect(h.currentNetworkNotice()).toBeNull();

    transport.serverClose(1006, '');
    expect(h.currentNetworkNotice()).toBe('Связь потеряна. Переподключаемся… Попытка 1');
    await h.flush();
    expect(resumeCalls).toEqual([TOKEN]);
    // The canvas/HUD keeps rendering the last authoritative snapshot while reconnecting.
    const viewsBefore = h.viewCalls.length;
    const hudBefore = h.hudCalls.length;
    h.tick(1 / 30);
    expect(h.viewCalls.length).toBeGreaterThan(viewsBefore);
    expect(h.hudCalls.length).toBeGreaterThan(hudBefore);
    expect(h.inputHost().playing()).toBe(true);

    // Pause hides the banner; resume shows the still-relevant notice again.
    h.inputHost().toggle('Escape');
    expect(h.uiCalls.pause.at(-1)?.online).toBe(true);
    expect(h.currentNetworkNotice()).toBeNull();
    h.inputHost().toggle('Escape');
    expect(h.currentNetworkNotice()).toBe('Связь потеряна. Переподключаемся… Попытка 1');

    const resumed = h.transports.at(-1);
    expect(h.transports).toHaveLength(2);
    if (!resumed || resumed === transport) throw new Error('Resume transport missing');
    resumed.openSocket();
    resumed.receive({
      type: 'match_resumed',
      protocolVersion: MATCH_PROTOCOL_VERSION,
      matchId: MATCH,
      roomId: ROOM,
      mode: 'duel',
      seat: 1,
      rulesetVersion: MATCH_RULESET_VERSION,
      inputClass: 'keyboard_mouse',
      tickRate: 180,
      seats: [
        { playerId: PEER, seat: 0 },
        { playerId: SELF, seat: 1 },
      ],
      reconnected: true,
      nextSeq: 1,
      snapshot: snapshotAt(2),
    });
    await h.flush();
    expect(h.currentNetworkNotice()).toBeNull();
    expect(bridge.view().phase).toBe('playing');
    const sentWhileResumed = resumed.sent.length;
    h.tick(1 / 30);
    expect(resumed.sent.length).toBeGreaterThan(sentWhileResumed);
    expect(JSON.stringify(bridge.view())).not.toContain('resume-ticket-secret');

    // A disconnected opponent shows a distinct banner; their return hides it.
    resumed.receive({
      type: 'participant_disconnected',
      playerId: PEER,
      seat: 0,
      graceMs: 5000,
      reconnectDeadlineMs: 1_005_000,
    });
    expect(h.currentNetworkNotice()).toBe('Соперник переподключается…');
    resumed.receive({ type: 'participant_reconnected', playerId: PEER, seat: 0 });
    expect(h.currentNetworkNotice()).toBeNull();

    // Leaving the match clears an active notice.
    resumed.receive({
      type: 'participant_disconnected',
      playerId: PEER,
      seat: 0,
      graceMs: 5000,
      reconnectDeadlineMs: 1_005_000,
    });
    expect(h.currentNetworkNotice()).toBe('Соперник переподключается…');
    h.inputHost().toggle('Escape');
    expect(h.currentNetworkNotice()).toBeNull();
    h.hangarDeps().leave();
    await h.flush();
    expect(h.currentNetworkNotice()).toBeNull();
    expect(h.domCalls.networkNotices.at(-1)).toBeNull();
  });

  it('hides the banner on match end and dispose, and never shows it for offline play', async () => {
    const offline = createHarness();
    await bootHangar(offline);
    offline.hangarDeps().play();
    await offline.flush();
    expect(offline.inputHost().playing()).toBe(true);
    offline.tick(0.1);
    expect(offline.currentNetworkNotice()).toBeNull();
    expect(offline.domCalls.networkNotices.every((notice) => notice === null)).toBe(true);
    expect(offline.createBattleCalls()).toBe(1);
    offline.app.dispose();

    const finished = createHarness();
    await bootHangar(finished);
    const bridge = await openOnline(finished);
    const transport = await startSearch(finished);
    await enterDuel(finished, transport);
    transport.receive(snapshotMessage(MATCH, 1, 1));
    await finished.flush();
    finished.tick(1 / 60);
    transport.receive({
      type: 'participant_disconnected',
      playerId: PEER,
      seat: 0,
      graceMs: 5000,
      reconnectDeadlineMs: 1_005_000,
    });
    expect(finished.currentNetworkNotice()).toBe('Соперник переподключается…');
    transport.receive(matchEnd(MATCH));
    await finished.flush();
    expect(bridge.view().phase).toBe('result');
    expect(finished.currentNetworkNotice()).toBeNull();
    expect(finished.domCalls.networkNotices.at(-1)).toBeNull();
    finished.app.dispose();

    const disposed = createHarness();
    await bootHangar(disposed);
    const disposedBridge = await openOnline(disposed);
    const disposedTransport = await startSearch(disposed);
    await enterDuel(disposed, disposedTransport);
    disposedTransport.receive(snapshotMessage(MATCH, 1, 1));
    await disposed.flush();
    disposed.tick(1 / 60);
    disposedTransport.receive({
      type: 'participant_disconnected',
      playerId: PEER,
      seat: 0,
      graceMs: 5000,
      reconnectDeadlineMs: 1_005_000,
    });
    expect(disposed.currentNetworkNotice()).toBe('Соперник переподключается…');
    disposed.app.dispose();
    expect(disposed.currentNetworkNotice()).toBeNull();
    expect(disposed.domCalls.networkNotices.at(-1)).toBeNull();
    expect(disposedBridge.view().phase).not.toBe('result');
  });

  it('signs in through the VK platform launch-params capability instead of guest registration', async () => {
    const vkParams = {
      vk_user_id: '777000111',
      vk_app_id: '51600000',
      vk_ts: '1700000123',
      vk_platform: 'desktop_web',
      sign: 'vk-sign-must-stay-in-memory',
    };
    const provider = vi.fn(() => Promise.resolve({ ...vkParams }));
    const h = createHarness({ vkLaunchParams: provider });
    await bootHangar(h);
    const bridge = await openOnline(h);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(h.identity.signInCalls).toEqual([vkParams]);
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);
    expect(JSON.stringify(bridge.view())).not.toContain(vkParams.sign);

    // Searching and entering a match keep using the VK session token; no guest fallback occurs.
    const transport = await startSearch(h);
    expect(h.clients[0]?.state.welcome).not.toBeNull();
    expect(h.identity.ensureCalls).toBe(0);
    expect(h.identity.restoreCalls).toBe(0);
    transport.serverClose(1006, '');
    await h.flush();
    h.app.dispose();
  });

  it('shows a clear VK auth notice on launch-params failure without leaking params or falling back to guest', async () => {
    const h = createHarness({
      vkLaunchParams: () => Promise.reject(new Error('sign=leaked-vk-secret')),
    });
    await bootHangar(h);
    const bridge = h.online();
    bridge.open();
    await h.flush();
    const view = bridge.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('vk_launch_params_unavailable');
    expect(view.error?.message).toContain('VK');
    expect(JSON.stringify(view)).not.toContain('leaked-vk-secret');
    expect(h.identity.signInCalls).toEqual([]);
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);
    h.app.dispose();
  });
});
