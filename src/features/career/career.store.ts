import {
  buy,
  available as careerAvailable,
  claim as claimCareerContract,
  freshProfile,
  initial,
  rank,
  restore,
  saveKit,
  settle as settleCareer,
  spec as careerSpec,
  toggleItem,
  train as trainPerk,
  useKit as usePreset,
} from './career';
import {
  acquireGear,
  claimTier,
  contractClaim,
  craft,
  enableMeta,
  equipVariant,
  openCrate,
  requireCareerProfile,
  rotate,
  setFocus,
} from './meta';
import { saveTrial } from '../battle/modes/trial';
import {
  completeCampaignMission as advanceCampaign,
  markCampaignScene as rememberCampaignScene,
} from '../campaign/campaign';
import { rack } from '../arsenal/arsenal';
import { equipGear, hardware } from '../arsenal/equipment';
import { loadout } from '../../data/data';
import { checkGear, chooseRole, roles } from '../roster/classes';
import { learn } from '../roster/schools';
import { getLevel } from '../arena/config';
import { rules } from '../battle/modes/domination';
import type { LoadoutOptions } from '../../data/data';
import type { GameMode, PresetPackage } from '../battle/match/model';
import type {
  BoardType,
  CareerProfileV4,
  CareerSpec,
  CareerView,
  CrateDrop,
  Difficulty,
  MatchReport,
  PlayerProfileV4,
  SettlementState,
} from './career.types';

/**
 * CareerStore — the single owner of the live career profile and its persistence.
 *
 * Public API (synchronous on purpose: every hangar handler already reads `view`
 * immediately after a command):
 *  - `view` returns a deeply frozen, detached `CareerView`; mutating it cannot
 *    reach the store. Reading it also rotates daily/weekly/season boards with the
 *    injected clock, matching the old refresh()/draw() behaviour.
 *  - `saved` is true only while the in-memory profile is safely stored in the
 *    primary key. `status` gives the detailed persistence state: saved,
 *    recovery-required, storage-unavailable, conflict or write-failed.
 *  - Loading never overwrites damaged or unreadable data. Corrupt primary or
 *    legacy values are kept byte-for-byte until the user explicitly restores
 *    the backup, imports another profile or starts a new one; only then is the
 *    damaged raw archived to CAREER_QUARANTINE_KEY and the primary replaced.
 *  - Before a valid primary is overwritten its previous raw value is copied to
 *    CAREER_BACKUP_KEY (best-effort). Before any write the current primary is
 *    compared with the last raw value this store observed; a difference is an
 *    explicit conflict and is never clobbered.
 *  - Command methods validate and apply one user action, then persist only when
 *    the old UI persisted (notably: failed purchases/training/claims do not
 *    write, while focus/refund/callsign/hero selections do).
 *  - Each method returns the domain result (boolean, CrateDrop, MatchReport) or
 *    a small typed result for actions whose UI needs extra detail (hero/role
 *    adaptation, gear equip outcome).
 *  - `bonus()`, `spec()`, `available()` and `previewGear()` are store-owned read
 *    derivations. They run domain helpers on the mutable profile or a throwaway
 *    clone, so UI never invokes mutating helpers on its frozen `view`.
 *  - Clock and random sources are injectable for deterministic tests.
 */
export const CAREER_PROFILE_KEY = 'sector07.career.v14';
export const CAREER_BACKUP_KEY = 'sector07.career.v14.backup';
export const CAREER_QUARANTINE_KEY = 'sector07.career.v14.quarantine';
export const CAREER_FALLBACK_KEYS = [
  'sector07.career.v13',
  'sector07.career.v12',
  'sector07.career.v11',
  'sector07.career.v10',
  'sector07.career.v9',
  'sector07.career.v8',
  'sector07.career.v4',
] as const;
const CAREER_KEYS: readonly string[] = [CAREER_PROFILE_KEY, ...CAREER_FALLBACK_KEYS];
export const LEGACY_KIT_KEY = 'dock3kit';

export interface CareerStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CareerStoreOptions {
  /** Injectable wall clock; production defaults to Date.now. */
  readonly now?: () => number;
  /** Injectable random source for crates; production defaults to Math.random. */
  readonly random?: () => number;
}

