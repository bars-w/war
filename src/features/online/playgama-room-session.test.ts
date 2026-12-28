import { describe, expect, it } from 'vitest';
import type {
  KernelSnapshot,
  MatchKernel,
  MatchKernelConfig,
  MatchReplay,
  SeatInput,
  SeatInputs,
} from '../battle/kernel/match-kernel';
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
import type { PlaygamaMatchMode, PlaygamaMatchStart, PlaygamaSeatAssignment } from './playgama-room-protocol';

const A_START: RatingPlayer = { rating: 1000, matchesPlayed: 0 };
const B_START: RatingPlayer = { rating: 1000, matchesPlayed: 0 };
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
      target.port.emit({
        type: 'message',
        message: { type, data: wireData, from: fromId },
      });
    }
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
  });
  const guest = makeSession(guestPort, {
    mode: 'duel',
    playerName: 'Bravo',
    rating: guestRating.session,
    script,
    kernelState: guestKernel,
    autoTick: false,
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
  it('aborts an active rated duel on host migration without inventing rating', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [0, 0] } });
    const { hostPort, guestPort, hostRating, guestRating, host, guest, guestKernel } = setup;
    await startDuel(setup);
    const pendingGuest = guestRating.storage.snapshot();
    expect(guestPort.isHost).toBe(false);

    host.leave();
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('local_left');
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('host_migration_unsupported');
    expect(guest.matchEnd).toBeNull();
    expect(guest.ratingResult).toBeNull();
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(guestRating.storage.snapshot()).toEqual(pendingGuest);
    expect(guestKernel.calls).toBe(0);
    expect(hostPort.listenerCount).toBe(0);
    expect(guestPort.listenerCount).toBe(0);
    expect(
      hostPort.sent.filter((entry) => entry.type === 'match_end' || entry.type === 'match_aborted'),
    ).toHaveLength(0);

    await guest.advanceTicks(1).catch(() => undefined);
    guestPort.emit({ type: 'host-changed', hostId: HOST_ID, isHost: false });
    await settle(host, guest);
    expect(guest.phase).toBe('aborted');
    expect(guest.ratingResult).toBeNull();
    expect(guestRating.leaderboard.calls).toHaveLength(0);
  });

  it('aborts on host connection loss while keeping both pending snapshots', async () => {
    const setup = await setupDuel({ script: { finishAt: 50, score: [0, 0] } });
    const { hub, hostRating, guestRating, host, guest } = setup;
    await startDuel(setup);
    hub.dropConnection(HOST_ID);
    await settle(host, guest);
    expect(host.phase).toBe('aborted');
    expect(host.abortReason).toBe('transport_lost');
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('host_migration_unsupported');
    expect(hostRating.storage.saveCalls).toBe(1);
    expect(guestRating.storage.saveCalls).toBe(1);
    expect(hostRating.storage.snapshot()?.pendingRatedMatch?.matchId).toBe('duel-match-1');
    expect(guestRating.storage.snapshot()?.pendingRatedMatch?.matchId).toBe('duel-match-1');
    expect(hostRating.leaderboard.calls).toHaveLength(0);
    expect(guestRating.leaderboard.calls).toHaveLength(0);
    expect(host.matchEnd).toBeNull();
    expect(guest.matchEnd).toBeNull();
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
    expect(guest.phase).toBe('aborted');
    expect(guest.abortReason).toBe('host_migration_unsupported');
    guest.dispose();
    guest.dispose();
    expect(guestPort.leftCalls).toBe(1);
    expect(guestPort.listenerCount).toBe(0);
    await expect(host.advanceTicks(1)).rejects.toBeInstanceOf(PlaygamaRoomSessionError);
    const second = makeSession(guestPort, { mode: 'duel' });
    expect(second.phase).toBe('idle');
    second.dispose();
    expect(guestPort.leftCalls).toBe(1);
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
