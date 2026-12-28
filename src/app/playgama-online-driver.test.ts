import { describe, expect, it } from 'vitest';
import type {
  KernelSnapshot,
  MatchKernel,
  MatchKernelConfig,
  MatchReplay,
  SeatInput,
  SeatInputs,
} from '../features/battle/kernel/match-kernel';
import { PLAYGAMA_GAME_ID, PlaygamaMultiplayerError } from '../features/online/playgama-multiplayer-port';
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
} from '../features/online/playgama-multiplayer-port';
import type { PlaygamaMatchEnd } from '../features/online/playgama-room-protocol';
import { PlaygamaRoomSession } from '../features/online/playgama-room-session';
import type { PlaygamaRoomSessionOptions } from '../features/online/playgama-room-session';
import { openPlaygamaRatingSession } from '../features/rating/playgama-rating-session';
import type {
  PlaygamaLeaderboard,
  PlaygamaOpenSessionResult,
  PlaygamaRatingSession,
  PlaygamaRatingSnapshot,
  PlaygamaRatingStorage,
} from '../features/rating/playgama-rating-session';
import type {
  PlaygamaSdkEventNames,
  PlaygamaSdkMultiplayer,
  PlaygamaSdkMultiplayerPlayer,
} from '../platform/playgama/multiplayer-adapter';
import type {
  PlaygamaLeaderboardSourceEntry,
  PlaygamaRatingLeaderboardReadResult,
} from '../platform/playgama/playgama-bridge-rating-adapter';
import type { OnlineControllerHost, OnlineMatchSession, OnlineMatchTerminal } from './online-types';
import type { OnlineSnapshotWaitResult } from './online-types';
import type { OnlinePanelView } from '../ui/components/ui.types';
import { createPlaygamaOnline, type PlaygamaRuntimeBridge } from './online-playgama';
import {
  buildPlaygamaResultView,
  PLAYGAMA_RATING_UNAVAILABLE_MESSAGE,
  PlaygamaOnlineDriver,
  type PlaygamaOnlineTimers,
  type PlaygamaSessionOverrides,
} from './playgama-online-driver';

const HOST_ID = 'p-host';
const GUEST_ID = 'p-guest';

interface SentRecord {
  readonly type: string;
  readonly data: unknown;
  readonly to: PlaygamaMessageTarget | undefined;
}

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

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class FakeMultiplayerHub {
  private roomId: string | null = null;
  private maxPlayers = 0;
  private filter: string | null = null;
  private roomProperties: PlaygamaJsonObject = {};
  private readonly room = new Map<string, { port: FakePort; properties: PlaygamaJsonObject }>();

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
      this.roomId = 'ROOM0001';
      this.maxPlayers = options.maxPlayers;
      this.filter = JSON.stringify(options.filter);
      this.roomProperties = cloneJson(options.properties);
    } else if (this.filter !== JSON.stringify(options.filter) || this.maxPlayers !== options.maxPlayers) {
      return Promise.reject(new PlaygamaMultiplayerError('invalid_request', 'joinOrCreateRoom'));
    } else if (this.room.size >= this.maxPlayers) {
      return Promise.reject(new PlaygamaMultiplayerError('room_full', 'joinOrCreateRoom'));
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
      target.port.emit({
        type: 'message',
        message: { type, data: wireData, from: fromId },
      });
    }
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
  readonly propertyUpdates: PlaygamaJsonObject[] = [];
  leftCalls = 0;
  private readonly listeners = new Set<PlaygamaMultiplayerEventListener>();

  constructor(hub: FakeMultiplayerHub, id: string, name: string) {
    this.hub = hub;
    this.playerId = id;
    this.name = name;
  }

  get listenerCount(): number {
    return this.listeners.size;
  }

  createRoom(options: PlaygamaRoomEntryOptions): Promise<string> {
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
  }
}

// ---------------------------------------------------------------------------
// Scripted kernel (same shape as the core room-session tests; host-only).
// ---------------------------------------------------------------------------

