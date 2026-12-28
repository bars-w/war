import type { KernelSnapshot, SeatInput } from '../battle/kernel/match-kernel';
import type { MatchCommand, MatchState } from '../battle/match/model';
import { mapCommandToSeatInput } from './input-intent';
import type { OnlineErrorInfo, OnlineMatchState, SendInputResult } from './online-match-client';
import { InterpolationBuffer, type InterpolationBufferOptions } from './interpolation';
import { SEAT_INPUT_BOOLEAN_KEYS, type MatchEndMessage, type SnapshotMessage } from './protocol';
import {
  RemoteCamera,
  createStandbyRemoteView,
  projectRemoteSnapshot,
  type RemoteCameraAim,
  type RemoteCameraSource,
  type RemoteMatchView,
} from './remote-view';

/** Authoritative `match_end` payload; carries rating and the final snapshot. */
export type OnlineMatchEndPayload = MatchEndMessage;

/** Narrow port implemented by `OnlineMatchClient` and by test/app adapters. */
export interface OnlineMatchPlaybackClient {
  readonly state: OnlineMatchState;
  subscribe(listener: (state: OnlineMatchState) => void): () => void;
  sendInput(input: SeatInput): SendInputResult;
}

export interface OnlineMatchPlaybackOptions {
  /** Override the seat from `state.selfSeat` (mainly for tests/spectator-style views). */
  readonly localSeat?: number | null;
  /** Shared camera instance or initial camera values. Reset for each new match. */
  readonly camera?: RemoteCamera | RemoteCameraSource;
  /**
   * Presentation-only interpolation between confirmed snapshots. Enabled by
   * default with a 100 ms delay; pass `false` to show confirmed snapshots
   * immediately without blending.
   */
  readonly interpolation?: false | InterpolationBufferOptions;
}

export type OnlinePlaybackStatus =
  'idle' | 'live' | 'finished' | 'aborted' | 'failed' | 'disconnected' | 'disposed';

type BooleanSeatKey = (typeof SEAT_INPUT_BOOLEAN_KEYS)[number];
type HeldBooleanKey = Exclude<BooleanSeatKey, 'jump'>;
type MutableSeatInput = { -readonly [K in keyof SeatInput]: SeatInput[K] };

interface HeldInput {
  move: number;
  aimX?: number;
  aimY?: number;
  booleans: Record<HeldBooleanKey, boolean>;
}

const HELD_BOOLEAN_KEYS: readonly HeldBooleanKey[] = SEAT_INPUT_BOOLEAN_KEYS.filter(
  (key): key is HeldBooleanKey => key !== 'jump',
);
const MAX_ORDER_PER_FRAME = 6;

function emptyBooleans(): Record<HeldBooleanKey, boolean> {
  return {
    fire: false,
    shield: false,
    jet: false,
    up: false,
    crouch: false,
    down: false,
    reload: false,
    interact: false,
    overload: false,
    recover: false,
    preset: false,
    deploy: false,
    wrist: false,
  };
}

function emptyHeld(): HeldInput {
  return { move: 0, booleans: emptyBooleans() };
}

function aimFromCommand(command?: MatchCommand): RemoteCameraAim {
  return { mx: command?.mx, my: command?.my, zoom: command?.zoom };
}

interface PendingFrame {
  readonly frame: MutableSeatInput;
  readonly swap: number | undefined;
  readonly orderNumber: number;
  readonly orderBoolean: boolean;
  readonly spawn: number | null;
}

/**
 * UI-agnostic adapter that turns authoritative network snapshots and local
 * commands into the same `snapshot` / `step` / `finished` surface the local
 * battle system exposes. It never runs `createMatch`, a kernel or a second
 * simulation clock: confirmed snapshots are blended for presentation only,
 * camera damping runs in `step`, and inputs are sent through
 * `OnlineMatchClient.sendInput`, which owns the throttle. A throttled sample
 * keeps its edge flags queued until the client accepts a later sample.
 * One-shot booleans are latched until sent so a short deploy/ability/fire tap
 * cannot vanish between 30 Hz sends.
 */