/** Result of the boot-time read of persisted career data. */
export type CareerLoadStatus = 'ready' | 'recovery-required' | 'storage-unavailable';

/** Overall persistence state; `saved` is true only for 'saved'. */
export type CareerStoreStatus =
  'saved' | 'recovery-required' | 'storage-unavailable' | 'conflict' | 'write-failed';

export type CareerRecoveryReason = 'corrupt' | 'missing-primary';

/** Typed recovery details exposed to the UI while automatic saving is blocked. */
export interface CareerRecoveryInfo {
  readonly reason: CareerRecoveryReason;
  /** Key holding the damaged raw value, or the primary key when it is missing. */
  readonly sourceKey: string;
  /** Exact unreadable raw text, or null when only a valid backup remains. */
  readonly corruptRaw: string | null;
  /** True only when CAREER_BACKUP_KEY holds a parseable and valid v4 profile. */
  readonly backupAvailable: boolean;
}

/** The primary changed outside this store after it was loaded or last written. */
export interface CareerConflictInfo {
  readonly key: string;
  /** Raw value currently stored in the primary, or null if it was removed. */
  readonly remoteRaw: string | null;
  /** Raw value this store last loaded or persisted for the primary. */
  readonly expectedRaw: string | null;
}

export type CareerStoreErrorCode =
  | 'read-failed'
  | 'write-failed'
  | 'backup-failed'
  | 'archive-failed'
  | 'conflict'
  | 'invalid-backup'
  | 'not-in-recovery';

/** Last storage problem; `backup-failed` can coexist with `saved === true`. */
export interface CareerStoreError {
  readonly code: CareerStoreErrorCode;
  readonly key: string;
  readonly message: string;
}

export interface CareerPersistenceSnapshot {
  readonly status: CareerStoreStatus;
  readonly saved: boolean;
  readonly loadStatus: CareerLoadStatus;
  readonly recovery: CareerRecoveryInfo | null;
  readonly conflict: CareerConflictInfo | null;
  readonly error: CareerStoreError | null;
}

export type CareerStatusListener = (snapshot: CareerPersistenceSnapshot) => void;

type RawRead =
  { readonly ok: true; readonly value: string | null } | { readonly ok: false; readonly message: string };

type StorageRead =
  | { readonly kind: 'unavailable'; readonly key: string; readonly message: string }
  | { readonly kind: 'profile'; readonly profile: CareerProfileV4; readonly raw: string | null }
  | { readonly kind: 'recovery'; readonly info: CareerRecoveryInfo };

/** Preview shown in the import confirmation dialog. */
export interface CareerImportSummary {
  readonly level: number;
  readonly credits: number;
  readonly matches: number;
}

export interface HeroSelectionResult {
  readonly ok: boolean;
  readonly adapted: boolean;
}

export interface RoleSelectionResult {
  readonly ok: boolean;
  readonly kitChanged: boolean;
}

export type GearToggleResult =
  | { readonly ok: true; readonly removed: boolean; readonly adapted: boolean }
  | { readonly ok: false; readonly reason: 'unknown' | 'role' | 'credits' };

export type GadgetSelectionResult =
  | { readonly ok: true; readonly adapted: boolean }
  | { readonly ok: false; readonly reason: 'invalid' | 'role' };

export interface CareerBonus extends CareerSpec {
  presets: Array<PresetPackage & { readonly bonus: CareerSpec }>;
}

const CALLSIGN_RE = /[^а-яА-ЯёЁa-zA-Z0-9_-]/g;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function freezeClone<T>(value: T): T {
  const copy = structuredClone(value);
  const freeze = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    Object.freeze(node);
    for (const child of Object.values(node as Record<string, unknown>)) freeze(child);
  };
  freeze(copy);
  return copy;
}

export class CareerStore {
  private readonly storage: CareerStorage;
  private readonly nowSource: () => number;
  private readonly randomSource: () => number;
  private profile: CareerProfileV4;
  private cached: CareerView | undefined;
  private loadState: CareerLoadStatus = 'ready';
  private recoveryState: CareerRecoveryInfo | null = null;
  private conflictState: CareerConflictInfo | null = null;
  private errorState: CareerStoreError | null = null;
  private writeFailed = false;
  /** Raw primary value this store last loaded or successfully wrote; null if there was none. */
  private lastPersistedRaw: string | null = null;
  private readonly listeners = new Set<CareerStatusListener>();
  private lastEmittedSignature = '';

