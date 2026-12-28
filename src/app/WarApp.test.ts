import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResourceProgress } from '../assets/ResourceManager';
import type { AudioSuppressionReason, PlayOptions } from '../audio/audio.types';
import { Rng } from '../core/Rng';
import type { GameLoopOptions } from '../core/GameLoop';
import type { Loadout } from '../data/data';
import type {
  BattleServices,
  BattleSetup,
  BattleSystem,
  MatchSummary,
} from '../features/battle/battle.system';
import type { MatchState, TrialRun } from '../features/battle/match/model';
import type { CareerStorage, CareerStore, CareerStoreOptions } from '../features/career/career.store';
import type { AimFrame, InputCommands, InputFrame } from '../input/commands';
import type { WebPlatformAudioState } from '../platform/contracts/web-platform';
import type { HangarBonus, HangarDeps, HangarUI, HangarViewOptions } from '../ui/components/ui.types';
import type { HudAim } from '../ui/hud/hud.types';
import type { ViewCombat, ViewDraw, ViewOptions, ViewState } from './GameView.types';
import { WarApp } from './WarApp';
import type {
  WarAppDeps,
  WarAudio,
  WarAudioScene,
  WarCombatModule,
  WarDom,
  WarHudPainter,
  WarInputHost,
  WarLoading,
  WarLoop,
  WarPlatform,
  WarResources,
} from './WarApp.types';
import type { CommerceCreateOptions, WarCommerce } from './commerce-types';
import type { WarOnlineDriver } from './online-types';
import type { HangarCommerce } from '../ui/components/ui.types';
import { getLocale, resetLocale } from '../i18n';

interface ResourceCall {
  readonly group: string;
  readonly ids: readonly string[];
  readonly notify: ((progress: ResourceProgress) => void) | undefined;
}

interface BattleConfig {
  readonly snapshot?: MatchState;
  readonly finishAfterSteps?: number;
}

interface FakeBattle {
  readonly battle: BattleSystem;
  readonly setup: BattleSetup;
  readonly services: BattleServices;
  readonly steps: Array<{ readonly dt: number; readonly command: unknown }>;
  disposeCount(): number;
  finish(): void;
}

const TRIAL: TrialRun = {
  started: true,
  finished: false,
  elapsed: 0,
  splits: [],
  best: [10, 20],
  delta: null,
};

function makeSnapshot(trial: TrialRun | null = null, score: number[] = [3, 1]): MatchState {
  return {
    trial,
    score,
    P: [],
    p: { jet: false, dead: 0, ground: true, h: 0, land: 0, y: 0, crouch: 0, x: 0, activeCD: [0] },
    t: 0,
    shots: 0,
    captures: 0,
    gameType: 'domination',
    modeLimit: 300,
    control: { points: [] },
  } as unknown as MatchState;
}

interface HarnessOptions {
  readonly seeds?: readonly number[];
  readonly now?: number;
  readonly battles?: readonly BattleConfig[];
  readonly platformInit?: () => Promise<void>;
  readonly commerce?: WarAppDeps['commerce'];
  readonly online?: WarAppDeps['online'];
  readonly audioState?: WebPlatformAudioState;
  readonly legacyAudio?: boolean;
  /** Host locale tag reported by the fake platform (omitted = legacy fake). */
  readonly locale?: string;
}

