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

/** Online match modes offered by the lobby dialog. */
export type OnlineMode = 'duel' | 'siege';

/** UI-facing lifecycle of the online session (pure view state, no sockets). */
export type OnlinePhase =
  | 'unavailable'
  | 'preparing'
  | 'ready'
  | 'searching'
  | 'waiting'
  | 'starting'
  | 'syncing'
  | 'playing'
  | 'result'
  | 'error';

export interface OnlineNoticeView {
  /** Stable machine code from our own tables; never a token or raw server body. */
  readonly code: string;
  readonly message: string;
}

export interface OnlineParticipantView {
  readonly playerId: string;
  /** Human label: «Вы» for the local player, otherwise «Игрок N». */
  readonly label: string;
  readonly ready: boolean;
  readonly leader: boolean;
  readonly self: boolean;
}

/** Server-authoritative rating slice for the local player. */
export interface OnlineRatingView {
  readonly status: 'applied' | 'duplicate' | 'failed' | 'not_applicable';
  readonly delta: number | null;
  readonly ratingBefore: number | null;
  readonly ratingAfter: number | null;
  readonly tierName: string | null;
  /** Optional platform-specific explanation shown instead of the default label copy. */
  readonly note?: string | null;
}

/** One public ladder row supplied by a platform rating controller. */
export interface OnlineLeaderboardEntryView {
  readonly rank: number;
  readonly name: string;
  readonly rating: number;
  readonly self: boolean;
}

/** Optional public rating table rendered in the dialog when a platform exposes it. */
export interface OnlineLeaderboardView {
  readonly label: string;
  readonly entries: readonly OnlineLeaderboardEntryView[];
}

/** Optional personal rating card rendered in the dialog (platform ladder, never own-server Elo). */
export interface OnlineProfileView {
  readonly label: string;
  readonly rating: number | null;
  readonly matchesPlayed: number | null;
  readonly note?: string | null;
  readonly leaderboard?: OnlineLeaderboardView | null;
}

/** Authoritative match_end result rewritten from the local player's side. */
export interface OnlineResultView {
  readonly mode: OnlineMode;
  readonly outcome: 'victory' | 'defeat' | 'draw' | 'annulled';
  readonly serverOutcome: 'A' | 'B' | 'draw' | 'annulled';
  readonly reason: 'completed' | 'forfeit' | 'aborted';
  readonly title: string;
  readonly detail: string;
  readonly score: readonly number[];
  readonly ownScore: number | null;
  readonly opponentScore: number | null;
  readonly rating: OnlineRatingView;
  /** Heading above the rating block; defaults to the own-server label when omitted. */
  readonly ratingLabel?: string | null;
}

/** Snapshot rendered by the hangar's online dialog. */
export interface OnlinePanelView {
  readonly phase: OnlinePhase;
  readonly configured: boolean;
  readonly mode: OnlineMode;
  readonly selfPlayerId: string | null;
  readonly participants: readonly OnlineParticipantView[];
  readonly maxPlayers: number;
  readonly selfReady: boolean;
  readonly canSelectMode: boolean;
  readonly canFind: boolean;
  readonly canReady: boolean;
  readonly canLeave: boolean;
  readonly statusText: string;
  readonly leadText: string;
  readonly error: OnlineNoticeView | null;
  readonly result: OnlineResultView | null;
  /** Platform personal rating card; absent for the own-server controller. */
  readonly profile?: OnlineProfileView | null;
  /** True when the local player may explicitly start the room (Playgama siege host). */
  readonly canStart?: boolean;
}

/** Actions the hangar forwards from the online dialog to the app controller. */
export interface HangarOnline {
  view(): OnlinePanelView;
  subscribe(listener: () => void): () => void;
  /** Dialog opened: warm the guest identity (idempotent for result/error states). */
  open(): void;
  /** Dialog closed by the user: leave the room/queue and release the socket. */
  close(): void;
  selectMode(mode: OnlineMode): void;
  find(): void;
  retry(): void;
  setReady(ready: boolean): void;
  /** Explicit start for host-controlled rooms (Playgama siege). Optional for other transports. */
  startMatch?(): void;
  /** Cancel matchmaking / leave the current room and stay in the dialog. */
  leave(): void;
  /** Result screen → mode selection, keeping the authenticated socket for a rematch. */
  returnToLobby(): void;
}

