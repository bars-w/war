import { describe, expect, it } from 'vitest';
import type {
  KernelSnapshot,
  MatchKernel,
  MatchKernelConfig,
  MatchReplay,
  SeatInput,
  SeatInputs,
} from '../battle/kernel/match-kernel';
import { calculateRatedMatch, verifyRatedMatchProposal } from '../rating/rating';
import type { RatingPlayer } from '../rating/rating';
import { openPlaygamaRatingSession } from '../rating/playgama-rating-session';
import type {
  PlaygamaLeaderboard,
  PlaygamaRatingSession,
  PlaygamaRatingSnapshot,
  PlaygamaRatingStorage,
} from '../rating/playgama-rating-session';
import { PLAYGAMA_GAME_ID, PlaygamaMultiplayerError } from './playgama-multiplayer-port';
import type {
  PlaygamaJsonObject,
  PlaygamaJsonValue,
  PlaygamaMessageTarget,
  PlaygamaMultiplayerEvent,
  PlaygamaMultiplayerEventListener,
  PlaygamaMultiplayerPort,
  PlaygamaMultiplayerState,
  PlaygamaRoomEntryOptions,
  PlaygamaRoomInfo,
  PlaygamaRoomPlayer,
} from './playgama-multiplayer-port';
import { PlaygamaRoomSession, PlaygamaRoomSessionError } from './playgama-room-session';
import type { PlaygamaHostScheduler, PlaygamaRoomSessionOptions } from './playgama-room-session';
import { PLAYGAMA_MAX_REPLAY_TICKS } from './playgama-room-protocol';
import type {
  PlaygamaMatchMode,
  PlaygamaMatchStart,
  PlaygamaReplayChunk,
  PlaygamaSeatAssignment,
} from './playgama-room-protocol';

const A_START: RatingPlayer = { rating: 1000, matchesPlayed: 0 };
const B_START: RatingPlayer = { rating: 1000, matchesPlayed: 0 };
const HOST_ID = 'p-host';
const GUEST_ID = 'p-guest';

interface SentRecord {
  readonly type: string;
  readonly data: unknown;
  readonly to: PlaygamaMessageTarget | undefined;
}

const DROP_ROUTED_MESSAGE = Symbol('drop-routed-message');

class MemoryRatingStorage implements PlaygamaRatingStorage {
  value: string | null = null;
  loadCalls = 0;
  saveCalls = 0;
  failNextSave = false;

  load(): Promise<string | null> {
    this.loadCalls += 1;
    return Promise.resolve(this.value);
  }

  save(json: string): Promise<void> {
    this.saveCalls += 1;
    if (this.failNextSave) {
      this.failNextSave = false;
      return Promise.reject(new Error('storage unavailable'));
    }
    this.value = json;
    return Promise.resolve();
  }

  snapshot(): PlaygamaRatingSnapshot | null {
    if (this.value === null) return null;
    return JSON.parse(this.value) as PlaygamaRatingSnapshot;
  }
}

class RecordingLeaderboard implements PlaygamaLeaderboard {
  readonly calls: { readonly delta: number; readonly matchId: string }[] = [];
  available = true;

  isAvailable(): boolean {
    return this.available;
  }

  submitDelta(delta: number, matchId: string): Promise<void> {
    this.calls.push({ delta, matchId });
    return Promise.resolve();
  }
}

interface RatingClient {
  readonly session: PlaygamaRatingSession;
  readonly storage: MemoryRatingStorage;
  readonly leaderboard: RecordingLeaderboard;
}

async function createRatingClient(): Promise<RatingClient> {
  const storage = new MemoryRatingStorage();
  const leaderboard = new RecordingLeaderboard();
  const opened = await openPlaygamaRatingSession({ storage, leaderboard });
  if (!opened.ok) throw new Error(`rating open failed: ${opened.error.code}`);
  return { session: opened.session, storage, leaderboard };
}

class FakeScheduler implements PlaygamaHostScheduler {
  nowMs = 1_000;
  private nextHandle = 1;
  readonly intervals = new Map<number, { readonly callback: () => void; readonly intervalMs: number }>();

  now(): number {
    return this.nowMs;
  }

  setInterval(callback: () => void, intervalMs: number): unknown {
    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.intervals.set(handle, { callback, intervalMs });
    return handle;
  }

  clearInterval(handle: unknown): void {
    this.intervals.delete(handle as number);
  }

  get activeCount(): number {
    return this.intervals.size;
  }

  fire(deltaMs: number): void {
    this.nowMs += deltaMs;
    for (const entry of [...this.intervals.values()]) entry.callback();
  }
}

interface PortStateFields {
  readonly state: PlaygamaMultiplayerState;
  readonly roomId: string | null;
  readonly hostId: string | null;
  readonly isHost: boolean;
  readonly players: readonly PlaygamaRoomPlayer[];
  readonly room: PlaygamaRoomInfo | null;
  readonly ownProperties: PlaygamaJsonObject;
}

class FakePort implements PlaygamaMultiplayerPort {
  isSupported = true;
  state: PlaygamaMultiplayerState = 'disconnected';
  playerId: string;
  hostId: string | null = null;
  roomId: string | null = null;
  players: readonly PlaygamaRoomPlayer[] = [];
  room: PlaygamaRoomInfo | null = null;
  isHost = false;
  readonly name: string;
  readonly hub: FakeMultiplayerHub;
  readonly sent: SentRecord[] = [];
  readonly joinCalls: PlaygamaRoomEntryOptions[] = [];
  readonly createCalls: PlaygamaRoomEntryOptions[] = [];
  readonly propertyUpdates: PlaygamaJsonObject[] = [];
  leftCalls = 0;
  private readonly listeners = new Set<PlaygamaMultiplayerEventListener>();
  private properties: PlaygamaJsonObject = {};

