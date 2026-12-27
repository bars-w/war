import {
  NO_CAPABILITIES,
  type AdvertisementPort,
  type AuthenticationPort,
  type InterstitialAdResult,
  type PlatformAdapter,
  type PlatformCapabilities,
  type PlatformInitOptions,
  type PlatformLifecycle,
  type PlatformLifecycleEvent,
  type RewardedAdResult,
  type SaveStoragePort,
  type Unsubscribe,
} from '../contracts';

export interface StorageFailureControl {
  failRead: boolean;
  failWrite: boolean;
}

export class MemoryStorage implements SaveStoragePort {
  readonly values = new Map<string, string>();
  readonly failures: StorageFailureControl = { failRead: false, failWrite: false };

  read(key: string): Promise<string | null> {
    if (this.failures.failRead) return Promise.reject(new Error('storage read failed'));
    return Promise.resolve(this.values.get(key) ?? null);
  }

  write(key: string, value: string): Promise<void> {
    if (this.failures.failWrite) return Promise.reject(new Error('storage write failed'));
    this.values.set(key, value);
    return Promise.resolve();
  }
}

/** Manual ad controller for contract tests. No real ads, purchases or rewards occur. */
export class ManualAdvertisementPort implements AdvertisementPort {
  readonly rewardedCalls: string[] = [];
  readonly interstitialCalls: string[] = [];
  private readonly rewardedPending: Array<{
    resolve: (result: RewardedAdResult) => void;
    reject: (error: Error) => void;
  }> = [];
  private readonly interstitialPending: Array<{
    resolve: (result: InterstitialAdResult) => void;
    reject: (error: Error) => void;
  }> = [];

  showRewarded(placementId: string): Promise<RewardedAdResult> {
    this.rewardedCalls.push(placementId);
    return new Promise<RewardedAdResult>((resolve, reject) => {
      this.rewardedPending.push({ resolve, reject });
    });
  }

  showInterstitial(placementId: string): Promise<InterstitialAdResult> {
    this.interstitialCalls.push(placementId);
    return new Promise<InterstitialAdResult>((resolve, reject) => {
      this.interstitialPending.push({ resolve, reject });
    });
  }

  completeRewarded(result: RewardedAdResult): void {
    const pending = this.rewardedPending.shift();
    if (!pending) throw new Error('No pending rewarded ad');
    // Deliberately deliver twice: a real SDK callback may fire more than once.
    pending.resolve(result);
    pending.resolve(result);
  }

  failRewarded(error: Error): void {
    const pending = this.rewardedPending.shift();
    if (!pending) throw new Error('No pending rewarded ad');
    pending.reject(error);
  }

  completeInterstitial(result: InterstitialAdResult): void {
    const pending = this.interstitialPending.shift();
    if (!pending) throw new Error('No pending interstitial ad');
    pending.resolve(result);
  }
}

export type TestProfileId = 'alpha' | 'beta';
export type TestInitMode = 'ok' | 'reject' | 'hang' | 'missing-sdk';

export interface TestPlatformOptions {
  readonly profile?: TestProfileId;
  readonly initMode?: TestInitMode;
  readonly storage?: MemoryStorage;
  readonly ads?: ManualAdvertisementPort;
  readonly lifecycle?: TestLifecycle;
}

export class TestLifecycle implements PlatformLifecycle {
  private readonly listeners = new Set<(event: PlatformLifecycleEvent) => void>();

  on(listener: (event: PlatformLifecycleEvent) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: PlatformLifecycleEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  get size(): number {
    return this.listeners.size;
  }
}

const ALPHA_CAPABILITIES: PlatformCapabilities = {
  ...NO_CAPABILITIES,
  localSaves: true,
  cloudSaves: true,
  rewardedAds: true,
  interstitialAds: true,
  authentication: true,
  purchases: true,
  leaderboards: true,
};

const BETA_CAPABILITIES: PlatformCapabilities = {
  ...NO_CAPABILITIES,
  localSaves: true,
  localization: true,
  sharing: true,
  analytics: true,
};

/**
 * Explicitly a test double (integration: 'testing'). Two capability profiles
 * prove that game code only relies on contracts, not one SDK's feature set.
 */
export class TestPlatformAdapter implements PlatformAdapter {
  readonly id: string;
  readonly integration = 'testing';
  readonly profile: TestProfileId;
  readonly lifecycle: TestLifecycle;
  readonly storage: MemoryStorage;
  readonly saves: MemoryStorage;
  readonly ads: ManualAdvertisementPort;
  readonly auth?: AuthenticationPort;
  private readonly initMode: TestInitMode;
  private initialized = false;
  private signedIn = false;

  constructor(options: TestPlatformOptions = {}) {
    this.profile = options.profile ?? 'alpha';
    this.id = `test-${this.profile}`;
    this.initMode = options.initMode ?? 'ok';
    this.storage = options.storage ?? new MemoryStorage();
    this.saves = this.storage;
    this.ads = options.ads ?? new ManualAdvertisementPort();
    this.lifecycle = options.lifecycle ?? new TestLifecycle();
    if (this.profile === 'alpha') {
      this.auth = {
        getCurrentPlayer: () =>
          Promise.resolve(
            this.signedIn ? { id: 'test-player', displayName: 'Test Pilot', isGuest: false } : null,
          ),
        signIn: () => {
          this.signedIn = true;
          return Promise.resolve({ id: 'test-player', displayName: 'Test Pilot', isGuest: false });
        },
        signOut: () => {
          this.signedIn = false;
          return Promise.resolve();
        },
      };
    }
  }

  init(options?: PlatformInitOptions): Promise<void> {
    void options;
    if (this.initMode === 'hang') return new Promise<void>(() => undefined);
    if (this.initMode === 'reject') return Promise.reject(new Error('simulated initialization failure'));
    if (this.initMode === 'missing-sdk') return Promise.reject(new Error('simulated missing SDK'));
    this.initialized = true;
    this.lifecycle.emit('ready');
    return Promise.resolve();
  }

  getCapabilities(): PlatformCapabilities {
    return this.profile === 'alpha' ? ALPHA_CAPABILITIES : BETA_CAPABILITIES;
  }

  dispose(): void {
    this.initialized = false;
    if (this.lifecycle instanceof TestLifecycle) this.lifecycle.emit('pause');
  }

  get isInitialized(): boolean {
    return this.initialized;
  }
}
