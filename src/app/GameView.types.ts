import type { droid } from '../features/roster/view/droid';
import type { StudioOptions } from '../features/roster/view/types';
import type { MatchState } from '../features/battle/match/model';
import type { arena } from '../features/arena/view/arena';
import type { effects } from '../features/battle/view/effects';
import type { beacons } from '../features/battle/view/beacons';

/** Hangar options forwarded to the inspection model, rack and maintenance bay. */
export type ViewOptions = StudioOptions;

/**
 * Menu frames do not own a match snapshot. The app passes either the last
 * MatchState or an empty object; only combat frames read match fields.
 */
export type ViewMenuState = Partial<MatchState>;

/** State accepted by the frame renderer: a match snapshot or a menu-frame stub. */
export type ViewState = MatchState | ViewMenuState;

/** Dynamic combat module installed by ViewDraw.prepare after its assets load. */
export interface ViewCombat {
  readonly droid: typeof droid;
  readonly arena: typeof arena;
  readonly effects: typeof effects;
  readonly beacons: typeof beacons;
}

/**
 * Frame entry point returned by createView.
 * - selection === null draws combat and returns the controlled fighter's stride phase.
 * - selection is a hero index: draws the hangar bay and inspection model instead.
 */
export interface ViewDraw {
  (state: MatchState, time: number, selection: null, options?: ViewOptions): number | undefined;
  (state: ViewMenuState, time: number, selection: number, options?: ViewOptions): void;
  (state: ViewState, time: number, selection: number | null, options?: ViewOptions): number | undefined;
  prepare(combat: ViewCombat): void;
  /** Idempotent final teardown of renderer and view-owned resources. */
  dispose(): void;
}