  constructor(hub: FakeMultiplayerHub, id: string, name: string) {
    this.hub = hub;
    this.playerId = id;
    this.name = name;
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  get ownProperties(): PlaygamaJsonObject {
    return this.properties;
  }

  createRoom(options: PlaygamaRoomEntryOptions): Promise<string> {
    this.createCalls.push(options);
    return this.hub.enterRoom(this, options, 'create');
  }

  joinOrCreateRoom(options: PlaygamaRoomEntryOptions): Promise<string> {
    this.joinCalls.push(options);
    return this.hub.enterRoom(this, options, 'joinOrCreate');
  }

  leaveRoom(): void {
    this.leftCalls += 1;
    this.hub.leave(this.playerId, 'explicit');
  }

  setPlayerProperties(properties: PlaygamaJsonObject): void {
    this.propertyUpdates.push(properties);
    this.hub.setPlayerProperties(this, properties);
  }

  send(type: string, data?: unknown, to?: PlaygamaMessageTarget): void {
    this.sent.push({ type, data, to });
    this.hub.route(this.playerId, type, data, to);
  }

  subscribe(listener: PlaygamaMultiplayerEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: PlaygamaMultiplayerEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  applyState(fields: PortStateFields): void {
    this.state = fields.state;
    this.roomId = fields.roomId;
    this.hostId = fields.hostId;
    this.isHost = fields.isHost;
    this.players = fields.players;
    this.room = fields.room;
    this.properties = fields.ownProperties;
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class FakeMultiplayerHub {
  private roomId: string | null = null;
  private maxPlayers = 0;
  private filter: string | null = null;
  private roomProperties: PlaygamaJsonObject = {};
  private readonly room = new Map<string, { port: FakePort; properties: PlaygamaJsonObject }>();
  private nextRoom = 1;
  /** Test-only hook to drop or tamper with a routed message before the recipient receives it. */
  interceptRoute: ((toId: string, fromId: string, type: string, data: unknown) => unknown) | null = null;

  createPort(id: string, name = id): FakePort {
    return new FakePort(this, id, name);
  }

  enterRoom(
    port: FakePort,
    options: PlaygamaRoomEntryOptions,
    kind: 'create' | 'joinOrCreate',
  ): Promise<string> {
    if (!port.isSupported) {
      return Promise.reject(
        new PlaygamaMultiplayerError('not_supported', kind === 'create' ? 'createRoom' : 'joinOrCreateRoom'),
      );
    }
    if (this.roomId === null) {
      this.roomId = `ROOM${String(this.nextRoom).padStart(4, '0')}`;
      this.nextRoom += 1;
      this.maxPlayers = options.maxPlayers;
      this.filter = JSON.stringify(options.filter);
      this.roomProperties = cloneJson(options.properties);
    } else {
      if (this.filter !== JSON.stringify(options.filter) || this.maxPlayers !== options.maxPlayers) {
        return Promise.reject(new PlaygamaMultiplayerError('invalid_request', 'joinOrCreateRoom'));
      }
      if (this.room.size >= this.maxPlayers) {
        return Promise.reject(new PlaygamaMultiplayerError('room_full', 'joinOrCreateRoom'));
      }
    }
    const existing = [...this.room.keys()];
    this.room.set(port.playerId, { port, properties: cloneJson(options.playerProperties ?? {}) });
    this.syncAll();
    for (const id of existing) {
      const member = this.room.get(id);
      member?.port.emit({ type: 'players-changed', players: member.port.players });
    }
    return Promise.resolve(this.roomId);
  }

  private syncAll(): void {
    if (this.roomId === null) return;
    const hostId = [...this.room.keys()][0] ?? null;
    for (const [id, member] of this.room) {
      member.port.applyState({
        state: 'connected',
        roomId: this.roomId,
        hostId,
        isHost: id === hostId,
        players: this.playersSnapshot(),
        room: this.roomSnapshot(hostId),
        ownProperties: member.properties,
      });
    }
  }

  private playersSnapshot(): readonly PlaygamaRoomPlayer[] {
    const hostId = [...this.room.keys()][0] ?? null;
    return [...this.room.entries()].map(([id, member]) => ({
      id,
      name: member.port.name,
      isHost: id === hostId,
      properties: cloneJson(member.properties),
    }));
  }

  private roomSnapshot(hostId: string | null): PlaygamaRoomInfo | null {
    if (this.roomId === null) return null;
    return {
      id: this.roomId,
      maxPlayers: this.maxPlayers,
      isOpen: true,
      isVisible: true,
      hostId,
      properties: cloneJson(this.roomProperties),
    };
  }

  setPlayerProperties(port: FakePort, properties: PlaygamaJsonObject): void {
    const member = this.room.get(port.playerId);
    if (member === undefined) return;
    member.properties = { ...member.properties, ...cloneJson(properties) };
    this.syncAll();
    for (const entry of this.room.values()) {
      entry.port.emit({ type: 'players-changed', players: entry.port.players });
    }
  }

  route(fromId: string, type: string, data: unknown, to: PlaygamaMessageTarget | undefined): void {
    const sender = this.room.get(fromId);
    if (sender === undefined) return;
    const wireData: PlaygamaJsonValue = data === undefined ? null : (cloneJson(data) as PlaygamaJsonValue);
    const others = [...this.room.keys()].filter((id) => id !== fromId);
    let recipients: string[];
    if (to === undefined || to === 'others') recipients = others;
    else if (to === 'all') recipients = [...this.room.keys()];
    else if (to === 'host') {
      const hostId = [...this.room.keys()][0];
      recipients = hostId !== undefined && hostId !== fromId ? [hostId] : [];
    } else if (typeof to === 'string') {
      recipients = to === fromId ? [] : this.room.has(to) ? [to] : [];
    } else {
      recipients = to.filter((id) => id !== fromId && this.room.has(id));
    }
    for (const id of recipients) {
      const target = this.room.get(id);
      if (target === undefined) continue;
      let payload: unknown = wireData;
      if (this.interceptRoute !== null) {
        payload = this.interceptRoute(id, fromId, type, wireData);
        if (payload === DROP_ROUTED_MESSAGE) continue;
      }
      target.port.emit({
        type: 'message',
        message: { type, data: payload as PlaygamaJsonValue, from: fromId },
      });
    }
  }

  /** Test-only role transfer without removing the old host from the room. */
  transferHost(fromId: string): string | null {
    const entry = this.room.get(fromId);
    if (entry === undefined) return null;
    this.room.delete(fromId);
    this.room.set(fromId, entry);
    this.syncAll();
    const newHostId = [...this.room.keys()][0] ?? null;
    if (newHostId === null) return null;
    for (const [, member] of this.room) {
      member.port.emit({ type: 'players-changed', players: member.port.players });
    }
    for (const [id, member] of this.room) {
      member.port.emit({
        type: 'host-changed',
        hostId: newHostId,
        isHost: id === newHostId,
      });
    }
    return newHostId;
  }

  injectRawMessage(toId: string, fromId: string, type: string, data: unknown): void {
    const target = this.room.get(toId);
    target?.port.emit({
      type: 'message',
      message: { type, data: data as PlaygamaJsonValue, from: fromId },
    });
  }

  leave(portId: string, mode: 'explicit' | 'drop'): void {
    const leaving = this.room.get(portId);
    if (leaving === undefined) return;
    const wasHost = [...this.room.keys()][0] === portId;
    this.room.delete(portId);
    leaving.port.applyState({
      state: 'disconnected',
      roomId: null,
      hostId: null,
      isHost: false,
      players: [],
      room: null,
      ownProperties: leaving.properties,
    });
    const remaining = [...this.room.values()];
    if (remaining.length === 0) {
      this.roomId = null;
      this.maxPlayers = 0;
      this.filter = null;
      this.roomProperties = {};
      if (mode === 'drop') leaving.port.emit({ type: 'left', reason: 'connection_lost' });
      return;
    }
    this.syncAll();
    const newHostId = [...this.room.keys()][0] ?? null;
    for (const entry of remaining) {
      entry.port.emit({ type: 'players-changed', players: entry.port.players });
    }
    if (wasHost && newHostId !== null) {
      for (const entry of remaining) {
        entry.port.emit({
          type: 'host-changed',
          hostId: newHostId,
          isHost: entry.port.playerId === newHostId,
        });
      }
    }
    if (mode === 'drop') leaving.port.emit({ type: 'left', reason: 'connection_lost' });
  }

  dropConnection(portId: string): void {
    this.leave(portId, 'drop');
  }
}

interface KernelScript {
  readonly finishAt: number;
  readonly score: readonly [number, number];
}

interface ScriptedState {
  readonly configs: MatchKernelConfig[];
  readonly steps: SeatInputs[];
  calls: number;
}

function makeSnapshot(
  config: MatchKernelConfig,
  script: KernelScript,
  tick: number,
  finished: boolean,
): KernelSnapshot {
  return {
    rulesetVersion: 1,
    tick,
    elapsedSeconds: tick / 180,
    matchId: config.matchId ?? 1,
    mode: (config.mode ?? 'duel') as KernelSnapshot['mode'],
    levelId: config.levelId ?? 'ridge',
    phase: finished ? 3 : 1,
    finished,
    time: Math.max(0, 60 - tick / 180),
    timeLimit: 60,
    scoreLimit: 5,
    score: finished ? [...script.score] : [0, 0],
    fighters: [],
    projectiles: [],
    devices: [],
    control: null,
    objective: null,
    round: null,
    trial: null,
    surge: null,
  };
}

function scriptedFactory(script: KernelScript, state?: ScriptedState) {
  return (config: MatchKernelConfig): MatchKernel => {
    if (state !== undefined) {
      state.calls += 1;
      state.configs.push(config);
    }
    const humanSeats = (config.humans ?? [{ index: 0 }]).map((seat) => seat.index).sort((a, b) => a - b);
    let tick = 0;
    let finished = false;
    const steps: SeatInputs[] = [];
    const kernel: MatchKernel = {
      rulesetVersion: 1,
      stepSeconds: 1 / 180,
      get tick() {
        return tick;
      },
      get finished() {
        return finished;
      },
      humanSeats,
      config,
      step(inputs?: SeatInputs): void {
        if (finished) return;
        const copy: Record<number, SeatInput> = {};
        for (const [seat, input] of Object.entries(inputs ?? {})) copy[Number(seat)] = { ...input };
        steps.push(copy);
        state?.steps.push(copy);
        tick += 1;
        if (tick >= script.finishAt) finished = true;
      },
      snapshot(): KernelSnapshot {
        return makeSnapshot(config, script, tick, finished);
      },
      exportReplay(): MatchReplay {
        return {
          rulesetVersion: 1,
          stepSeconds: 1 / 180,
          config,
          tick,
          inputs: steps.map((entry) => ({ ...entry })),
        };
      },
    };
    return kernel;
  };
}

function restoreScriptedFactory(script: KernelScript, state?: ScriptedState) {
  const factory = scriptedFactory(script, state);
  return (replay: MatchReplay): MatchKernel => {
    if (replay.inputs.length !== replay.tick) throw new RangeError('replay inputs length mismatch');
    const kernel = factory(replay.config);
    for (const frame of replay.inputs) kernel.step(frame);
    if (kernel.tick !== replay.tick) throw new Error('scripted restore tick mismatch');
    return kernel;
  };
}

function makeScriptedState(): ScriptedState {
  return { configs: [], steps: [], calls: 0 };
}

interface ClientOptions {
  readonly mode?: PlaygamaMatchMode;
  readonly playerName?: string;
  readonly rating?: PlaygamaRatingSession | null;
  readonly seed?: number;
  readonly matchId?: string;
  readonly script?: KernelScript;
  readonly kernelState?: ScriptedState;
  readonly autoTick?: boolean;
  readonly scheduler?: PlaygamaHostScheduler;
  readonly now?: () => number;
  readonly inputClass?: 'keyboard_mouse' | 'touch';
  readonly inputRatePerSecond?: number;
  readonly inputBurst?: number;
  readonly levelId?: string;
  readonly modifiers?: MatchKernelConfig['modifiers'];
  readonly snapshotEveryTicks?: number;
  /** Explicit override; `null` disables the default scripted restore hook. */
  readonly restoreKernel?: ((replay: MatchReplay) => MatchKernel) | null;
}

function makeSession(port: FakePort, options: ClientOptions = {}): PlaygamaRoomSession {
  const config: PlaygamaRoomSessionOptions = {
    port,
    mode: options.mode ?? 'duel',
    inputClass: options.inputClass ?? 'keyboard_mouse',
    playerName: options.playerName ?? port.name,
    rating: options.rating ?? null,
    seed: options.seed ?? 0x51a7,
    nextMatchId: () => options.matchId ?? `${options.mode ?? 'duel'}-match-1`,
    levelId: options.levelId ?? 'ridge',
    autoTick: options.autoTick ?? false,
    ...(options.script !== undefined
      ? { createKernel: scriptedFactory(options.script, options.kernelState) }
      : {}),
    ...(options.scheduler !== undefined ? { scheduler: options.scheduler } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.inputRatePerSecond !== undefined ? { inputRatePerSecond: options.inputRatePerSecond } : {}),
    ...(options.inputBurst !== undefined ? { inputBurst: options.inputBurst } : {}),
    ...(options.modifiers !== undefined ? { modifiers: options.modifiers } : {}),
    ...(options.snapshotEveryTicks !== undefined ? { snapshotEveryTicks: options.snapshotEveryTicks } : {}),
    ...(options.restoreKernel === null
      ? {}
      : options.restoreKernel !== undefined
        ? { restoreKernel: options.restoreKernel }
        : options.script !== undefined
          ? { restoreKernel: restoreScriptedFactory(options.script, options.kernelState) }
          : {}),
  };
  return new PlaygamaRoomSession(config);
}

async function settle(...sessions: PlaygamaRoomSession[]): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await Promise.all(sessions.map((session) => session.whenIdle()));
    await Promise.resolve();
  }
}

function expectedFilter(mode: PlaygamaMatchMode, inputClass: 'keyboard_mouse' | 'touch' = 'keyboard_mouse') {
  return { game: PLAYGAMA_GAME_ID, mode, rulesetVersion: '1', inputClass } as const;
}

interface DuelSetup {
  readonly hub: FakeMultiplayerHub;
  readonly hostPort: FakePort;
  readonly guestPort: FakePort;
  readonly hostRating: RatingClient;
  readonly guestRating: RatingClient;
  readonly host: PlaygamaRoomSession;
  readonly guest: PlaygamaRoomSession;
  readonly hostKernel: ScriptedState;
  readonly guestKernel: ScriptedState;
}

async function setupDuel(
  overrides: {
    readonly script?: KernelScript;
    readonly autoTick?: boolean;
    readonly scheduler?: FakeScheduler;
    readonly now?: () => number;
    readonly inputRatePerSecond?: number;
    readonly inputBurst?: number;
    readonly restore?: boolean;
    readonly snapshotEveryTicks?: number;
  } = {},
): Promise<DuelSetup> {
  const hub = new FakeMultiplayerHub();
  const hostPort = hub.createPort(HOST_ID, 'Alpha');
  const guestPort = hub.createPort(GUEST_ID, 'Bravo');
  const hostRating = await createRatingClient();
  const guestRating = await createRatingClient();
  const hostKernel = makeScriptedState();
  const guestKernel = makeScriptedState();
  const script = overrides.script ?? { finishAt: 50, score: [3, 1] };
  const host = makeSession(hostPort, {
    mode: 'duel',
    playerName: 'Alpha',
    rating: hostRating.session,
    script,
    kernelState: hostKernel,
    autoTick: overrides.autoTick ?? false,
    ...(overrides.scheduler !== undefined ? { scheduler: overrides.scheduler } : {}),
    ...(overrides.now !== undefined ? { now: overrides.now } : {}),
    ...(overrides.inputRatePerSecond !== undefined
      ? { inputRatePerSecond: overrides.inputRatePerSecond }
      : {}),
    ...(overrides.inputBurst !== undefined ? { inputBurst: overrides.inputBurst } : {}),
    ...(overrides.restore === false ? { restoreKernel: null } : {}),
    ...(overrides.snapshotEveryTicks !== undefined
      ? { snapshotEveryTicks: overrides.snapshotEveryTicks }
      : {}),
  });
  const guest = makeSession(guestPort, {
    mode: 'duel',
    playerName: 'Bravo',
    rating: guestRating.session,
    script,
    kernelState: guestKernel,
    autoTick: false,
    ...(overrides.restore === false ? { restoreKernel: null } : {}),
    ...(overrides.snapshotEveryTicks !== undefined
      ? { snapshotEveryTicks: overrides.snapshotEveryTicks }
      : {}),
  });
  const enteredHost = await host.enter();
  expect(enteredHost).toMatchObject({ ok: true, isHost: true });
  await settle(host);
  const enteredGuest = await guest.enter();
  expect(enteredGuest).toMatchObject({ ok: true, isHost: false });
  await settle(host, guest);
  return {
    hub,
    hostPort,
    guestPort,
    hostRating,
    guestRating,
    host,
    guest,
    hostKernel,
    guestKernel,
  };
}

async function startDuel(setup: DuelSetup): Promise<void> {
  await setup.host.setReady(true);
  await settle(setup.host, setup.guest);
  await setup.guest.setReady(true);
  await settle(setup.host, setup.guest);
  expect(setup.host.phase).toBe('active');
  expect(setup.guest.phase).toBe('active');
}

interface RealDuelSetup {
  readonly hub: FakeMultiplayerHub;
  readonly hostPort: FakePort;
  readonly guestPort: FakePort;
  readonly hostRating: RatingClient;
  readonly guestRating: RatingClient;
  readonly host: PlaygamaRoomSession;
  readonly guest: PlaygamaRoomSession;
}

async function setupRealDuel(
  overrides: {
    readonly modifiers?: MatchKernelConfig['modifiers'];
    readonly autoTick?: boolean;
    readonly scheduler?: FakeScheduler;
  } = {},
): Promise<RealDuelSetup> {
  const hub = new FakeMultiplayerHub();
  const hostPort = hub.createPort(HOST_ID, 'Alpha');
  const guestPort = hub.createPort(GUEST_ID, 'Bravo');
  const hostRating = await createRatingClient();
  const guestRating = await createRatingClient();
  const modifiers = overrides.modifiers ?? { seconds: 1 };
  const scheduler = overrides.scheduler;
  const tickOptions = {
    autoTick: overrides.autoTick ?? false,
    ...(scheduler !== undefined ? { scheduler, now: () => scheduler.nowMs } : {}),
  };
  const host = makeSession(hostPort, {
    mode: 'duel',
    playerName: 'Alpha',
    rating: hostRating.session,
    modifiers,
    ...tickOptions,
  });
  const guest = makeSession(guestPort, {
    mode: 'duel',
    playerName: 'Bravo',
    rating: guestRating.session,
    modifiers,
    ...tickOptions,
  });
  await host.enter();
  await settle(host);
  await guest.enter();
  await settle(host, guest);
  await host.setReady(true);
  await settle(host, guest);
  await guest.setReady(true);
  await settle(host, guest);
  expect(host.phase).toBe('active');
  expect(guest.phase).toBe('active');
  return { hub, hostPort, guestPort, hostRating, guestRating, host, guest };
}

async function advanceUntilFinished(
  host: PlaygamaRoomSession,
  sessions: readonly PlaygamaRoomSession[],
  stepTicks: number,
  maxSteps = 20,
): Promise<void> {
  for (let step = 0; step < maxSteps; step += 1) {
    const advance = await host.advanceTicks(stepTicks);
    await settle(...sessions);
    if (advance.finished) return;
  }
  throw new Error('match did not finish within the expected number of ticks');
}

describe('PlaygamaRoomSession lobby', () => {
  it('returns a typed not_supported failure without calling join when Bridge says unsupported', async () => {
    const hub = new FakeMultiplayerHub();
    const port = hub.createPort(HOST_ID, 'Alpha');
    port.isSupported = false;
    const session = makeSession(port, { autoTick: false });
    const result = await session.enter();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error).toBeInstanceOf(PlaygamaMultiplayerError);
    expect(result.error.code).toBe('not_supported');
    expect(session.phase).toBe('idle');
    expect(port.joinCalls).toHaveLength(0);
    expect(port.listenerCount).toBe(0);
    session.dispose();
  });

  it('joins quick match with exact room filter/properties/maxPlayers and waits for host ready', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort(HOST_ID, 'Alpha');
    const guestPort = hub.createPort(GUEST_ID, 'Bravo');
    const hostRating = await createRatingClient();
    const guestRating = await createRatingClient();
    const host = makeSession(hostPort, {
      mode: 'duel',
      playerName: 'Alpha',
      rating: hostRating.session,
    });
    const guest = makeSession(guestPort, {
      mode: 'duel',
      playerName: 'Bravo',
      rating: guestRating.session,
    });
    const entered = await host.enter();
    expect(entered).toMatchObject({ ok: true, roomId: 'ROOM0001', isHost: true });
    await settle(host);
    expect(host.phase).toBe('lobby');
    expect(host.isHost).toBe(true);
    expect(host.lobby?.players).toEqual([{ playerId: HOST_ID, name: 'Alpha', ready: false, seat: null }]);
    expect(hostPort.joinCalls[0]).toMatchObject({
      maxPlayers: 2,
      filter: expectedFilter('duel'),
      properties: expectedFilter('duel'),
      playerName: 'Alpha',
      playerProperties: { game: PLAYGAMA_GAME_ID, rulesetVersion: '1', mode: 'duel', ready: false },
    });
    expect(hostPort.listenerCount).toBe(1);

    expect(await host.hostStart()).toEqual({ ok: false, reason: 'not_ready' });
    await host.setReady(true);
    await settle(host);
    expect(hostPort.propertyUpdates.at(-1)).toEqual({ ready: true });
    expect(host.lobby?.players[0]).toEqual({
      playerId: HOST_ID,
      name: 'Alpha',
      ready: true,
      seat: 0,
    });
    expect(host.lobby?.canStart).toBe(false);
    expect(await host.hostStart()).toEqual({ ok: false, reason: 'not_enough_players' });
    expect(host.phase).toBe('lobby');

    const guestEntered = await guest.enter();
    expect(guestEntered).toMatchObject({ ok: true, roomId: 'ROOM0001', isHost: false });
    await settle(host, guest);
    expect(guest.lobby?.players).toEqual([
      { playerId: HOST_ID, name: 'Alpha', ready: true, seat: 0 },
      { playerId: GUEST_ID, name: 'Bravo', ready: false, seat: null },
    ]);
    expect(guest.lobby?.canStart).toBe(false);
    expect(guest.phase).toBe('lobby');
    expect(host.phase).toBe('lobby');
    expect(hostPort.sent.filter((entry) => entry.type === 'match_start')).toHaveLength(0);

    await guest.setReady(true);
    await settle(host, guest);
    expect(host.phase).toBe('active');
    expect(guest.phase).toBe('active');
    expect(host.matchStart).toEqual(guest.matchStart);
    expect(host.matchStart).toMatchObject({
      v: 1,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: '1',
      mode: 'duel',
      inputClass: 'keyboard_mouse',
      roomId: 'ROOM0001',
      matchId: 'duel-match-1',
      seed: 0x51a7,
      tickRate: 180,
      snapshotEveryTicks: 12,
      levelId: 'ridge',
      maxPlayers: 2,
      seats: [
        { playerId: HOST_ID, seat: 0, name: 'Alpha' },
        { playerId: GUEST_ID, seat: 1, name: 'Bravo' },
      ],
      botSeats: [],
      rating: { a: A_START, b: B_START },
    });
    expect(host.seat).toBe(0);
    expect(host.perspective).toBe('A');
    expect(guest.seat).toBe(1);
    expect(guest.perspective).toBe('B');
    expect(host.ratingStartResult?.status).toBe('started');
    expect(guest.ratingStartResult?.status).toBe('started');
    expect(hostRating.storage.saveCalls).toBe(1);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
  });

  it('supports explicit createRoom and maps siege seats by host seat0 plus sorted guest player ids', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort('z-host', 'Zulu');
    const guestB = hub.createPort('b-guest', 'Bravo');
    const guestA = hub.createPort('a-guest', 'Alpha');
    const host = makeSession(hostPort, {
      mode: 'siege',
      playerName: 'Zulu',
      matchId: 'siege-ordered',
    });
    const firstGuest = makeSession(guestA, { mode: 'siege', playerName: 'Alpha' });
    const secondGuest = makeSession(guestB, { mode: 'siege', playerName: 'Bravo' });
    const created = await host.createRoom();
    expect(created).toMatchObject({ ok: true, isHost: true });
    expect(hostPort.createCalls).toHaveLength(1);
    expect(hostPort.createCalls[0]).toMatchObject({
      maxPlayers: 4,
      filter: expectedFilter('siege'),
      properties: expectedFilter('siege'),
      isVisible: true,
      isOpen: true,
    });
    expect(hostPort.joinCalls).toHaveLength(0);
    await settle(host);
    await firstGuest.enter();
    await settle(host, firstGuest);
    await secondGuest.enter();
    await settle(host, firstGuest, secondGuest);

    await host.setReady(true);
    await firstGuest.setReady(true);
    await secondGuest.setReady(true);
    await settle(host, firstGuest, secondGuest);
    expect(host.phase).toBe('lobby');
    expect(await host.hostStart()).toMatchObject({ ok: true, matchId: 'siege-ordered' });
    await settle(host, firstGuest, secondGuest);
    const start = host.matchStart;
    expect(start?.seats.map((seat) => [seat.seat, seat.playerId])).toEqual([
      [0, 'z-host'],
      [1, 'a-guest'],
      [2, 'b-guest'],
    ]);
    expect(start?.botSeats).toEqual([3]);
    expect(start?.rating).toBeNull();
    for (const session of [host, firstGuest, secondGuest]) {
      expect(session.phase).toBe('active');
      expect(session.latestSnapshot).toBeNull();
      expect(session.matchEnd).toBeNull();
    }
  });
});