export class OnlineMatchPlayback {
  private readonly client: OnlineMatchPlaybackClient;
  private readonly fixedLocalSeat: number | null;
  private readonly unsubscribe: () => void;
  private readonly interpolation: InterpolationBuffer | null;
  readonly camera: RemoteCamera;

  private view: RemoteMatchView;
  private phase: OnlinePlaybackStatus = 'idle';
  private endPayload: OnlineMatchEndPayload | null = null;
  private errorInfo: OnlineErrorInfo | null = null;
  private disposed = false;
  private trackedMatchId: string | null | undefined = undefined;
  private everLive = false;
  private awaitingFirstSnapshot = true;
  private lastAppliedMessage: SnapshotMessage | null = null;
  private lastAppliedSnapshot: KernelSnapshot | null = null;
  private lastAppliedSeq: number | null = null;
  private lastAppliedTick: number | null = null;
  private lastKernelSnapshot: KernelSnapshot | null = null;
  private lastPresentedSnapshot: KernelSnapshot | null = null;
  private reconnectFrozen = false;
  private projectedSeat = 0;
  private lastStateRef: OnlineMatchState | null = null;
  private sendBlocked = false;

  private held: HeldInput = emptyHeld();
  private pendingJump = false;
  private pendingBooleans: Record<HeldBooleanKey, boolean> = emptyBooleans();
  private pendingSwaps: number[] = [];
  private pendingOrderNumber = 0;
  private pendingOrderBoolean = false;
  private pendingSpawnChoice: number | null = null;
  private lastAim: RemoteCameraAim = {};

  constructor(client: OnlineMatchPlaybackClient, options: OnlineMatchPlaybackOptions = {}) {
    this.client = client;
    const fixed = options.localSeat;
    this.fixedLocalSeat = typeof fixed === 'number' && Number.isInteger(fixed) && fixed >= 0 ? fixed : null;
    this.camera = options.camera instanceof RemoteCamera ? options.camera : new RemoteCamera(options.camera);
    this.interpolation =
      options.interpolation === false ? null : new InterpolationBuffer(options.interpolation ?? {});
    this.projectedSeat = this.projectedSeatValue();
    this.view = createStandbyRemoteView(this.projectedSeat, this.camera);
    this.unsubscribe = client.subscribe(() => {
      this.syncFromState();
    });
    this.syncFromState();
  }

  /** Latest projected view; object identity changes when the presented snapshot changes. */
  get snapshot(): Readonly<MatchState> {
    if (!this.disposed && this.phase === 'live' && this.client.state.reconnecting !== true) {
      this.refreshPresentation();
    }
    return this.view;
  }

  /** True only for an authoritative `match_end`; failed/disconnected/aborted stay false. */
  get finished(): boolean {
    return this.endPayload !== null;
  }

  /** Frozen authoritative end payload including rating; null until `match_end`. */
  get end(): OnlineMatchEndPayload | null {
    return this.endPayload;
  }

  /** Resolved local seat, or null while no seat is assigned and no override is set. */
  get localSeat(): number | null {
    if (this.fixedLocalSeat !== null) return this.fixedLocalSeat;
    const seat = this.client.state.selfSeat;
    return typeof seat === 'number' && Number.isInteger(seat) && seat >= 0 ? seat : null;
  }

  get status(): OnlinePlaybackStatus {
    return this.disposed ? 'disposed' : this.phase;
  }

  /** Last client error, kept even after a terminal state; null when none was reported. */
  get error(): OnlineErrorInfo | null {
    return this.errorInfo;
  }

