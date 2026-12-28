import type { ResourceProgress } from '../assets/ResourceManager';
import type { MovementState } from '../audio/audio';
import type { AudioSuppressionReason, PlayOptions } from '../audio/audio.types';
import type { GameLoopOptions } from '../core/GameLoop';
import type { BattleServices, BattleSetup, BattleSystem } from '../features/battle/battle.system';
import type { MatchState } from '../features/battle/match/model';
import type { CareerStorage, CareerStore, CareerStoreOptions } from '../features/career/career.store';
import type { CommandState, InputCommands } from '../input/commands';
import type { WebPlatformAudioState } from '../platform/contracts/web-platform';
import type { HangarDeps, HangarPlatform, HangarUI, HangarViewOptions } from '../ui/components/ui.types';
import type { drawHUD as DrawHUD } from '../ui/hud/hud';
import type { ViewCombat, ViewDraw } from './GameView.types';
import type { OnlineTransportKind } from './online-config';
import type { CreateWarOnline } from './online-types';
import type { CreateWarCommerce } from './commerce-types';

export type WarUnsubscribe = () => void;
export type WarAudioScene = 'lobby' | 'pause' | 'match';

/** Audio facade injected by boot; production uses the existing audio module. */
export interface WarAudio {
  enable(): void;
  snd(name: string, options?: PlayOptions): void;
  toggleMute(): boolean;
  audioScene(scene: WarAudioScene): void;
  /** Optional dedicated boss layer (separate from the regular score rotation). */
  boss?(active: boolean): void;
  movement(p: MovementState, phase?: number | null): void;
  /**
   * Optional temporary suppression (ads/host mute). Must not change the user's
   * mute preference. Older audio facades without this method keep working.
   */
  setSuppressed?(reason: AudioSuppressionReason, suppressed: boolean): void;
  /** Optional final teardown supplied by the browser audio facade. */
  dispose?(): void;
}

/** Legacy-shaped typed platform surface consumed by the app and hangar UI. */
export interface WarPlatform {
  init(): Promise<void>;
  ready(): void;
  /**
   * Optional host UI locale tag (for example `ru`, `en`, `en-US`); read by
   * WarApp after `init()` and normalized via `src/i18n`. Missing/unsupported
   * values keep the Russian default. Fake platforms in tests may omit it.
   */
  readonly locale?: string;
  /** Optional final teardown supplied by adapters that hold runtime resources. */
  dispose?(): void;
  /** Transport family allowed in this build; omitted means own-server (web/VK). */
  readonly onlineTransport?: OnlineTransportKind;
  /**
   * VK-only capability: fetches fresh signed launch params from VK Bridge for
   * own-server sign-in. Absent on web and Playgama, so those keep the guest flow.
   */
  getOnlineLaunchParams?(): Promise<Record<string, string>>;
  readonly storage: CareerStorage;
  readonly lifecycle: {
    onPause(handler: () => void): WarUnsubscribe;
  };
  readonly fullscreen: HangarPlatform['fullscreen'];
  /**
   * Optional host audio state. Only adapters backed by a host that reports
   * audio mute expose it (web/VK omit it and stay audible by default).
   */
  readonly audioState?: WebPlatformAudioState;
}

/** DOM-bound loading panel operations from `src/app/loading.ts`. */
export interface WarLoading {
  show(message: string): void;
  update(progress: ResourceProgress): void;
  hide(): void;
  failure(error: unknown, again: () => void, back?: (() => void) | null): void;
}

/** Resource group loader used for hangar previews and match assets. */
export interface WarResources {
  loadGroup(
    group: string,
    ids: Iterable<string>,
    notify?: (progress: ResourceProgress) => void,
  ): Promise<void>;
  /** Final teardown: dispose retained templates and any still-pending results. */
  disposeAll?(): void;
}

export type WarHudPainter = (context: CanvasRenderingContext2D) => void;

/**
 * DOM shell owned by the browser entry point. Keeps element ids, canvas/2D
 * context and browser listeners out of WarApp; every subscription returns an
 * unsubscribe so WarApp.dispose() can release what the app registered.
 */
