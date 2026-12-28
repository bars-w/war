/** Fixed deterministic simulation timestep. Network frames may batch ticks but never change it. */
export const KERNEL_STEP_SECONDS = 1 / 180;

/** Bumped whenever deterministic rules or the replay input schema change incompatibly. */
export const KERNEL_RULESET_VERSION = 1;