  constructor(storage: CareerStorage, options: CareerStoreOptions = {}) {
    this.storage = storage;
    this.nowSource = options.now ?? Date.now;
    this.randomSource = options.random ?? Math.random;
    this.profile = this.createFreshCareer();
    this.applyRead(this.readStorage());
    // Fresh, legacy-migrated and normalized valid profiles are saved on boot.
    // Recovery-required and unreadable-storage boots intentionally write nothing.
    if (this.loadState === 'ready') this.persist(true);
  }

  /** True only while the in-memory profile matches a successfully stored primary. */
  get saved(): boolean {
    return this.status === 'saved';
  }

  /** Detailed persistence state for UI and diagnostics. */
  get status(): CareerStoreStatus {
    if (this.loadState === 'storage-unavailable') return 'storage-unavailable';
    if (this.conflictState) return 'conflict';
    if (this.loadState === 'recovery-required') return 'recovery-required';
    return this.writeFailed ? 'write-failed' : 'saved';
  }

  /** Boot/read state; becomes 'ready' after an explicit recovery succeeds. */
  get loadStatus(): CareerLoadStatus {
    return this.loadState;
  }

  /** Details of the unresolved corrupt/missing save, or null when none is pending. */
  get recovery(): CareerRecoveryInfo | null {
    return this.recoveryState;
  }

  /** Details of an external primary modification; null when there is no conflict. */
  get conflict(): CareerConflictInfo | null {
    return this.conflictState;
  }

  /** Last storage error, including a non-fatal backup rotation warning. */
  get lastError(): CareerStoreError | null {
    return this.errorState;
  }