describe('PlaygamaRoomSession active duel transport', () => {
  it('routes guest input to the assigned host seat, emits plain snapshots to others and never simulates on guest', async () => {
    const setup = await setupDuel();
    const { hostPort, guestPort, host, guest, hostKernel, guestKernel } = setup;
    await startDuel(setup);
    expect(guestKernel.calls).toBe(0);
    expect(hostKernel.calls).toBe(1);
    expect(hostKernel.configs[0]).toMatchObject({
      seed: 0x51a7,
      mode: 'duel',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
    });
    expect(hostPort.sent.some((entry) => entry.type === 'match_start' && entry.to === 'others')).toBe(true);

    const accepted = guest.sendInput({ move: -1, fire: true, aimX: 120, aimY: 80 });
    expect(accepted).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    expect(guestPort.sent.at(-1)).toEqual({
      type: 'input',
      data: { seq: 1, input: { move: -1, fire: true, aimX: 120, aimY: 80 } },
      to: 'host',
    });
    expect(host.inputStats).toEqual({ acceptedInputs: 1, rejectedInputs: 0, rateLimitedInputs: 0 });
    expect(host.sendInput({ move: 1, jump: true })).toEqual({ ok: true, seq: 1 });

    const advanced = await host.advanceTicks(12);
    await settle(host, guest);
    expect(advanced.snapshotsSent).toBe(1);
    expect(advanced.finished).toBe(false);
    expect(advanced.end).toBeNull();
    expect(hostKernel.steps).toHaveLength(12);
    expect(hostKernel.steps[0]).toEqual({
      0: { move: 1, jump: true },
      1: { move: -1, fire: true, aimX: 120, aimY: 80 },
    });
    expect(guest.latestSnapshot).toEqual(host.latestSnapshot);
    expect(guest.latestSnapshot?.tick).toBe(12);
    expect(guest.latestSnapshot?.seq).toBe(1);
    expect(guest.latestSnapshot?.snapshot.tick).toBe(12);
    expect(JSON.parse(JSON.stringify(host.latestSnapshot))).toEqual(host.latestSnapshot);
    const hostSnapshots = hostPort.sent.filter((entry) => entry.type === 'snapshot');
    expect(hostSnapshots).toHaveLength(1);
    expect(hostSnapshots[0]?.to).toBe('others');
    expect(hostSnapshots[0]?.data).toEqual(host.latestSnapshot);
    expect(guestPort.sent.some((entry) => entry.type === 'snapshot')).toBe(false);
    expect(
      guestPort.sent.filter((entry) => entry.type === 'input').every((entry) => entry.to === 'host'),
    ).toBe(true);

    await expect(guest.advanceTicks(1)).rejects.toMatchObject({ code: 'not_host' });
    await expect(guest.advanceMs(16)).rejects.toMatchObject({ code: 'not_host' });

    const hub = setup.hub;
    hub.injectRawMessage(GUEST_ID, HOST_ID, 'snapshot', {
      ...host.latestSnapshot,
      seq: 0,
      tick: 1,
    });
    await settle(host, guest);
    expect(guest.latestSnapshot?.seq).toBe(1);

    const spectatorPort = hub.createPort('p-spectator', 'Spectator');
    const spectator = makeSession(spectatorPort, { mode: 'duel', playerName: 'Spectator' });
    const rejectedJoin = await spectator.enter();
    expect(rejectedJoin).toMatchObject({ ok: false, error: { code: 'room_full' } });
    spectator.dispose();
  });

  it('rejects malformed, foreign, stale and rate-limited input without consuming seq', async () => {
    const setup = await setupDuel({
      script: { finishAt: 50, score: [2, 1] },
      inputRatePerSecond: 2,
      inputBurst: 2,
    });
    const { hub, hostPort, host, guest } = setup;
    await startDuel(setup);
    expect(guest.sendInput({ bad: true })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(guest.sendInput({ move: Number.NaN })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(guest.sendInput(null)).toEqual({ ok: false, reason: 'invalid_input' });
    expect(guest.sendInput({ move: 1, seat: 1 })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(guest.sendInput({ move: 1 })).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    expect(host.inputStats.acceptedInputs).toBe(1);

    hub.injectRawMessage(HOST_ID, 'stranger', 'input', { seq: 1, input: { fire: true } });
    hub.injectRawMessage(HOST_ID, GUEST_ID, 'input', { seq: 1, input: { fire: true } });
    hub.injectRawMessage(HOST_ID, GUEST_ID, 'input', { seq: 2, input: { fire: true, seat: 0 } });
    hub.injectRawMessage(HOST_ID, GUEST_ID, 'input', { seq: 2, input: { move: Number.NaN } });
    await settle(host, guest);
    expect(host.inputStats.acceptedInputs).toBe(1);
    expect(host.inputStats.rejectedInputs).toBe(4);
    hub.injectRawMessage(GUEST_ID, HOST_ID, 'input', { seq: 99, input: { fire: true } });
    await settle(host, guest);
    expect(host.inputStats.rejectedInputs).toBe(4);

    expect(guest.sendInput({ move: -1, swap: 2 })).toEqual({ ok: true, seq: 2 });
    await settle(host, guest);
    expect(host.inputStats.acceptedInputs).toBe(2);
    expect(guest.sendInput({ move: 0 })).toEqual({ ok: true, seq: 3 });
    await settle(host, guest);
    expect(host.inputStats.acceptedInputs).toBe(2);
    expect(host.inputStats.rateLimitedInputs).toBe(1);
    hub.injectRawMessage(HOST_ID, GUEST_ID, 'input', { seq: 2, input: { fire: false } });
    await settle(host, guest);
    expect(host.inputStats.rejectedInputs).toBe(6);
    expect(hostPort.sent.filter((entry) => entry.type === 'snapshot')).toHaveLength(0);
    const end = await host.advanceTicks(1);
    expect(end.snapshotsSent).toBe(0);
  });

  it('hosts a short real kernel match and sends its final snapshot and match_end once', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort(HOST_ID, 'Alpha');
    const guestPort = hub.createPort(GUEST_ID, 'Bravo');
    const host = makeSession(hostPort, {
      mode: 'duel',
      playerName: 'Alpha',
      modifiers: { seconds: 0.01 },
    });
    const guest = makeSession(guestPort, {
      mode: 'duel',
      playerName: 'Bravo',
      modifiers: { seconds: 0.01 },
    });
    await host.enter();
    await host.setReady(true);
    await settle(host);
    await guest.enter();
    await settle(host, guest);
    await guest.setReady(true);
    await settle(host, guest);
    expect(host.phase).toBe('active');
    expect(guest.phase).toBe('active');
    const advance = await host.advanceTicks(400);
    await settle(host, guest);
    expect(advance.finished).toBe(true);
    expect(advance.end).not.toBeNull();
    expect(host.matchEnd).toEqual(advance.end);
    expect(guest.matchEnd).toEqual(host.matchEnd);
    expect(host.matchEnd?.finalSnapshot.finished).toBe(true);
    expect(host.matchEnd?.finalSnapshot.tick).toBeLessThanOrEqual(400);
    expect(guest.latestSnapshot?.snapshot).toEqual(host.matchEnd?.finalSnapshot);
    expect(host.phase).toBe('ended');
    expect(guest.phase).toBe('ended');
    expect(hostPort.sent.filter((entry) => entry.type === 'match_end')).toHaveLength(1);
    expect(guestPort.sent.filter((entry) => entry.type === 'match_end')).toHaveLength(0);
    expect(host.matchEnd?.rating).toBeNull();
    await host.advanceTicks(100);
    await settle(host, guest);
    expect(hostPort.sent.filter((entry) => entry.type === 'match_end')).toHaveLength(1);
    host.dispose();
    guest.dispose();
  });
});

describe('PlaygamaRoomSession rating and end settlement', () => {
  it('applies only each client perspective delta once and duplicates match_end idempotently', async () => {
    const setup = await setupDuel({ script: { finishAt: 5, score: [3, 1] } });
    const { hub, hostPort, hostRating, guestRating, host, guest } = setup;
    await startDuel(setup);
    expect(hostRating.storage.snapshot()?.pendingRatedMatch?.matchId).toBe('duel-match-1');
    expect(guestRating.storage.snapshot()?.pendingRatedMatch?.perspective).toBe('B');

    const advance = await host.advanceTicks(5);
    await settle(host, guest);
    const end = host.matchEnd;
    expect(end).not.toBeNull();
    if (end === null) throw new Error('missing match_end');
    expect(end).toMatchObject({
      v: 1,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: '1',
      roomId: 'ROOM0001',
      matchId: 'duel-match-1',
      mode: 'duel',
      reason: 'completed',
      outcome: 'A',
      winnerPlayerIds: [HOST_ID],
      score: [3, 1],
      tick: 5,
    });
    expect(end.finalSnapshot.finished).toBe(true);
    expect(end.rating).not.toBeNull();
    expect(advance.end).toEqual(end);
    expect(guest.matchEnd).toEqual(end);
    expect(host.phase).toBe('ended');
    expect(guest.phase).toBe('ended');

    const hostResult = host.ratingResult;
    const guestResult = guest.ratingResult;
    expect(hostResult?.status).toBe('applied');
    expect(guestResult?.status).toBe('applied');
    if (hostResult?.status !== 'applied' || guestResult?.status !== 'applied') {
      throw new Error('expected applied rating results');
    }
    expect(hostResult.perspective).toBe('A');
    expect(hostResult.delta).toBe(16);
    expect(hostResult.newRating).toBe(1016);
    expect(hostResult.matchesPlayed).toBe(1);
    expect(guestResult.perspective).toBe('B');
    expect(guestResult.delta).toBe(-16);
    expect(guestResult.newRating).toBe(984);
    expect(hostResult.leaderboard).toBe('submitted');
    expect(guestResult.leaderboard).toBe('submitted');
    expect(hostRating.leaderboard.calls).toEqual([{ delta: 16, matchId: 'duel-match-1' }]);
    expect(guestRating.leaderboard.calls).toEqual([{ delta: -16, matchId: 'duel-match-1' }]);
    expect(hostRating.storage.snapshot()).toMatchObject({
      rating: 1016,
      matchesPlayed: 1,
      lastRatedMatchId: 'duel-match-1',
      pendingRatedMatch: null,
    });
    expect(guestRating.storage.snapshot()).toMatchObject({
      rating: 984,
      matchesPlayed: 1,
      lastRatedMatchId: 'duel-match-1',
      pendingRatedMatch: null,
    });
    const hostSaves = hostRating.storage.saveCalls;
    const guestSaves = guestRating.storage.saveCalls;
    expect(hostSaves).toBe(2);
    expect(guestSaves).toBe(2);

    hub.injectRawMessage(GUEST_ID, HOST_ID, 'match_end', end);
    await settle(host, guest);
    expect(guest.ratingResult?.status).toBe('duplicate');
    expect(guest.matchEnd).toEqual(end);
    expect(guestRating.leaderboard.calls).toHaveLength(1);
    expect(guestRating.storage.saveCalls).toBe(guestSaves);
    expect(hostRating.leaderboard.calls).toHaveLength(1);
    expect(hostRating.storage.saveCalls).toBe(hostSaves);
    expect(hostPort.sent.filter((entry) => entry.type === 'match_end')).toHaveLength(1);
  });

  it('leaves siege ratings untouched even when rating sessions are supplied', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort(HOST_ID, 'Alpha');
    const guestPort = hub.createPort(GUEST_ID, 'Bravo');
    const spectatorPort = hub.createPort('p-spectator', 'Spectator');
    const hostRating = await createRatingClient();
    const guestRating = await createRatingClient();
    const spectatorRating = await createRatingClient();
    const kernelState = makeScriptedState();
    const host = makeSession(hostPort, {
      mode: 'siege',
      playerName: 'Alpha',
      rating: hostRating.session,
      script: { finishAt: 5, score: [5, 2] },
      kernelState,
      matchId: 'siege-match-1',
    });
    const guest = makeSession(guestPort, {
      mode: 'siege',
      playerName: 'Bravo',
      rating: guestRating.session,
      script: { finishAt: 5, score: [5, 2] },
      matchId: 'siege-match-1',
    });
    const spectator = makeSession(spectatorPort, {
      mode: 'siege',
      playerName: 'Spectator',
      rating: spectatorRating.session,
      script: { finishAt: 5, score: [5, 2] },
      matchId: 'siege-match-1',
    });
    await host.enter();
    await settle(host);
    await host.setReady(true);
    await settle(host);
    expect(await host.hostStart()).toMatchObject({ ok: true, matchId: 'siege-match-1' });
    await settle(host);
    expect(host.matchStart).toMatchObject({
      maxPlayers: 4,
      botSeats: [1, 2, 3],
      seats: [{ playerId: HOST_ID, seat: 0, name: 'Alpha' }],
      rating: null,
    });
    expect(kernelState.configs[0]).toMatchObject({
      mode: 'survival',
      humans: [{ index: 0 }],
    });
    const end = await host.advanceTicks(5);
    await settle(host);
    expect(end.finished).toBe(true);
    expect(host.matchEnd).toMatchObject({
      mode: 'siege',
      reason: 'completed',
      outcome: 'A',
      winnerPlayerIds: [HOST_ID],
      rating: null,
    });
    expect(host.ratingStartResult).toBeNull();
    expect(host.ratingResult).toBeNull();
    for (const client of [hostRating, guestRating, spectatorRating]) {
      expect(client.storage.saveCalls).toBe(0);
      expect(client.leaderboard.calls).toHaveLength(0);
      expect(client.session.snapshot().rating).toBe(1000);
      expect(client.session.snapshot().matchesPlayed).toBe(0);
      expect(client.session.snapshot().pendingRatedMatch).toBeNull();
    }
    host.dispose();
    guest.dispose();
    spectator.dispose();
  });

  it('does not start a rated duel if the host cannot persist its pending snapshot', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort(HOST_ID, 'Alpha');
    const guestPort = hub.createPort(GUEST_ID, 'Bravo');
    const hostRating = await createRatingClient();
    const guestRating = await createRatingClient();
    hostRating.storage.failNextSave = true;
    const kernelState = makeScriptedState();
    const host = makeSession(hostPort, {
      mode: 'duel',
      playerName: 'Alpha',
      rating: hostRating.session,
      script: { finishAt: 5, score: [3, 1] },
      kernelState,
      matchId: 'duel-match-1',
    });
    const guest = makeSession(guestPort, {
      mode: 'duel',
      playerName: 'Bravo',
      rating: guestRating.session,
      script: { finishAt: 5, score: [3, 1] },
      matchId: 'duel-match-1',
    });
    await host.enter();
    await host.setReady(true);
    await settle(host);
    await guest.enter();
    await settle(host, guest);
    await guest.setReady(true);
    await settle(host, guest);
    expect(host.phase).toBe('lobby');
    expect(guest.phase).toBe('lobby');
    expect(host.ratingStartResult?.status).toBe('storage-failed');
    expect(kernelState.calls).toBe(0);
    expect(hostPort.sent.filter((entry) => entry.type === 'match_start')).toHaveLength(0);
    expect(guestRating.storage.saveCalls).toBe(0);
    hostRating.storage.failNextSave = false;
    expect(await host.hostStart()).toMatchObject({ ok: true, matchId: 'duel-match-1' });
    await settle(host, guest);
    expect(host.phase).toBe('active');
    expect(guest.phase).toBe('active');
    expect(hostRating.storage.saveCalls).toBe(2);
  });
});