function createHarness(options: HarnessOptions = {}) {
  const seeds = [...(options.seeds ?? [11, 22, 33, 44])];
  const nowValue = options.now ?? 1_000_000;
  const storage: CareerStorage = { getItem: () => null, setItem: () => {} };
  const career = {} as unknown as CareerStore;

  // --- platform ---------------------------------------------------------
  const platformPause = new Set<() => void>();
  const platformCalls = { init: 0, ready: 0 };
  const platform: WarPlatform = {
    async init(): Promise<void> {
      platformCalls.init += 1;
      await (options.platformInit ? options.platformInit() : Promise.resolve());
    },
    ready(): void {
      platformCalls.ready += 1;
    },
    storage,
    lifecycle: {
      onPause(handler: () => void): () => void {
        platformPause.add(handler);
        return () => {
          platformPause.delete(handler);
        };
      },
    },
    fullscreen: {
      toggle(): Promise<void> {
        return Promise.resolve();
      },
      onChange(): void {},
    },
    ...(options.audioState ? { audioState: options.audioState } : {}),
    ...(options.locale !== undefined ? { locale: options.locale } : {}),
  };

  // --- audio ------------------------------------------------------------
  let mute = false;
  let audioDisposeCount = 0;
  const audioCalls = {
    enable: 0,
    snd: [] as Array<{ readonly name: string; readonly options: PlayOptions | undefined }>,
    scenes: [] as WarAudioScene[],
    movement: [] as Array<{ readonly p: unknown; readonly phase: number | null | undefined }>,
    boss: [] as boolean[],
    suppressions: [] as Array<{ readonly reason: AudioSuppressionReason; readonly suppressed: boolean }>,
  };
  const audio: WarAudio = {
    enable(): void {
      audioCalls.enable += 1;
    },
    snd(name: string, playOptions?: PlayOptions): void {
      audioCalls.snd.push({ name, options: playOptions });
    },
    toggleMute(): boolean {
      mute = !mute;
      return mute;
    },
    audioScene(scene: WarAudioScene): void {
      audioCalls.scenes.push(scene);
    },
    boss(active: boolean): void {
      audioCalls.boss.push(active);
    },
    movement(p: unknown, phase?: number | null): void {
      audioCalls.movement.push({ p, phase });
    },
    ...(options.legacyAudio === true
      ? {}
      : {
          setSuppressed(reason: AudioSuppressionReason, suppressed: boolean): void {
            audioCalls.suppressions.push({ reason, suppressed });
          },
        }),
    dispose(): void {
      audioDisposeCount += 1;
    },
  };

  // --- loading ----------------------------------------------------------
  const loadingCalls = {
    shown: [] as string[],
    hide: 0,
    updates: [] as ResourceProgress[],
    failures: [] as Array<{
      readonly error: unknown;
      readonly again: () => void;
      readonly back: (() => void) | null | undefined;
    }>,
  };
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
    failure(error: unknown, again: () => void, back?: (() => void) | null): void {
      loadingCalls.failures.push({ error, again, back });
    },
  };

  // --- resources --------------------------------------------------------
  const resourceCalls: ResourceCall[] = [];
  let resourceDisposeCount = 0;
  let resourceHandler: (call: ResourceCall) => Promise<void> = (call) => {
    call.notify?.({ done: 1, total: 1 });
    return Promise.resolve();
  };
  const resources: WarResources = {
    loadGroup(group, ids, notify): Promise<void> {
      const call: ResourceCall = { group, ids: [...ids], notify };
      resourceCalls.push(call);
      return resourceHandler(call);
    },
    disposeAll(): void {
      resourceDisposeCount += 1;
    },
  };

  // --- DOM shell --------------------------------------------------------
  let goDisabled = false;
  let bodyLoading = false;
  let documentHidden = false;
  let railSelected = false;
  let domDisposeCount = 0;
  const tipMessages: string[] = [];
  const listeners = {
    poses: new Set<() => void>(),
    lost: new Set<() => void>(),
    restored: new Set<() => void>(),
  };
  const domCalls = { clearHud: 0, paintHud: 0, setBodyLoading: [] as boolean[] };
  const fakeContext = {} as CanvasRenderingContext2D;
  const dom: WarDom = {
    get documentHidden(): boolean {
      return documentHidden;
    },
    get goDisabled(): boolean {
      return goDisabled;
    },
    isRailPreviewSelected(): boolean {
      return railSelected;
    },
    setGoDisabled(disabled: boolean): void {
      goDisabled = disabled;
    },
    showTip(message: string): void {
      tipMessages.push(message);
    },
    setBodyLoading(active: boolean): void {
      bodyLoading = active;
      domCalls.setBodyLoading.push(active);
    },
    clearHud(): void {
      domCalls.clearHud += 1;
    },
    paintHud(painter: WarHudPainter): void {
      domCalls.paintHud += 1;
      painter(fakeContext);
    },
    onPosesClick(listener: () => void): () => void {
      listeners.poses.add(listener);
      return () => {
        listeners.poses.delete(listener);
      };
    },
    onContextLost(listener: () => void): () => void {
      listeners.lost.add(listener);
      return () => {
        listeners.lost.delete(listener);
      };
    },
    onContextRestored(listener: () => void): () => void {
      listeners.restored.add(listener);
      return () => {
        listeners.restored.delete(listener);
      };
    },
    dispose(): void {
      domDisposeCount += 1;
    },
  };

  // --- input ------------------------------------------------------------
  const inputCalls = { clear: 0, dispose: 0 };
  const fakeCommand = {} as InputFrame;
  const aim: AimFrame = { mx: 1, my: 2, scoreboard: false, map: false, hidden: false };
  const inputCommands: InputCommands = {
    press(): void {},
    pointer(): void {},
    release(): void {},
    move(): void {},
    wheel(): void {},
    aim,
    consume(): InputFrame {
      return fakeCommand;
    },
    clear(): void {
      inputCalls.clear += 1;
    },
  };
  let inputHost: WarInputHost | undefined;

  // --- loop -------------------------------------------------------------
  const loopCalls = { starts: 0, stops: 0, running: false };
  let loopOptions: GameLoopOptions | undefined;
  const loop: WarLoop = {
    start(): void {
      if (loopCalls.running) return;
      loopCalls.running = true;
      loopCalls.starts += 1;
    },
    stop(): void {
      loopCalls.running = false;
      loopCalls.stops += 1;
    },
  };

  // --- view / combat ----------------------------------------------------
  const viewCalls: Array<{
    readonly state: ViewState;
    readonly time: number;
    readonly selection: number | null;
    readonly options: ViewOptions | undefined;
  }> = [];
  const prepareCalls: ViewCombat[] = [];
  let viewThrows = false;
  let viewCreateCount = 0;
  let viewDisposeCount = 0;
  const draw = (
    state: ViewState,
    time: number,
    selection: number | null,
    viewOptions?: ViewOptions,
  ): number | undefined => {
    viewCalls.push({ state, time, selection, options: viewOptions });
    return selection === null ? 0.25 : undefined;
  };
  const view: ViewDraw = Object.assign(draw, {
    prepare(combat: ViewCombat): void {
      prepareCalls.push(combat);
    },
    dispose(): void {
      viewDisposeCount += 1;
    },
  });
  const hudCalls: Array<{
    readonly state: MatchState;
    readonly aim: HudAim;
    readonly mute: boolean | undefined;
  }> = [];
  const drawHUD = (
    _context: CanvasRenderingContext2D,
    state: MatchState,
    hudAim: HudAim,
    hudMute?: boolean,
  ): void => {
    hudCalls.push({ state, aim: hudAim, mute: hudMute });
  };
  const combat = { drawHUD } as unknown as WarCombatModule;
  const loadCombat = (): Promise<WarCombatModule> => Promise.resolve(combat);

  // --- battle -----------------------------------------------------------
  const battleConfigs = [...(options.battles ?? [])];
  const battleInstances: FakeBattle[] = [];
  const createBattle: WarAppDeps['createBattle'] = (setup, services) => {
    const config = battleConfigs.shift() ?? {};
    const state = config.snapshot ?? makeSnapshot();
    let finished = false;
    let disposals = 0;
    const steps: Array<{ readonly dt: number; readonly command: unknown }> = [];
    const battle: BattleSystem = {
      snapshot: state,
      get finished(): boolean {
        return finished;
      },
      step(dt: number, command): void {
        steps.push({ dt, command });
        if (config.finishAfterSteps !== undefined && steps.length >= config.finishAfterSteps) finished = true;
      },
      summary(): MatchSummary {
        return {} as unknown as MatchSummary;
      },
      dispose(): void {
        disposals += 1;
      },
    };
    battleInstances.push({
      battle,
      setup,
      services,
      steps,
      disposeCount: () => disposals,
      finish: () => {
        finished = true;
      },
    });
    return battle;
  };
  const careerCalls: Array<{ readonly storage: CareerStorage; readonly options: CareerStoreOptions }> = [];
  const createCareer: WarAppDeps['createCareer'] = (careerStorage, careerOptions) => {
    careerCalls.push({ storage: careerStorage, options: careerOptions });
    return career;
  };

  // --- hangar UI --------------------------------------------------------
  const uiState = {
    hero: 0,
    options: { previewSlot: 1 } as unknown as HangarViewOptions,
    trialBest: [10, 20] as readonly number[] | undefined,
  };
  const kit = { main: 0 } as unknown as Loadout;
  const bonus = { presets: [] } as unknown as HangarBonus;
  const uiCalls = {
    hide: 0,
    lobby: 0,
    pause: [] as Array<TrialRun | null>,
    finish: [] as MatchState[],
    setMute: [] as boolean[],
    key: [] as string[],
  };
  let hangarDeps: HangarDeps | undefined;
  let uiDisposeCount = 0;
  const createHangar: WarAppDeps['createHangar'] = (deps) => {
    hangarDeps = deps;
    const ui: HangarUI = {
      hide(): void {
        uiCalls.hide += 1;
      },
      pause(trial: TrialRun | null): void {
        uiCalls.pause.push(trial);
      },
      lobby(): void {
        uiCalls.lobby += 1;
      },
      get trialBest(): readonly number[] | undefined {
        return uiState.trialBest;
      },
      finish(state: MatchState): void {
        uiCalls.finish.push(state);
      },
      setMute(value: boolean): void {
        uiCalls.setMute.push(value);
      },
      get hero(): number {
        return uiState.hero;
      },
      levelId: 'summit',
      gameType: 'team',
      history: [],
      kit,
      bonus,
      get options(): HangarViewOptions {
        return uiState.options;
      },
      key(code: string): void {
        uiCalls.key.push(code);
      },
      dispose(): void {
        uiDisposeCount += 1;
      },
    };
    return ui;
  };
  const hangarAssetsCalls: Array<{
    readonly hero: number;
    readonly options: HangarViewOptions;
    readonly rail: boolean;
  }> = [];
  const hangarAssets: WarAppDeps['hangarAssets'] = (hero, hangarOptions, rail) => {
    hangarAssetsCalls.push({ hero, options: hangarOptions, rail });
    return ['textures/hangar', 'models/hero' + hero, ...(rail ? ['textures/armor'] : [])];
  };
  const matchAssetsCalls: Readonly<MatchState>[] = [];
  const matchAssets: WarAppDeps['matchAssets'] = (snapshot) => {
    matchAssetsCalls.push(snapshot);
    return ['textures/summit', 'models/match'];
  };
  const misc = { fonts: 0, reloads: 0 };

  const deps: WarAppDeps = {
    platform,
    audio,
    loading,
    resources,
    dom,
    createInput(host): { commands: InputCommands; dispose(): void } {
      inputHost = host;
      return {
        commands: inputCommands,
        dispose(): void {
          inputCalls.dispose += 1;
        },
      };
    },
    createLoop(loopOpts): WarLoop {
      loopOptions = loopOpts;
      return loop;
    },
    createView(): ViewDraw {
      viewCreateCount += 1;
      if (viewThrows) throw new Error('No WebGL 2 context');
      return view;
    },
    loadCombat,
    createBattle,
    createCareer,
    createHangar,
    matchAssets,
    hangarAssets,
    installFonts(): void {
      misc.fonts += 1;
    },
    now: () => nowValue,
    randomSeed(): number {
      const seed = seeds.shift();
      if (seed === undefined) throw new Error('Test seed sequence exhausted');
      return seed;
    },
    reload(): void {
      misc.reloads += 1;
    },
    ...(options.commerce !== undefined ? { commerce: options.commerce } : {}),
    ...(options.online !== undefined ? { online: options.online } : {}),
  };
  const app = new WarApp(deps);

  async function flush(rounds = 20): Promise<void> {
    for (let i = 0; i < rounds; i += 1) await Promise.resolve();
  }

  return {
    app,
    storage,
    career,
    platform,
    platformCalls,
    platformPause,
    audioCalls,
    loadingCalls,
    resourceCalls,
    setResourceHandler(handler: (call: ResourceCall) => Promise<void>): void {
      resourceHandler = handler;
    },
    domCalls,
    tipMessages,
    listeners,
    fakeContext,
    goDisabled: () => goDisabled,
    bodyLoading: () => bodyLoading,
    setDocumentHidden(value: boolean): void {
      documentHidden = value;
    },
    setRailSelected(value: boolean): void {
      railSelected = value;
    },
    domDisposeCount: () => domDisposeCount,
    inputCalls,
    inputCommands,
    inputHost: () => {
      if (!inputHost) throw new Error('Input was not created');
      return inputHost;
    },
    loopCalls,
    loopOptions: () => {
      if (!loopOptions) throw new Error('Loop was not created');
      return loopOptions;
    },
    tick(elapsed: number): void {
      if (loopCalls.running) loopOptions?.onTick(elapsed, 0);
    },
    viewCalls,
    prepareCalls,
    viewCreateCount: () => viewCreateCount,
    viewDisposeCount: () => viewDisposeCount,
    resourceDisposeCount: () => resourceDisposeCount,
    audioDisposeCount: () => audioDisposeCount,
    uiDisposeCount: () => uiDisposeCount,
    setViewThrows(value: boolean): void {
      viewThrows = value;
    },
    hudCalls,
    battleConfigs,
    battleInstances,
    careerCalls,
    uiState,
    kit,
    bonus,
    uiCalls,
    hangarDeps: () => {
      if (!hangarDeps) throw new Error('Hangar was not created');
      return hangarDeps;
    },
    hangarAssetsCalls,
    matchAssetsCalls,
    misc,
    async flush(rounds?: number): Promise<void> {
      await flush(rounds);
    },
    triggerPoses(): void {
      for (const listener of [...listeners.poses]) listener();
    },
    triggerContextLost(): void {
      for (const listener of [...listeners.lost]) listener();
    },
    triggerContextRestored(): void {
      for (const listener of [...listeners.restored]) listener();
    },
  };
}