interface KernelScript {
  readonly finishAt: number;
  readonly score: readonly [number, number];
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

function scriptedFactory(script: KernelScript) {
  return (config: MatchKernelConfig): MatchKernel => {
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

async function flush(rounds = 40): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

interface TestClient {
  readonly port: FakePort;
  readonly driver: PlaygamaOnlineDriver;
  readonly started: OnlineMatchSession[];
  readonly terminals: Array<{ readonly session: OnlineMatchSession; readonly terminal: OnlineMatchTerminal }>;
  readonly sessions: PlaygamaRoomSession[];
  readonly sessionOptions: PlaygamaRoomSessionOptions[];
  readonly rating: RatingClient | null;
  readonly leaderboardReads: number;
  readonly kernelCalls: number;
}

interface MakeClientOptions {
  readonly rating?: RatingClient | null;
  readonly openRating?: () => Promise<PlaygamaOpenSessionResult>;
  readonly readLeaderboard?: () => Promise<PlaygamaRatingLeaderboardReadResult>;
  readonly script?: KernelScript;
  readonly sessionOverrides?: PlaygamaSessionOverrides;
  readonly inputIntervalMs?: number;
  readonly timers?: PlaygamaOnlineTimers;
  readonly now?: () => number;
  readonly snapshotTimeoutMs?: number;
}

function makeClient(
  hub: FakeMultiplayerHub,
  id: string,
  name: string,
  options: MakeClientOptions = {},
): TestClient {
  const port = hub.createPort(id, name);
  const started: OnlineMatchSession[] = [];
  const terminals: Array<{ readonly session: OnlineMatchSession; readonly terminal: OnlineMatchTerminal }> =
    [];
  const sessions: PlaygamaRoomSession[] = [];
  const sessionOptions: PlaygamaRoomSessionOptions[] = [];
  let kernelCalls = 0;
  let leaderboardReads = 0;
  let sessionOverrides: PlaygamaSessionOverrides = { autoTick: false, ...options.sessionOverrides };
  if (options.script !== undefined) {
    const factory = scriptedFactory(options.script);
    const prior = options.sessionOverrides?.createKernel;
    sessionOverrides = {
      ...sessionOverrides,
      createKernel: (config: MatchKernelConfig): MatchKernel => {
        kernelCalls += 1;
        return (prior ?? factory)(config);
      },
    };
  }
  const rating = options.rating ?? null;
  const openRating =
    options.openRating ??
    ((): Promise<PlaygamaOpenSessionResult> => {
      if (rating === null) {
        return Promise.resolve({
          ok: false,
          error: { code: 'storage-load-failed', message: 'no rating client' },
        });
      }
      return Promise.resolve({ ok: true, session: rating.session });
    });
  const host: OnlineControllerHost = {
    onMatchStart: (session) => {
      started.push(session);
    },
    onMatchTerminal: (session, terminal) => {
      terminals.push({ session, terminal });
    },
  };
  const driver = new PlaygamaOnlineDriver({
    host,
    createPort: () => port,
    openRating,
    readLeaderboard: () => {
      leaderboardReads += 1;
      return options.readLeaderboard !== undefined
        ? options.readLeaderboard()
        : Promise.resolve<PlaygamaRatingLeaderboardReadResult>({
            visible: false,
            reason: 'not_available',
          });
    },
    createSession: (options_) => {
      sessionOptions.push(options_);
      const session = new PlaygamaRoomSession(options_);
      sessions.push(session);
      return session;
    },
    sessionOverrides,
    inputIntervalMs: options.inputIntervalMs ?? 0,
    ...(options.timers !== undefined ? { timers: options.timers } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    ...(options.snapshotTimeoutMs !== undefined ? { snapshotTimeoutMs: options.snapshotTimeoutMs } : {}),
  });
  return {
    port,
    driver,
    started,
    terminals,
    sessions,
    sessionOptions,
    rating,
    get leaderboardReads() {
      return leaderboardReads;
    },
    get kernelCalls() {
      return kernelCalls;
    },
  };
}

async function settleDrivers(...clients: TestClient[]): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    for (const client of clients) {
      for (const session of client.sessions) await session.whenIdle();
    }
    await flush(12);
  }
}

async function openReady(client: TestClient): Promise<void> {
  client.driver.open();
  await settleDrivers(client);
  expect(client.driver.view().phase).toBe('ready');
}

async function findBoth(host: TestClient, guest: TestClient): Promise<void> {
  host.driver.find();
  await settleDrivers(host);
  expect(host.driver.view().phase).toBe('waiting');
  guest.driver.find();
  await settleDrivers(host, guest);
  expect(guest.driver.view().phase).toBe('waiting');
}

async function readyBoth(host: TestClient, guest: TestClient): Promise<void> {
  host.driver.setReady(true);
  await settleDrivers(host, guest);
  guest.driver.setReady(true);
  await settleDrivers(host, guest);
}

interface TestDuelRig {
  readonly hub: FakeMultiplayerHub;
  readonly host: TestClient;
  readonly guest: TestClient;
  readonly hostSession: PlaygamaRoomSession;
  readonly guestSession: PlaygamaRoomSession;
}

type ClientOverrides = Omit<MakeClientOptions, 'rating' | 'script'>;

async function setupDuel(
  options: {
    readonly script?: KernelScript;
    readonly host?: ClientOverrides;
    readonly guest?: ClientOverrides;
  } = {},
): Promise<TestDuelRig> {
  const hub = new FakeMultiplayerHub();
  const hostRating = await createRatingClient();
  const guestRating = await createRatingClient();
  const script = options.script ?? { finishAt: 50, score: [3, 1] as const };
  const host = makeClient(hub, HOST_ID, 'Alpha', {
    rating: hostRating,
    script,
    ...(options.host ?? {}),
  });
  const guest = makeClient(hub, GUEST_ID, 'Bravo', {
    rating: guestRating,
    script,
    ...(options.guest ?? {}),
  });
  await openReady(host);
  await openReady(guest);
  host.driver.selectMode('duel');
  guest.driver.selectMode('duel');
  await findBoth(host, guest);
  await readyBoth(host, guest);
  expect(host.started).toHaveLength(1);
  expect(guest.started).toHaveLength(1);
  const hostSession = host.sessions[0];
  const guestSession = guest.sessions[0];
  if (hostSession === undefined || guestSession === undefined) throw new Error('duel sessions missing');
  return { hub, host, guest, hostSession, guestSession };
}

// ---------------------------------------------------------------------------
// Fake Bridge for the composition factory tests.
// ---------------------------------------------------------------------------

class FakeSdkBridge {
  mpSupported = true;
  mpState = 'disconnected';
  playerId = 'p-tester';
  hostId: string | null = null;
  roomId: string | null = null;
  isHost = false;
  properties: Record<string, unknown> = {};
  players: readonly PlaygamaSdkMultiplayerPlayer[] = [];
  joinCalls = 0;
  leaveCalls = 0;
  sent: Array<{ readonly type: string; readonly data: unknown }> = [];
  storageLoads = 0;
  storageFail = false;
  leaderboardReads = 0;
  entries: readonly PlaygamaLeaderboardSourceEntry[] = [
    { id: 'p-ace', name: 'Ace', score: 84, rank: 1 },
    { id: 'p-other', name: 'Other', score: -10, rank: 2 },
  ];
  scoreSubmissions: Array<{ readonly id: string; readonly score: number }> = [];
  readonly listeners = new Map<string, Set<(payload: unknown) => void>>();
  private sdkCache: PlaygamaSdkMultiplayer | null = null;

  readonly EVENT_NAME: PlaygamaSdkEventNames = {
    MULTIPLAYER_STATE_CHANGED: 'mp.state',
    MULTIPLAYER_ROOM_LEFT: 'mp.left',
    MULTIPLAYER_ROOM_UPDATED: 'mp.room',
    MULTIPLAYER_PLAYER_JOINED: 'mp.join',
    MULTIPLAYER_PLAYER_LEFT: 'mp.leave',
    MULTIPLAYER_PLAYER_UPDATED: 'mp.update',
    MULTIPLAYER_HOST_CHANGED: 'mp.host',
    MULTIPLAYER_MESSAGE_RECEIVED: 'mp.message',
    MULTIPLAYER_SYNC_STATE_RECEIVED: 'mp.sync',
  };

  readonly storage = {
    get: (keys: string[]): Promise<unknown> => {
      this.storageLoads += 1;
      if (this.storageFail) return Promise.reject(new Error('bridge storage offline'));
      return Promise.resolve(keys.map(() => null));
    },
    set: (_keys: string[], _values: unknown[]): Promise<void> => Promise.resolve(),
  };

  readonly leaderboards = {
    type: 'in_game' as const,
    setScore: (id: string, score: number): Promise<unknown> => {
      this.scoreSubmissions.push({ id, score });
      return Promise.resolve(undefined);
    },
    getEntries: (_id: string): Promise<readonly PlaygamaLeaderboardSourceEntry[]> => {
      this.leaderboardReads += 1;
      return Promise.resolve(this.entries);
    },
  };

  get multiplayer(): PlaygamaSdkMultiplayer {
    this.sdkCache ??= createFakeSdk(this);
    return this.sdkCache;
  }

  enterRoom(): void {
    this.roomId = 'ROOM-1';
    this.hostId = this.playerId;
    this.isHost = true;
    this.mpState = 'connected';
    this.players = [
      {
        id: this.playerId,
        name: 'Tester',
        isHost: true,
        isConnected: true,
        properties: this.properties,
      },
    ];
  }
}

function createFakeSdk(bridge: FakeSdkBridge): PlaygamaSdkMultiplayer {
  return {
    get isSupported() {
      return bridge.mpSupported;
    },
    get state() {
      return bridge.mpState;
    },
    get isInRoom() {
      return bridge.roomId !== null;
    },
    get isHost() {
      return bridge.isHost;
    },
    get playerId() {
      return bridge.playerId;
    },
    get hostId() {
      return bridge.hostId;
    },
    get roomId() {
      return bridge.roomId;
    },
    get room() {
      if (bridge.roomId === null) return null;
      return {
        id: bridge.roomId,
        type: 'public',
        maxPlayers: 4,
        isOpen: true,
        isVisible: true,
        hostId: bridge.hostId ?? bridge.playerId,
        properties: {},
      };
    },
    get players() {
      return bridge.players;
    },
    createRoom: () => {
      bridge.joinCalls += 1;
      bridge.enterRoom();
      return Promise.resolve('ROOM-1');
    },
    joinOrCreateRoom: () => {
      bridge.joinCalls += 1;
      bridge.enterRoom();
      return Promise.resolve('ROOM-1');
    },
    leaveRoom: () => {
      bridge.leaveCalls += 1;
      bridge.roomId = null;
      bridge.hostId = null;
      bridge.isHost = false;
      bridge.players = [];
      bridge.mpState = 'disconnected';
    },
    setPlayerProperties: (properties) => {
      bridge.properties = { ...bridge.properties, ...properties };
      bridge.players = bridge.players.map((player) =>
        player.id === bridge.playerId ? { ...player, properties: bridge.properties } : player,
      );
    },
    send: (type, data) => {
      bridge.sent.push({ type, data });
    },
    on: (eventName, callback) => {
      const set = bridge.listeners.get(eventName) ?? new Set<(payload: unknown) => void>();
      set.add(callback);
      bridge.listeners.set(eventName, set);
    },
    off: (eventName, callback) => {
      bridge.listeners.get(eventName)?.delete(callback);
    },
  };
}

function asRuntimeBridge(bridge: FakeSdkBridge): PlaygamaRuntimeBridge {
  return bridge;
}

function hostStub(log: { starts: number; terminals: number }): OnlineControllerHost {
  return {
    onMatchStart: () => {
      log.starts += 1;
    },
    onMatchTerminal: () => {
      log.terminals += 1;
    },
  };
}

// ---------------------------------------------------------------------------
// Tests.
// ---------------------------------------------------------------------------

describe('PlaygamaOnlineDriver availability and rating UI', () => {
  it('shows a clear Playgama unavailable state when multiplayer is not supported', async () => {
    const hub = new FakeMultiplayerHub();
    const port = hub.createPort(HOST_ID, 'Alpha');
    port.isSupported = false;
    let ratingCalls = 0;
    let leaderboardCalls = 0;
    const driver = new PlaygamaOnlineDriver({
      host: { onMatchStart: () => undefined, onMatchTerminal: () => undefined },
      createPort: () => port,
      openRating: () => {
        ratingCalls += 1;
        return Promise.resolve({
          ok: false,
          error: { code: 'storage-load-failed', message: 'unused' },
        });
      },
      readLeaderboard: () => {
        leaderboardCalls += 1;
        return Promise.resolve({ visible: false, reason: 'not_available' });
      },
      sessionOverrides: { autoTick: false },
    });
    driver.open();
    await flush();
    const view = driver.view();
    expect(view.phase).toBe('unavailable');
    expect(view.configured).toBe(false);
    expect(view.canFind).toBe(false);
    expect(view.canSelectMode).toBe(true);
    expect(view.profile).toBeNull();
    expect(view.error?.code).toBe('playgama_unavailable');
    expect(view.error?.message).toContain('Сетевое лобби Playgama недоступно');
    expect(view.statusText).toBe('Сетевое лобби Playgama недоступно');
    expect(view.leadText).toContain('Одиночная игра и карьера работают как обычно');
    expect(view.leadText).not.toContain('VITE');
    expect(ratingCalls).toBe(0);
    expect(leaderboardCalls).toBe(0);

    driver.find();
    await flush();
    expect(driver.view().phase).toBe('unavailable');
    driver.selectMode('siege');
    expect(driver.view().mode).toBe('siege');
    expect(driver.view().phase).toBe('unavailable');

    // A second open stays idempotent and does not initialize the rating again.
    driver.open();
    await flush();
    expect(ratingCalls).toBe(0);
    expect(driver.view().phase).toBe('unavailable');
    driver.dispose();
  });

  it('shows the persisted personal rating and separates it from the public leaderboard', async () => {
    const hub = new FakeMultiplayerHub();
    const storage = new MemoryRatingStorage();
    storage.value = JSON.stringify({
      version: 1,
      rating: 1234,
      matchesPlayed: 7,
      lastRatedMatchId: null,
      processedMatchIds: [],
      pendingRatedMatch: null,
    } satisfies PlaygamaRatingSnapshot);
    const leaderboard = new RecordingLeaderboard();
    const opened = await openPlaygamaRatingSession({ storage, leaderboard });
    if (!opened.ok) throw new Error('rating session should open');
    const rating: RatingClient = { session: opened.session, storage, leaderboard };
    let leaderboardState: PlaygamaRatingLeaderboardReadResult | 'throw' = {
      visible: true,
      entries: [
        { id: HOST_ID, name: 'Alpha', score: 84, publicRating: 1084, rank: 1 },
        { id: 'p-other', name: 'Other', score: -10, publicRating: 990, rank: 2 },
      ],
    };
    const client = makeClient(hub, HOST_ID, 'Alpha', {
      rating,
      readLeaderboard: () => {
        if (leaderboardState === 'throw') return Promise.reject(new Error('leaderboard offline'));
        return Promise.resolve(leaderboardState);
      },
    });
    await openReady(client);
    let view = client.driver.view();
    expect(view.profile?.label).toBe('Рейтинг Playgama');
    expect(view.profile?.rating).toBe(1234);
    expect(view.profile?.matchesPlayed).toBe(7);
    expect(view.profile?.leaderboard).toEqual({
      label: 'Таблица Playgama · Дуэль',
      entries: [
        { rank: 1, name: 'Alpha', rating: 1084, self: true },
        { rank: 2, name: 'Other', rating: 990, self: false },
      ],
    });
    // Personal rating is never overwritten by a public Sum-table value.
    expect(view.profile?.rating).not.toBe(view.profile?.leaderboard?.entries[0]?.rating);
    expect(client.leaderboardReads).toBeGreaterThanOrEqual(1);

    // Leaderboards unavailable -> table hidden, personal rating stays visible.
    leaderboardState = { visible: false, reason: 'not_available' };
    client.driver.open();
    await flush();
    view = client.driver.view();
    expect(view.profile?.leaderboard).toBeNull();
    expect(view.profile?.rating).toBe(1234);

    // Leaderboard read throws -> still hidden, no error modal, personal rating intact.
    leaderboardState = 'throw';
    client.driver.open();
    await flush();
    view = client.driver.view();
    expect(view.phase).toBe('ready');
    expect(view.error).toBeNull();
    expect(view.profile?.leaderboard).toBeNull();
    expect(view.profile?.rating).toBe(1234);
    expect(view.profile?.matchesPlayed).toBe(7);
    client.driver.dispose();
  });

  it('falls back to an explicitly marked friendly unrated duel when the rating session fails', async () => {
    const hub = new FakeMultiplayerHub();
    const failRating = (): Promise<PlaygamaOpenSessionResult> =>
      Promise.resolve({
        ok: false,
        error: { code: 'storage-load-failed', message: 'Bridge storage offline' },
      });
    const client = makeClient(hub, HOST_ID, 'Alpha', { openRating: failRating });
    client.driver.open();
    await settleDrivers(client);
    let view: OnlinePanelView = client.driver.view();
    expect(view.phase).toBe('ready');
    expect(view.configured).toBe(true);
    expect(view.canFind).toBe(true);
    expect(view.error?.code).toBe('playgama_rating_unavailable');
    expect(view.error?.message).toBe(PLAYGAMA_RATING_UNAVAILABLE_MESSAGE);
    expect(view.profile?.label).toBe('Рейтинг Playgama');
    expect(view.profile?.rating).toBeNull();
    expect(view.profile?.matchesPlayed).toBeNull();
    expect(view.profile?.note).toContain('дружеские');
    expect(view.profile?.leaderboard).toBeNull();
    expect(view.leadText).toContain('дружеские дуэли без рейтинга');
    expect(view.leadText).toContain('осада');
    expect(client.leaderboardReads).toBe(0);

    client.driver.find();
    await settleDrivers(client);
    view = client.driver.view();
    expect(view.phase).toBe('waiting');
    expect(client.sessionOptions.at(-1)?.rating).toBeNull();
    expect(client.sessionOptions.at(-1)?.mode).toBe('duel');
    expect(client.leaderboardReads).toBe(0);

    client.driver.leave();
    await settleDrivers(client);
    expect(client.driver.view().phase).toBe('ready');
    expect(client.driver.view().error?.code).toBe('playgama_rating_unavailable');
    client.driver.dispose();
  });
});

describe('PlaygamaOnlineDriver ranked duel flow', () => {
  it('auto-starts a duel, projects host snapshots for host and guest, sends input and settles own rating', async () => {
    const rig = await setupDuel();
    const { host, guest, hostSession, guestSession } = rig;
    expect(host.kernelCalls).toBe(1);
    expect(guest.kernelCalls).toBe(0);

    const hostPlayback = host.started[0]?.playback;
    const guestPlayback = guest.started[0]?.playback;
    if (hostPlayback === undefined || guestPlayback === undefined) throw new Error('playbacks missing');

    // Before any host snapshot the waiter times out but never reports ready.
    const guestStarted = guest.started[0];
    if (guestStarted === undefined) throw new Error('guest started session missing');
    expect(await guest.driver.waitForFirstSnapshot(guestStarted, 5)).toBe('timeout');
    let pendingResult: OnlineSnapshotWaitResult | null = null;
    const pending = guest.driver.waitForFirstSnapshot(guestStarted, 1000).then((result) => {
      pendingResult = result;
      return result;
    });
    await settleDrivers(host, guest);
    expect(pendingResult).toBeNull();

    await hostSession.advanceTicks(12);
    await settleDrivers(host, guest);
    expect(await pending).toBe('ready');
    expect(pendingResult).toBe('ready');
    expect(hostSession.latestSnapshot?.seq).toBe(1);
    const latest = hostSession.latestSnapshot;
    if (latest === null) throw new Error('host snapshot missing');
    // Host consumes its own snapshot through the same playback; guest only receives it.
    expect(hostPlayback.snapshot.t).toBeCloseTo(latest.snapshot.time, 5);
    expect(guestPlayback.snapshot.t).toBeCloseTo(latest.snapshot.time, 5);
    expect(guestPlayback.finished).toBe(false);
    expect(guest.kernelCalls).toBe(0);

    hostPlayback.step(1 / 180, { fire: true, jump: true, mx: 320, my: 180, zoom: 1 });
    guestPlayback.step(1 / 180, { fire: true, jump: true, mx: 320, my: 180, zoom: 1 });
    await settleDrivers(host, guest);
    expect(hostSession.inputStats.acceptedInputs).toBeGreaterThanOrEqual(2);
    expect(guestSession.inputStats.acceptedInputs).toBe(0);
    expect(guest.port.sent.some((record) => record.type === 'input' && record.to === 'host')).toBe(true);
    expect(host.port.sent.some((record) => record.type === 'input')).toBe(false);
    expect(guest.kernelCalls).toBe(0);

    await hostSession.advanceTicks(60);
    await settleDrivers(host, guest);

    const hostView = host.driver.view();
    expect(hostView.phase).toBe('result');
    const hostResult = hostView.result;
    if (hostResult === null) throw new Error('host result missing');
    expect(hostResult.mode).toBe('duel');
    expect(hostResult.outcome).toBe('victory');
    expect(hostResult.reason).toBe('completed');
    expect(hostResult.ownScore).toBe(3);
    expect(hostResult.opponentScore).toBe(1);
    expect(hostResult.ratingLabel).toBe('Рейтинг Playgama');
    expect(hostResult.rating.status).toBe('applied');
    const hostDelta = hostResult.rating.delta;
    if (hostDelta === null) throw new Error('host delta missing');
    expect(hostDelta).toBeGreaterThan(0);
    expect(hostResult.rating.ratingBefore).toBe(1000);
    expect(hostResult.rating.ratingAfter).toBe(1000 + hostDelta);

    const guestView = guest.driver.view();
    expect(guestView.phase).toBe('result');
    const guestResult = guestView.result;
    if (guestResult === null) throw new Error('guest result missing');
    expect(guestResult.outcome).toBe('defeat');
    expect(guestResult.ownScore).toBe(1);
    expect(guestResult.opponentScore).toBe(3);
    expect(guestResult.ratingLabel).toBe('Рейтинг Playgama');
    expect(guestResult.rating.status).toBe('applied');
    const guestDelta = guestResult.rating.delta;
    if (guestDelta === null) throw new Error('guest delta missing');
    expect(guestDelta).toBeLessThan(0);
    expect(guestResult.rating.ratingBefore).toBe(1000);
    expect(guestResult.rating.ratingAfter).toBe(1000 + guestDelta);
    expect(hostDelta + guestDelta).toBe(0);

    expect(host.rating?.storage.snapshot()?.rating).toBe(1000 + hostDelta);
    expect(host.rating?.storage.snapshot()?.matchesPlayed).toBe(1);
    expect(guest.rating?.storage.snapshot()?.rating).toBe(1000 + guestDelta);
    expect(guest.rating?.storage.snapshot()?.pendingRatedMatch).toBeNull();
    expect(host.rating?.leaderboard.calls).toHaveLength(1);
    expect(host.rating?.leaderboard.calls[0]?.delta).toBe(hostDelta);
    expect(guest.rating?.leaderboard.calls).toHaveLength(1);
    expect(guest.rating?.leaderboard.calls[0]?.delta).toBe(guestDelta);

    expect(host.started[0]?.playback.finished).toBe(true);
    expect(guest.started[0]?.playback.finished).toBe(true);
    expect(host.started[0]?.playback.end?.score).toEqual([3, 1]);
    expect(guest.started[0]?.playback.end?.score).toEqual([3, 1]);
    expect(host.terminals).toHaveLength(1);
    expect(host.terminals[0]?.terminal.kind).toBe('ended');
    expect(guest.terminals).toHaveLength(1);
    expect(guest.terminals[0]?.terminal.kind).toBe('ended');

    guest.driver.returnToLobby();
    await settleDrivers(guest);
    expect(guest.driver.view().phase).toBe('ready');
    expect(guest.driver.view().profile?.rating).toBe(1000 + guestDelta);
    expect(guest.driver.view().result).toBeNull();

    host.driver.dispose();
    guest.driver.dispose();
  });

  it('forfeits an active duel on abandon, settles both sides once and releases the room', async () => {
    const rig = await setupDuel();
    const { host, guest, hostSession } = rig;
    await hostSession.advanceTicks(12);
    await settleDrivers(host, guest);

    host.driver.abandon();
    await settleDrivers(host, guest);
    await flush(20);

    // Leaving the match through WarApp never shows a local result for the leaver,
    // but the core forfeit API settles the loss and the opponent gets the win.
    expect(host.driver.view().phase).toBe('ready');
    expect(host.driver.view().result).toBeNull();
    expect(host.terminals).toHaveLength(0);
    expect(host.rating?.storage.snapshot()?.rating).toBe(984);
    expect(host.rating?.storage.snapshot()?.pendingRatedMatch).toBeNull();
    expect(host.rating?.leaderboard.calls).toHaveLength(1);
    expect(host.rating?.leaderboard.calls[0]?.delta).toBe(-16);
    expect(typeof host.rating?.leaderboard.calls[0]?.matchId).toBe('string');
    expect(host.port.listenerCount).toBe(0);
    expect(host.port.leftCalls).toBeGreaterThanOrEqual(1);

    const guestView = guest.driver.view();
    expect(guestView.phase).toBe('result');
    const guestResult = guestView.result;
    if (guestResult === null) throw new Error('guest result missing');
    expect(guestResult.outcome).toBe('victory');
    expect(guestResult.reason).toBe('forfeit');
    expect(guestResult.rating.status).toBe('applied');
    expect(guestResult.rating.delta).toBe(16);
    expect(guestResult.rating.ratingAfter).toBe(1016);
    expect(guest.rating?.storage.snapshot()?.rating).toBe(1016);
    expect(guest.rating?.storage.snapshot()?.matchesPlayed).toBe(1);
    expect(guest.terminals).toHaveLength(1);
    expect(guest.terminals[0]?.terminal.kind).toBe('ended');
    expect(
      guest.terminals[0]?.terminal.kind === 'ended' ? guest.terminals[0].terminal.end.reason : null,
    ).toBe('forfeit');
    host.driver.dispose();
    guest.driver.dispose();
  });

  it('forfeits and settles locally when a guest disposes during an active duel', async () => {
    const rig = await setupDuel();
    const { host, guest, hostSession } = rig;
    await hostSession.advanceTicks(12);
    await settleDrivers(host, guest);

    guest.driver.dispose();
    await settleDrivers(host, guest);
    await flush(20);

    expect(guest.rating?.storage.snapshot()?.rating).toBe(984);
    expect(guest.rating?.storage.snapshot()?.pendingRatedMatch).toBeNull();
    expect(guest.rating?.leaderboard.calls).toHaveLength(1);
    expect(guest.rating?.leaderboard.calls[0]?.delta).toBe(-16);
    expect(typeof guest.rating?.leaderboard.calls[0]?.matchId).toBe('string');
    expect(guest.port.listenerCount).toBe(0);

    const hostView = host.driver.view();
    expect(hostView.phase).toBe('result');
    const hostResult = hostView.result;
    if (hostResult === null) throw new Error('host result missing');
    expect(hostResult.outcome).toBe('victory');
    expect(hostResult.reason).toBe('forfeit');
    expect(hostResult.rating.delta).toBe(16);
    expect(host.rating?.storage.snapshot()?.rating).toBe(1016);
    expect(host.rating?.leaderboard.calls).toHaveLength(1);
    host.driver.dispose();
  });

  it('aborts an active duel on host migration without a fake result or rating charge', async () => {
    const rig = await setupDuel();
    const { hub, host, guest } = rig;
    const guestStarted = guest.started[0];
    if (guestStarted === undefined) throw new Error('guest started session missing');
    let waited: OnlineSnapshotWaitResult | null = null;
    const waiter = guest.driver.waitForFirstSnapshot(guestStarted, 1000).then((result) => {
      waited = result;
      return result;
    });
    await settleDrivers(host, guest);
    expect(waited).toBeNull();

    hub.dropConnection(HOST_ID);
    await settleDrivers(host, guest);
    expect(await waiter).toBe('interrupted');
    expect(waited).toBe('interrupted');

    const view = guest.driver.view();
    expect(view.phase).toBe('error');
    expect(view.result).toBeNull();
    expect(view.error?.code).toBe('host_migration_unsupported');
    expect(view.error?.message).toContain('результат и рейтинг не начислены');
    expect(guest.terminals).toHaveLength(1);
    expect(guest.terminals[0]?.terminal.kind).toBe('aborted');
    const playback = guest.started[0]?.playback;
    expect(playback?.finished).toBe(false);
    expect(playback?.end).toBeNull();
    expect(guest.rating?.session.snapshot().rating).toBe(1000);
    expect(guest.rating?.session.snapshot().matchesPlayed).toBe(0);
    expect(guest.rating?.storage.snapshot()?.pendingRatedMatch).not.toBeNull();
    expect(guest.rating?.leaderboard.calls).toHaveLength(0);
    expect(guest.port.listenerCount).toBe(0);
    guest.driver.dispose();
  });

  it('runs a friendly unrated duel when Playgama rating is unavailable', async () => {
    const hub = new FakeMultiplayerHub();
    const script = { finishAt: 40, score: [2, 1] as const };
    const failRating = (): Promise<PlaygamaOpenSessionResult> =>
      Promise.resolve({
        ok: false,
        error: { code: 'invalid-saved-state', message: 'corrupt snapshot' },
      });
    const host = makeClient(hub, HOST_ID, 'Alpha', { openRating: failRating, script });
    const guest = makeClient(hub, GUEST_ID, 'Bravo', { openRating: failRating, script });
    await openReady(host);
    await openReady(guest);
    expect(host.driver.view().error?.code).toBe('playgama_rating_unavailable');
    await findBoth(host, guest);
    await readyBoth(host, guest);
    expect(host.started).toHaveLength(1);
    expect(guest.started).toHaveLength(1);
    const hostSession = host.sessions[0];
    if (hostSession === undefined) throw new Error('friendly host session missing');
    expect(hostSession.matchStart?.rating).toBeNull();
    expect(guest.sessions[0]?.matchStart?.rating).toBeNull();
    expect(host.kernelCalls).toBe(1);
    expect(guest.kernelCalls).toBe(0);

    await hostSession.advanceTicks(12);
    await settleDrivers(host, guest);
    await hostSession.advanceTicks(50);
    await settleDrivers(host, guest);

    const hostResult = host.driver.view().result;
    const guestResult = guest.driver.view().result;
    if (hostResult === null || guestResult === null) throw new Error('friendly results missing');
    expect(hostResult.ratingLabel).toBe('Рейтинг Playgama');
    expect(hostResult.rating.status).toBe('not_applicable');
    expect(hostResult.rating.delta).toBeNull();
    expect(hostResult.rating.note).toContain('Дружеский бой без рейтинга');
    expect(guestResult.outcome).toBe('defeat');
    expect(guestResult.rating.status).toBe('not_applicable');
    expect(guestResult.rating.note).toContain('Дружеский бой без рейтинга');
    expect(host.rating).toBeNull();
    expect(guest.rating).toBeNull();
    host.driver.dispose();
    guest.driver.dispose();
  });
});

describe('PlaygamaOnlineDriver siege and lobby lifecycle', () => {
  it('lets only the siege host start, seats bots, never rates and cleans up', async () => {
    const hub = new FakeMultiplayerHub();
    const hostRating = await createRatingClient();
    const guestRating = await createRatingClient();
    const script = { finishAt: 60, score: [5, 2] as const };
    const host = makeClient(hub, HOST_ID, 'Alpha', { rating: hostRating, script });
    const guest = makeClient(hub, GUEST_ID, 'Bravo', { rating: guestRating, script });
    await openReady(host);
    await openReady(guest);
    host.driver.selectMode('siege');
    guest.driver.selectMode('siege');
    expect(host.driver.view().mode).toBe('siege');
    expect(guest.driver.view().mode).toBe('siege');
    await findBoth(host, guest);
    expect(host.driver.view().canStart).toBe(false);

    host.driver.setReady(true);
    await settleDrivers(host, guest);
    expect(guest.driver.view().selfReady).toBe(false);
    guest.driver.setReady(true);
    await settleDrivers(host, guest);

    expect(host.driver.view().phase).toBe('waiting');
    expect(guest.driver.view().phase).toBe('waiting');
    expect(host.driver.view().selfReady).toBe(true);
    expect(guest.driver.view().selfReady).toBe(true);
    expect(host.driver.view().participants.map((participant) => participant.label)).toEqual(
      expect.arrayContaining(['Вы', 'Bravo']),
    );
    expect(host.driver.view().canStart).toBe(true);
    expect(guest.driver.view().canStart).toBe(false);

    guest.driver.startMatch();
    await settleDrivers(host, guest);
    expect(host.sessions[0]?.phase).toBe('lobby');
    expect(guest.sessions[0]?.phase).toBe('lobby');
    expect(host.started).toHaveLength(0);
    expect(guest.started).toHaveLength(0);

    host.driver.startMatch();
    await settleDrivers(host, guest);
    expect(host.started).toHaveLength(1);
    expect(guest.started).toHaveLength(1);
    expect(host.kernelCalls).toBe(1);
    expect(guest.kernelCalls).toBe(0);
    const hostSession = host.sessions[0];
    const guestSession = guest.sessions[0];
    if (hostSession === undefined || guestSession === undefined) throw new Error('siege sessions missing');
    expect(hostSession.matchStart?.seats.map((seat) => seat.seat)).toEqual([0, 1]);
    expect(hostSession.matchStart?.botSeats).toEqual([2, 3]);
    expect(hostSession.matchStart?.rating).toBeNull();

    await hostSession.advanceTicks(12);
    await settleDrivers(host, guest);
    const latest = hostSession.latestSnapshot;
    if (latest === null) throw new Error('siege snapshot missing');
    expect(guest.started[0]?.playback.snapshot.t).toBeCloseTo(latest.snapshot.time, 5);
    expect(guest.kernelCalls).toBe(0);

    await hostSession.advanceTicks(60);
    await settleDrivers(host, guest);
    const hostView = host.driver.view();
    const guestView = guest.driver.view();
    expect(hostView.phase).toBe('result');
    expect(guestView.phase).toBe('result');
    for (const view of [hostView, guestView]) {
      const result = view.result;
      if (result === null) throw new Error('siege result missing');
      expect(result.mode).toBe('siege');
      expect(result.outcome).toBe('victory');
      expect(result.reason).toBe('completed');
      expect(result.ownScore).toBe(5);
      expect(result.opponentScore).toBe(2);
      expect(result.ratingLabel).toBe('Рейтинг Playgama');
      expect(result.rating.status).toBe('not_applicable');
      expect(result.rating.note).toContain('осаду');
      expect(result.rating.note).toContain('не начисляется');
    }
    expect(hostSession.ratingStartResult).toBeNull();
    expect(hostSession.ratingResult).toBeNull();
    expect(guestSession.ratingResult).toBeNull();
    expect(hostRating.storage.saveCalls).toBe(0);
    expect(guestRating.storage.saveCalls).toBe(0);
    expect(hostRating.session.snapshot().rating).toBe(1000);
    expect(guestRating.session.snapshot().rating).toBe(1000);
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.leaderboard.calls).toHaveLength(0);

    host.driver.dispose();
    guest.driver.dispose();
    expect(host.port.listenerCount).toBe(0);
    expect(guest.port.listenerCount).toBe(0);
  });

  it('releases listeners and the room on leave, close and abandon in the lobby', async () => {
    const hub = new FakeMultiplayerHub();
    const rating = await createRatingClient();
    const client = makeClient(hub, HOST_ID, 'Alpha', { rating });
    await openReady(client);

    client.driver.find();
    await settleDrivers(client);
    expect(client.driver.view().phase).toBe('waiting');
    const firstSession = client.sessions[0];
    if (firstSession === undefined) throw new Error('first lobby session missing');
    client.driver.leave();
    await settleDrivers(client);
    expect(client.driver.view().phase).toBe('ready');
    expect(client.driver.view().error).toBeNull();
    expect(firstSession.phase).toBe('left');
    expect(client.port.leftCalls).toBeGreaterThanOrEqual(1);
    expect(client.port.listenerCount).toBe(0);

    client.driver.find();
    await settleDrivers(client);
    expect(client.driver.view().phase).toBe('waiting');
    const secondSession = client.sessions[1];
    if (secondSession === undefined) throw new Error('second lobby session missing');
    client.driver.close();
    await settleDrivers(client);
    expect(client.driver.view().phase).toBe('ready');
    expect(client.driver.view().result).toBeNull();
    expect(secondSession.phase).toBe('left');
    expect(client.port.listenerCount).toBe(0);

    client.driver.find();
    await settleDrivers(client);
    expect(client.driver.view().phase).toBe('waiting');
    client.driver.abandon();
    await settleDrivers(client);
    expect(client.driver.view().phase).toBe('ready');
    expect(client.port.listenerCount).toBe(0);

    // Closing the dialog while searching cancels the queued search.
    client.driver.find();
    client.driver.close();
    await settleDrivers(client);
    expect(client.driver.view().phase).toBe('ready');
    expect(client.port.listenerCount).toBe(0);

    client.driver.dispose();
    client.driver.dispose();
    const unsubscribe = client.driver.subscribe(() => undefined);
    unsubscribe();
    client.driver.open();
    expect(client.driver.view().phase).toBe('ready');
  });
});

describe('Playgama online composition factory', () => {
  it('uses the real Bridge multiplayer and rating adapters over an injected bridge', async () => {
    const bridge = new FakeSdkBridge();
    const log = { starts: 0, terminals: 0 };
    const driver = createPlaygamaOnline(
      { host: hostStub(log), storage: { getItem: () => null, setItem: () => undefined } },
      { bridge: asRuntimeBridge(bridge) },
    );
    driver.open();
    await flush(80);
    let view = driver.view();
    expect(view.phase).toBe('ready');
    expect(view.configured).toBe(true);
    expect(view.profile?.label).toBe('Рейтинг Playgama');
    expect(view.profile?.rating).toBe(1000);
    expect(view.profile?.matchesPlayed).toBe(0);
    expect(view.profile?.leaderboard).toEqual({
      label: 'Таблица Playgama · Дуэль',
      entries: [
        { rank: 1, name: 'Ace', rating: 1084, self: false },
        { rank: 2, name: 'Other', rating: 990, self: false },
      ],
    });
    expect(bridge.storageLoads).toBe(1);
    expect(bridge.leaderboardReads).toBeGreaterThanOrEqual(1);

    driver.find();
    await flush(80);
    view = driver.view();
    expect(bridge.joinCalls).toBe(1);
    expect(view.phase).toBe('waiting');
    expect(view.participants.map((participant) => participant.label)).toEqual(['Вы']);
    expect(view.canStart).toBe(false);

    driver.leave();
    await flush(80);
    expect(bridge.leaveCalls).toBeGreaterThanOrEqual(1);
    expect(driver.view().phase).toBe('ready');
    driver.dispose();
  });

  it('treats an unsupported or broken bridge as unavailable', async () => {
    const unsupported = new FakeSdkBridge();
    unsupported.mpSupported = false;
    const log = { starts: 0, terminals: 0 };
    const driverUnsupported = createPlaygamaOnline(
      { host: hostStub(log), storage: { getItem: () => null, setItem: () => undefined } },
      { bridge: asRuntimeBridge(unsupported) },
    );
    driverUnsupported.open();
    await flush(80);
    expect(driverUnsupported.view().phase).toBe('unavailable');
    expect(driverUnsupported.view().error?.code).toBe('playgama_unavailable');
    expect(driverUnsupported.view().error?.message).toContain('Сетевое лобби Playgama недоступно');
    expect(unsupported.storageLoads).toBe(0);
    expect(unsupported.joinCalls).toBe(0);
    driverUnsupported.dispose();

    const broken = createPlaygamaOnline(
      { host: hostStub(log), storage: { getItem: () => null, setItem: () => undefined } },
      { bridge: null },
    );
    broken.open();
    await flush(40);
    expect(broken.view().phase).toBe('unavailable');
    expect(broken.view().error?.code).toBe('playgama_unavailable');
    broken.dispose();
  });

  it('surfaces Bridge rating storage failure as an explicitly marked unrated fallback', async () => {
    const bridge = new FakeSdkBridge();
    bridge.storageFail = true;
    const log = { starts: 0, terminals: 0 };
    const driver = createPlaygamaOnline(
      { host: hostStub(log), storage: { getItem: () => null, setItem: () => undefined } },
      { bridge: asRuntimeBridge(bridge) },
    );
    driver.open();
    await flush(80);
    const view = driver.view();
    expect(view.phase).toBe('ready');
    expect(view.error?.code).toBe('playgama_rating_unavailable');
    expect(view.error?.message).toBe(PLAYGAMA_RATING_UNAVAILABLE_MESSAGE);
    expect(view.profile?.rating).toBeNull();
    expect(view.profile?.note).toContain('дружеские');
    expect(view.profile?.leaderboard).toBeNull();
    expect(bridge.leaderboardReads).toBe(0);

    driver.find();
    await flush(80);
    expect(bridge.joinCalls).toBe(1);
    expect(driver.view().phase).toBe('waiting');
    driver.leave();
    await flush(80);
    driver.dispose();
  });
});

describe('Playgama result mapping', () => {
  it('maps duel outcomes from the local seat perspective and marks friendly duels', () => {
    const config: MatchKernelConfig = { seed: 1, matchId: 7, mode: 'duel', levelId: 'ridge' };
    const end: PlaygamaMatchEnd = {
      v: 1,
      game: PLAYGAMA_GAME_ID,
      rulesetVersion: '1',
      roomId: 'ROOM1',
      matchId: 'duel-1',
      mode: 'duel',
      reason: 'completed',
      outcome: 'A',
      winnerPlayerIds: ['p1'],
      score: [3, 1],
      tick: 50,
      finalSnapshot: makeSnapshot(config, { finishAt: 50, score: [3, 1] }, 50, true),
      rating: null,
    };
    const guest = buildPlaygamaResultView(end, null, {
      selfPlayerId: 'p2',
      selfSeat: 1,
      selfPerspective: 'B',
      startWasRated: false,
      currentRating: 1000,
    });
    expect(guest.outcome).toBe('defeat');
    expect(guest.ownScore).toBe(1);
    expect(guest.opponentScore).toBe(3);
    expect(guest.rating.status).toBe('not_applicable');
    expect(guest.rating.note).toContain('Дружеский бой без рейтинга');
    expect(guest.ratingLabel).toBe('Рейтинг Playgama');

    const unratedSiege = buildPlaygamaResultView(
      { ...end, mode: 'siege', outcome: 'A', score: [5, 2] },
      null,
      {
        selfPlayerId: 'p1',
        selfSeat: 0,
        selfPerspective: null,
        startWasRated: false,
        currentRating: 1000,
      },
    );
    expect(unratedSiege.outcome).toBe('victory');
    expect(unratedSiege.rating.status).toBe('not_applicable');
    expect(unratedSiege.rating.note).toContain('осаду');
  });
});
