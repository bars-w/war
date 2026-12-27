import type { DeviceCapabilities } from '../../device/capabilities';
import {
  QUALITY_ORDER,
  adjacentQuality,
  isConcreteQuality,
  isQualityRequested,
  profileSettings,
  type ConcreteQuality,
  type QualityRequested,
  type QualitySettings,
} from './qualityProfiles';

export interface AdaptiveQualitySnapshot {
  readonly requested: QualityRequested;
  readonly active: ConcreteQuality;
  readonly settings: QualitySettings;
  readonly auto: boolean;
  readonly lastWindowMs: number | null;
  readonly lastWindowAvgMs: number | null;
  readonly switches: number;
}

export interface AdaptiveQualityOptions {
  readonly warmupMs?: number;
  readonly windowMs?: number;
  readonly minSamples?: number;
  readonly cooldownMs?: number;
  readonly degradeAboveMs?: number;
  readonly severeAboveMs?: number;
  readonly upgradeBelowMs?: number;
  readonly degradeWindows?: number;
  readonly upgradeWindows?: number;
}

/**
 * Pure measurement policy for graphics quality. It never touches gameplay state.
 * Auto starts conservative, ignores warm-up/hidden noise, reacts to sustained slow
 * windows, and only climbs after several fast windows plus a cooldown (hysteresis).
 */
export class AdaptiveQuality {
  private requestedMode: QualityRequested;
  private activeProfile: ConcreteQuality;
  private windowStartMs = 0;
  private windowFrames = 0;
  private windowTotalMs = 0;
  private lastSwitchMs = Number.NEGATIVE_INFINITY;
  private warmupUntilMs = 0;
  private degradeStreak = 0;
  private upgradeStreak = 0;
  private lastWindowAvg: number | null = null;
  private switchCount = 0;
  private started = false;
  private readonly autoStart: ConcreteQuality;
  private readonly config: Required<AdaptiveQualityOptions>;

  constructor(
    initial: QualityRequested,
    device?: Pick<DeviceCapabilities, 'webgl' | 'hardwareConcurrency' | 'deviceMemoryGb' | 'coarsePointer'>,
    options: AdaptiveQualityOptions = {},
  ) {
    this.config = {
      warmupMs: options.warmupMs ?? 1400,
      windowMs: options.windowMs ?? 1000,
      minSamples: options.minSamples ?? 20,
      cooldownMs: options.cooldownMs ?? 5000,
      degradeAboveMs: options.degradeAboveMs ?? 21.5,
      severeAboveMs: options.severeAboveMs ?? 34,
      upgradeBelowMs: options.upgradeBelowMs ?? 13.8,
      degradeWindows: options.degradeWindows ?? 2,
      upgradeWindows: options.upgradeWindows ?? 3,
    };
    this.requestedMode = initial;
    this.autoStart = initialAutoProfile(device);
    this.activeProfile = initial === 'auto' ? this.autoStart : initial;
  }

  get snapshot(): AdaptiveQualitySnapshot {
    return {
      requested: this.requestedMode,
      active: this.activeProfile,
      settings: profileSettings(this.activeProfile),
      auto: this.requestedMode === 'auto',
      lastWindowMs: this.lastWindowAvg === null ? null : this.config.windowMs,
      lastWindowAvgMs: this.lastWindowAvg,
      switches: this.switchCount,
    };
  }

  /** Set an explicit profile (turns Auto off) or 'auto' (restarts measurement safely). */
  request(mode: QualityRequested, nowMs: number): boolean {
    if (!isQualityRequested(mode)) return false;
    if (mode === this.requestedMode) return false;
    this.requestedMode = mode;
    this.activeProfile = isConcreteQuality(mode) ? mode : this.autoStart;
    this.resetMeasurement(nowMs);
    return true;
  }

  /** Call when the game leaves pause/hidden state: excluded time must not skew stats. */
  resetMeasurement(nowMs: number): void {
    this.started = true;
    this.windowStartMs = nowMs;
    this.warmupUntilMs = nowMs + this.config.warmupMs;
    this.windowFrames = 0;
    this.windowTotalMs = 0;
    this.degradeStreak = 0;
    this.upgradeStreak = 0;
    this.lastWindowAvg = null;
  }

  /**
   * Feed one rendered frame's delta. Returns the new concrete profile when a
   * switch occurred, otherwise null. Auto only; manual profiles never switch.
   */
  sample(dtMs: number, nowMs: number): ConcreteQuality | null {
    if (this.requestedMode !== 'auto') return null;
    // Ignore invalid data and multi-frame stalls (tab suspend, debugger pause, GC storm).
    if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > 100) return null;
    if (!this.started) {
      this.resetMeasurement(nowMs);
      return null;
    }
    if (nowMs < this.warmupUntilMs) return null;

    if (this.windowStartMs === 0) this.windowStartMs = nowMs;
    this.windowFrames += 1;
    this.windowTotalMs += dtMs;
    if (this.windowFrames < this.config.minSamples) return null;
    if (nowMs - this.windowStartMs < this.config.windowMs) return null;

    const average = this.windowTotalMs / this.windowFrames;
    this.lastWindowAvg = average;
    this.windowFrames = 0;
    this.windowTotalMs = 0;
    this.windowStartMs = nowMs;
    if (nowMs - this.lastSwitchMs < this.config.cooldownMs) return null;

    if (average > this.config.degradeAboveMs) {
      this.degradeStreak += 1;
      this.upgradeStreak = 0;
    } else if (average < this.config.upgradeBelowMs) {
      this.upgradeStreak += 1;
      this.degradeStreak = 0;
    } else {
      // Middle band: hysteresis. Neither promote nor demote, but break upgrade streak.
      this.upgradeStreak = 0;
      this.degradeStreak = 0;
    }

    const severe = average > this.config.severeAboveMs;
    if (severe || this.degradeStreak >= this.config.degradeWindows) {
      const lower = adjacentQuality(this.activeProfile, -1);
      if (lower !== this.activeProfile) {
        this.activeProfile = lower;
        this.markSwitch(nowMs);
        return lower;
      }
      this.degradeStreak = 0;
      return null;
    }

    if (this.upgradeStreak >= this.config.upgradeWindows) {
      const higher = adjacentQuality(this.activeProfile, 1);
      if (higher !== this.activeProfile) {
        this.activeProfile = higher;
        this.markSwitch(nowMs);
        return higher;
      }
      this.upgradeStreak = 0;
    }
    return null;
  }

  private markSwitch(nowMs: number): void {
    this.lastSwitchMs = nowMs;
    this.switchCount += 1;
    this.resetMeasurement(nowMs);
  }
}

/** Deliberately conservative start for Auto; not a UA/GPU-name verdict. */
export function initialAutoProfile(
  device?: Pick<DeviceCapabilities, 'webgl' | 'hardwareConcurrency' | 'deviceMemoryGb' | 'coarsePointer'>,
): ConcreteQuality {
  if (!device) return 'medium';
  const maxTexture = device.webgl?.maxTextureSize ?? 0;
  const lowMem =
    device.deviceMemoryGb !== null && device.deviceMemoryGb !== undefined && device.deviceMemoryGb <= 2;
  const limitedGpu = device.webgl === null || maxTexture < 4096;
  const modestCpu = (device.hardwareConcurrency ?? 8) <= 4;
  if (limitedGpu || lowMem || (modestCpu && device.coarsePointer)) return 'low';
  return 'medium';
}

export { QUALITY_ORDER, profileSettings };