/** Visual tone of a commerce status message (live region in the store). */
export type CommerceNoticeTone = 'info' | 'success' | 'busy' | 'error';

export interface CommerceNoticeView {
  readonly tone: CommerceNoticeTone;
  readonly message: string;
}

export type CommerceCatalogState = 'loading' | 'ready' | 'empty' | 'error' | 'unavailable';

/** One SDK-catalog product enriched with its configured grant (price stays SDK-only). */
export interface CommerceProductView {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** Display price exactly as supplied by the platform catalog. */
  readonly price: string;
  /** ISO currency code supplied by the platform catalog. */
  readonly currencyCode: string;
  readonly kind: 'consumable' | 'entitlement';
  /** Configured grant description, e.g. «+80 ◆» or «Окраска «Полярная ночь»». */
  readonly benefit: string;
  /** Permanent cosmetic already present in the profile. */
  readonly owned: boolean;
  readonly busy: boolean;
  readonly canBuy: boolean;
}

export interface CommerceRewardedView {
  readonly amount: number;
  readonly busy: boolean;
  readonly canWatch: boolean;
}

/** Android ad-consent UI state: ask explicitly, or show a decision with a change action. */
export type CommerceConsentState = 'prompt' | 'granted' | 'denied';

export type CommerceConsentDecision = 'granted' | 'denied';

/** Pure consent slice of the Android ads-only storefront; no storage/SDK objects. */
export interface CommerceConsentView {
  readonly state: CommerceConsentState;
  /** Fixed localized storage failure message, or null. Never raw exception text. */
  readonly error: string | null;
}

/** Pure view model of the optional premium storefront; no SDK objects. */
export interface CommerceView {
  /** False hides the whole section (unsupported platform, preview without payments/ads). */
  readonly visible: boolean;
  readonly status: 'loading' | 'ready' | 'unavailable';
  /**
   * True for an ads-only composition without a purchases port (VK): the UI
   * renders only the rewarded block, never catalog/purchase markup. Absent
   * (falsy) keeps the full storefront layout used by Playgama.
   */
  readonly adsOnly?: boolean;
  readonly purchasesAvailable: boolean;
  readonly catalog: CommerceCatalogState;
  readonly products: readonly CommerceProductView[];
  /** Rendered only when rewarded ads are ready and supported. */
  readonly rewarded: CommerceRewardedView | null;
  /**
   * Android ads-only consent slice. Absent for VK/Playgama (their markup and
   * behavior stay unchanged). `prompt` asks for an explicit decision;
   * `granted`/`denied` show the persisted state with a change action.
   */
  readonly consent?: CommerceConsentView | null;
  /** Last safe status of an explicit purchase/reward/restore attempt. */
  readonly notice: CommerceNoticeView | null;
  readonly restoring: boolean;
  /** Current crystal balance mirrored from the career wallet. */
  readonly balance: number;
}

/** Actions the hangar storefront forwards to the app commerce controller. */
export interface HangarCommerce {
  view(): CommerceView;
  subscribe(listener: () => void): () => void;
  /** Store opened: warm catalog and run an idempotent restore. */
  open(): void;
  /** Explicit purchase click for one product id shown in the catalog. */
  buy(productId: string): void;
  /** Explicit rewarded-ad click; never automatic. */
  watchRewarded(): void;
  /** Android: persist an explicit ad/analytics consent decision. Optional elsewhere. */
  decideConsent?(decision: CommerceConsentDecision): void;
  /** Android: reopen the consent choice without changing the stored decision yet. */
  changeConsent?(): void;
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
  /** Online lobby bridge; absent only in isolated UI harnesses. */
  readonly online?: HangarOnline;
  /** Optional platform commerce controller; absent on web. */
  readonly commerce?: HangarCommerce;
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
  /** Optional premium storefront controller; absent on web. */
  readonly commerce?: HangarCommerce;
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
  pause(trial: TrialRun | null, campaign?: PauseCampaignContext, online?: boolean): void;
  lobby(): void;
  /** Re-opens the online dialog (used for the authoritative result / error screens). */
  showOnline?(): void;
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