async function startHangar(h: ReturnType<typeof createHarness>): Promise<void> {
  await h.app.init();
  h.hangarDeps().onPreview();
  await h.flush();
  expect(h.viewCreateCount()).toBe(1);
}

async function startMatch(h: ReturnType<typeof createHarness>): Promise<void> {
  await startHangar(h);
  h.hangarDeps().play();
  await h.flush();
}

function createHostAudioState(initial: boolean) {
  let enabled = initial;
  let reads = 0;
  const listeners = new Set<(enabled: boolean) => void>();
  const port: WebPlatformAudioState = {
    isEnabled(): boolean {
      reads += 1;
      return enabled;
    },
    subscribe(listener: (enabled: boolean) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    port,
    emit(next: boolean): void {
      enabled = next;
      for (const listener of [...listeners]) listener(next);
    },
    reads: () => reads,
    listenerCount: () => listeners.size,
  };
}

function emptyCommerceUi(): HangarCommerce {
  return {
    view: () => ({
      visible: false,
      status: 'unavailable',
      purchasesAvailable: false,
      catalog: 'unavailable',
      products: [],
      rewarded: null,
      notice: null,
      restoring: false,
      balance: 0,
    }),
    subscribe: () => () => {},
    open: () => {},
    buy: () => {},
    watchRewarded: () => {},
  };
}

describe('WarApp', () => {
  afterEach(() => {
    resetLocale();
  });

  it('boots with injected clock/RNG, loads the preview once per asset key and starts the loop once', async () => {
    const h = createHarness({ seeds: [101, 202, 303], now: 777_000 });
    await h.app.init();
    expect(h.platformCalls.init).toBe(1);
    expect(h.misc.fonts).toBe(1);
    expect(h.careerCalls).toHaveLength(1);
    expect(h.careerCalls[0]?.storage).toBe(h.storage);
    const careerOptions = h.careerCalls[0]?.options;
    expect(careerOptions?.now?.()).toBe(777_000);
    expect(careerOptions?.random?.()).toBe(new Rng(101).next());
    expect(h.hangarDeps().career).toBe(h.career);
    expect(h.hangarDeps().platform).toBe(h.platform);
    expect(h.listeners.poses.size).toBe(1);
    expect(h.platformPause.size).toBe(1);
    expect(h.goDisabled()).toBe(true);
    expect(h.loopCalls.starts).toBe(0);
    expect(h.viewCreateCount()).toBe(0);

    h.hangarDeps().onPreview();
    await h.flush();
    expect(h.resourceCalls[0]?.group).toBe('preview');
    expect(h.resourceCalls[0]?.ids).toEqual(['textures/hangar', 'models/hero0']);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара']);
    expect(h.loadingCalls.updates).toEqual([{ done: 1, total: 1 }]);
    expect(h.viewCreateCount()).toBe(1);
    expect(h.loopCalls.starts).toBe(1);
    expect(h.platformCalls.ready).toBe(1);
    expect(h.goDisabled()).toBe(false);
    expect(h.bodyLoading()).toBe(false);
    expect(h.hangarAssetsCalls[0]).toMatchObject({ hero: 0, rail: false });

    h.tick(1 / 60);
    expect(h.viewCalls).toHaveLength(1);
    expect(h.viewCalls[0]?.selection).toBe(0);
    expect(h.domCalls.clearHud).toBe(1);

    h.hangarDeps().onPreview();
    await h.flush();
    expect(h.resourceCalls).toHaveLength(1);
    h.setRailSelected(true);
    h.hangarDeps().onPreview();
    await h.flush();
    expect(h.resourceCalls).toHaveLength(2);
    expect(h.resourceCalls[1]?.ids).toContain('textures/armor');
    expect(h.viewCreateCount()).toBe(1);
    expect(h.loopCalls.starts).toBe(1);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара']);
  });

  it('creates battles with fresh seeded RNG plus injected clock and steps exactly 1/180 s', async () => {
    const h = createHarness({ seeds: [111, 222, 333], now: 555_000 });
    await startMatch(h);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара', 'Подготовка боя']);
    expect(h.battleInstances).toHaveLength(1);
    const created = h.battleInstances[0];
    if (!created) throw new Error('Battle missing');
    expect(created.setup).toMatchObject({
      hero: 0,
      kit: h.kit,
      bonus: h.bonus,
      gameType: 'team',
      levelId: 'summit',
      history: [],
      course: null,
    });
    expect(created.services.environment?.now?.()).toBe(555_000);
    expect(created.services.environment?.random?.()).toBe(new Rng(222).next());
    created.services.sound?.('victory');
    expect(h.audioCalls.snd.at(-1)?.name).toBe('victory');
    expect(h.matchAssetsCalls[0]).toBe(created.battle.snapshot);
    expect(h.resourceCalls.at(-1)?.group).toBe('match');
    expect(h.resourceCalls.at(-1)?.ids).toEqual(['textures/summit', 'models/match']);
    expect(h.prepareCalls).toHaveLength(1);
    expect(h.audioCalls.enable).toBe(2);
    expect(h.audioCalls.scenes).toEqual(['match']);
    expect(h.uiCalls.hide).toBe(1);
    expect(h.inputCalls.clear).toBe(1);
    expect(h.goDisabled()).toBe(false);
    expect(h.loopOptions().maxDeltaSeconds).toBe(0.12);

    h.tick(0.12);
    expect(created.steps).toHaveLength(21);
    expect(created.steps.every((step) => step.dt === 1 / 180)).toBe(true);
    expect(created.steps[0]?.command).toEqual(h.inputCommands.consume());
    expect(h.viewCalls.at(-1)?.selection).toBeNull();
    expect(h.viewCalls.at(-1)?.state).toBe(created.battle.snapshot);
    expect(h.viewCalls.at(-1)?.time).toBe(0.12);
    expect(h.audioCalls.movement.at(-1)).toMatchObject({ phase: 0.25 });
    expect(h.hudCalls).toHaveLength(1);
    expect(h.hudCalls[0]).toMatchObject({ state: created.battle.snapshot, mute: false });
    expect(h.hudCalls[0]?.aim).toEqual(h.inputCommands.aim);

    h.inputHost().toggle('Escape');
    expect(h.audioCalls.scenes.at(-1)).toBe('pause');
    expect(h.uiCalls.pause.at(-1)).toBeNull();
    expect(h.inputHost().playing()).toBe(false);
    h.tick(0.12);
    expect(created.steps).toHaveLength(21);
    expect(h.viewCalls).toHaveLength(1);

    h.inputHost().toggle('Enter');
    expect(h.inputHost().playing()).toBe(true);
    expect(h.audioCalls.scenes.at(-1)).toBe('match');
    expect(h.audioCalls.enable).toBe(3);
    h.tick(0.12);
    expect(created.steps).toHaveLength(43);
    expect(created.steps.every((step) => step.dt === 1 / 180)).toBe(true);
    expect(h.inputHost().state()).toBe(created.battle.snapshot);
    h.inputHost().sound();
    expect(h.uiCalls.setMute.at(-1)).toBe(true);
  });

  it('keeps the loading failure retry/cancel flow and disposes abandoned battles', async () => {
    const h = createHarness();
    await startHangar(h);
    let failMatch = true;
    h.setResourceHandler((call) => {
      if (call.group === 'match' && failMatch) {
        failMatch = false;
        return Promise.reject(new Error('summit 404'));
      }
      call.notify?.({ done: 1, total: 1 });
      return Promise.resolve();
    });
    h.hangarDeps().play();
    await h.flush();
    expect(h.loadingCalls.failures).toHaveLength(1);
    expect((h.loadingCalls.failures[0]?.error as Error).message).toBe('summit 404');
    expect(h.battleInstances[0]?.disposeCount()).toBe(1);
    expect(h.goDisabled()).toBe(true);
    expect(h.inputHost().playing()).toBe(false);

    // A second play() while loading is rejected by the original guard.
    h.hangarDeps().play();
    await h.flush();
    expect(h.battleInstances).toHaveLength(1);

    h.loadingCalls.failures[0]?.again();
    await h.flush();
    expect(h.battleInstances).toHaveLength(2);
    expect(h.loadingCalls.failures).toHaveLength(1);
    expect(h.loadingCalls.shown).toEqual(['Подготовка ангара', 'Подготовка боя', 'Подготовка боя']);
    expect(h.goDisabled()).toBe(false);
    expect(h.uiCalls.hide).toBe(1);
    expect(h.inputHost().playing()).toBe(true);
    expect(h.battleInstances[1]?.disposeCount()).toBe(0);
  });

  it('cancels a failed match back to the lobby and invalidates in-flight loads', async () => {
    const h = createHarness();
    await startHangar(h);
    h.setResourceHandler((call) => {
      if (call.group === 'match') return Promise.reject(new Error('offline'));
      return Promise.resolve();
    });
    h.hangarDeps().play();
    await h.flush();
    h.loadingCalls.failures[0]?.back?.();
    expect(h.goDisabled()).toBe(false);
    expect(h.audioCalls.scenes.at(-1)).toBe('lobby');
    expect(h.uiCalls.lobby).toBe(1);
    expect(h.inputHost().playing()).toBe(false);
    expect(h.loadingCalls.hide).toBeGreaterThan(0);

    let release: (() => void) | undefined;
    h.setResourceHandler((call) => {
      if (call.group !== 'match') return Promise.resolve();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    h.hangarDeps().play();
    await h.flush();
    expect(h.battleInstances).toHaveLength(2);
    expect(h.prepareCalls).toHaveLength(0);
    h.hangarDeps().leave();
    release?.();
    await h.flush();
    expect(h.battleInstances[1]?.disposeCount()).toBe(1);
    expect(h.prepareCalls).toHaveLength(0);
    expect(h.uiCalls.hide).toBe(0);
    expect(h.inputHost().playing()).toBe(false);
    expect(h.uiCalls.lobby).toBe(2);
  });

  it('finishes a match with the result cue, hangar finish and final combat frame', async () => {
    const snapshot = makeSnapshot(null, [7, 4]);
    const h = createHarness({ battles: [{ snapshot, finishAfterSteps: 1 }], seeds: [5, 6] });
    await startMatch(h);
    const active = h.battleInstances[0];
    if (!active) throw new Error('Battle missing');
    h.tick(1 / 180);
    expect(active.steps).toHaveLength(1);
    expect(h.audioCalls.scenes.at(-1)).toBe('lobby');
    expect(h.audioCalls.snd.at(-1)?.name).toBe('victory');
    expect(h.uiCalls.finish).toEqual([snapshot]);
    expect(active.disposeCount()).toBe(1);
    // The finishing frame still paints combat: `playing` was sampled before mode became menu.
    expect(h.viewCalls.at(-1)?.selection).toBeNull();
    expect(h.hudCalls).toHaveLength(1);
    h.tick(1 / 180);
    expect(h.viewCalls.at(-1)?.selection).toBe(0);
    expect(h.viewCalls.at(-1)?.state).toBe(snapshot);
    expect(h.domCalls.clearHud).toBe(1);
    expect(active.steps).toHaveLength(1);
  });

  it('starts the trial run with its best course and stays silent when a trial finishes', async () => {
    const h = createHarness({
      battles: [
        { snapshot: makeSnapshot(TRIAL, [1, 2]) },
        { snapshot: makeSnapshot(TRIAL), finishAfterSteps: 1 },
      ],
    });
    await startMatch(h);
    expect(h.battleInstances[0]?.setup.course).toBeNull();
    h.uiState.trialBest = [9, 8, 7];
    h.inputHost().toggle('KeyT');
    await h.flush();
    expect(h.battleInstances).toHaveLength(2);
    expect(h.battleInstances[1]?.setup.course).toEqual({ best: [9, 8, 7] });
    expect(h.inputHost().playing()).toBe(true);
    const soundsBefore = h.audioCalls.snd.length;
    h.tick(1 / 180);
    expect(h.uiCalls.finish).toHaveLength(1);
    expect(h.audioCalls.snd.length).toBe(soundsBefore);
    expect(h.audioCalls.scenes.at(-1)).toBe('lobby');
  });

  it('explains WebGL view creation failure and keeps the guard disabled', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const h = createHarness();
      await h.app.init();
      h.setViewThrows(true);
      h.hangarDeps().onPreview();
      await h.flush();
      expect(h.tipMessages.at(-1)).toBe('Для игры нужен WebGL 2. Проверьте аппаратное ускорение браузера.');
      expect(h.goDisabled()).toBe(true);
      expect(h.loopCalls.starts).toBe(0);
      expect(h.platformCalls.ready).toBe(0);
      expect(h.loadingCalls.hide).toBe(1);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      h.setViewThrows(false);
      h.hangarDeps().onPreview();
      await h.flush();
      expect(h.viewCreateCount()).toBe(2);
      expect(h.loopCalls.starts).toBe(1);
      expect(h.goDisabled()).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('keeps pauseMatch idempotent and splits user/focus reasons', async () => {
    const h = createHarness();
    await startMatch(h);
    h.inputHost().toggle('Escape');
    expect(h.uiCalls.pause).toHaveLength(1);
    h.inputHost().toggle('blur');
    expect(h.uiCalls.pause).toHaveLength(1);
    h.inputHost().toggle('KeyT');
    expect(h.battleInstances).toHaveLength(1);
    h.inputHost().toggle('Escape');
    expect(h.inputHost().playing()).toBe(true);
    h.triggerContextLost();
    expect(h.uiCalls.lobby).toBe(1);
    expect(h.tipMessages.at(-1)).toBe('Графический контекст потерян. Ожидание восстановления…');
    expect(h.goDisabled()).toBe(true);
    expect(h.inputHost().playing()).toBe(false);
    const views = h.viewCalls.length;
    h.tick(0.12);
    expect(h.viewCalls).toHaveLength(views);
    h.triggerContextRestored();
    expect(h.goDisabled()).toBe(false);
    expect(h.battleInstances[0]?.disposeCount()).toBe(2);
  });

  it('dispose is idempotent, releases owned resources and silences late callbacks', async () => {
    const h = createHarness();
    await startMatch(h);
    const deps = h.hangarDeps();
    const active = h.battleInstances[0];
    if (!active) throw new Error('Battle missing');
    h.app.dispose();
    expect(h.loopCalls.stops).toBe(1);
    expect(h.inputCalls.dispose).toBe(1);
    expect(h.domDisposeCount()).toBe(1);
    expect(active.disposeCount()).toBe(1);
    expect(h.goDisabled()).toBe(true);
    expect(h.listeners.poses.size).toBe(0);
    expect(h.listeners.lost.size).toBe(0);
    expect(h.listeners.restored.size).toBe(0);
    expect(h.platformPause.size).toBe(0);
    expect(h.loadingCalls.hide).toBeGreaterThan(0);
    const { battleInstances, resourceCalls, viewCalls, loopCalls, uiCalls, audioCalls, inputCalls } = h;
    const snapshot = {
      battles: battleInstances.length,
      resources: resourceCalls.length,
      views: viewCalls.length,
      starts: loopCalls.starts,
      ui: JSON.stringify(uiCalls),
      audio: JSON.stringify(audioCalls),
      input: JSON.stringify(inputCalls),
    };
    h.app.dispose();
    deps.play();
    deps.leave();
    deps.resume();
    deps.audio();
    deps.onPreview();
    h.inputHost().toggle('Escape');
    h.tick(0.12);
    await h.flush();
    expect({
      battles: battleInstances.length,
      resources: resourceCalls.length,
      views: viewCalls.length,
      starts: loopCalls.starts,
      ui: JSON.stringify(uiCalls),
      audio: JSON.stringify(audioCalls),
      input: JSON.stringify(inputCalls),
    }).toEqual(snapshot);
    expect(h.loopCalls.stops).toBe(1);
    expect(h.viewDisposeCount()).toBe(1);
    expect(h.resourceDisposeCount()).toBe(1);
    expect(h.audioDisposeCount()).toBe(1);
    expect(h.uiDisposeCount()).toBe(1);
  });

  it('disposing while platform.init is pending never constructs the hangar or starts the loop', async () => {
    let release: (() => void) | undefined;
    const h = createHarness({
      platformInit: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    const boot = h.app.init();
    h.app.dispose();
    release?.();
    await boot;
    expect(h.careerCalls).toHaveLength(0);
    expect(() => h.hangarDeps()).toThrow('Hangar was not created');
    expect(h.platformPause.size).toBe(0);
    expect(h.listeners.poses.size).toBe(0);
    expect(h.listeners.lost.size).toBe(0);
    expect(h.listeners.restored.size).toBe(0);
    expect(h.viewCreateCount()).toBe(0);
    expect(h.loopCalls.starts).toBe(0);
    expect(h.loadingCalls.failures).toHaveLength(0);
  });

  it('switches the dedicated boss theme on only while the Colossus is alive', async () => {
    const snapshot = {
      ...makeSnapshot(),
      gameType: 'survival',
      round: { siege: true, index: 5 },
      P: [{ robot: 'boss', dead: 0 }],
    } as unknown as MatchState;
    const h = createHarness({ battles: [{ snapshot }] });
    await startMatch(h);
    h.tick(1 / 60);
    expect(h.audioCalls.boss).toEqual([true]);

    snapshot.P = [];
    h.tick(1 / 60);
    expect(h.audioCalls.boss).toEqual([true, false]);

    snapshot.round = { siege: true, index: 5 } as unknown as MatchState['round'];
    snapshot.P = [{ robot: 'boss', dead: 0 }] as unknown as MatchState['P'];
    h.tick(1 / 60);
    expect(h.audioCalls.boss).toEqual([true, false, true]);

    h.hangarDeps().leave();
    expect(h.audioCalls.boss).toEqual([true, false, true, false]);
  });

  it('composes optional commerce after platform init, hands its UI to hangar and disposes it', async () => {
    const order: string[] = [];
    const ui: HangarCommerce = {
      view: () => ({
        visible: false,
        status: 'unavailable',
        purchasesAvailable: false,
        catalog: 'unavailable',
        products: [],
        rewarded: null,
        notice: null,
        restoring: false,
        balance: 0,
      }),
      subscribe: () => () => {},
      open: () => {},
      buy: () => {},
      watchRewarded: () => {},
    };
    const disposeRuntime = vi.fn(() => {
      order.push('dispose');
    });
    const runtime: WarCommerce = {
      ui,
      start: vi.fn(() => {
        order.push('start');
        return Promise.resolve();
      }),
      dispose: disposeRuntime,
    };
    let captured: CommerceCreateOptions | undefined;
    const h = createHarness({
      platformInit: () => {
        order.push('platform.init');
        return Promise.resolve();
      },
      commerce: (options) => {
        order.push('create');
        captured = options;
        return runtime;
      },
    });
    await h.app.init();
    await h.flush();
    expect(order).toEqual(['platform.init', 'create', 'start']);
    expect(captured?.career).toBe(h.career);
    expect(captured?.storage).toBe(h.storage);
    expect(captured?.isSafeToShowInterstitial?.()).toBe(true);
    expect(h.hangarDeps().commerce).toBe(ui);
    expect(captured?.isSafeToShowRewarded?.()).toBe(true);
    h.app.dispose();
    expect(disposeRuntime).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['platform.init', 'create', 'start', 'dispose']);
    expect(captured?.isSafeToShowRewarded?.()).toBe(false);
  });

  it('keeps booting when commerce composition throws or rejects', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const thrown = createHarness({
        commerce: () => {
          throw new Error('commerce unavailable');
        },
      });
      await thrown.app.init();
      expect(thrown.hangarDeps().commerce).toBeUndefined();
      expect(thrown.loadingCalls.failures).toHaveLength(0);
      thrown.app.dispose();

      const rejected = createHarness({
        commerce: () => ({
          ui: {
            view: () => ({
              visible: false,
              status: 'unavailable',
              purchasesAvailable: false,
              catalog: 'unavailable',
              products: [],
              rewarded: null,
              notice: null,
              restoring: false,
              balance: 0,
            }),
            subscribe: () => () => {},
            open: () => {},
            buy: () => {},
            watchRewarded: () => {},
          },
          start: () => Promise.reject(new Error('adapter failed')),
          dispose: () => {},
        }),
      });
      await rejected.app.init();
      await rejected.flush();
      expect(rejected.hangarDeps().commerce).toBeDefined();
      expect(rejected.loadingCalls.failures).toHaveLength(0);
      rejected.app.dispose();
    } finally {
      errors.mockRestore();
    }
  });

  it('forwards shared own-server session access from the online driver to commerce', async () => {
    let captured: CommerceCreateOptions | undefined;
    let tokenCalls = 0;
    const driver = {
      sessionAccess: {
        serverUrl: 'https://online.example.test',
        getSessionToken: () => {
          tokenCalls += 1;
          return Promise.resolve('shared-in-memory-token');
        },
      },
      dispose: vi.fn(),
    } as unknown as WarOnlineDriver;
    const h = createHarness({
      online: () => driver,
      commerce: (options) => {
        captured = options;
        return {
          ui: emptyCommerceUi(),
          start: () => Promise.resolve(),
          dispose: () => {},
        };
      },
    });
    await h.app.init();
    await h.flush();
    expect(captured?.serverUrl).toBe('https://online.example.test');
    expect(typeof captured?.getSessionToken).toBe('function');
    await expect(captured?.getSessionToken?.()).resolves.toBe('shared-in-memory-token');
    expect(tokenCalls).toBe(1);
    h.app.dispose();

    let withoutAccess: CommerceCreateOptions | undefined;
    const platformDriver = { dispose: vi.fn() } as unknown as WarOnlineDriver;
    const plain = createHarness({
      online: () => platformDriver,
      commerce: (options) => {
        withoutAccess = options;
        return { ui: emptyCommerceUi(), start: () => Promise.resolve(), dispose: () => {} };
      },
    });
    await plain.app.init();
    await plain.flush();
    expect(withoutAccess?.serverUrl).toBeUndefined();
    expect(withoutAccess?.getSessionToken).toBeUndefined();
    plain.app.dispose();
  });

  it('fires the commerce natural-break hook only after an offline match finishes in the menu', async () => {
    const notifications: Array<{ readonly finishCalls: number }> = [];
    let captured: CommerceCreateOptions | undefined;
    const h = createHarness({
      battles: [{ snapshot: makeSnapshot(), finishAfterSteps: 4 }],
      commerce: (options) => {
        captured = options;
        return {
          ui: emptyCommerceUi(),
          start: () => Promise.resolve(),
          dispose: () => {},
          notifyNaturalBreak: () => {
            notifications.push({ finishCalls: h.uiCalls.finish.length });
          },
        };
      },
    });
    await h.app.init();
    expect(captured).toBeDefined();
    expect(notifications).toEqual([]);

    h.hangarDeps().onPreview();
    await h.flush();
    expect(notifications).toEqual([]);

    // Loading a match must never trigger the interstitial hook.
    h.hangarDeps().play();
    expect(h.loadingCalls.shown).toContain('Подготовка боя');
    h.tick(1 / 60);
    expect(notifications).toEqual([]);
    await h.flush();
    expect(h.inputHost().playing()).toBe(true);
    expect(notifications).toEqual([]);

    // Active simulation (3 of 4 steps) and pause must not trigger it either.
    h.tick(1 / 180);
    h.tick(1 / 180);
    h.tick(1 / 180);
    expect(h.battleInstances[0]?.steps).toHaveLength(3);
    expect(notifications).toEqual([]);
    h.inputHost().toggle('Escape');
    expect(h.uiCalls.pause).toHaveLength(1);
    h.tick(1 / 180);
    expect(h.battleInstances[0]?.steps).toHaveLength(3);
    expect(notifications).toEqual([]);
    const gate = captured?.isSafeToShowInterstitial;
    expect(gate?.()).toBe(false);

    h.inputHost().toggle('Escape');
    expect(h.inputHost().playing()).toBe(true);
    // Playing is never a safe interstitial window.
    expect(gate?.()).toBe(false);
    expect(notifications).toEqual([]);

    // The final step ends the match; the hook fires after ui.finish(), in the menu.
    h.tick(1 / 180);
    expect(h.inputHost().playing()).toBe(false);
    expect(h.uiCalls.finish).toHaveLength(1);
    expect(notifications).toEqual([{ finishCalls: 1 }]);
    expect(gate?.()).toBe(true);
    h.tick(1 / 60);
    expect(notifications).toHaveLength(1);
    h.app.dispose();
    expect(gate?.()).toBe(false);
  });

  it('never fires the natural-break hook when leaving a campaign mid-run, pausing or losing the context', async () => {
    const notify = vi.fn();
    const h = createHarness({
      commerce: () => ({
        ui: emptyCommerceUi(),
        start: () => Promise.resolve(),
        dispose: () => {},
        notifyNaturalBreak: notify,
      }),
    });
    await startHangar(h);
    h.hangarDeps().play('campaign', 'first-watch');
    await h.flush();
    expect(h.inputHost().playing()).toBe(true);
    expect(notify).not.toHaveBeenCalled();

    h.inputHost().toggle('Escape');
    expect(h.uiCalls.pause).toHaveLength(1);
    h.tick(1 / 60);
    expect(notify).not.toHaveBeenCalled();
    h.hangarDeps().leave();
    await h.flush();
    expect(h.inputHost().playing()).toBe(false);
    expect(notify).not.toHaveBeenCalled();

    h.hangarDeps().play();
    await h.flush();
    expect(h.inputHost().playing()).toBe(true);
    h.triggerContextLost();
    expect(notify).not.toHaveBeenCalled();
    h.app.dispose();
  });

  it('suppresses audio on ad activity, restores once per ad, and clears suppression on dispose', async () => {
    let captured: CommerceCreateOptions | undefined;
    const h = createHarness({
      commerce: (options) => {
        captured = options;
        return {
          ui: emptyCommerceUi(),
          start: () => Promise.resolve(),
          dispose: () => {
            // Mirrors the real controller: disposal ends an open ad once.
            options.onAdActivity?.(false);
          },
          notifyNaturalBreak: () => {},
        };
      },
    });
    await startHangar(h);
    expect(h.audioCalls.suppressions).toEqual([]);
    expect(() => {
      captured?.onAdActivity?.(true);
    }).not.toThrow();
    expect(h.audioCalls.suppressions).toEqual([{ reason: 'ad', suppressed: true }]);
    captured?.onAdActivity?.(true);
    expect(h.audioCalls.suppressions).toHaveLength(1);
    captured?.onAdActivity?.(false);
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'ad', suppressed: true },
      { reason: 'ad', suppressed: false },
    ]);
    captured?.onAdActivity?.(false);
    expect(h.audioCalls.suppressions).toHaveLength(2);

    // A second ad is still open during teardown: WarApp releases it exactly once.
    captured?.onAdActivity?.(true);
    expect(h.audioCalls.suppressions).toHaveLength(3);
    h.app.dispose();
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'ad', suppressed: true },
      { reason: 'ad', suppressed: false },
      { reason: 'ad', suppressed: true },
      { reason: 'ad', suppressed: false },
    ]);
    expect(h.audioDisposeCount()).toBe(1);
    captured?.onAdActivity?.(true);
    captured?.onAdActivity?.(false);
    expect(h.audioCalls.suppressions).toHaveLength(4);
  });

  it('clears ad audio suppression when leaving the match flow to the menu', async () => {
    let captured: CommerceCreateOptions | undefined;
    const h = createHarness({
      commerce: (options) => {
        captured = options;
        return {
          ui: emptyCommerceUi(),
          start: () => Promise.resolve(),
          dispose: () => {},
          notifyNaturalBreak: () => {},
        };
      },
    });
    await startHangar(h);
    captured?.onAdActivity?.(true);
    expect(h.audioCalls.suppressions).toEqual([{ reason: 'ad', suppressed: true }]);
    h.hangarDeps().leave();
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'ad', suppressed: true },
      { reason: 'ad', suppressed: false },
    ]);
    captured?.onAdActivity?.(false);
    expect(h.audioCalls.suppressions).toHaveLength(2);
    h.app.dispose();
  });

  it('applies the initial host audio state, follows changes and never touches the user mute flag', async () => {
    const host = createHostAudioState(false);
    const h = createHarness({ audioState: host.port });
    await h.app.init();
    await h.flush();
    expect(host.reads()).toBe(1);
    expect(host.listenerCount()).toBe(1);
    expect(h.audioCalls.suppressions).toEqual([{ reason: 'host', suppressed: true }]);

    h.inputHost().sound();
    expect(h.uiCalls.setMute).toEqual([true]);
    expect(h.audioCalls.suppressions).toEqual([{ reason: 'host', suppressed: true }]);

    host.emit(true);
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'host', suppressed: true },
      { reason: 'host', suppressed: false },
    ]);
    expect(h.uiCalls.setMute).toEqual([true]);
    host.emit(true);
    expect(h.audioCalls.suppressions).toHaveLength(2);
    host.emit(false);
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'host', suppressed: true },
      { reason: 'host', suppressed: false },
      { reason: 'host', suppressed: true },
    ]);
    expect(h.uiCalls.setMute).toEqual([true]);

    h.app.dispose();
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'host', suppressed: true },
      { reason: 'host', suppressed: false },
      { reason: 'host', suppressed: true },
      { reason: 'host', suppressed: false },
    ]);
    expect(host.listenerCount()).toBe(0);
    expect(h.audioDisposeCount()).toBe(1);
    host.emit(true);
    expect(h.audioCalls.suppressions).toHaveLength(4);
  });

  it('keeps host and ad suppression independent in WarApp orchestration', async () => {
    const host = createHostAudioState(false);
    let captured: CommerceCreateOptions | undefined;
    const h = createHarness({
      audioState: host.port,
      commerce: (options) => {
        captured = options;
        return {
          ui: emptyCommerceUi(),
          start: () => Promise.resolve(),
          dispose: () => {},
          notifyNaturalBreak: () => {},
        };
      },
    });
    await startHangar(h);
    expect(h.audioCalls.suppressions).toEqual([{ reason: 'host', suppressed: true }]);
    captured?.onAdActivity?.(true);
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'host', suppressed: true },
      { reason: 'ad', suppressed: true },
    ]);
    host.emit(true);
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'host', suppressed: true },
      { reason: 'ad', suppressed: true },
      { reason: 'host', suppressed: false },
    ]);
    captured?.onAdActivity?.(false);
    expect(h.audioCalls.suppressions).toEqual([
      { reason: 'host', suppressed: true },
      { reason: 'ad', suppressed: true },
      { reason: 'host', suppressed: false },
      { reason: 'ad', suppressed: false },
    ]);
    h.app.dispose();
  });

  it('keeps working with legacy WarAudio and a missing or throwing host audio port', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let captured: CommerceCreateOptions | undefined;
      const h = createHarness({
        legacyAudio: true,
        commerce: (options) => {
          captured = options;
          return {
            ui: emptyCommerceUi(),
            start: () => Promise.resolve(),
            dispose: () => {},
            notifyNaturalBreak: () => {},
          };
        },
      });
      await startHangar(h);
      expect(() => {
        captured?.onAdActivity?.(true);
        captured?.onAdActivity?.(false);
      }).not.toThrow();
      h.app.dispose();
      expect(h.audioDisposeCount()).toBe(1);

      const throwing = createHarness({
        audioState: {
          isEnabled(): boolean {
            throw new Error('host blocked');
          },
          subscribe(): () => void {
            throw new Error('host blocked');
          },
        },
      });
      await throwing.app.init();
      await throwing.flush();
      expect(throwing.loadingCalls.failures).toHaveLength(0);
      expect(throwing.audioCalls.suppressions).toEqual([]);
      throwing.app.dispose();
      const plain = createHarness();
      await plain.app.init();
      await plain.flush();
      expect(plain.audioCalls.suppressions).toEqual([]);
      plain.app.dispose();
    } finally {
      errors.mockRestore();
    }
  });

  it('reads platform.locale only after init, normalizes it and uses it for app-owned UI strings', async () => {
    const h = createHarness({ locale: 'en-US' });
    expect(getLocale()).toBe('ru');
    await h.app.init();
    expect(getLocale()).toBe('en');
    h.hangarDeps().onPreview();
    await h.flush();
    expect(h.loadingCalls.shown).toEqual(['Preparing the hangar']);
    h.app.dispose();

    const unsupported = createHarness({ locale: 'de-DE' });
    await unsupported.app.init();
    expect(getLocale()).toBe('ru');
    unsupported.hangarDeps().onPreview();
    await unsupported.flush();
    expect(unsupported.loadingCalls.shown).toEqual(['Подготовка ангара']);
    unsupported.app.dispose();

    const legacy = createHarness();
    await legacy.app.init();
    expect(getLocale()).toBe('ru');
    legacy.app.dispose();
  });
});