describe('PlaygamaRoomSession forfeit', () => {
  it('lets a guest forfeit locally and closes the duel for the host winner', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [0, 0] } });
    const { hostPort, guestPort, hostRating, guestRating, host, guest } = setup;
    await startDuel(setup);
    const outcome = await guest.forfeit();
    await settle(host, guest);
    expect(outcome.status).toBe('forfeited');
    if (outcome.status !== 'forfeited') throw new Error('expected forfeited outcome');
    expect(outcome.matchEnd).toBeNull();
    expect(outcome.rating?.status).toBe('applied');
    if (outcome.rating?.status !== 'applied') throw new Error('expected forfeit applied');
    expect(outcome.rating.delta).toBe(-16);
    expect(outcome.rating.newRating).toBe(984);
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('local_forfeit');
    expect(guest.matchEnd).toBeNull();
    expect(guestRating.leaderboard.calls).toEqual([{ delta: -16, matchId: 'duel-match-1' }]);
    expect(guestPort.sent.filter((entry) => entry.type === 'forfeit')).toEqual([
      { type: 'forfeit', data: { v: 1, matchId: 'duel-match-1' }, to: 'host' },
    ]);

    expect(host.phase).toBe('ended');
    expect(host.matchEnd).toMatchObject({
      reason: 'forfeit',
      outcome: 'A',
      winnerPlayerIds: [HOST_ID],
      rating: { input: { a: A_START, b: B_START, outcome: 'A' } },
    });
    expect(host.ratingResult?.status).toBe('applied');
    if (host.ratingResult?.status !== 'applied') throw new Error('expected host applied');
    expect(host.ratingResult.delta).toBe(16);
    expect(hostRating.leaderboard.calls).toEqual([{ delta: 16, matchId: 'duel-match-1' }]);
    expect(hostPort.sent.filter((entry) => entry.type === 'match_end')).toHaveLength(1);
    expect(guest.ratingResult?.status).toBe('applied');
    expect(guestRating.leaderboard.calls).toHaveLength(1);
    expect(await guest.forfeit()).toEqual({ status: 'not_active' });
  });

  it('lets the host forfeit its seat and settles the guest win through match_end', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [0, 0] } });
    const { hostRating, guestRating, host, guest } = setup;
    await startDuel(setup);
    const outcome = await host.forfeit();
    await settle(host, guest);
    expect(outcome.status).toBe('forfeited');
    if (outcome.status !== 'forfeited') throw new Error('expected forfeited outcome');
    expect(outcome.rating?.status).toBe('applied');
    if (outcome.rating?.status !== 'applied') throw new Error('expected host forfeit applied');
    expect(outcome.rating.delta).toBe(-16);
    expect(outcome.matchEnd).toMatchObject({
      reason: 'forfeit',
      outcome: 'B',
      winnerPlayerIds: [GUEST_ID],
      rating: { input: { a: A_START, b: B_START, outcome: 'B' } },
    });
    expect(hostRating.leaderboard.calls).toEqual([{ delta: -16, matchId: 'duel-match-1' }]);
    expect(hostRating.storage.saveCalls).toBe(2);
    expect(guest.phase).toBe('ended');
    expect(guest.ratingResult?.status).toBe('applied');
    if (guest.ratingResult?.status !== 'applied') throw new Error('expected guest applied');
    expect(guest.ratingResult.delta).toBe(16);
    expect(guest.ratingResult.newRating).toBe(1016);
    expect(guestRating.leaderboard.calls).toEqual([{ delta: 16, matchId: 'duel-match-1' }]);
    expect(guestRating.storage.saveCalls).toBe(2);
    expect(await host.forfeit()).toEqual({ status: 'not_active' });
  });

  it('host settles a silent guest leave as a duel forfeit without inventing the absent rating', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [0, 0] } });
    const { hostRating, guestRating, host, guest } = setup;
    await startDuel(setup);
    guest.leave();
    await settle(host, guest);
    expect(guest.abortReason).toBe('local_left');
    expect(guest.ratingResult).toBeNull();
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(host.phase).toBe('ended');
    expect(host.matchEnd).toMatchObject({
      reason: 'forfeit',
      outcome: 'A',
      winnerPlayerIds: [HOST_ID],
    });
    expect(hostRating.leaderboard.calls).toEqual([{ delta: 16, matchId: 'duel-match-1' }]);
    expect(hostRating.storage.saveCalls).toBe(2);
    expect(guestRating.storage.snapshot()?.pendingRatedMatch?.perspective).toBe('B');
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
  });
});