  /**
   * Advance presentation for one fixed tick and try to send the merged input
   * sample. `dtSeconds` feeds the presentation interpolation clock and camera
   * damping; it never advances match time, authoritative values or simulated
   * positions. Without an active match this is a no-op, and after `dispose()`
   * it is a no-op as well.
   */
  step(dtSeconds: number, command?: MatchCommand): void {
    if (this.disposed) return;
    this.syncFromState();
    if (this.phase !== 'live') return;
    const state = this.client.state;
    if (state.status !== 'in-match' || state.match === null) return;
    // Transport recovery keeps the last authoritative projection on screen and
    // sends no input until `match_resumed` clears the reconnect flag.
    if (state.reconnecting === true) return;

    if (Number.isFinite(dtSeconds) && dtSeconds > 0) {
      this.interpolation?.advance(dtSeconds * 1000);
    }
    this.refreshPresentation();

    const aim = aimFromCommand(command);
    this.lastAim = aim;
    const mapped = mapCommandToSeatInput(command ?? {}, {
      camera: this.camera,
      fighter: this.view.p,
    });
    if (!this.sendBlocked) this.recordMappedInput(mapped);

    if (Number.isFinite(dtSeconds) && dtSeconds > 0) {
      const local = this.view.p;
      this.camera.follow(
        {
          x: local.x,
          y: local.y,
          vy: local.v,
          h: local.h,
          level: this.view.level,
        },
        dtSeconds,
        aim,
      );
      this.applyCameraToView();
    }

    if (this.sendBlocked) return;
    const pending = this.buildFrame();
    const result = this.client.sendInput(pending.frame);
    if (result.sent) {
      this.consumeSentEdges(pending);
    } else if (result.reason === 'match_not_active') {
      this.clearPendingInput();
      this.sendBlocked = true;
    } else if (result.reason === 'invalid_input') {
      // Should be unreachable for mapped/sanitized samples; drop poisoned edges, keep held state.
      this.clearPendingEdges();
    }
    // 'throttled' and 'transport_not_open': keep pending edges and held state for the next tick.
  }