  /** Subscribe to persistence state changes; the returned function unsubscribes. */
  subscribe(listener: CareerStatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Injected clock, exposed for read-only UI countdowns. */
  now(): number {
    return this.nowSource();
  }

  /** Frozen, detached snapshot for rendering and pure read-only selectors. */
  get view(): CareerView {
    this.rotateClock();
    if (!this.cached) this.cached = freezeClone(this.profile);
    return this.cached;
  }

  // ---------------------------------------------------------------- identity

  /** Select a hero, keeping the old gear check (which may fall back to Assault). */
  setHero(hero: number): HeroSelectionResult {
    if (!Number.isInteger(hero) || hero < 0 || hero > 3) return { ok: false, adapted: false };
    const p = this.current();
    p.hero = hero;
    const adapted = !checkGear(p);
    this.cached = undefined;
    this.persist();
    return { ok: true, adapted };
  }

  /** Choose a battle class exactly as the role dialog did. */
  setRole(role: number): RoleSelectionResult {
    const p = this.current();
    const before = rack(p.kit).join(',');
    const ok = chooseRole(p, role);
    const kitChanged = ok && rack(p.kit).join(',') !== before;
    this.cached = undefined;
    if (ok) this.persist();
    return { ok, kitChanged };
  }

  /** Sanitize and store the callsign (input was already constrained by the UI). */
  setCallsign(raw: string): string {
    const p = this.current();
    p.callsign = raw.trim().replace(CALLSIGN_RE, '').slice(0, 10);
    this.cached = undefined;
    this.persist();
    return p.callsign;
  }

  setDifficulty(value: number): boolean {
    if (value !== 0 && value !== 1 && value !== 2) return false;
    const p = this.current();
    const difficulty: Difficulty = value;
    p.difficulty = difficulty;
    this.cached = undefined;
    this.persist();
    return true;
  }

  setGameType(type: GameMode): boolean {
    if (!Object.prototype.hasOwnProperty.call(rules, type)) return false;
    const p = this.current();
    p.gameType = type;
    this.cached = undefined;
    this.persist();
    return true;
  }

  setLevelId(id: string): boolean {
    const p = this.current();
    p.levelId = getLevel(id).id;
    this.cached = undefined;
    this.persist();
    return true;
  }

  // ----------------------------------------------------------------- presets

  savePreset(index: number): boolean {
    const p = this.current();
    if (!Number.isInteger(index) || index < 0 || index >= p.presets.length) return false;
    saveKit(p, index);
    this.cached = undefined;
    this.persist();
    return true;
  }

  applyPreset(index: number): boolean {
    const p = this.current();
    const ok = usePreset(p, index);
    this.cached = undefined;
    if (ok) this.persist();
    return ok;
  }

  // ---------------------------------------------------------------- training

  trainPerk(id: number): boolean {
    const p = this.current();
    const ok = trainPerk(p, id);
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  refundPerks(): boolean {
    const p = this.current();
    const row = p.skills[p.hero];
    if (!row) return false;
    row.fill(0);
    this.cached = undefined;
    this.persist();
    return true;
  }

  trainClassSkill(roleId: number, skill: number): boolean {
    const p = this.current();
    const ok = learn(p, roleId, skill);
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  refundClassTraining(roleId: number): boolean {
    const p = this.current();
    const row = p.training[roleId];
    if (!row) return false;
    row.fill(0);
    this.cached = undefined;
    this.persist();
    return true;
  }

  // --------------------------------------------------------- shop and armory

  buyItem(id: number): boolean {
    const p = this.current();
    const ok = buy(p, id);
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  toggleItem(id: number): boolean {
    const p = this.current();
    const ok = toggleItem(p, id);
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  /** Old shop button: toggle owned items, otherwise try to buy. */
  shopItem(id: number): boolean {
    const p = this.current();
    const ok = p.owned.includes(id) ? toggleItem(p, id) : buy(p, id);
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  /** Equip an owned weapon variant; the career store always has meta enabled. */
  equipWeapon(id: number, slot = 1): boolean {
    const p = this.current();
    const ok = equipVariant(p, id, slot);
    // equipVariant may normalize the kit before arm() rejects the slot.
    this.cached = undefined;
    if (ok) this.persist();
    return ok;
  }

  craftVariant(id: number): boolean {
    const p = this.current();
    const ok = craft(p, id);
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  setFocus(family: number): boolean {
    const p = this.current();
    const ok = setFocus(p, family);
    this.cached = undefined;
    // Old focus handlers always persisted after calling setFocus, even when false.
    this.persist();
    return ok;
  }

  openCrate(): CrateDrop | null {
    const p = this.current();
    const drop = openCrate(p, this.randomSource);
    if (!drop) return null;
    this.cached = undefined;
    this.persist();
    return drop;
  }

  /**
   * Toggle a hardware item. In career mode the first wear also buys it; class
   * mismatch and insufficient credits are reported separately for the toasts.
   */
  toggleGear(id: number): GearToggleResult {
    const p = this.current();
    const g = hardware.get(id);
    if (!g) return { ok: false, reason: 'unknown' };
    const removed = p.kit.gear[g.socket] === id;
    if (!removed) {
      if (g.role !== undefined && g.role !== p.role) return { ok: false, reason: 'role' };
      if (!acquireGear(p, id)) return { ok: false, reason: 'credits' };
    }
    p.kit = loadout(equipGear(p.kit, id));
    const adapted = !checkGear(p);
    this.cached = undefined;
    this.persist();
    return { ok: true, removed, adapted };
  }

  /** Remove an installed gear item (locker "×" button). */
  clearGear(id: number): boolean {
    const p = this.current();
    const g = hardware.get(id);
    if (!g || p.kit.gear[g.socket] !== id) return false;
    p.kit = loadout(equipGear(p.kit, id));
    this.cached = undefined;
    this.persist();
    return true;
  }

  /** Switch wrist/device gadget family from the gadget dialog. */
  selectGadget(field: 'wristId' | 'deviceId', id: number): GadgetSelectionResult {
    const p = this.current();
    if (!Number.isInteger(id) || !roles[id]) return { ok: false, reason: 'invalid' };
    if (id !== p.role) return { ok: false, reason: 'role' };
    const socket = field === 'wristId' ? 'wrist' : 'device';
    const gear = { ...p.kit.gear };
    delete gear[socket];
    p.kit = loadout(field === 'wristId' ? { ...p.kit, wristId: id, gear } : { ...p.kit, deviceId: id, gear });
    const adapted = !checkGear(p);
    this.cached = undefined;
    this.persist();
    return { ok: true, adapted };
  }

  // ------------------------------------------------------------- progression

  /** Claim a career contract from the reports/jobs screen. */
  claimContract(id: number): boolean {
    const p = this.current();
    const ok = claimCareerContract(p, id);
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  /** Claim a daily/weekly board contract (rotates with the injected clock). */
  claimBoardContract(type: BoardType, index: number): boolean {
    const p = this.current();
    const ok = contractClaim(p, type, index, this.nowSource());
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  claimSeasonTier(tier: number): boolean {
    const p = this.current();
    const ok = claimTier(p, tier, this.nowSource());
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  /** Record a finished solo trial if it beats the stored best. */
  recordTrial(state: Parameters<typeof saveTrial>[1]): boolean {
    const p = this.current();
    const ok = saveTrial(p, state);
    if (ok) {
      this.cached = undefined;
      this.persist();
    }
    return ok;
  }

  /** Persist that an authored opening scene has been watched or skipped. */
  markCampaignScene(scene: string): boolean {
    const p = this.current();
    const next = rememberCampaignScene(p.campaign, scene);
    if (!next) return false;
    p.campaign = next;
    this.cached = undefined;
    this.persist();
    return true;
  }

  /** Complete the next sequential campaign mission once and persist it. */
  completeCampaignMission(id: string): boolean {
    const p = this.current();
    const next = advanceCampaign(p.campaign, id);
    if (!next) return false;
    p.campaign = next;
    this.cached = undefined;
    this.persist();
    return true;
  }

  /**
   * Settle a finished match once with the store clock. The domain settle()
   * decides reward-once via history id/latestMatch; this method persists a
   * non-null report.
   */
  settleMatch(state: SettlementState): MatchReport | null {
    const p = this.current();
    const report = settleCareer(p, state, this.nowSource());
    if (!report) return null;
    this.cached = undefined;
    this.persist();
    return report;
  }

  // ---------------------------------------------------------- profile import

  /** Validate a parsed v4 profile value and return the old import summary, or null. */
  inspectProfile(raw: unknown): CareerImportSummary | null {
    try {
      const next = this.ensureCareer(restore(raw, this.nowSource()));
      rotate(next, this.nowSource());
      return { level: rank(next.xp).level, credits: next.credits, matches: next.stats.matches };
    } catch {
      return null;
    }
  }

  /**
   * Replace the current profile from an untrusted, already-parsed v4 JSON value,
   * enable meta if needed,
   * persist, and report whether the profile was accepted. Storage failures and
   * unresolved conflicts are reported through `saved`/`status`, not by rejecting
   * an otherwise valid profile. During recovery the damaged raw value is archived
   * first and primary is left untouched if that archive write or the primary
   * write fails, or if another tab changed primary in the meantime.
   */
  replaceProfile(raw: unknown): boolean {
    try {
      const next = this.ensureCareer(restore(raw, this.nowSource()));
      rotate(next, this.nowSource());
      this.profile = next;
      this.cached = undefined;
      if (this.loadState === 'recovery-required') {
        this.resolveRecovery(next);
        this.emit();
      } else if (this.loadState === 'ready') {
        this.persist();
      } else {
        this.emit();
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Explicitly replace the profile with a brand-new career. During recovery the
   * damaged raw value is archived before primary is overwritten; if that or the
   * primary write fails the store stays in recovery and reports `lastError`.
   */
  resetProfile(): void {
    const next = this.createFreshCareer();
    rotate(next, this.nowSource());
    this.profile = next;
    this.cached = undefined;
    if (this.loadState === 'recovery-required') {
      this.resolveRecovery(next);
      this.emit();
    } else if (this.loadState === 'ready') {
      this.persist();
    } else {
      this.emit();
    }
  }

  /**
   * Explicitly restore the validated backup during recovery. Returns true only
   * when the backup was validated, archived (if needed) and written to primary.
   */
  restoreBackup(): boolean {
    if (this.loadState !== 'recovery-required' || !this.recoveryState) {
      this.errorState = {
        code: 'not-in-recovery',
        key: CAREER_BACKUP_KEY,
        message: 'Recovery is not required',
      };
      this.emit();
      return false;
    }
    const read = this.readRaw(CAREER_BACKUP_KEY);
    if (!read.ok) {
      this.errorState = { code: 'read-failed', key: CAREER_BACKUP_KEY, message: read.message };
      this.emit();
      return false;
    }
    const next = read.value === null ? null : this.parseProfile(read.value);
    if (read.value === null || next === null) {
      this.recoveryState = { ...this.recoveryState, backupAvailable: false };
      this.errorState = {
        code: 'invalid-backup',
        key: CAREER_BACKUP_KEY,
        message: 'Backup is missing or invalid',
      };
      this.emit();
      return false;
    }
    rotate(next, this.nowSource());
    if (!this.resolveRecovery(next)) {
      this.emit();
      return false;
    }
    this.profile = next;
    this.cached = undefined;
    this.emit();
    return true;
  }

  /**
   * Re-read persisted data without writing. Use it to accept a newer profile
   * after a conflict or to retry after storage became readable again. Returns
   * true when a valid profile is loaded and saved. A corrupt primary moves the
   * store to recovery-required rather than being overwritten.
   */
  reloadFromStorage(): boolean {
    const read = this.readStorage();
    if (read.kind === 'unavailable') {
      this.errorState = { code: 'read-failed', key: read.key, message: read.message };
      this.emit();
      return false;
    }
    this.applyRead(read);
    if (this.loadState === 'ready') {
      this.persist(true);
      return this.status === 'saved';
    }
    this.emit();
    return false;
  }

  // --------------------------------------------------------- read derivations

  /** Pure combat spec for the live profile (or a specific hero). */
  spec(hero = this.profile.hero): CareerSpec {
    return careerSpec(this.current(), hero);
  }

  /** Remaining hero skill points; domain available() narrows its input in place. */
  available(hero = this.profile.hero): number {
    return careerAvailable(this.current(), hero);
  }

  /** Preset packages for the hangar preview, computed on throwaway clones. */
  bonus(): CareerBonus {
    const p = this.current();
    const presets: Array<PresetPackage & { readonly bonus: CareerSpec }> = [];
    p.presets.forEach((entry, i) => {
      if (!entry) return;
      const copy = structuredClone(p);
      if (!usePreset(copy, i)) return;
      presets.push({ kit: copy.kit, bonus: careerSpec(copy), number: i + 1 });
    });
    return { ...careerSpec(p), presets };
  }

  /** Stat preview for toggling a gear item, without touching the profile. */
  previewGear(id: number): CareerSpec | null {
    if (!hardware.get(id)) return null;
    const copy = structuredClone(this.current());
    copy.kit = loadout(equipGear(copy.kit, id));
    return careerSpec(copy);
  }

  // --------------------------------------------------------------- internals

  private ensureCareer(next: PlayerProfileV4): CareerProfileV4 {
    if (!next.meta) enableMeta(next, undefined, this.nowSource());
    return requireCareerProfile(next);
  }

  private createFreshCareer(): CareerProfileV4 {
    const fresh = this.ensureCareer(freshProfile());
    fresh.levelId = 'ridge';
    return fresh;
  }

  private readRaw(key: string): RawRead {
    try {
      return { ok: true, value: this.storage.getItem(key) };
    } catch (error: unknown) {
      return { ok: false, message: errorMessage(error) };
    }
  }

  private parseProfile(raw: string): CareerProfileV4 | null {
    try {
      const parsed: unknown = JSON.parse(raw);
      return this.ensureCareer(restore(parsed, this.nowSource()));
    } catch {
      return null;
    }
  }

  private parseLegacyKit(raw: string): CareerProfileV4 | null {
    try {
      const parsed: unknown = JSON.parse(raw);
      return this.ensureCareer(initial(parsed as LoadoutOptions));
    } catch {
      return null;
    }
  }

  private validBackupRaw(): string | null {
    const read = this.readRaw(CAREER_BACKUP_KEY);
    if (!read.ok || read.value === null) return null;
    return this.parseProfile(read.value) === null ? null : read.value;
  }

  /** Pure read of storage: never writes and never mutates the live profile. */
  private readStorage(): StorageRead {
    const primary = this.readRaw(CAREER_PROFILE_KEY);
    if (!primary.ok) {
      return { kind: 'unavailable', key: CAREER_PROFILE_KEY, message: primary.message };
    }
    if (primary.value !== null) {
      const profile = this.parseProfile(primary.value);
      if (profile) return { kind: 'profile', profile, raw: primary.value };
      return {
        kind: 'recovery',
        info: {
          reason: 'corrupt',
          sourceKey: CAREER_PROFILE_KEY,
          corruptRaw: primary.value,
          backupAvailable: this.validBackupRaw() !== null,
        },
      };
    }

    let legacyProfile: CareerProfileV4 | null = null;
    let legacyCorrupt: { readonly key: string; readonly raw: string } | null = null;
    for (const key of CAREER_KEYS) {
      if (key === CAREER_PROFILE_KEY) continue;
      const read = this.readRaw(key);
      if (!read.ok) return { kind: 'unavailable', key, message: read.message };
      if (read.value === null) continue;
      const parsed = this.parseProfile(read.value);
      if (parsed) legacyProfile = parsed;
      else legacyCorrupt = { key, raw: read.value };
      break;
    }

    let kitProfile: CareerProfileV4 | null = null;
    let kitCorrupt: string | null = null;
    if (legacyProfile === null && legacyCorrupt === null) {
      const kit = this.readRaw(LEGACY_KIT_KEY);
      if (!kit.ok) return { kind: 'unavailable', key: LEGACY_KIT_KEY, message: kit.message };
      if (kit.value !== null) {
        const parsed = this.parseLegacyKit(kit.value);
        if (parsed) kitProfile = parsed;
        else kitCorrupt = kit.value;
      }
    }

    const backupValid = this.validBackupRaw() !== null;
    if (legacyCorrupt) {
      return {
        kind: 'recovery',
        info: {
          reason: 'corrupt',
          sourceKey: legacyCorrupt.key,
          corruptRaw: legacyCorrupt.raw,
          backupAvailable: backupValid,
        },
      };
    }
    if (kitCorrupt !== null) {
      return {
        kind: 'recovery',
        info: {
          reason: 'corrupt',
          sourceKey: LEGACY_KIT_KEY,
          corruptRaw: kitCorrupt,
          backupAvailable: backupValid,
        },
      };
    }
    const migrated = legacyProfile ?? kitProfile;
    if (migrated !== null && !backupValid) return { kind: 'profile', profile: migrated, raw: null };
    if (backupValid) {
      return {
        kind: 'recovery',
        info: {
          reason: 'missing-primary',
          sourceKey: CAREER_PROFILE_KEY,
          corruptRaw: null,
          backupAvailable: true,
        },
      };
    }
    if (migrated !== null) return { kind: 'profile', profile: migrated, raw: null };
    return { kind: 'profile', profile: this.createFreshCareer(), raw: null };
  }

  /** Adopt a completed read. Only called from the constructor and explicit reload. */
  private applyRead(read: StorageRead): void {
    this.cached = undefined;
    this.conflictState = null;
    this.writeFailed = false;
    this.errorState = null;
    this.lastPersistedRaw = null;
    if (read.kind === 'unavailable') {
      this.loadState = 'storage-unavailable';
      this.recoveryState = null;
      this.profile = this.createFreshCareer();
      this.errorState = { code: 'read-failed', key: read.key, message: read.message };
      return;
    }
    if (read.kind === 'recovery') {
      this.loadState = 'recovery-required';
      this.recoveryState = read.info;
      this.profile = this.createFreshCareer();
      return;
    }
    this.loadState = 'ready';
    this.recoveryState = null;
    this.profile = read.profile;
    this.lastPersistedRaw = read.raw;
  }

  /**
   * Archive damaged raw (if any), then replace primary. Refuses on an archive
   * failure or when another tab changed primary since this store read it.
   */
  private resolveRecovery(next: CareerProfileV4): boolean {
    const info = this.recoveryState;
    if (!info) return false;
    const current = this.readRaw(CAREER_PROFILE_KEY);
    if (!current.ok) {
      this.errorState = { code: 'read-failed', key: CAREER_PROFILE_KEY, message: current.message };
      return false;
    }
    const expected = info.sourceKey === CAREER_PROFILE_KEY ? info.corruptRaw : null;
    if (current.value !== expected) {
      this.conflictState = { key: CAREER_PROFILE_KEY, remoteRaw: current.value, expectedRaw: expected };
      this.errorState = {
        code: 'conflict',
        key: CAREER_PROFILE_KEY,
        message: 'Primary profile changed outside this store',
      };
      return false;
    }
    // Primary still matches the state recovery was based on (even if a previous
    // attempt reported a conflict that has since been reverted externally).
    this.conflictState = null;
    if (info.corruptRaw !== null) {
      try {
        this.storage.setItem(CAREER_QUARANTINE_KEY, info.corruptRaw);
      } catch (error: unknown) {
        this.errorState = {
          code: 'archive-failed',
          key: CAREER_QUARANTINE_KEY,
          message: errorMessage(error),
        };
        return false;
      }
    }
    const raw = JSON.stringify(next);
    try {
      this.storage.setItem(CAREER_PROFILE_KEY, raw);
    } catch (error: unknown) {
      this.errorState = { code: 'write-failed', key: CAREER_PROFILE_KEY, message: errorMessage(error) };
      return false;
    }
    this.lastPersistedRaw = raw;
    this.loadState = 'ready';
    this.recoveryState = null;
    this.conflictState = null;
    this.writeFailed = false;
    this.errorState = null;
    return true;
  }

  private snapshot(): CareerPersistenceSnapshot {
    return {
      status: this.status,
      saved: this.saved,
      loadStatus: this.loadState,
      recovery: this.recoveryState,
      conflict: this.conflictState,
      error: this.errorState,
    };
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snapshot = this.snapshot();
    const signature = JSON.stringify([
      snapshot.status,
      snapshot.loadStatus,
      snapshot.error?.code ?? null,
      snapshot.error?.key ?? null,
      snapshot.error?.message ?? null,
      snapshot.recovery?.reason ?? null,
      snapshot.recovery?.sourceKey ?? null,
      snapshot.recovery?.backupAvailable ?? null,
      snapshot.conflict?.remoteRaw ?? null,
    ]);
    if (signature === this.lastEmittedSignature) return;
    this.lastEmittedSignature = signature;
    for (const listener of [...this.listeners]) listener(snapshot);
  }

  private current(): CareerProfileV4 {
    this.rotateClock();
    return this.profile;
  }

  private rotateClock(): void {
    const meta = this.profile.meta;
    const before = meta.daily.id + ':' + meta.weekly.id + ':' + meta.season.id;
    rotate(this.profile, this.nowSource());
    const after = meta.daily.id + ':' + meta.weekly.id + ':' + meta.season.id;
    if (before !== after) this.cached = undefined;
  }

  private persist(skipIfUnchanged = false): void {
    // Never write while recovery is unresolved or storage could not be read.
    if (this.loadState !== 'ready') {
      this.emit();
      return;
    }
    if (this.conflictState) {
      this.emit();
      return;
    }
    const previous = this.lastPersistedRaw;
    const raw = JSON.stringify(this.profile);
    const current = this.readRaw(CAREER_PROFILE_KEY);
    if (!current.ok) {
      this.writeFailed = true;
      this.errorState = { code: 'read-failed', key: CAREER_PROFILE_KEY, message: current.message };
      this.emit();
      return;
    }
    if (current.value !== previous) {
      this.conflictState = { key: CAREER_PROFILE_KEY, remoteRaw: current.value, expectedRaw: previous };
      this.errorState = {
        code: 'conflict',
        key: CAREER_PROFILE_KEY,
        message: 'Primary profile changed outside this store',
      };
      this.emit();
      return;
    }
    if (raw === previous && skipIfUnchanged) {
      this.writeFailed = false;
      this.errorState = null;
      this.emit();
      return;
    }
    // Backup rotation is best-effort and only possible when a previous valid
    // primary exists. Its failure never prevents saving the new primary.
    let backupFailure: CareerStoreError | null = null;
    if (previous !== null) {
      try {
        this.storage.setItem(CAREER_BACKUP_KEY, previous);
      } catch (error: unknown) {
        backupFailure = { code: 'backup-failed', key: CAREER_BACKUP_KEY, message: errorMessage(error) };
      }
    }
    try {
      this.storage.setItem(CAREER_PROFILE_KEY, raw);
    } catch (error: unknown) {
      this.writeFailed = true;
      this.errorState = { code: 'write-failed', key: CAREER_PROFILE_KEY, message: errorMessage(error) };
      this.emit();
      return;
    }
    this.lastPersistedRaw = raw;
    this.writeFailed = false;
    this.errorState = backupFailure;
    this.emit();
  }
}
