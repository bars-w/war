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
 *  - `saved` reflects the outcome of the latest storage write.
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
  private isSaved = true;
  private cached: CareerView | undefined;

  constructor(storage: CareerStorage, options: CareerStoreOptions = {}) {
    this.storage = storage;
    this.nowSource = options.now ?? Date.now;
    this.randomSource = options.random ?? Math.random;
    this.profile = this.load();
    // The old hangar wrote the (fresh or migrated) profile immediately on boot.
    this.persist();
  }

  /** Latest write result, reported honestly after every attempted save. */
  get saved(): boolean {
    return this.isSaved;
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
   * persist, and report whether the profile was accepted. Storage failures are
   * reported through `saved`, not by rejecting an otherwise valid profile.
   */
  replaceProfile(raw: unknown): boolean {
    try {
      const next = this.ensureCareer(restore(raw, this.nowSource()));
      rotate(next, this.nowSource());
      this.profile = next;
      this.cached = undefined;
      this.persist();
      return true;
    } catch {
      return false;
    }
  }

  /** Replace the profile with a brand-new career (same as a corrupt/first boot). */
  resetProfile(): void {
    const next = this.ensureCareer(freshProfile());
    next.levelId = 'ridge';
    rotate(next, this.nowSource());
    this.profile = next;
    this.cached = undefined;
    this.persist();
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

  private load(): CareerProfileV4 {
    try {
      let old: string | null | undefined;
      for (const key of CAREER_KEYS) {
        old = this.storage.getItem(key);
        if (old !== null && old !== undefined) break;
      }
      if (old) {
        const raw: unknown = JSON.parse(old);
        return this.ensureCareer(restore(raw, this.nowSource()));
      }
      const legacy = this.storage.getItem(LEGACY_KIT_KEY);
      if (legacy) {
        return this.ensureCareer(initial(JSON.parse(legacy) as LoadoutOptions));
      }
      const fresh = this.ensureCareer(freshProfile());
      fresh.levelId = 'ridge';
      return fresh;
    } catch {
      const fresh = this.ensureCareer(freshProfile());
      fresh.levelId = 'ridge';
      return fresh;
    }
  }

  private ensureCareer(next: PlayerProfileV4): CareerProfileV4 {
    if (!next.meta) enableMeta(next, undefined, this.nowSource());
    return requireCareerProfile(next);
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

  private persist(): void {
    try {
      this.storage.setItem(CAREER_PROFILE_KEY, JSON.stringify(this.profile));
      this.isSaved = true;
    } catch {
      this.isSaved = false;
    }
  }
}
