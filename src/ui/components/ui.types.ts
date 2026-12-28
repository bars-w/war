import type { Loadout, LoadoutOptions } from '../../data/data';
import type { CareerStore } from '../../features/career/career.store';
import type { CareerSpec, MatchReport, PlayerProfileV4 } from '../../features/career/career.types';
import type { GameMode, MatchState, PresetPackage, TrialRun } from '../../features/battle/match/model';

export type UiToast = (message: string) => void;
export type UiPop = (type: string, title: string, html?: string) => void;
export type SwitchTab = (tab: number) => void;
/** Start a normal match (no argument), the solo timed run, or a campaign mission. */
export type PlayHandler = (kind?: 'trial' | 'campaign', campaignMissionId?: string) => void;

/** Optional authored context shown in the pause panel during a campaign mission. */
export interface PauseCampaignContext {
  readonly title: string;
  readonly goal: string;
  readonly log?: readonly { readonly speaker: string; readonly text: string }[];
}

/** Storage and fullscreen slice of the legacy platform view used by the DOM UI. */
export interface HangarStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export interface HangarFullscreen {
  toggle(): Promise<void>;
  onChange(handler: (active: boolean) => void): void;
}
export interface HangarPlatform {
  readonly storage: HangarStorage;
  readonly fullscreen: HangarFullscreen;
}

/** Transient dye try-on selected in the market screens. */
export interface ShopState {
  category: number;
  tryDye: number | null;
}

/** Resolved combat snapshot plus preset previews forwarded to the hangar renderer. */
export interface HangarBonus extends CareerSpec {
  presets: Array<PresetPackage & { readonly bonus: CareerSpec }>;
}

/** Options read by createView()/hangarAssets() on every menu frame. */
export interface HangarViewOptions extends LoadoutOptions {
  readonly center: boolean;
  readonly shopping: boolean;
  readonly previewSlot: number;
  readonly bonus: CareerSpec;
  readonly reloadFactor: number;
}

/** Dependencies injected by the composition root into hangar(). */
export interface HangarDeps {
  readonly play: PlayHandler;
  readonly leave: () => void;
  readonly resume: () => void;
  readonly audio: () => void;
  readonly platform: HangarPlatform;
  readonly career: CareerStore;
  readonly onPreview: () => void;
}

/** Shared state/actions passed from the hangar controller to its screens. */
export interface TrainingActions {
  /** Sole owner of the career profile, read via view and changed via commands. */
  readonly career: CareerStore;
  readonly panel: HTMLElement;
  readonly pop: UiPop;
  /** Refresh the storage availability caption after a command without refresh(). */
  readonly syncStorage: () => void;
  readonly refresh: () => void;
  readonly close: () => void;
  readonly switchTab: SwitchTab;
  readonly toast: UiToast;
}

/** Inventory dialogs also need the currently previewed weapon slot. */
export interface InventoryState extends TrainingActions {
  readonly slot: number;
}

export interface HangarActions extends TrainingActions {
  readonly slot: number;
  readonly portrait: readonly string[];
  readonly play: PlayHandler;
  readonly shopState: ShopState;
  readonly showReport: (report: MatchReport) => void;
  readonly previewDye: (id: number) => void;
}

/** Public controller surface consumed by the app runtime. */
export interface HangarUI {
  hide(): void;
  pause(trial: TrialRun | null, campaign?: PauseCampaignContext): void;
  lobby(): void;
  readonly trialBest: readonly number[] | undefined;
  finish(state: MatchState): void;
  setMute(mute: boolean): void;
  readonly hero: number;
  readonly levelId: string;
  readonly gameType: GameMode;
  readonly history: readonly MatchReport[];
  readonly kit: Loadout;
  readonly bonus: HangarBonus;
  readonly options: HangarViewOptions;
  key(code: string): void;
  /** Removes global listeners/timers owned by the hangar controller. */
  dispose?(): void;
}

export type { PlayerProfileV4 };