describe('PlaygamaRoomSession host migration and cleanup', () => {
  it('migrates an active rated duel when the host leaves and finishes for the remaining host', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [1, 4] } });
    const { hostPort, guestPort, hostRating, guestRating, host, guest, guestKernel } = setup;
    await startDuel(setup);
    const pendingGuest = guestRating.storage.snapshot();
    const pendingHost = hostRating.storage.snapshot();
    expect(guestPort.isHost).toBe(false);

    host.leave();
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('local_left');
    expect(guest.phase).toBe('active');
    expect(guest.isHost).toBe(true);
    expect(guest.seat).toBe(1);
    expect(guest.perspective).toBe('B');
    expect(guest.matchId).toBe('duel-match-1');
    expect(guest.abortReason).toBeNull();
    expect(guest.matchEnd).toBeNull();
    expect(guest.ratingResult).toBeNull();
    expect(guest.ratingStartResult?.status).toBe('started');
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(guestRating.storage.snapshot()).toEqual(pendingGuest);
    expect(guestKernel.calls).toBe(1);
    expect(guestKernel.steps).toHaveLength(0);
    expect(hostPort.listenerCount).toBe(0);
    expect(guestPort.listenerCount).toBe(1);
    expect(
      hostPort.sent.filter((entry) => entry.type === 'match_end' || entry.type === 'match_aborted'),
    ).toHaveLength(0);

    const advance = await guest.advanceTicks(50);
    await settle(host, guest);
    expect(advance.finished).toBe(true);
    expect(guest.phase).toBe('ended');
    expect(guest.matchEnd).toMatchObject({
      matchId: 'duel-match-1',
      mode: 'duel',
      reason: 'completed',
      outcome: 'B',
      winnerPlayerIds: [GUEST_ID],
      score: [1, 4],
      tick: 50,
      rating: { input: { a: A_START, b: B_START, outcome: 'B' } },
    });
    expect(guest.ratingResult?.status).toBe('applied');
    if (guest.ratingResult?.status !== 'applied') throw new Error('expected new host rating applied');
    expect(guest.ratingResult.perspective).toBe('B');
    expect(guest.ratingResult.delta).toBe(16);
    expect(guest.ratingResult.newRating).toBe(1016);
    expect(guestRating.leaderboard.calls).toEqual([{ delta: 16, matchId: 'duel-match-1' }]);
    expect(guestRating.storage.snapshot()).toMatchObject({
      rating: 1016,
      matchesPlayed: 1,
      pendingRatedMatch: null,
    });
    expect(guestRating.storage.saveCalls).toBe(2);
    // The departed old host is not charged on its behalf; its pending stays for launch recovery.
    expect(hostRating.storage.snapshot()).toEqual(pendingHost);
    expect(hostRating.storage.saveCalls).toBe(1);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(host.phase).toBe('aborted');
    expect(host.matchEnd).toBeNull();
  });

  it('migrates on host connection loss and keeps both pending snapshots until the match ends', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [0, 0] } });
    const { hub, hostRating, guestRating, host, guest, guestKernel } = setup;
    await startDuel(setup);
    hub.dropConnection(HOST_ID);
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('transport_lost');
    expect(guest.phase).toBe('active');
    expect(guest.isHost).toBe(true);
    expect(guest.abortReason).toBeNull();
    expect(hostRating.storage.saveCalls).toBe(1);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(hostRating.storage.snapshot()?.pendingRatedMatch?.matchId).toBe('duel-match-1');
    expect(guestRating.storage.snapshot()?.pendingRatedMatch?.matchId).toBe('duel-match-1');
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(host.matchEnd).toBeNull();
    expect(guest.matchEnd).toBeNull();
    expect(guestKernel.calls).toBe(1);

    const advance = await guest.advanceTicks(50);
    await settle(host, guest);
    expect(advance.finished).toBe(true);
    expect(guest.phase).toBe('ended');
    expect(guest.matchEnd).toMatchObject({
      reason: 'completed',
      outcome: 'draw',
      score: [0, 0],
      tick: 50,
      rating: { input: { a: A_START, b: B_START, outcome: 'draw' } },
    });
    expect(guest.ratingResult?.status).toBe('applied');
    if (guest.ratingResult?.status !== 'applied') throw new Error('expected new host rating applied');
    expect(guest.ratingResult).toMatchObject({
      perspective: 'B',
      delta: 0,
      newRating: 1000,
      matchesPlayed: 0,
      leaderboard: 'skipped',
    });
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.storage.snapshot()).toMatchObject({
      rating: 1000,
      matchesPlayed: 0,
      pendingRatedMatch: null,
      lastRatedMatchId: 'duel-match-1',
    });
    expect(guestRating.storage.saveCalls).toBe(2);
    expect(hostRating.storage.snapshot()?.pendingRatedMatch?.matchId).toBe('duel-match-1');
    expect(hostRating.storage.saveCalls).toBe(1);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(host.matchEnd).toBeNull();
  });

  it('aborts an active siege when a seated guest leaves and broadcasts match_aborted', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort(HOST_ID, 'Alpha');
    const guestPort = hub.createPort(GUEST_ID, 'Bravo');
    const host = makeSession(hostPort, {
      mode: 'siege',
      matchId: 'siege-match-1',
      script: { finishAt: 50, score: [0, 0] },
    });
    const guest = makeSession(guestPort, {
      mode: 'siege',
      matchId: 'siege-match-1',
      script: { finishAt: 50, score: [0, 0] },
    });
    await host.enter();
    await host.setReady(true);
    await settle(host);
    await guest.enter();
    await settle(host, guest);
    await guest.setReady(true);
    await settle(host, guest);
    expect(await host.hostStart()).toMatchObject({ ok: true });
    await settle(host, guest);
    expect(guest.phase).toBe('active');
    guest.leave();
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('participant_left');
    expect(host.matchEnd).toBeNull();
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('local_left');
    expect(hostPort.sent.filter((entry) => entry.type === 'match_aborted')).toEqual([
      {
        type: 'match_aborted',
        data: {
          v: 1,
          game: PLAYGAMA_GAME_ID,
          rulesetVersion: '1',
          roomId: 'ROOM0001',
          matchId: 'siege-match-1',
          mode: 'siege',
          reason: 'participant_left',
        },
        to: 'others',
      },
    ]);
    expect(hostPort.sent.filter((entry) => entry.type === 'match_end')).toHaveLength(0);
  });

  it('lets a guest become host in the lobby and restart the ready handshake', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort(HOST_ID, 'Alpha');
    const guestPort = hub.createPort(GUEST_ID, 'Bravo');
    const host = makeSession(hostPort, { mode: 'duel' });
    const guest = makeSession(guestPort, { mode: 'duel' });
    await host.enter();
    await settle(host);
    await guest.enter();
    await settle(host, guest);
    expect(guest.phase).toBe('lobby');
    host.leave();
    await settle(host, guest);
    expect(guest.phase).toBe('lobby');
    expect(guest.isHost).toBe(true);
    expect(guest.lobby?.hostId).toBe(GUEST_ID);
    expect(guest.lobby?.players).toEqual([{ playerId: GUEST_ID, name: 'Bravo', ready: false, seat: null }]);
    await guest.setReady(true);
    await settle(guest);
    expect(guest.lobby?.players[0]?.ready).toBe(true);
    expect(await guest.hostStart()).toEqual({ ok: false, reason: 'not_enough_players' });
    expect(guest.phase).toBe('lobby');
    guest.dispose();
  });

  it('ignores snapshots and match_end from non-host senders or wrong envelopes', async () => {
    const setup = await setupDuel({ script: { finishAt: 5, score: [3, 1] } });
    await startDuel(setup);
    const firstEnd = await setup.host.advanceTicks(5);
    await settle(setup.host, setup.guest);
    expect(firstEnd.end).not.toBeNull();
    expect(setup.guest.matchEnd).not.toBeNull();
    setup.host.dispose();
    setup.guest.dispose();

    const hub2 = new FakeMultiplayerHub();
    const hostPort2 = hub2.createPort(HOST_ID, 'Alpha');
    const guestPort2 = hub2.createPort(GUEST_ID, 'Bravo');
    const host2 = makeSession(hostPort2, {
      mode: 'duel',
      script: { finishAt: 20, score: [3, 1] },
    });
    const guest2 = makeSession(guestPort2, {
      mode: 'duel',
      script: { finishAt: 20, score: [3, 1] },
      rating: null,
    });
    await host2.enter();
    await host2.setReady(true);
    await settle(host2);
    await guest2.enter();
    await settle(host2, guest2);
    await guest2.setReady(true);
    await settle(host2, guest2);
    await host2.advanceTicks(12);
    await settle(host2, guest2);
    expect(guest2.latestSnapshot?.tick).toBe(12);
    const goodSnapshot = guest2.latestSnapshot;
    if (goodSnapshot === null) throw new Error('missing snapshot');
    hub2.injectRawMessage(GUEST_ID, 'stranger', 'snapshot', {
      ...goodSnapshot,
      seq: 9,
      tick: 13,
    });
    hub2.injectRawMessage(GUEST_ID, GUEST_ID, 'snapshot', { ...goodSnapshot, seq: 9, tick: 13 });
    hub2.injectRawMessage(GUEST_ID, HOST_ID, 'snapshot', {
      ...goodSnapshot,
      seq: 9,
      tick: 13,
      roomId: 'OTHERROOM',
    });
    hub2.injectRawMessage(GUEST_ID, HOST_ID, 'match_end', {
      v: 1,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: '1',
      roomId: 'OTHERROOM',
      matchId: 'duel-match-1',
      mode: 'duel',
      reason: 'completed',
      outcome: 'A',
      winnerPlayerIds: [HOST_ID],
      score: [3, 1],
      tick: 13,
      finalSnapshot: goodSnapshot.snapshot,
      rating: null,
    });
    await settle(host2, guest2);
    expect(guest2.latestSnapshot).toEqual(goodSnapshot);
    expect(guest2.phase).toBe('active');
    expect(guest2.matchEnd).toBeNull();
    host2.dispose();
    guest2.dispose();
  });

  it('cleans up timers, subscriptions and port leave exactly once on dispose/leave', async () => {
    const scheduler = new FakeScheduler();
    const setup = await setupDuel({
      script: { finishAt: 100, score: [0, 0] },
      autoTick: true,
      scheduler,
      now: () => scheduler.nowMs,
    });
    const { hostPort, guestPort, host, guest } = setup;
    await startDuel(setup);
    expect(scheduler.activeCount).toBe(1);
    expect(scheduler.intervals.values().next().value?.intervalMs).toBe(16);
    scheduler.fire(200);
    await settle(host, guest);
    expect(host.latestSnapshot?.tick).toBeGreaterThanOrEqual(12);
    expect(guest.latestSnapshot).toEqual(host.latestSnapshot);
    expect(hostKernelTicks(setup)).toBeGreaterThanOrEqual(12);
    const hostEvents: string[] = [];
    const unsubscribeChange = host.onChange(() => hostEvents.push('changed'));
    await host.advanceTicks(1);
    expect(hostEvents.length).toBeGreaterThan(0);
    unsubscribeChange();
    const before = hostEvents.length;
    await host.advanceTicks(1);
    expect(hostEvents.length).toBe(before);

    host.dispose();
    host.dispose();
    await settle(host, guest);
    expect(scheduler.activeCount).toBe(0);
    expect(hostPort.leftCalls).toBe(1);
    expect(hostPort.listenerCount).toBe(0);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('local_left');
    expect(guest.phase).toBe('active');
    expect(guest.isHost).toBe(true);
    expect(guest.abortReason).toBeNull();
    expect(guestPort.leftCalls).toBe(0);
    expect(guestPort.listenerCount).toBe(1);
    guest.dispose();
    guest.dispose();
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('local_left');
    expect(guestPort.leftCalls).toBe(1);
    expect(guestPort.listenerCount).toBe(0);
    expect(scheduler.activeCount).toBe(0);
    await expect(host.advanceTicks(1)).rejects.toBeInstanceOf(PlaygamaRoomSessionError);
    const second = makeSession(guestPort, { mode: 'duel' });
    expect(second.phase).toBe('idle');
    second.dispose();
    expect(guestPort.leftCalls).toBe(1);
  });

  it('migrates a real-kernel duel on host role transfer and settles both rating perspectives', async () => {
    const setup = await setupRealDuel({ modifiers: { seconds: 3 } });
    const { hub, hostRating, guestRating, host, guest } = setup;
    expect(host.sendInput({ move: 1, aimX: 900, aimY: 820, fire: true })).toEqual({ ok: true, seq: 1 });
    expect(guest.sendInput({ move: -1, aimX: 3200, aimY: 820, shield: true })).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    await host.advanceTicks(12);
    await settle(host, guest);
    expect(guest.latestSnapshot?.tick).toBe(12);
    expect(host.sendInput({ move: -1, jump: true, aimX: 1000, aimY: 800 })).toEqual({ ok: true, seq: 2 });
    expect(guest.sendInput({ move: 1, shield: false, aimX: 3100, aimY: 800 })).toEqual({ ok: true, seq: 2 });
    await settle(host, guest);
    await host.advanceTicks(24);
    await settle(host, guest);
    const confirmed = guest.latestSnapshot;
    if (confirmed === null) throw new Error('missing confirmed snapshot');
    expect(confirmed).toMatchObject({ tick: 36, seq: 3, matchId: 'duel-match-1', roomId: 'ROOM0001' });
    expect(host.latestSnapshot).toEqual(confirmed);
    const pendingHost = hostRating.storage.snapshot();
    const pendingGuest = guestRating.storage.snapshot();
    expect(pendingHost?.pendingRatedMatch).toMatchObject({ matchId: 'duel-match-1', perspective: 'A' });
    expect(pendingGuest?.pendingRatedMatch).toMatchObject({ matchId: 'duel-match-1', perspective: 'B' });

    expect(hub.transferHost(HOST_ID)).toBe(GUEST_ID);
    await settle(host, guest);
    expect(host.phase).toBe('active');
    expect(host.isHost).toBe(false);
    expect(host.seat).toBe(0);
    expect(host.perspective).toBe('A');
    expect(host.latestSnapshot).toEqual(confirmed);
    expect(guest.phase).toBe('active');
    expect(guest.isHost).toBe(true);
    expect(guest.seat).toBe(1);
    expect(guest.perspective).toBe('B');
    expect(guest.matchId).toBe('duel-match-1');
    expect(guest.abortReason).toBeNull();
    expect(guest.latestSnapshot).toEqual(confirmed);
    expect(hostRating.storage.snapshot()).toEqual(pendingHost);
    expect(guestRating.storage.snapshot()).toEqual(pendingGuest);
    expect(hostRating.storage.saveCalls).toBe(1);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(host.ratingResult).toBeNull();
    expect(guest.ratingResult).toBeNull();
    expect(guest.ratingStartResult?.status).toBe('started');

    // Input from the demoted old host is routed to the new host and accepted.
    expect(host.sendInput({ move: 1, fire: true, aimX: 1000, aimY: 820 })).toEqual({ ok: true, seq: 3 });
    await settle(host, guest);
    expect(guest.inputStats.acceptedInputs).toBe(1);
    // The new host's own input continues its guest seq (2 -> 3) and restores its seat state.
    expect(guest.sendInput({ move: -1, shield: true, aimX: 1050, aimY: 820 })).toEqual({ ok: true, seq: 3 });
    await settle(host, guest);
    expect(guest.inputStats.acceptedInputs).toBe(2);
    // A stale sequence from the old host is rejected by the restored host engine.
    const rejectedBefore = guest.inputStats.rejectedInputs;
    hub.injectRawMessage(GUEST_ID, HOST_ID, 'input', { seq: 2, input: { move: 0 } });
    await settle(host, guest);
    expect(guest.inputStats.rejectedInputs).toBe(rejectedBefore + 1);

    const afterMigration = await guest.advanceTicks(12);
    await settle(host, guest);
    expect(afterMigration.finished).toBe(false);
    expect(guest.latestSnapshot?.tick).toBe(48);
    expect(guest.latestSnapshot?.seq).toBe(4);
    expect(host.latestSnapshot).toEqual(guest.latestSnapshot);
    expect(guest.latestSnapshot?.snapshot.tick).toBe(48);

    await advanceUntilFinished(guest, [host, guest], 60, 15);
    expect(guest.phase).toBe('ended');
    expect(host.phase).toBe('ended');
    const end = guest.matchEnd;
    if (end === null) throw new Error('missing migrated match_end');
    expect(host.matchEnd).toEqual(end);
    expect(end).toMatchObject({
      matchId: 'duel-match-1',
      roomId: 'ROOM0001',
      mode: 'duel',
      reason: 'completed',
      score: [0, 0],
      outcome: 'draw',
    });
    expect(end.rating).not.toBeNull();
    if (end.rating === null) throw new Error('missing migrated rating proposal');
    expect(end.rating.input).toEqual({ a: A_START, b: B_START, outcome: end.outcome });
    expect(verifyRatedMatchProposal(end.rating.input, end.rating.proposal).ok).toBe(true);
    const expected = calculateRatedMatch(end.rating.input);
    expect(end.rating.proposal).toEqual({
      a: { delta: expected.a.delta, newRating: expected.a.rating },
      b: { delta: expected.b.delta, newRating: expected.b.rating },
    });
    const perspectives = [
      { session: host, perspective: 'A', side: expected.a, client: hostRating },
      { session: guest, perspective: 'B', side: expected.b, client: guestRating },
    ] as const;
    for (const entry of perspectives) {
      const result = entry.session.ratingResult;
      expect(result?.status).toBe('applied');
      if (result?.status !== 'applied') throw new Error('expected migrated rating result applied');
      expect(result.perspective).toBe(entry.perspective);
      expect(result.outcome).toBe(end.outcome);
      expect(result.delta).toBe(entry.side.delta);
      expect(result.newRating).toBe(entry.side.rating);
      expect(result.matchesPlayed).toBe(entry.side.matchesPlayed);
      expect(entry.client.storage.snapshot()).toMatchObject({
        rating: entry.side.rating,
        matchesPlayed: entry.side.matchesPlayed,
        lastRatedMatchId: 'duel-match-1',
        pendingRatedMatch: null,
      });
      expect(entry.client.storage.saveCalls).toBe(2);
      const expectedLeaderboard =
        expected.rated && entry.side.delta !== 0
          ? [{ delta: entry.side.delta, matchId: 'duel-match-1' }]
          : [];
      expect(entry.client.leaderboard.calls).toEqual(expectedLeaderboard);
    }
    host.dispose();
    guest.dispose();
  });

  it('migrates after host connection loss, keeps the absent host pending uncharged and finishes on the new host', async () => {
    const setup = await setupRealDuel({ modifiers: { seconds: 1 } });
    const { hub, hostPort, hostRating, guestRating, host, guest } = setup;
    expect(host.sendInput({ move: 1, aimX: 900, aimY: 820, fire: true })).toEqual({ ok: true, seq: 1 });
    expect(guest.sendInput({ move: -1, aimX: 3200, aimY: 820, shield: true })).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    await host.advanceTicks(12);
    await settle(host, guest);
    expect(guest.sendInput({ move: 1, aimX: 3100, aimY: 800 })).toEqual({ ok: true, seq: 2 });
    await settle(host, guest);
    await host.advanceTicks(12);
    await settle(host, guest);
    const confirmed = guest.latestSnapshot;
    if (confirmed === null) throw new Error('missing confirmed snapshot');
    expect(confirmed).toMatchObject({ tick: 24, seq: 2 });
    const pendingGuest = guestRating.storage.snapshot();
    const pendingHost = hostRating.storage.snapshot();

    hub.dropConnection(HOST_ID);
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('transport_lost');
    expect(host.matchEnd).toBeNull();
    expect(guest.phase).toBe('active');
    expect(guest.isHost).toBe(true);
    expect(guest.abortReason).toBeNull();
    expect(guest.latestSnapshot).toEqual(confirmed);
    expect(guest.matchId).toBe('duel-match-1');
    expect(guest.seat).toBe(1);
    expect(guest.perspective).toBe('B');
    expect(guestRating.storage.snapshot()).toEqual(pendingGuest);
    expect(hostRating.storage.snapshot()).toEqual(pendingHost);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(hostRating.storage.saveCalls).toBe(1);

    expect(guest.sendInput({ move: -1, jump: true, aimX: 3150, aimY: 800 })).toEqual({ ok: true, seq: 3 });
    await settle(host, guest);
    expect(guest.inputStats.acceptedInputs).toBe(1);
    await advanceUntilFinished(guest, [host, guest], 60, 10);
    expect(guest.phase).toBe('ended');
    expect(guest.latestSnapshot?.seq).toBeGreaterThan(confirmed.seq);
    expect(guest.latestSnapshot?.tick).toBeGreaterThan(confirmed.tick);
    expect(host.phase).toBe('aborted');
    expect(host.matchEnd).toBeNull();
    const end = guest.matchEnd;
    if (end === null) throw new Error('missing new-host match_end');
    expect(end).toMatchObject({
      matchId: 'duel-match-1',
      mode: 'duel',
      reason: 'completed',
      outcome: 'draw',
    });
    expect(end.rating).not.toBeNull();
    if (end.rating === null) throw new Error('missing migrated rating');
    const expected = calculateRatedMatch(end.rating.input);
    expect(guest.ratingResult?.status).toBe('applied');
    if (guest.ratingResult?.status !== 'applied') throw new Error('expected new host rating applied');
    expect(guest.ratingResult).toMatchObject({
      perspective: 'B',
      delta: expected.b.delta,
      newRating: expected.b.rating,
      matchesPlayed: expected.b.matchesPlayed,
    });
    expect(guestRating.storage.snapshot()).toMatchObject({
      rating: expected.b.rating,
      matchesPlayed: expected.b.matchesPlayed,
      pendingRatedMatch: null,
      lastRatedMatchId: 'duel-match-1',
    });
    expect(guestRating.storage.saveCalls).toBe(2);
    // The absent old host is never settled with an invented result; its pending snapshot stays untouched.
    expect(hostRating.storage.snapshot()).toEqual(pendingHost);
    expect(hostRating.storage.saveCalls).toBe(1);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(hostPort.sent.filter((entry) => entry.type === 'match_end')).toHaveLength(0);
    host.dispose();
    guest.dispose();
  });

  it('settles decisive Elo for both duel perspectives after a migrated finish', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [1, 4] } });
    const { hub, hostRating, guestRating, host, guest, hostKernel, guestKernel } = setup;
    await startDuel(setup);
    expect(host.sendInput({ move: 1, fire: true })).toEqual({ ok: true, seq: 1 });
    expect(guest.sendInput({ move: -1, shield: true })).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    await host.advanceTicks(12);
    await settle(host, guest);
    const confirmed = guest.latestSnapshot;
    if (confirmed === null) throw new Error('missing confirmed snapshot');
    expect(confirmed).toMatchObject({ tick: 12, seq: 1 });
    expect(hostKernel.steps).toHaveLength(12);

    expect(hub.transferHost(HOST_ID)).toBe(GUEST_ID);
    await settle(host, guest);
    expect(guest.isHost).toBe(true);
    expect(guest.phase).toBe('active');
    expect(guest.latestSnapshot).toEqual(confirmed);
    expect(guestKernel.calls).toBe(1);
    expect(guestKernel.steps).toHaveLength(12);
    expect(guestKernel.configs[0]).toMatchObject({
      seed: 0x51a7,
      mode: 'duel',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
    });
    expect(host.isHost).toBe(false);
    expect(host.phase).toBe('active');
    expect(host.latestSnapshot).toEqual(confirmed);
    const pendingHost = hostRating.storage.snapshot();
    const pendingGuest = guestRating.storage.snapshot();
    expect(pendingHost?.pendingRatedMatch).toEqual({
      matchId: 'duel-match-1',
      perspective: 'A',
      a: A_START,
      b: B_START,
    });
    expect(pendingGuest?.pendingRatedMatch).toEqual({
      matchId: 'duel-match-1',
      perspective: 'B',
      a: A_START,
      b: B_START,
    });

    // Both the demoted guest and the new host can still submit input after migration.
    expect(host.sendInput({ move: -1 })).toEqual({ ok: true, seq: 2 });
    expect(guest.sendInput({ move: 1 })).toEqual({ ok: true, seq: 2 });
    await settle(host, guest);
    expect(guest.inputStats.acceptedInputs).toBe(2);

    const advance = await guest.advanceTicks(38);
    await settle(host, guest);
    expect(advance.finished).toBe(true);
    expect(advance.end?.tick).toBe(50);
    expect(guestKernel.steps[12]).toEqual({ 0: { move: -1 }, 1: { move: 1 } });
    expect(guest.phase).toBe('ended');
    expect(host.phase).toBe('ended');
    const end = guest.matchEnd;
    if (end === null) throw new Error('missing decisive migrated match_end');
    expect(host.matchEnd).toEqual(end);
    expect(end).toMatchObject({
      matchId: 'duel-match-1',
      mode: 'duel',
      reason: 'completed',
      outcome: 'B',
      winnerPlayerIds: [GUEST_ID],
      score: [1, 4],
      tick: 50,
      rating: { input: { a: A_START, b: B_START, outcome: 'B' } },
    });
    const guestResult = guest.ratingResult;
    const hostResult = host.ratingResult;
    expect(guestResult?.status).toBe('applied');
    if (guestResult?.status !== 'applied') throw new Error('expected guest/new-host rating applied');
    expect(guestResult).toMatchObject({
      perspective: 'B',
      outcome: 'B',
      delta: 16,
      newRating: 1016,
      matchesPlayed: 1,
      leaderboard: 'submitted',
    });
    expect(hostResult?.status).toBe('applied');
    if (hostResult?.status !== 'applied') throw new Error('expected demoted host rating applied');
    expect(hostResult).toMatchObject({
      perspective: 'A',
      outcome: 'B',
      delta: -16,
      newRating: 984,
      matchesPlayed: 1,
      leaderboard: 'submitted',
    });
    expect(guestRating.leaderboard.calls).toEqual([{ delta: 16, matchId: 'duel-match-1' }]);
    expect(hostRating.leaderboard.calls).toEqual([{ delta: -16, matchId: 'duel-match-1' }]);
    expect(guestRating.storage.snapshot()).toMatchObject({
      rating: 1016,
      matchesPlayed: 1,
      lastRatedMatchId: 'duel-match-1',
      pendingRatedMatch: null,
    });
    expect(hostRating.storage.snapshot()).toMatchObject({
      rating: 984,
      matchesPlayed: 1,
      lastRatedMatchId: 'duel-match-1',
      pendingRatedMatch: null,
    });
    expect(guestRating.storage.saveCalls).toBe(2);
    expect(hostRating.storage.saveCalls).toBe(2);
    host.dispose();
    guest.dispose();
  });

  it('lets the migrated host forfeit with its own perspective while the old host wins through match_end', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [0, 0] } });
    const { hub, hostRating, guestRating, host, guest } = setup;
    await startDuel(setup);
    await host.advanceTicks(12);
    await settle(host, guest);
    expect(hub.transferHost(HOST_ID)).toBe(GUEST_ID);
    await settle(host, guest);
    expect(guest.isHost).toBe(true);
    const outcome = await guest.forfeit();
    await settle(host, guest);
    expect(outcome.status).toBe('forfeited');
    if (outcome.status !== 'forfeited') throw new Error('expected new host forfeit');
    expect(outcome.rating?.status).toBe('applied');
    if (outcome.rating?.status !== 'applied') throw new Error('expected migrated host forfeit applied');
    expect(outcome.rating).toMatchObject({ perspective: 'B', delta: -16, newRating: 984, matchesPlayed: 1 });
    expect(guest.phase).toBe('ended');
    expect(guest.abortReason).toBeNull();
    expect(guest.matchEnd).toEqual(outcome.matchEnd);
    expect(outcome.matchEnd).toMatchObject({
      reason: 'forfeit',
      outcome: 'A',
      winnerPlayerIds: [HOST_ID],
      rating: { input: { a: A_START, b: B_START, outcome: 'A' } },
    });
    expect(host.phase).toBe('ended');
    expect(host.matchEnd).toEqual(outcome.matchEnd);
    expect(host.ratingResult?.status).toBe('applied');
    if (host.ratingResult?.status !== 'applied') throw new Error('expected old host win applied');
    expect(host.ratingResult).toMatchObject({
      perspective: 'A',
      delta: 16,
      newRating: 1016,
      matchesPlayed: 1,
    });
    expect(guestRating.leaderboard.calls).toEqual([{ delta: -16, matchId: 'duel-match-1' }]);
    expect(hostRating.leaderboard.calls).toEqual([{ delta: 16, matchId: 'duel-match-1' }]);
    host.dispose();
    guest.dispose();
  });

  it('migrates a three-human siege to the next host, accepts remaining guest input and never touches rating', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort(HOST_ID, 'Zulu');
    const firstPort = hub.createPort('p-a', 'Alpha');
    const secondPort = hub.createPort('p-b', 'Bravo');
    const hostRating = await createRatingClient();
    const firstRating = await createRatingClient();
    const secondRating = await createRatingClient();
    const modifiers = { seconds: 1 } as const;
    const host = makeSession(hostPort, {
      mode: 'siege',
      playerName: 'Zulu',
      rating: hostRating.session,
      matchId: 'siege-migrated',
      modifiers,
    });
    const first = makeSession(firstPort, {
      mode: 'siege',
      playerName: 'Alpha',
      rating: firstRating.session,
      matchId: 'siege-migrated',
      modifiers,
    });
    const second = makeSession(secondPort, {
      mode: 'siege',
      playerName: 'Bravo',
      rating: secondRating.session,
      matchId: 'siege-migrated',
      modifiers,
    });
    await host.createRoom();
    await host.setReady(true);
    await settle(host);
    await first.enter();
    await settle(host, first);
    await second.enter();
    await settle(host, first, second);
    await first.setReady(true);
    await second.setReady(true);
    await settle(host, first, second);
    expect(await host.hostStart()).toMatchObject({ ok: true, matchId: 'siege-migrated' });
    await settle(host, first, second);
    expect(host.matchStart?.seats.map((seat) => seat.playerId)).toEqual([HOST_ID, 'p-a', 'p-b']);
    expect(host.matchStart?.botSeats).toEqual([3]);
    expect(host.matchStart?.rating).toBeNull();
    for (const session of [host, first, second]) expect(session.phase).toBe('active');

    expect(host.sendInput({ move: 0, fire: true, aimX: 900, aimY: 820 })).toEqual({ ok: true, seq: 1 });
    expect(first.sendInput({ move: 1, aimX: 1500, aimY: 820 })).toEqual({ ok: true, seq: 1 });
    expect(second.sendInput({ move: -1, aimX: 1700, aimY: 820 })).toEqual({ ok: true, seq: 1 });
    await settle(host, first, second);
    await host.advanceTicks(12);
    await settle(host, first, second);
    const confirmed = first.latestSnapshot;
    if (confirmed === null) throw new Error('missing siege confirmed snapshot');
    expect(confirmed).toMatchObject({ tick: 12, seq: 1 });
    expect(second.latestSnapshot).toEqual(confirmed);
    expect(first.latestSnapshot).toEqual(confirmed);

    hub.dropConnection(HOST_ID);
    await settle(host, first, second);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('transport_lost');
    expect(first.phase).toBe('active');
    expect(first.isHost).toBe(true);
    expect(first.seat).toBe(1);
    expect(first.perspective).toBeNull();
    expect(first.matchId).toBe('siege-migrated');
    expect(first.latestSnapshot).toEqual(confirmed);
    expect(second.phase).toBe('active');
    expect(second.isHost).toBe(false);
    expect(second.seat).toBe(2);
    expect(second.latestSnapshot).toEqual(confirmed);

    const acceptedBefore = first.inputStats.acceptedInputs;
    expect(second.sendInput({ move: 1, fire: true, aimX: 1600, aimY: 820 })).toEqual({ ok: true, seq: 2 });
    await settle(host, first, second);
    expect(first.inputStats.acceptedInputs).toBe(acceptedBefore + 1);
    expect(first.sendInput({ move: -1, shield: true })).toEqual({ ok: true, seq: 2 });
    await settle(host, first, second);
    const migrated = await first.advanceTicks(12);
    await settle(host, first, second);
    expect(migrated.snapshotsSent).toBe(1);
    expect(first.latestSnapshot?.tick).toBe(24);
    expect(first.latestSnapshot?.seq).toBe(2);
    expect(second.latestSnapshot).toEqual(first.latestSnapshot);

    await advanceUntilFinished(first, [host, first, second], 60, 10);
    expect(first.phase).toBe('ended');
    expect(second.phase).toBe('ended');
    expect(host.phase).toBe('aborted');
    const end = first.matchEnd;
    if (end === null) throw new Error('missing migrated siege match_end');
    expect(second.matchEnd).toEqual(end);
    expect(host.matchEnd).toBeNull();
    expect(end).toMatchObject({
      matchId: 'siege-migrated',
      mode: 'siege',
      reason: 'completed',
      rating: null,
    });
    expect(end.tick).toBeGreaterThan(24);
    expect(first.ratingResult).toBeNull();
    expect(second.ratingResult).toBeNull();
    for (const client of [hostRating, firstRating, secondRating]) {
      expect(client.storage.saveCalls).toBe(0);
      expect(client.leaderboard.calls).toHaveLength(0);
      expect(client.session.snapshot().rating).toBe(1000);
      expect(client.session.snapshot().matchesPlayed).toBe(0);
      expect(client.session.snapshot().pendingRatedMatch).toBeNull();
    }
    host.dispose();
    first.dispose();
    second.dispose();
  });

  it('aborts with host_migration_unsupported without rating when the custom kernel has no replay restore hook', async () => {
    const setup = await setupDuel({
      script: { finishAt: 50, score: [3, 1] },
      restore: false,
    });
    const { guestPort, hostRating, guestRating, host, guest, guestKernel } = setup;
    await startDuel(setup);
    await host.advanceTicks(12);
    await settle(host, guest);
    expect(guest.latestSnapshot?.tick).toBe(12);
    const pendingGuest = guestRating.storage.snapshot();
    host.leave();
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('local_left');
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('host_migration_unsupported');
    expect(guest.matchEnd).toBeNull();
    expect(guest.ratingResult).toBeNull();
    expect(guestKernel.calls).toBe(0);
    expect(guestKernel.steps).toHaveLength(0);
    expect(guestRating.storage.snapshot()).toEqual(pendingGuest);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestPort.listenerCount).toBe(0);
    expect(guestPort.sent.filter((entry) => entry.type === 'match_end')).toHaveLength(0);
    host.dispose();
    guest.dispose();
  });

  it('aborts with replay_incomplete when replay chunks were missing, without a fake end or rating', async () => {
    const setup = await setupRealDuel({ modifiers: { seconds: 3 } });
    const { hub, hostPort, guestPort, hostRating, guestRating, host, guest } = setup;
    hub.interceptRoute = (toId, _fromId, type, data) =>
      toId === GUEST_ID && type === 'replay_chunk' ? DROP_ROUTED_MESSAGE : data;
    expect(host.sendInput({ move: 1, aimX: 900, aimY: 820, fire: true })).toEqual({ ok: true, seq: 1 });
    expect(guest.sendInput({ move: -1, aimX: 3200, aimY: 820 })).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    await host.advanceTicks(12);
    await settle(host, guest);
    expect(guest.latestSnapshot?.tick).toBe(12);
    const pendingGuest = guestRating.storage.snapshot();
    const pendingHost = hostRating.storage.snapshot();
    expect(pendingGuest?.pendingRatedMatch?.matchId).toBe('duel-match-1');

    hub.interceptRoute = null;
    hub.dropConnection(HOST_ID);
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('transport_lost');
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('replay_incomplete');
    expect(guest.matchEnd).toBeNull();
    expect(guest.ratingResult).toBeNull();
    expect(guestRating.storage.snapshot()).toEqual(pendingGuest);
    expect(hostRating.storage.snapshot()).toEqual(pendingHost);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(hostRating.storage.saveCalls).toBe(1);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestPort.listenerCount).toBe(0);
    expect([...hostPort.sent, ...guestPort.sent].filter((entry) => entry.type === 'match_end')).toHaveLength(
      0,
    );
    host.dispose();
    guest.dispose();
  });

  it('aborts with replay_incomplete when the restored state diverges from the confirmed snapshot', async () => {
    const setup = await setupRealDuel({ modifiers: { seconds: 3 } });
    const { hub, hostPort, guestPort, guestRating, hostRating, host, guest } = setup;
    hub.interceptRoute = (toId, _fromId, type, data) => {
      if (toId !== GUEST_ID || type !== 'replay_chunk') return data;
      const copy = JSON.parse(JSON.stringify(data)) as {
        changes: { tick: number; seat: number; input: { move?: number } }[];
      };
      for (const change of copy.changes) {
        if (change.seat === 1) change.input.move = 1;
      }
      return copy;
    };
    expect(host.sendInput({ move: 1, aimX: 900, aimY: 820, fire: true })).toEqual({ ok: true, seq: 1 });
    expect(guest.sendInput({ move: -1, aimX: 3200, aimY: 820, shield: true })).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    await host.advanceTicks(12);
    await settle(host, guest);
    expect(guest.latestSnapshot?.tick).toBe(12);
    const pendingGuest = guestRating.storage.snapshot();
    expect(pendingGuest?.pendingRatedMatch?.matchId).toBe('duel-match-1');

    hub.interceptRoute = null;
    hub.dropConnection(HOST_ID);
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('transport_lost');
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('replay_incomplete');
    expect(guest.matchEnd).toBeNull();
    expect(guest.ratingResult).toBeNull();
    expect(guestRating.storage.snapshot()).toEqual(pendingGuest);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect([...hostPort.sent, ...guestPort.sent].filter((entry) => entry.type === 'match_end')).toHaveLength(
      0,
    );
    host.dispose();
    guest.dispose();
  });

  it('ignores forged, out-of-order and foreign-room replay chunks while keeping the real log migratable', async () => {
    const setup = await setupRealDuel({ modifiers: { seconds: 3 } });
    const { hub, hostPort, guestPort, host, guest } = setup;
    expect(host.sendInput({ move: 1, aimX: 900, aimY: 820, fire: true })).toEqual({ ok: true, seq: 1 });
    expect(guest.sendInput({ move: -1, aimX: 3200, aimY: 820, shield: true })).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    await host.advanceTicks(12);
    await settle(host, guest);
    expect(guest.latestSnapshot).toMatchObject({ tick: 12, seq: 1 });
    const sentChunk = hostPort.sent.filter((entry) => entry.type === 'replay_chunk').at(-1)?.data;
    if (sentChunk === undefined) throw new Error('host did not broadcast a replay chunk');
    const valid = JSON.parse(JSON.stringify(sentChunk)) as PlaygamaReplayChunk;
    expect(valid).toMatchObject({ fromTick: 0, toTick: 12 });
    const nextChunk = {
      ...valid,
      fromTick: 12,
      toTick: 13,
      changes: [{ tick: 12, seat: 1, input: { move: 1 } }],
    };
    const inject = (raw: unknown, from = HOST_ID) =>
      hub.injectRawMessage(GUEST_ID, from, 'replay_chunk', raw);
    // Out-of-order and duplicate chunks from the actual host.
    inject({ ...valid, fromTick: 24, toTick: 25, changes: [], lastSeq: valid.lastSeq });
    inject(valid);
    // Wrong room, match, envelope or change/ack shape.
    inject({ ...nextChunk, roomId: 'OTHERROOM' });
    inject({ ...nextChunk, matchId: 'other-match' });
    inject({ ...nextChunk, v: 2 });
    inject({ ...nextChunk, game: 'other-game' });
    inject({ ...nextChunk, rulesetVersion: '2' });
    inject({ ...nextChunk, changes: [{ tick: 12, seat: 1, input: { bad: true } }] });
    inject({ ...nextChunk, changes: [{ tick: 13, seat: 1, input: { move: 1 } }] });
    inject({ ...nextChunk, changes: [{ tick: 12, seat: 4, input: { move: 1 } }] });
    inject({
      ...nextChunk,
      lastSeq: [
        { seat: 0, seq: 0 },
        { seat: 1, seq: 1 },
      ],
    });
    inject({ ...nextChunk, lastSeq: [{ seat: 0, seq: 1 }] });
    // Forged senders that are not the current host.
    inject(nextChunk, 'stranger');
    inject(nextChunk, GUEST_ID);
    await settle(host, guest);
    expect(guest.latestSnapshot).toMatchObject({ tick: 12, seq: 1 });
    expect(guest.phase).toBe('active');

    // The host's real next chunk is still accepted; forged data neither advanced nor poisoned the log.
    expect(host.sendInput({ move: -1, jump: true })).toEqual({ ok: true, seq: 2 });
    await settle(host, guest);
    await host.advanceTicks(12);
    await settle(host, guest);
    expect(guest.latestSnapshot).toMatchObject({ tick: 24, seq: 2 });
    expect(hub.transferHost(HOST_ID)).toBe(GUEST_ID);
    await settle(host, guest);
    expect(guest.phase).toBe('active');
    expect(guest.isHost).toBe(true);
    expect(guest.latestSnapshot?.tick).toBe(24);
    expect(guest.latestSnapshot?.seq).toBe(2);
    expect(host.phase).toBe('active');
    expect(host.isHost).toBe(false);
    expect(guestPort.sent.some((entry) => entry.type === 'replay_chunk')).toBe(false);
    host.dispose();
    guest.dispose();
  });

  it('stops the old host timer, starts the new host timer and cleans both up on dispose', async () => {
    const scheduler = new FakeScheduler();
    const setup = await setupRealDuel({ modifiers: { seconds: 3 }, autoTick: true, scheduler });
    const { hub, hostPort, guestPort, host, guest } = setup;
    expect(scheduler.activeCount).toBe(1);
    expect(scheduler.intervals.values().next().value?.intervalMs).toBe(16);
    scheduler.fire(200);
    await settle(host, guest);
    const beforeTransfer = host.latestSnapshot;
    if (beforeTransfer === null) throw new Error('missing timer-driven snapshot');
    expect(beforeTransfer.tick).toBeGreaterThanOrEqual(12);
    expect(guest.latestSnapshot).toEqual(beforeTransfer);

    expect(hub.transferHost(HOST_ID)).toBe(GUEST_ID);
    await settle(host, guest);
    expect(guest.isHost).toBe(true);
    expect(host.isHost).toBe(false);
    expect(guest.phase).toBe('active');
    expect(host.phase).toBe('active');
    expect(scheduler.activeCount).toBe(1);
    const afterTransfer = guest.latestSnapshot;
    scheduler.fire(200);
    await settle(host, guest);
    expect(guest.latestSnapshot?.tick).toBeGreaterThan(afterTransfer?.tick ?? 0);
    expect(guest.latestSnapshot?.seq).toBeGreaterThan(afterTransfer?.seq ?? 0);
    expect(host.latestSnapshot).toEqual(guest.latestSnapshot);

    guest.dispose();
    expect(guestPort.listenerCount).toBe(0);
    expect(guestPort.leftCalls).toBe(1);
    expect(scheduler.activeCount).toBe(0);
    // The demoted old host never stored replay chunks as a guest and cannot become host again.
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('replay_incomplete');
    host.dispose();
    expect(hostPort.listenerCount).toBe(0);
    expect(scheduler.activeCount).toBe(0);
  });

  it('recovers a lost match_end from the finished confirmed snapshot after promotion', async () => {
    const setup = await setupRealDuel({ modifiers: { seconds: 1 } });
    const { hub, guestPort, hostRating, guestRating, host, guest } = setup;
    expect(host.sendInput({ move: 1, fire: true, aimX: 900, aimY: 820 })).toEqual({ ok: true, seq: 1 });
    expect(guest.sendInput({ move: -1, shield: true, aimX: 3200, aimY: 820 })).toEqual({ ok: true, seq: 1 });
    await settle(host, guest);
    hub.interceptRoute = (toId, _fromId, type, data) =>
      toId === GUEST_ID && type === 'match_end' ? DROP_ROUTED_MESSAGE : data;
    await advanceUntilFinished(host, [host, guest], 60, 10);
    expect(host.phase).toBe('ended');
    expect(host.matchEnd).not.toBeNull();
    expect(guest.phase).toBe('active');
    expect(guest.matchEnd).toBeNull();
    const confirmed = guest.latestSnapshot;
    if (confirmed === null) throw new Error('missing final confirmed snapshot');
    expect(confirmed.snapshot.finished).toBe(true);
    expect(confirmed.tick).toBe(host.matchEnd?.tick);
    expect(guestRating.leaderboard.calls).toHaveLength(0);

    hub.interceptRoute = null;
    hub.dropConnection(HOST_ID);
    await settle(host, guest);
    expect(guest.phase).toBe('ended');
    expect(guest.isHost).toBe(true);
    const end = guest.matchEnd;
    if (end === null) throw new Error('missing recovered match_end');
    expect(end).toEqual(host.matchEnd);
    expect(end.tick).toBe(confirmed.tick);
    expect(end.rating).not.toBeNull();
    if (end.rating === null) throw new Error('missing recovered rating');
    const expected = calculateRatedMatch(end.rating.input);
    expect(guest.ratingResult?.status).toBe('applied');
    if (guest.ratingResult?.status !== 'applied') throw new Error('expected recovered rating applied');
    expect(guest.ratingResult).toMatchObject({
      perspective: 'B',
      delta: expected.b.delta,
      newRating: expected.b.rating,
      matchesPlayed: expected.b.matchesPlayed,
    });
    expect(guestRating.storage.snapshot()).toMatchObject({
      rating: expected.b.rating,
      pendingRatedMatch: null,
      lastRatedMatchId: 'duel-match-1',
    });
    expect(hostRating.leaderboard.calls).toHaveLength(expected.a.delta === 0 ? 0 : 1);
    expect(guestRating.leaderboard.calls).toHaveLength(expected.b.delta === 0 ? 0 : 1);
    expect(guestPort.sent.filter((entry) => entry.type === 'match_end')).toEqual([
      { type: 'match_end', data: end, to: 'others' },
    ]);
    host.dispose();
    guest.dispose();
  });

  it('aborts with replay_incomplete after the replay log overflows the tick budget', async () => {
    const setup = await setupDuel({
      script: { finishAt: 50_000, score: [0, 0] },
      snapshotEveryTicks: 18,
    });
    const { hostRating, guestRating, host, guest } = setup;
    await startDuel(setup);
    await host.advanceTicks(PLAYGAMA_MAX_REPLAY_TICKS + 18);
    await settle(host, guest);
    expect(guest.latestSnapshot?.tick).toBe(PLAYGAMA_MAX_REPLAY_TICKS + 18);
    const pendingGuest = guestRating.storage.snapshot();
    host.leave();
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('local_left');
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('replay_incomplete');
    expect(guest.matchEnd).toBeNull();
    expect(guest.ratingResult).toBeNull();
    expect(guestRating.storage.snapshot()).toEqual(pendingGuest);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    host.dispose();
    guest.dispose();
  });

  it('delivers snapshots to unseated extra room members without letting them simulate or apply state', async () => {
    const hub = new FakeMultiplayerHub();
    const hostPort = hub.createPort(HOST_ID, 'Alpha');
    const guestPort = hub.createPort(GUEST_ID, 'Bravo');
    const spectatorPort = hub.createPort('p-spectator', 'Spectator');
    const host = makeSession(hostPort, {
      mode: 'siege',
      script: { finishAt: 50, score: [0, 0] },
    });
    const guest = makeSession(guestPort, {
      mode: 'siege',
      script: { finishAt: 50, score: [0, 0] },
    });
    const spectator = makeSession(spectatorPort, {
      mode: 'siege',
      script: { finishAt: 50, score: [0, 0] },
    });
    await host.createRoom();
    await host.setReady(true);
    await settle(host);
    await guest.enter();
    await settle(host, guest);
    await guest.setReady(true);
    await settle(host, guest);
    await spectator.enter();
    await settle(host, guest, spectator);
    expect(spectator.phase).toBe('lobby');
    expect(await host.hostStart()).toMatchObject({ ok: true });
    await settle(host, guest, spectator);
    expect(host.matchStart?.seats.map((seat) => seat.playerId)).toEqual([HOST_ID, GUEST_ID]);
    expect(seatNumbers(host.matchStart)).toEqual([0, 1]);
    expect(spectator.phase).toBe('lobby');
    expect(spectator.matchStart).toBeNull();
    expect(spectator.seat).toBeNull();
    await host.advanceTicks(12);
    await settle(host, guest, spectator);
    expect(guest.latestSnapshot?.tick).toBe(12);
    expect(spectatorPort.listenerCount).toBe(1);
    expect(spectator.latestSnapshot).toBeNull();
    expect(spectator.phase).toBe('lobby');
    host.dispose();
    guest.dispose();
    spectator.dispose();
  });
});

function seatNumbers(start: PlaygamaMatchStart | null): number[] {
  return start?.seats.map((seat: PlaygamaSeatAssignment) => seat.seat) ?? [];
}

function hostKernelTicks(setup: DuelSetup): number {
  return setup.hostKernel.steps.length;
}