export interface WarDom {
  readonly documentHidden: boolean;
  readonly goDisabled: boolean;
  isRailPreviewSelected(): boolean;
  setGoDisabled(disabled: boolean): void;
  showTip(message: string): void;
  /**
   * In-match connection/presence banner above the canvas. `null` hides it and
   * clears the status text; never blocks pointer/keyboard input.
   */
  setNetworkNotice?(text: string | null): void;
  /**
   * Mirrors the active radio line into a visually hidden ARIA live region so
   * screen readers can announce canvas subtitles. Empty string clears it.
   */
  setLiveCaption?(text: string): void;
  /** true mirrors `document.body.dataset.loading = 'preview'`; false deletes it. */
  setBodyLoading(loading: boolean): void;
  clearHud(): void;
  /** Runs the supplied HUD painter with the canvas 2D context from boot. */
  paintHud(painter: WarHudPainter): void;
  onPosesClick(listener: () => void): WarUnsubscribe;
  onContextLost(listener: () => void): WarUnsubscribe;
  onContextRestored(listener: () => void): WarUnsubscribe;
  /** Idempotent: removes resize listener and any preview loading marker. */
  dispose(): void;
}

export interface WarInputHost {
  readonly toggle: (code: string) => void;
  readonly sound: () => void;
  readonly playing: () => boolean;
  readonly state: () => CommandState;
}

/** Input commands plus ownership of the global handlers installed by controls(). */
export interface WarInputBinding {
  readonly commands: InputCommands;
  dispose(): void;
}

export type CreateWarInput = (host: WarInputHost) => WarInputBinding;

export interface WarLoop {
  start(): void;
  stop(): void;
}

export type CreateWarLoop = (options: GameLoopOptions) => WarLoop;
export type CreateWarView = () => ViewDraw;

/** Lazy `./combat` module: combat visuals, HUD painter and battle dependencies. */
export interface WarCombatModule extends ViewCombat {
  readonly drawHUD: typeof DrawHUD;
}

export type LoadWarCombat = () => Promise<WarCombatModule>;
export type CreateWarBattle = (setup: BattleSetup, services: BattleServices) => BattleSystem;
export type CreateWarCareer = (storage: CareerStorage, options: CareerStoreOptions) => CareerStore;
export type CreateWarHangar = (deps: HangarDeps) => HangarUI;
export type MatchAssetsFn = (snapshot: Readonly<MatchState>) => string[];
export type HangarAssetsFn = (hero: number, options: HangarViewOptions, rail: boolean) => string[];

/**
 * Explicit collaborators of WarApp. main.ts supplies the browser-backed
 * implementations; tests can substitute deterministic in-memory fakes.
 */
export interface WarAppDeps {
  readonly platform: WarPlatform;
  readonly audio: WarAudio;
  readonly loading: WarLoading;
  readonly resources: WarResources;
  readonly dom: WarDom;
  readonly createInput: CreateWarInput;
  readonly createLoop: CreateWarLoop;
  readonly createView: CreateWarView;
  readonly loadCombat: LoadWarCombat;
  readonly createBattle: CreateWarBattle;
  readonly createCareer: CreateWarCareer;
  readonly createHangar: CreateWarHangar;
  readonly matchAssets: MatchAssetsFn;
  readonly hangarAssets: HangarAssetsFn;
  readonly installFonts: () => void;
  readonly now: () => number;
  readonly randomSeed: () => number;
  readonly reload: () => void;
  /**
   * Platform-selected online composition (own-server for web/VK, Playgama
   * Bridge for the isolated Playgama artifact). Absent only in tests that
   * exercise offline play in isolation.
   */
  readonly online?: CreateWarOnline;
  /**
   * Platform-selected commerce composition (Playgama storefront/ads, VK ads,
   * Android consent-gated native ads). Web selects a null stub; absent in
   * isolated offline tests.
   */
  readonly commerce?: CreateWarCommerce;
}