  /** Idempotent teardown: unsubscribe and drop queued input while preserving a finished result. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.interpolation?.clear();
    this.clearPendingInput();
    try {
      this.unsubscribe();
    } catch {
      // Cleanup is best effort; the adapter is already unusable.
    }
  }

  private projectedSeatValue(): number {
    return this.localSeat ?? 0;
  }

  private syncFromState(): void {
    if (this.disposed) return;
    const state = this.client.state;
    if (state !== this.lastStateRef) {
      this.lastStateRef = state;
      this.sendBlocked = false;
    }
    const previousEverLive = this.everLive;
    const matchId = state.match?.matchId ?? null;
    if (matchId !== this.trackedMatchId) this.beginMatch(matchId);
    this.errorInfo = state.lastError;
    const lostLiveMatch = previousEverLive && matchId === null;

    if (state.matchEnd !== null) {
      if (this.endPayload === null) {
        this.endPayload = state.matchEnd;
        this.phase = 'finished';
        this.reconnectFrozen = false;
        this.clearPendingInput();
        this.interpolation?.clear();
        this.applyProjection(state.matchEnd.finalSnapshot);
      }
      return;
    }
    if (this.endPayload !== null) return;

    if (state.status === 'failed') {
      this.phase = 'failed';
      this.reconnectFrozen = false;
      this.interpolation?.clear();
      this.clearPendingInput();
      return;
    }
    if (state.matchAborted !== null) {
      this.phase = 'aborted';
      this.reconnectFrozen = false;
      this.interpolation?.clear();
      this.clearPendingInput();
      return;
    }
    if (lostLiveMatch) {
      this.phase = 'disconnected';
      this.clearPendingInput();
      return;
    }
    if (this.phase === 'aborted') return;

    if (state.status === 'in-match' && state.match !== null) {
      this.phase = 'live';
      this.everLive = true;
      if (state.reconnecting === true) {
        if (!this.reconnectFrozen) {
          this.reconnectFrozen = true;
          this.interpolation?.clear();
        }
        return;
      }
      if (this.reconnectFrozen) {
        this.reconnectFrozen = false;
        this.lastPresentedSnapshot = null;
        this.awaitingFirstSnapshot = true;
      }
      const seat = this.projectedSeatValue();
      if (seat !== this.projectedSeat && this.lastKernelSnapshot !== null) {
        this.projectedSeat = seat;
        const source = this.lastPresentedSnapshot ?? this.lastKernelSnapshot;
        this.view = projectRemoteSnapshot(source, {
          localSeat: seat,
          camera: this.camera,
          previousView: this.view,
        });
        this.snapCameraToCurrentLocal();
      }
      const message = state.snapshot;
      if (message !== null && this.isNewSnapshot(message)) {
        if (this.acceptSnapshot(message)) {
          this.lastAppliedMessage = message;
          this.lastAppliedSnapshot = message.snapshot;
          this.lastAppliedSeq = message.seq;
          this.lastAppliedTick = message.tick;
        }
      }
      return;
    }

    if (this.everLive) this.phase = 'disconnected';
    else this.phase = 'idle';
    this.reconnectFrozen = false;
    this.interpolation?.clear();
    this.clearPendingInput();
  }

  private beginMatch(matchId: string | null): void {
    const preserveInitialIdleCamera = this.trackedMatchId === undefined && matchId === null;
    this.trackedMatchId = matchId;
    this.endPayload = null;
    this.errorInfo = null;
    this.phase = 'idle';
    this.everLive = false;
    this.awaitingFirstSnapshot = true;
    this.lastAppliedMessage = null;
    this.lastAppliedSnapshot = null;
    this.lastAppliedSeq = null;
    this.lastAppliedTick = null;
    this.lastKernelSnapshot = null;
    this.lastPresentedSnapshot = null;
    this.reconnectFrozen = false;
    this.interpolation?.clear();
    this.lastAim = {};
    this.sendBlocked = false;
    this.clearPendingInput();
    if (!preserveInitialIdleCamera) this.camera.reset();
    this.projectedSeat = this.projectedSeatValue();
    this.view = createStandbyRemoteView(this.projectedSeat, this.camera);
  }

  private isNewSnapshot(message: SnapshotMessage): boolean {
    if (message.matchId !== this.trackedMatchId) return false;
    if (this.lastAppliedSeq !== null && message.seq < this.lastAppliedSeq) return false;
    if (this.lastAppliedTick !== null && message.tick <= this.lastAppliedTick) return false;
    return (
      message !== this.lastAppliedMessage ||
      message.snapshot !== this.lastAppliedSnapshot ||
      message.seq !== this.lastAppliedSeq ||
      message.tick !== this.lastAppliedTick
    );
  }

  private acceptSnapshot(message: SnapshotMessage): boolean {
    if (this.interpolation === null) {
      this.applyProjection(message.snapshot);
      return true;
    }
    if (!this.interpolation.push(message.snapshot)) return false;
    this.lastKernelSnapshot = message.snapshot;
    this.refreshPresentation();
    return true;
  }

  private applyProjection(snapshot: KernelSnapshot): void {
    this.lastKernelSnapshot = snapshot;
    this.lastPresentedSnapshot = snapshot;
    this.projectPresentedSnapshot();
  }

  private projectPresentedSnapshot(): void {
    const snapshot = this.lastPresentedSnapshot;
    if (snapshot === null) return;
    const seat = this.projectedSeatValue();
    this.projectedSeat = seat;
    this.view = projectRemoteSnapshot(snapshot, {
      localSeat: seat,
      camera: this.camera,
      previousView: this.view,
    });
    if (this.phase === 'live' && this.awaitingFirstSnapshot) {
      this.snapCameraToCurrentLocal();
      this.awaitingFirstSnapshot = false;
    }
  }

  private refreshPresentation(): void {
    if (this.interpolation === null || this.phase !== 'live') return;
    if (this.client.state.reconnecting === true) return;
    const sampled = this.interpolation.sampleNow();
    if (sampled === null || sampled === this.lastPresentedSnapshot) return;
    this.lastPresentedSnapshot = sampled;
    this.projectPresentedSnapshot();
  }

  private snapCameraToCurrentLocal(): void {
    const local = this.view.p;
    this.camera.snapTo(
      {
        x: local.x,
        y: local.y,
        vy: local.v,
        h: local.h,
        level: this.view.level,
      },
      this.lastAim,
    );
    this.applyCameraToView();
  }

  private applyCameraToView(): void {
    this.view.X = this.camera.X;
    this.view.Y = this.camera.Y;
    this.view.zoom = this.camera.zoom;
  }

  private recordMappedInput(mapped: SeatInput): void {
    const next: HeldInput = {
      move: typeof mapped.move === 'number' ? mapped.move : 0,
      booleans: emptyBooleans(),
    };
    if (mapped.aimX !== undefined && mapped.aimY !== undefined) {
      next.aimX = mapped.aimX;
      next.aimY = mapped.aimY;
    }
    for (const key of SEAT_INPUT_BOOLEAN_KEYS) {
      const on = mapped[key] === true;
      if (key === 'jump') {
        if (on) this.pendingJump = true;
        continue;
      }
      next.booleans[key] = on;
      if (on) this.pendingBooleans[key] = true;
    }
    this.held = next;

    if (typeof mapped.swap === 'number' && mapped.swap !== 0) this.pendingSwaps.push(mapped.swap);
    if (typeof mapped.order === 'boolean') {
      if (mapped.order) this.pendingOrderBoolean = true;
    } else if (typeof mapped.order === 'number' && mapped.order > 0) {
      this.pendingOrderNumber += mapped.order;
    }
    if (mapped.spawnChoice !== undefined) this.pendingSpawnChoice = mapped.spawnChoice;
  }

  private buildFrame(): PendingFrame {
    const frame: MutableSeatInput = { move: this.held.move };
    if (this.held.aimX !== undefined && this.held.aimY !== undefined) {
      frame.aimX = this.held.aimX;
      frame.aimY = this.held.aimY;
    }
    for (const key of HELD_BOOLEAN_KEYS) {
      frame[key] = this.held.booleans[key] || this.pendingBooleans[key];
    }
    frame.jump = this.pendingJump;

    const swap = this.pendingSwaps[0];
    frame.swap = swap !== undefined ? swap : false;

    let orderNumber = 0;
    let orderBoolean = false;
    if (this.pendingOrderNumber > 0) {
      orderNumber = Math.min(MAX_ORDER_PER_FRAME, this.pendingOrderNumber);
      frame.order = orderNumber;
    } else if (this.pendingOrderBoolean) {
      orderBoolean = true;
      frame.order = true;
    }

    const spawn = this.pendingSpawnChoice;
    if (spawn !== null) frame.spawnChoice = spawn;

    return { frame, swap, orderNumber, orderBoolean, spawn };
  }

  private consumeSentEdges(pending: PendingFrame): void {
    this.pendingJump = false;
    this.pendingBooleans = emptyBooleans();
    if (pending.swap !== undefined) this.pendingSwaps.shift();
    if (pending.orderNumber > 0) this.pendingOrderNumber -= pending.orderNumber;
    if (pending.orderBoolean) this.pendingOrderBoolean = false;
    if (pending.spawn !== null) this.pendingSpawnChoice = null;
  }

  private clearPendingEdges(): void {
    this.pendingJump = false;
    this.pendingBooleans = emptyBooleans();
    this.pendingSwaps = [];
    this.pendingOrderNumber = 0;
    this.pendingOrderBoolean = false;
    this.pendingSpawnChoice = null;
  }

  private clearPendingInput(): void {
    this.held = emptyHeld();
    this.clearPendingEdges();
  }
}
