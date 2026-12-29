import { describe, expect, it } from 'vitest';

import type { KernelSnapshot } from '../battle/kernel/match-kernel';
import {
  OnlineMatchClient,
  type ConnectOptions,
  type OnlineMatchClientOptions,
  type OnlineMatchState,
  type OnlineTimerApi,
} from './online-match-client';
import {
  TicketError,
  type IssuedMatchTicket,
  type MatchTicketProvider,
  type MatchTicketRequest,
} from './tickets';
import type {
  OnlineTransport,
  OnlineTransportCloseEvent,
  OnlineTransportErrorEvent,
  OnlineTransportStatus,
} from './transport';
import { createSnapshotDelta } from './snapshot-delta';

const SESSION_TOKEN = 'session-secret_abcdefghijklmnopqrstuvwxyz012345';
const TICKET_SECRET = 'ticket-secret_abcdefghijklmnopqrstuvwxyz012345';
const SELF = 'guest-self';
const PEER = 'guest-peer';
const ROOM_ID = 'room-1';
const MATCH_ID = 'match-1';
const CONNECT: ConnectOptions = {
  sessionToken: SESSION_TOKEN,
  mode: 'duel',
  inputClass: 'keyboard_mouse',
};
const WELCOME = { type: 'welcome', playerId: SELF, connectionId: 'conn-self' } as const;

function kernelSnapshot(tick = 12, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    rulesetVersion: 1,
    tick,
    elapsedSeconds: tick / 180,
    matchId: 1,
    mode: 'duel',
    levelId: 'ridge',
    phase: 0,
    finished: false,
    time: 59.9,
    timeLimit: 60,
    scoreLimit: 30,
    score: [0, 0],
    fighters: [],
    projectiles: [],
    devices: [],
    control: null,
    objective: null,
    round: null,
    trial: null,
    surge: null,
    ...overrides,
  };
}

function roomState(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'room_state',
    roomId: ROOM_ID,
    mode: 'duel',
    rulesetVersion: '1',
    inputClass: 'keyboard_mouse',
    maxPlayers: 2,
    status: 'waiting',
    participants: [
      { playerId: SELF, ready: false, leader: true },
      { playerId: PEER, ready: false, leader: false },
    ],
    ...overrides,
  };
}

function allReadyRoom(roomId = ROOM_ID): Record<string, unknown> {
  return roomState({
    roomId,
    participants: [
      { playerId: SELF, ready: true, leader: true },
      { playerId: PEER, ready: true, leader: false },
    ],
  });
}

function matchReady(roomId = ROOM_ID): Record<string, unknown> {
  return {
    type: 'match_ready',
    roomId,
    mode: 'duel',
    rulesetVersion: '1',
    inputClass: 'keyboard_mouse',
    participants: [
      { playerId: SELF, ready: true, leader: true },
      { playerId: PEER, ready: true, leader: false },
    ],
  };
}

function matchStart(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'match_start',
    protocolVersion: 1,
    roomId: ROOM_ID,
    matchId: MATCH_ID,
    mode: 'duel',
    rulesetVersion: '1',
    inputClass: 'keyboard_mouse',
    tickRate: 180,
    seats: [
      { playerId: PEER, seat: 0 },
      { playerId: SELF, seat: 1 },
    ],
    participants: [
      { playerId: SELF, ready: true, leader: true },
      { playerId: PEER, ready: true, leader: false },
    ],
    ...overrides,
  };
}

function snapshotMessage(
  seq = 1,
  tick = 12,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: 'snapshot',
    protocolVersion: 1,
    roomId: ROOM_ID,
    matchId: MATCH_ID,
    seq,
    tick,
    serverTimeMs: Math.round((tick * 1000) / 180),
    snapshot: kernelSnapshot(tick),
    ...overrides,
  };
}

function fullKernel(tick = 12, overrides: Record<string, unknown> = {}): KernelSnapshot {
  return kernelSnapshot(tick, overrides) as unknown as KernelSnapshot;
}

function snapshotDeltaMessage(
  base: KernelSnapshot,
  next: KernelSnapshot,
  baseSeq: number,
  seq: number,
  tick: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: 'snapshot_delta',
    protocolVersion: 1,
    roomId: ROOM_ID,
    matchId: MATCH_ID,
    baseSeq,
    seq,
    tick,
    serverTimeMs: Math.round((tick * 1000) / 180),
    patch: createSnapshotDelta(base, next),
    ...overrides,
  };
}

function matchEndMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'match_end',
    protocolVersion: 1,
    roomId: ROOM_ID,
    matchId: MATCH_ID,
    mode: 'duel',
    rulesetVersion: '1',
    reason: 'completed',
    outcome: 'draw',
    winnerPlayerIds: [],
    score: [0, 0],
    tick: 180,
    finalSnapshot: kernelSnapshot(180, { finished: true }),
    rating: {
      status: 'applied',
      deltas: [
        {
          playerId: SELF,
          ratingBefore: 1000,
          ratingAfter: 1016,
          delta: 16,
          matchesPlayedBefore: 0,
          matchesPlayedAfter: 1,
          tierId: 'operator',
          tierName: 'Оператор',
        },
        {
          playerId: PEER,
          ratingBefore: 1000,
          ratingAfter: 984,
          delta: -16,
          matchesPlayedBefore: 0,
          matchesPlayedAfter: 1,
          tierId: 'operator',
          tierName: 'Оператор',
        },
      ],
    },
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await Promise.resolve();
  }
}

class FakeTimers implements OnlineTimerApi {
  private nextId = 1;
  readonly callbacks = new Map<number, { readonly callback: () => void; readonly delayMs: number }>();

  setTimeout(callback: () => void, delayMs: number): unknown {
    const id = this.nextId;
    this.nextId += 1;
    this.callbacks.set(id, { callback, delayMs });
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') this.callbacks.delete(handle);
  }

  fireAll(): void {
    const pending = [...this.callbacks.entries()];
    this.callbacks.clear();
    for (const [, timer] of pending) timer.callback();
  }
}

class FakeTicketProvider implements MatchTicketProvider {
  readonly webSocketUrl = 'ws://online.test/ws';
  readonly calls: Array<{ readonly sessionToken: string; readonly request: MatchTicketRequest }> = [];
  issueImpl: (sessionToken: string, request: MatchTicketRequest) => Promise<IssuedMatchTicket> = (
    _sessionToken,
    request,
  ) =>
    Promise.resolve({
      ticket: TICKET_SECRET,
      mode: request.mode,
      rulesetVersion: request.rulesetVersion,
      inputClass: request.inputClass,
      expiresAt: '2026-12-28T18:00:30.000Z',
    });

  issue(sessionToken: string, request: MatchTicketRequest): Promise<IssuedMatchTicket> {
    this.calls.push({ sessionToken, request });
    return this.issueImpl(sessionToken, request);
  }
}

class FakeTransport implements OnlineTransport {
  status: OnlineTransportStatus = 'connecting';
  readonly sent: string[] = [];
  readonly closed: Array<{ readonly code: number | undefined; readonly reason: string | undefined }> = [];
  disposeCount = 0;
  failNextSend = false;
  private readonly openListeners = new Set<() => void>();
  private readonly messageListeners = new Set<(data: string) => void>();
  private readonly closeListeners = new Set<(event: OnlineTransportCloseEvent) => void>();
  private readonly errorListeners = new Set<(event: OnlineTransportErrorEvent) => void>();

  onOpen(listener: () => void): () => void {
    this.openListeners.add(listener);
    return () => this.openListeners.delete(listener);
  }

  onMessage(listener: (data: string) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onClose(listener: (event: OnlineTransportCloseEvent) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  onError(listener: (event: OnlineTransportErrorEvent) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  send(data: string): boolean {
    if (this.status !== 'open' || this.failNextSend) return false;
    this.sent.push(data);
    return true;
  }

  close(code?: number, reason?: string): void {
    this.closed.push({ code, reason });
    if (this.status === 'open' || this.status === 'connecting') this.status = 'closing';
  }

  dispose(): void {
    this.disposeCount += 1;
    this.status = 'closed';
    this.openListeners.clear();
    this.messageListeners.clear();
    this.closeListeners.clear();
    this.errorListeners.clear();
  }

  openSocket(): void {
    this.status = 'open';
    for (const listener of [...this.openListeners]) listener();
  }

  receiveRaw(raw: string): void {
    for (const listener of [...this.messageListeners]) listener(raw);
  }

  receiveJson(payload: unknown): void {
    this.receiveRaw(JSON.stringify(payload));
  }

  failTransport(): void {
    for (const listener of [...this.errorListeners]) {
      listener({ message: `transport error ${SESSION_TOKEN}` });
    }
  }

  remoteClose(code = 1006, reason = '', wasClean = false): void {
    this.status = 'closed';
    for (const listener of [...this.closeListeners]) listener({ code, reason, wasClean });
  }
}

interface Harness {
  readonly client: OnlineMatchClient;
  readonly provider: FakeTicketProvider;
  readonly transports: FakeTransport[];
  readonly urls: string[];
  readonly timers: FakeTimers;
  readonly clock: { now: number };
}

function makeHarness(overrides: Partial<OnlineMatchClientOptions> = {}): Harness {
  const provider = new FakeTicketProvider();
  const transports: FakeTransport[] = [];
  const urls: string[] = [];
  const timers = new FakeTimers();
  const clock = { now: 1000 };
  const client = new OnlineMatchClient({
    transportFactory: (url) => {
      urls.push(url);
      const transport = new FakeTransport();
      transports.push(transport);
      return transport;
    },
    ticketProvider: provider,
    timers,
    nowMs: () => clock.now,
    ...overrides,
  });
  return { client, provider, transports, urls, timers, clock };
}

function transportAt(harness: Harness, index = 0): FakeTransport {
  const transport = harness.transports[index];
  if (transport === undefined) throw new Error(`missing fake transport ${index}`);
  return transport;
}

function parseFrames(transport: FakeTransport): unknown[] {
  return transport.sent.map((frame) => JSON.parse(frame) as unknown);
}

async function openToWelcome(harness: Harness): Promise<{
  readonly pending: Promise<{ readonly playerId: string; readonly connectionId: string }>;
  readonly transport: FakeTransport;
}> {
  const pending = harness.client.connect(CONNECT);
  await flushMicrotasks();
  const transport = transportAt(harness);
  transport.openSocket();
  transport.receiveJson(WELCOME);
  return { pending, transport };
}

async function openToLobby(harness: Harness): Promise<{ readonly transport: FakeTransport }> {
  const { pending, transport } = await openToWelcome(harness);
  await pending;
  return { transport };
}

async function openToRoom(
  harness: Harness,
  room: Record<string, unknown> = roomState(),
): Promise<{ readonly transport: FakeTransport }> {
  const { transport } = await openToLobby(harness);
  expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' }).sent).toBe(true);
  transport.receiveJson(room);
  return { transport };
}

async function openToMatch(harness: Harness): Promise<{ readonly transport: FakeTransport }> {
  const { transport } = await openToRoom(harness);
  expect(harness.client.setReady(true).sent).toBe(true);
  transport.receiveJson(allReadyRoom());
  transport.receiveJson(matchReady());
  transport.receiveJson(matchStart());
  expect(harness.client.state.status).toBe('in-match');
  return { transport };
}

describe('OnlineMatchClient: ticket -> auth -> lobby -> match -> result', () => {
  it('runs the full protocol path and exposes typed immutable state', async () => {
    const harness = makeHarness();
    const { client, provider, timers } = harness;
    const observed: OnlineMatchState[] = [];
    const unsubscribe = client.subscribe((state) => observed.push(state));
    expect(client.state.status).toBe('idle');
    expect(Object.isFrozen(client.state)).toBe(true);

    const connecting = client.connect(CONNECT);
    expect(client.state.status).toBe('ticketing');
    expect(provider.calls).toEqual([
      {
        sessionToken: SESSION_TOKEN,
        request: { mode: 'duel', rulesetVersion: '1', inputClass: 'keyboard_mouse' },
      },
    ]);

    await flushMicrotasks();
    expect(client.state.status).toBe('connecting');
    expect(harness.urls).toEqual(['ws://online.test/ws']);
    const transport = transportAt(harness);
    expect(transport.sent).toEqual([]);

    transport.openSocket();
    expect(client.state.status).toBe('authenticating');
    expect(parseFrames(transport)).toEqual([{ type: 'auth', ticket: TICKET_SECRET }]);
    expect(timers.callbacks.size).toBe(1);
    expect(JSON.stringify(client.state)).not.toContain(TICKET_SECRET);
    expect(JSON.stringify(client.state)).not.toContain(SESSION_TOKEN);

    transport.receiveJson({ ...WELCOME, ignored: 'extra' });
    const welcome = await connecting;
    expect(welcome).toEqual(WELCOME);
    expect(client.state.status).toBe('lobby');
    expect(client.state.welcome).toEqual(WELCOME);
    expect(client.state.selfPlayerId).toBe(SELF);
    expect(client.state.selfSeat).toBeNull();
    expect(timers.callbacks.size).toBe(0);
    expect(Object.isFrozen(client.state)).toBe(true);
    expect(() => client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).not.toThrow();

    transport.receiveJson(roomState());
    expect(client.state.status).toBe('lobby');
    expect(client.state.room).toEqual(roomState());
    expect(client.state.room?.participants).toEqual(roomState().participants);
    const framesBeforeDuplicateJoin = transport.sent.length;
    expect(client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: false,
      reason: 'already_in_room',
    });
    expect(transport.sent.length).toBe(framesBeforeDuplicateJoin);

    expect(client.setReady(true)).toEqual({ sent: true });
    expect(parseFrames(transport).at(-1)).toEqual({ type: 'set_ready', ready: true });
    transport.receiveJson(allReadyRoom());
    expect(client.state.status).toBe('starting');
    expect(client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: false,
      reason: 'already_in_room',
    });
    transport.receiveJson(matchReady());
    expect(client.state.status).toBe('starting');
    transport.receiveJson({ ...matchStart(), futureEnvelopeField: true });
    expect(client.state.status).toBe('in-match');
    expect(client.state.match).toMatchObject({
      matchId: MATCH_ID,
      roomId: ROOM_ID,
      mode: 'duel',
      inputClass: 'keyboard_mouse',
      seats: [
        { playerId: PEER, seat: 0 },
        { playerId: SELF, seat: 1 },
      ],
    });
    expect(client.state.selfPlayerId).toBe(SELF);
    expect(client.state.selfSeat).toBe(1);
    expect(client.state.snapshot).toBeNull();

    const rawInput = {
      move: -1,
      aimX: 10,
      aimY: 20,
      fire: true,
      seat: 0,
      playerId: PEER,
      extra: 'drop',
    };
    expect(client.sendInput(rawInput)).toEqual({ sent: true, seq: 1 });
    expect(parseFrames(transport).at(-1)).toEqual({
      type: 'input',
      seq: 1,
      input: { move: -1, aimX: 10, aimY: 20, fire: true },
    });
    harness.clock.now += 34;
    expect(client.sendInput({ move: 0.5, fire: true })).toEqual({ sent: true, seq: 2 });
    expect(parseFrames(transport).at(-1)).toEqual({
      type: 'input',
      seq: 2,
      input: { move: 0.5, fire: true },
    });
    harness.clock.now += 5;
    const beforeThrottle = transport.sent.length;
    expect(client.sendInput({ move: 0.2 })).toEqual({ sent: false, reason: 'throttled' });
    expect(transport.sent.length).toBe(beforeThrottle);

    transport.receiveJson({ ...snapshotMessage(1, 12), extra: 'ignored' });
    expect(client.state.status).toBe('in-match');
    expect(client.state.snapshot).toMatchObject({ seq: 1, tick: 12, matchId: MATCH_ID });
    expect(Object.isFrozen(client.state.snapshot)).toBe(true);
    const firstSnapshot = client.state.snapshot;
    transport.receiveJson(snapshotMessage(1, 24));
    expect(client.state.snapshot).toBe(firstSnapshot);
    expect(client.state.status).toBe('in-match');
    expect(client.state.lastError?.code).toBe('unexpected_message');
    transport.receiveJson(snapshotMessage(2, 24));
    expect(client.state.snapshot).toMatchObject({ seq: 2, tick: 24 });

    transport.receiveJson(matchEndMessage());
    expect(client.state.status).toBe('ended');
    expect(client.state.room).toBeNull();
    expect(client.state.matchEnd).toMatchObject({
      matchId: MATCH_ID,
      reason: 'completed',
      outcome: 'draw',
      rating: { status: 'applied' },
    });
    expect(client.state.matchEnd?.rating.deltas?.[0]?.delta).toBe(16);
    expect(client.state.matchEnd?.finalSnapshot.finished).toBe(true);
    expect(client.state.snapshot).toMatchObject({ seq: 2 });
    expect(client.state.selfSeat).toBe(1);
    const endedDoc = transport.sent.length;
    expect(client.sendInput({ move: 1 })).toEqual({ sent: false, reason: 'match_not_active' });
    expect(transport.sent.length).toBe(endedDoc);
    expect(client.setReady(true)).toEqual({ sent: false, reason: 'not_in_room' });
    expect(client.ping()).toEqual({ sent: true });
    expect(parseFrames(transport).at(-1)).toEqual({ type: 'ping' });
    transport.receiveJson({ type: 'pong' });
    expect(client.state.status).toBe('ended');

    unsubscribe();
    const count = observed.length;
    transport.receiveJson(allReadyRoom());
    expect(observed.length).toBe(count);
    expect(transport.disposeCount).toBe(0);
    for (const state of observed) expect(Object.isFrozen(state)).toBe(true);
  });
});

async function expectClientError(operation: Promise<unknown>): Promise<
  Error & {
    readonly code: string;
    readonly source: string;
    readonly httpStatus: number | null;
    readonly retryable: boolean;
    readonly closeCode: number | null;
    readonly closeReason: string | null;
  }
> {
  try {
    await operation;
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return error as Error & {
      readonly code: string;
      readonly source: string;
      readonly httpStatus: number | null;
      readonly retryable: boolean;
      readonly closeCode: number | null;
      readonly closeReason: string | null;
    };
  }
  throw new Error('expected operation to reject');
}

describe('OnlineMatchClient: ticket acquisition failures', () => {
  it('surfaces HTTP 401 unauthorized as a typed failed state without opening a socket', async () => {
    const harness = makeHarness();
    harness.provider.issueImpl = () => Promise.reject(new TicketError('unauthorized', 401));
    const error = await expectClientError(harness.client.connect(CONNECT));
    expect(error).toMatchObject({
      code: 'unauthorized',
      source: 'ticket',
      httpStatus: 401,
      retryable: false,
    });
    expect(error.message).toContain('401');
    expect(error.message).not.toContain(SESSION_TOKEN);
    expect(error.message).not.toContain(TICKET_SECRET);
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError).toMatchObject({
      code: 'unauthorized',
      source: 'ticket',
      httpStatus: 401,
      retryable: false,
      message: 'Ticket request failed with HTTP 401 (unauthorized)',
    });
    expect(harness.transports).toHaveLength(0);
    expect(harness.timers.callbacks.size).toBe(0);
    expect(JSON.stringify(harness.client.state)).not.toContain(SESSION_TOKEN);
  });

  it('surfaces HTTP 503 tickets_unavailable as retryable', async () => {
    const harness = makeHarness();
    harness.provider.issueImpl = () => Promise.reject(new TicketError('tickets_unavailable', 503));
    const error = await expectClientError(harness.client.connect(CONNECT));
    expect(error).toMatchObject({
      code: 'tickets_unavailable',
      source: 'ticket',
      httpStatus: 503,
      retryable: true,
    });
    expect(harness.client.state.lastError).toMatchObject({
      code: 'tickets_unavailable',
      source: 'ticket',
      httpStatus: 503,
      retryable: true,
    });
    expect(harness.transports).toHaveLength(0);
  });

  it('maps unknown provider rejections to a generic secret-free ticket_provider_failed', async () => {
    const harness = makeHarness();
    harness.provider.issueImpl = () =>
      Promise.reject(new Error(`provider exploded with ${SESSION_TOKEN} and ${TICKET_SECRET}`));
    const error = await expectClientError(harness.client.connect(CONNECT));
    expect(error).toMatchObject({ code: 'ticket_provider_failed', source: 'ticket' });
    expect(error.message).not.toContain(SESSION_TOKEN);
    expect(error.message).not.toContain(TICKET_SECRET);
    expect(harness.client.state.lastError?.message).not.toContain(SESSION_TOKEN);
    expect(harness.transports).toHaveLength(0);
  });

  it('rejects invalid ticket scope from a custom provider as invalid_response', async () => {
    const harness = makeHarness();
    harness.provider.issueImpl = (_token, request) =>
      Promise.resolve({
        ticket: TICKET_SECRET,
        mode: 'siege',
        rulesetVersion: request.rulesetVersion,
        inputClass: request.inputClass,
        expiresAt: '2026-12-28T18:00:30.000Z',
      });
    const error = await expectClientError(harness.client.connect(CONNECT));
    expect(error).toMatchObject({ code: 'invalid_response', source: 'ticket' });
    expect(harness.client.state.status).toBe('failed');
    expect(harness.transports).toHaveLength(0);
  });

  it('rejects invalid connect parameters locally without calling the provider', async () => {
    const harness = makeHarness();
    const missing = await expectClientError(harness.client.connect({ ...CONNECT, sessionToken: '' }));
    expect(missing).toMatchObject({ code: 'missing_session_token', source: 'client' });
    expect(harness.provider.calls).toHaveLength(0);
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError?.code).toBe('missing_session_token');

    const other = makeHarness();
    const invalid = await expectClientError(
      other.client.connect({
        ...CONNECT,
        mode: 'team',
      } as unknown as ConnectOptions),
    );
    expect(invalid).toMatchObject({ code: 'invalid_request', source: 'client' });
    expect(other.provider.calls).toHaveLength(0);
    expect(other.transports).toHaveLength(0);
  });

  it('maps transport factory failures to socket_error and permits a later explicit connect', async () => {
    const harness = makeHarness({
      transportFactory: () => {
        throw new Error(`factory failed ${SESSION_TOKEN}`);
      },
    });
    const error = await expectClientError(harness.client.connect(CONNECT));
    expect(error).toMatchObject({ code: 'socket_error', source: 'transport', retryable: true });
    expect(error.message).not.toContain(SESSION_TOKEN);
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError?.code).toBe('socket_error');

    const recovered = makeHarness();
    recovered.provider.issueImpl = () => Promise.reject(new TicketError('unauthorized', 401));
    await expectClientError(recovered.client.connect(CONNECT));
    recovered.provider.issueImpl = (_token, request) =>
      Promise.resolve({
        ticket: TICKET_SECRET,
        mode: request.mode,
        rulesetVersion: request.rulesetVersion,
        inputClass: request.inputClass,
        expiresAt: '2026-12-28T18:00:30.000Z',
      });
    const retry = recovered.client.connect(CONNECT);
    expect(recovered.client.state.status).toBe('ticketing');
    expect(recovered.client.state.lastError).toBeNull();
    await flushMicrotasks();
    const transport = transportAt(recovered);
    transport.openSocket();
    transport.receiveJson(WELCOME);
    await retry;
    expect(recovered.client.state.status).toBe('lobby');
  });

  it('rejects a second connect while a session is active without disturbing it', async () => {
    const harness = makeHarness();
    const { pending, transport } = await openToWelcome(harness);
    await pending;
    const error = await expectClientError(harness.client.connect(CONNECT));
    expect(error.code).toBe('already_connected');
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.provider.calls).toHaveLength(1);
    expect(harness.transports).toHaveLength(1);
    transport.receiveJson(roomState({ participants: [{ playerId: SELF, ready: false, leader: true }] }));
    // A room_state without a prior join is ignored; the active session stays usable.
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' }).sent).toBe(true);
  });
});

describe('OnlineMatchClient: authentication and malformed server frames', () => {
  it('sends auth as the first frame and gates all commands until welcome', async () => {
    const harness = makeHarness();
    const pending = harness.client.connect(CONNECT);
    await flushMicrotasks();
    const transport = transportAt(harness);
    transport.openSocket();
    expect(harness.client.state.status).toBe('authenticating');
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: false,
      reason: 'not_authenticated',
    });
    expect(harness.client.setReady(true)).toEqual({
      sent: false,
      reason: 'not_authenticated',
    });
    expect(harness.client.leaveRoom()).toEqual({ sent: false, reason: 'not_authenticated' });
    expect(harness.client.ping()).toEqual({ sent: false, reason: 'not_authenticated' });
    expect(harness.client.sendInput({ fire: true })).toEqual({
      sent: false,
      reason: 'match_not_active',
    });
    expect(parseFrames(transport)).toEqual([{ type: 'auth', ticket: TICKET_SECRET }]);
    transport.receiveJson(WELCOME);
    await pending;
    expect(harness.client.state.status).toBe('lobby');
  });

  it('times out waiting for welcome, clears timers and closes the socket', async () => {
    const harness = makeHarness({ welcomeTimeoutMs: 1234 });
    const pending = harness.client.connect(CONNECT);
    await flushMicrotasks();
    transportAt(harness).openSocket();
    expect(harness.timers.callbacks.size).toBe(1);
    expect([...harness.timers.callbacks.values()][0]?.delayMs).toBe(1234);
    const rejection = expectClientError(pending);
    harness.timers.fireAll();
    const error = await rejection;
    expect(error).toMatchObject({ code: 'auth_timeout', source: 'client' });
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError?.code).toBe('auth_timeout');
    expect(harness.timers.callbacks.size).toBe(0);
    expect(transportAt(harness).disposeCount).toBe(1);
  });

  it('fails safely when the socket closes or errors before welcome', async () => {
    const closed = makeHarness();
    const pending = closed.client.connect(CONNECT);
    await flushMicrotasks();
    const transport = transportAt(closed);
    const rejection = expectClientError(pending);
    transport.remoteClose(1006, 'network_lost', false);
    const closeError = await rejection;
    expect(closeError).toMatchObject({
      code: 'socket_closed',
      source: 'transport',
      closeCode: 1006,
      closeReason: 'network_lost',
      retryable: true,
    });
    expect(closeError.message).toContain('1006');
    expect(closeError.message).not.toContain('network_lost');
    expect(closed.client.state.status).toBe('failed');
    expect(closed.client.state.lastError).toMatchObject({
      code: 'socket_closed',
      closeCode: 1006,
      closeReason: 'network_lost',
    });
    expect(transport.disposeCount).toBe(1);
    expect(closed.timers.callbacks.size).toBe(0);

    const errored = makeHarness();
    const errorPending = errored.client.connect(CONNECT);
    await flushMicrotasks();
    const errorSocket = transportAt(errored);
    errorSocket.openSocket();
    const errorRejection = expectClientError(errorPending);
    errorSocket.failTransport();
    const transportError = await errorRejection;
    expect(transportError).toMatchObject({ code: 'socket_error', source: 'transport' });
    expect(transportError.message).not.toContain(SESSION_TOKEN);
    expect(errored.client.state.status).toBe('failed');
    expect(errored.client.state.lastError?.code).toBe('socket_error');
    expect(errorSocket.disposeCount).toBe(1);
    expect(errored.timers.callbacks.size).toBe(0);
  });

  it('maps a server auth_failed error before welcome to a typed rejection and preserves it', async () => {
    const harness = makeHarness();
    const pending = harness.client.connect(CONNECT);
    await flushMicrotasks();
    const transport = transportAt(harness);
    transport.openSocket();
    const rejection = expectClientError(pending);
    transport.receiveJson({ type: 'error', code: 'auth_failed' });
    const error = await rejection;
    expect(error).toMatchObject({ code: 'auth_failed', source: 'server' });
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError).toMatchObject({
      code: 'auth_failed',
      source: 'server',
    });
    expect(harness.timers.callbacks.size).toBe(0);
    expect(transport.disposeCount).toBe(1);
    // Late close/error callbacks must not overwrite the specific server reason.
    transport.remoteClose(1008, 'auth_failed', true);
    expect(harness.client.state.lastError?.code).toBe('auth_failed');
  });

  it.each([
    ['{broken', 'invalid_json'],
    ['{"type":"future_event","secret":"' + TICKET_SECRET + '"}', 'unknown_message_type'],
    ['{"type":"welcome","secret":"' + TICKET_SECRET + '"}', 'invalid_message'],
  ] as const)('fails cleanly on malformed server frame %s', async (raw, code) => {
    const harness = makeHarness();
    const pending = harness.client.connect(CONNECT);
    await flushMicrotasks();
    const transport = transportAt(harness);
    transport.openSocket();
    const rejection = expectClientError(pending);
    expect(() => {
      transport.receiveRaw(raw);
    }).not.toThrow();
    const error = await rejection;
    expect(error).toMatchObject({ code, source: 'server' });
    expect(error.message).toBe(`Invalid server message (${code})`);
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError?.code).toBe(code);
    expect(JSON.stringify(harness.client.state)).not.toContain(TICKET_SECRET);
    expect(harness.client.state.lastError?.message).not.toContain(TICKET_SECRET);
    expect(transport.disposeCount).toBe(1);
  });

  it('fails on malformed frames after entry and ignores duplicate welcome as unexpected order', async () => {
    const harness = makeHarness();
    const { transport } = await openToLobby(harness);
    transport.receiveJson({ ...WELCOME, playerId: PEER });
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.client.state.welcome?.playerId).toBe(SELF);
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');
    expect(() => {
      transport.receiveRaw('not json');
    }).not.toThrow();
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError).toMatchObject({
      code: 'invalid_json',
      source: 'server',
    });
    expect(transport.disposeCount).toBe(1);
  });
});

describe('OnlineMatchClient: command state guards and unexpected order', () => {
  it('rejects commands before connect or room membership without sending frames', async () => {
    const idle = makeHarness();
    expect(idle.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: false,
      reason: 'not_authenticated',
    });
    expect(idle.client.setReady(true)).toEqual({ sent: false, reason: 'not_authenticated' });
    expect(idle.client.leaveRoom()).toEqual({ sent: false, reason: 'not_authenticated' });
    expect(idle.client.ping()).toEqual({ sent: false, reason: 'not_authenticated' });
    expect(idle.client.sendInput({ move: 1 })).toEqual({
      sent: false,
      reason: 'match_not_active',
    });

    const harness = makeHarness();
    const { transport } = await openToLobby(harness);
    const sentBefore = transport.sent.length;
    expect(harness.client.setReady(true)).toEqual({ sent: false, reason: 'not_in_room' });
    expect(harness.client.leaveRoom()).toEqual({ sent: false, reason: 'not_in_room' });
    expect(harness.client.sendInput({ move: 1 })).toEqual({
      sent: false,
      reason: 'match_not_active',
    });
    expect(transport.sent.length).toBe(sentBefore);

    transport.receiveJson(roomState());
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.client.state.room).toBeNull();
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');
  });

  it('validates join request shape, room id and ticket scope locally', async () => {
    const harness = makeHarness();
    const { transport } = await openToLobby(harness);
    const frames = transport.sent.length;
    expect(harness.client.join({ mode: 'duel', inputClass: 'touch' })).toEqual({
      sent: false,
      reason: 'ticket_scope_mismatch',
    });
    expect(harness.client.join({ mode: 'siege', inputClass: 'keyboard_mouse' })).toEqual({
      sent: false,
      reason: 'ticket_scope_mismatch',
    });
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse', roomId: '../bad' })).toEqual({
      sent: false,
      reason: 'invalid_request',
    });
    expect(
      harness.client.join({
        mode: 'team',
        inputClass: 'keyboard_mouse',
      } as unknown as Parameters<OnlineMatchClient['join']>[0]),
    ).toEqual({ sent: false, reason: 'invalid_request' });
    expect(transport.sent.length).toBe(frames);
  });

  it('tracks a pending join, clears it on a typed room error and allows retry', async () => {
    const harness = makeHarness();
    const { transport } = await openToLobby(harness);
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: true,
    });
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: false,
      reason: 'already_in_room',
    });
    expect(transport.sent).toHaveLength(2);
    transport.receiveJson({ type: 'error', code: 'room_full' });
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.client.state.lastError).toMatchObject({
      code: 'room_full',
      source: 'server',
    });
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: true,
    });
    expect(transport.sent).toHaveLength(3);
    expect(parseFrames(transport).at(-1)).toEqual({
      type: 'join',
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
    });
  });

  it('joins an existing room by id with only the exact protocol fields', async () => {
    const harness = makeHarness();
    const { transport } = await openToLobby(harness);
    expect(
      harness.client.join({
        mode: 'duel',
        inputClass: 'keyboard_mouse',
        roomId: ROOM_ID,
        extra: 'ignored',
      } as Parameters<OnlineMatchClient['join']>[0]),
    ).toEqual({ sent: true });
    expect(parseFrames(transport).at(-1)).toEqual({
      type: 'join',
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      roomId: ROOM_ID,
    });
    transport.receiveJson(roomState({ roomId: ROOM_ID }));
    expect(harness.client.state.room?.roomId).toBe(ROOM_ID);
    transport.receiveJson(roomState({ roomId: 'room-other' }));
    expect(harness.client.state.room?.roomId).toBe(ROOM_ID);
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');
  });

  it('ignores match_start, snapshot, match_end and match_aborted before joining or starting', async () => {
    const lobby = makeHarness();
    const { transport: lobbySocket } = await openToLobby(lobby);
    lobbySocket.receiveJson(matchStart());
    expect(lobby.client.state.status).toBe('lobby');
    expect(lobby.client.state.match).toBeNull();
    expect(lobby.client.state.lastError?.code).toBe('unexpected_message');

    const room = makeHarness();
    const { transport: roomSocket } = await openToRoom(room);
    roomSocket.receiveJson(snapshotMessage());
    expect(room.client.state.status).toBe('lobby');
    expect(room.client.state.snapshot).toBeNull();
    expect(room.client.state.lastError?.code).toBe('unexpected_message');
    roomSocket.receiveJson(matchEndMessage());
    expect(room.client.state.status).toBe('lobby');
    expect(room.client.state.matchEnd).toBeNull();
    roomSocket.receiveJson({ type: 'match_aborted', roomId: ROOM_ID, reason: 'participant_left' });
    expect(room.client.state.status).toBe('lobby');
    expect(room.client.state.matchAborted).toBeNull();
    roomSocket.receiveJson(matchReady('room-other'));
    expect(room.client.state.status).toBe('lobby');
    expect(room.client.state.lastError?.code).toBe('unexpected_message');

    roomSocket.receiveJson(matchStart());
    expect(room.client.state.status).toBe('in-match');
  });

  it('guards ready, join and snapshots once a match is active', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    const sent = transport.sent.length;
    expect(harness.client.setReady(false)).toEqual({ sent: false, reason: 'match_started' });
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: false,
      reason: 'already_in_room',
    });
    expect(transport.sent.length).toBe(sent);

    transport.receiveJson(snapshotMessage(1, 12, { matchId: 'other-match' }));
    transport.receiveJson(snapshotMessage(1, 12, { roomId: 'other-room' }));
    expect(harness.client.state.snapshot).toBeNull();
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');

    transport.receiveJson(snapshotMessage(5, 60));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 5, tick: 60 });
    transport.receiveJson(snapshotMessage(4, 48));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 5, tick: 60 });
    transport.receiveJson(snapshotMessage(6, 48));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 5, tick: 60 });
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');
    transport.receiveJson(snapshotMessage(6, 72));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 6, tick: 72 });
  });

  it('ignores mismatched match_end and late terminal frames while preserving ended result', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    transport.receiveJson(matchEndMessage({ matchId: 'other-match', outcome: 'A' }));
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.matchEnd).toBeNull();
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');

    transport.receiveJson(matchEndMessage());
    expect(harness.client.state.status).toBe('ended');
    const end = harness.client.state.matchEnd;
    transport.receiveJson(matchEndMessage({ outcome: 'B' }));
    transport.receiveJson(snapshotMessage(2, 192));
    transport.receiveJson({ type: 'room_left', roomId: ROOM_ID });
    expect(harness.client.state.status).toBe('ended');
    expect(harness.client.state.matchEnd).toBe(end);
    expect(harness.client.state.room).toBeNull();
  });

  it('handles match_aborted as a terminal ended state and resets on a fresh room join', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    transport.receiveJson({ type: 'match_aborted', roomId: ROOM_ID, reason: 'participant_left' });
    expect(harness.client.state.status).toBe('ended');
    expect(harness.client.state.matchAborted).toEqual({
      type: 'match_aborted',
      roomId: ROOM_ID,
      reason: 'participant_left',
    });
    expect(harness.client.state.matchEnd).toBeNull();
    expect(harness.client.state.room).toBeNull();
    const frames = transport.sent.length;
    expect(harness.client.sendInput({ move: 0 })).toEqual({
      sent: false,
      reason: 'match_not_active',
    });
    expect(transport.sent.length).toBe(frames);
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: true,
    });
    transport.receiveJson(roomState({ roomId: 'room-2' }));
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.client.state.matchAborted).toBeNull();
    expect(harness.client.state.match).toBeNull();
    expect(harness.client.state.snapshot).toBeNull();
    expect(harness.client.state.selfSeat).toBeNull();
    expect(harness.client.state.room?.roomId).toBe('room-2');
  });

  it('supports leaving a waiting room and acknowledging room_left', async () => {
    const harness = makeHarness();
    const { transport } = await openToRoom(harness);
    expect(harness.client.ping()).toEqual({ sent: true });
    expect(harness.client.leaveRoom()).toEqual({ sent: true });
    expect(parseFrames(transport).at(-1)).toEqual({ type: 'leave' });
    transport.receiveJson({ type: 'room_left', roomId: 'other-room' });
    expect(harness.client.state.room?.roomId).toBe(ROOM_ID);
    transport.receiveJson({ type: 'room_left', roomId: ROOM_ID });
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.client.state.room).toBeNull();
    expect(harness.client.state.welcome?.playerId).toBe(SELF);
    expect(harness.client.leaveRoom()).toEqual({ sent: false, reason: 'not_in_room' });
  });

  it('stops input immediately on leave during a match and clears match state on room_left', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    expect(harness.client.sendInput({ fire: true })).toEqual({ sent: true, seq: 1 });
    expect(harness.client.leaveRoom()).toEqual({ sent: true });
    expect(parseFrames(transport).at(-1)).toEqual({ type: 'leave' });
    const frames = transport.sent.length;
    expect(harness.client.sendInput({ fire: false })).toEqual({
      sent: false,
      reason: 'match_not_active',
    });
    expect(transport.sent.length).toBe(frames);
    transport.receiveJson({ type: 'room_left', roomId: ROOM_ID });
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.client.state.room).toBeNull();
    expect(harness.client.state.match).toBeNull();
    expect(harness.client.state.snapshot).toBeNull();
    expect(harness.client.state.selfSeat).toBeNull();
    expect(harness.client.state.welcome?.playerId).toBe(SELF);
    expect(harness.client.state.matchEnd).toBeNull();
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' }).sent).toBe(true);
  });

  it('resets input seq and throttle for a brand-new match after rejoining from ended', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    harness.clock.now = 2000;
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    harness.clock.now = 2034;
    expect(harness.client.sendInput({ move: 0.5 })).toEqual({ sent: true, seq: 2 });
    transport.receiveJson(matchEndMessage());
    expect(harness.client.state.status).toBe('ended');
    expect(harness.client.state.matchEnd).not.toBeNull();

    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' })).toEqual({
      sent: true,
    });
    transport.receiveJson(roomState({ roomId: 'room-2' }));
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.client.state.matchEnd).toBeNull();
    expect(harness.client.state.match).toBeNull();
    expect(harness.client.state.snapshot).toBeNull();
    expect(harness.client.state.selfSeat).toBeNull();
    expect(harness.client.state.room?.roomId).toBe('room-2');
    expect(harness.client.setReady(true)).toEqual({ sent: true });
    transport.receiveJson(allReadyRoom('room-2'));
    transport.receiveJson(matchReady('room-2'));
    transport.receiveJson(
      matchStart({
        roomId: 'room-2',
        matchId: 'match-2',
        seats: [
          { playerId: SELF, seat: 0 },
          { playerId: PEER, seat: 1 },
        ],
      }),
    );
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.match?.matchId).toBe('match-2');
    expect(harness.client.state.selfSeat).toBe(0);
    expect(harness.client.sendInput({ move: -1 })).toEqual({ sent: true, seq: 1 });
    expect(parseFrames(transport).at(-1)).toEqual({
      type: 'input',
      seq: 1,
      input: { move: -1 },
    });
    expect(harness.client.sendInput({ move: -1 })).toEqual({ sent: false, reason: 'throttled' });
  });

  it('resets seq on a repeated match_start with a new matchId and ignores a duplicate same-match start', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    harness.clock.now = 4000;
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    harness.clock.now = 4034;
    expect(harness.client.sendInput({ move: 0.5 })).toEqual({ sent: true, seq: 2 });

    transport.receiveJson(matchStart());
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');
    expect(harness.client.sendInput({ move: 0 })).toEqual({ sent: false, reason: 'throttled' });

    transport.receiveJson(
      matchStart({
        matchId: 'match-2',
        seats: [
          { playerId: SELF, seat: 0 },
          { playerId: PEER, seat: 1 },
        ],
      }),
    );
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.match?.matchId).toBe('match-2');
    expect(harness.client.state.selfSeat).toBe(0);
    expect(harness.client.state.snapshot).toBeNull();
    expect(harness.client.sendInput({ move: -1 })).toEqual({ sent: true, seq: 1 });
    expect(parseFrames(transport).at(-1)).toEqual({
      type: 'input',
      seq: 1,
      input: { move: -1 },
    });
  });

  it('surfaces non-fatal server input errors typed without killing input or consuming seq', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    harness.clock.now = 3000;
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    harness.clock.now = 3034;
    for (const code of ['rate_limited', 'stale_input_seq', 'invalid_input', 'match_not_active'] as const) {
      transport.receiveJson({ type: 'error', code });
      expect(harness.client.state.status).toBe('in-match');
      expect(harness.client.state.lastError).toMatchObject({ code, source: 'server' });
      expect(harness.client.state.lastError?.message).toBe(`Server error: ${code}`);
      expect(transport.disposeCount).toBe(0);
    }
    expect(harness.client.sendInput({ move: -1 })).toEqual({ sent: true, seq: 2 });
    transport.receiveJson({ type: 'error', code: 'internal_error' });
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError).toMatchObject({
      code: 'internal_error',
      source: 'server',
    });
    expect(transport.disposeCount).toBe(1);
  });
});

describe('OnlineMatchClient: input throttling, validation and transport failures', () => {
  it('defaults to a 30 Hz send limit and only advances seq on sent frames', async () => {
    const harness = makeHarness();
    await openToMatch(harness);
    const transport = transportAt(harness);
    harness.clock.now = 1000;
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    harness.clock.now = 1033;
    expect(harness.client.sendInput({ move: 0 })).toEqual({ sent: false, reason: 'throttled' });
    harness.clock.now = 1034;
    expect(harness.client.sendInput({ move: 0 })).toEqual({ sent: true, seq: 2 });
    expect(transport.sent.filter((frame) => frame.includes('"type":"input"'))).toHaveLength(2);
    expect(parseFrames(transport).at(-1)).toEqual({
      type: 'input',
      seq: 2,
      input: { move: 0 },
    });
  });

  it('supports a configurable interval and validates constructor options', async () => {
    const zero = makeHarness({ inputIntervalMs: 0 });
    await openToMatch(zero);
    zero.clock.now = 5000;
    expect(zero.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    expect(zero.client.sendInput({ move: 0.5 })).toEqual({ sent: true, seq: 2 });

    const slower = makeHarness({ inputIntervalMs: 100 });
    await openToMatch(slower);
    slower.clock.now = 5000;
    expect(slower.client.sendInput({ move: 1 }).sent).toBe(true);
    slower.clock.now = 5099;
    expect(slower.client.sendInput({ move: 0.5 })).toEqual({ sent: false, reason: 'throttled' });
    slower.clock.now = 5100;
    expect(slower.client.sendInput({ move: 0.5 })).toEqual({ sent: true, seq: 2 });

    const provider = new FakeTicketProvider();
    const base = {
      transportFactory: () => new FakeTransport(),
      ticketProvider: provider,
    };
    for (const options of [
      { inputIntervalMs: -1 },
      { inputIntervalMs: Number.NaN },
      { welcomeTimeoutMs: -1 },
      { welcomeTimeoutMs: Number.POSITIVE_INFINITY },
    ]) {
      expect(() => new OnlineMatchClient({ ...base, ...options })).toThrow(RangeError);
    }
  });

  it('rejects invalid SeatInput values without consuming seq or starting the throttle window', async () => {
    const harness = makeHarness();
    await openToMatch(harness);
    const transport = transportAt(harness);
    harness.clock.now = 1000;
    expect(harness.client.sendInput({ move: 2 })).toEqual({
      sent: false,
      reason: 'invalid_input',
    });
    expect(
      harness.client.sendInput({ fire: 'yes' } as unknown as Parameters<OnlineMatchClient['sendInput']>[0]),
    ).toEqual({ sent: false, reason: 'invalid_input' });
    expect(transport.sent.filter((frame) => frame.includes('"type":"input"'))).toHaveLength(0);
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    harness.clock.now = 1020;
    expect(harness.client.sendInput({ aimX: 100_001 })).toEqual({
      sent: false,
      reason: 'invalid_input',
    });
    harness.clock.now = 1034;
    expect(harness.client.sendInput({ move: 0.25 })).toEqual({ sent: true, seq: 2 });
    expect(parseFrames(transport).at(-1)).toEqual({
      type: 'input',
      seq: 2,
      input: { move: 0.25 },
    });
  });

  it('strips privileged fields from input and never sends a locally chosen seat', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    const raw = {
      seat: 0,
      playerId: PEER,
      fire: true,
      swap: 6,
      order: false,
      spawnChoice: 3,
    };
    expect(harness.client.sendInput(raw)).toEqual({ sent: true, seq: 1 });
    const frame = parseFrames(transport).at(-1) as Record<string, unknown>;
    expect(frame).toEqual({
      type: 'input',
      seq: 1,
      input: { fire: true, swap: 6, order: false, spawnChoice: 3 },
    });
    expect(frame).not.toHaveProperty('seat');
    expect(frame).not.toHaveProperty('playerId');
    expect(frame.input).not.toHaveProperty('seat');
    expect(frame.input).not.toHaveProperty('playerId');
  });

  it('does not consume seq or throttle time when transport.send fails', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    harness.clock.now = 1000;
    transport.failNextSend = true;
    expect(harness.client.sendInput({ move: 1 })).toEqual({
      sent: false,
      reason: 'transport_not_open',
    });
    transport.failNextSend = false;
    harness.clock.now = 1001;
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    expect(
      parseFrames(transport).filter((frame) => (frame as { type: string }).type === 'input'),
    ).toHaveLength(1);
  });

  it('rejects input once status is not in-match and never sends a late frame', async () => {
    const harness = makeHarness();
    const { transport } = await openToRoom(harness);
    expect(harness.client.sendInput({ fire: true })).toEqual({
      sent: false,
      reason: 'match_not_active',
    });
    transport.receiveJson(allReadyRoom());
    transport.receiveJson(matchReady());
    transport.receiveJson(matchStart());
    transport.receiveJson(matchEndMessage());
    const frames = transport.sent.length;
    expect(harness.client.sendInput({ fire: true })).toEqual({
      sent: false,
      reason: 'match_not_active',
    });
    expect(transport.sent.length).toBe(frames);
  });
});

describe('OnlineMatchClient: subscriptions, cleanup, dispose and explicit reconnect', () => {
  it('notifies subscribers with frozen plain states, isolates throwing listeners and supports unsubscribe', async () => {
    const harness = makeHarness();
    const received: OnlineMatchState[] = [];
    const offBad = harness.client.subscribe(() => {
      throw new Error('listener failure');
    });
    const off = harness.client.subscribe((state) => received.push(state));
    const { pending, transport } = await openToWelcome(harness);
    transport.receiveJson(WELCOME);
    await pending;
    expect(received.length).toBeGreaterThan(0);
    expect(() => {
      transport.receiveJson({ type: 'pong' });
    }).not.toThrow();
    for (const state of received) {
      expect(Object.isFrozen(state)).toBe(true);
      expect(Object.getPrototypeOf(state)).toBe(Object.prototype);
    }
    off();
    offBad();
    const count = received.length;
    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' }).sent).toBe(true);
    expect(received.length).toBe(count);
  });

  it('fails on unexpected socket close, clears resources and allows an explicit fresh reconnect', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToMatch(harness);
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    first.remoteClose(1000, 'server_shutdown', true);
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError).toMatchObject({
      code: 'socket_closed',
      source: 'transport',
      closeCode: 1000,
      closeReason: 'server_shutdown',
    });
    expect(first.disposeCount).toBe(1);
    expect(harness.timers.callbacks.size).toBe(0);
    first.receiveJson(snapshotMessage(1, 12));
    expect(harness.client.state.snapshot).toBeNull();

    const reconnect = harness.client.connect(CONNECT);
    expect(harness.client.state.status).toBe('ticketing');
    expect(harness.client.state.lastError).toBeNull();
    expect(harness.client.state.match).toBeNull();
    await flushMicrotasks();
    const second = transportAt(harness, 1);
    expect(second).not.toBe(first);
    expect(harness.urls).toEqual(['ws://online.test/ws', 'ws://online.test/ws']);
    second.openSocket();
    second.receiveJson(WELCOME);
    await reconnect;
    expect(harness.client.state.status).toBe('lobby');
    first.remoteClose(1006, '', false);
    expect(harness.client.state.status).toBe('lobby');
  });

  it('dispose closes the socket once, clears timers and listeners and is idempotent', async () => {
    const harness = makeHarness();
    const states: OnlineMatchState[] = [];
    harness.client.subscribe((state) => states.push(state));
    const { transport } = await openToRoom(harness);
    const notifications = states.length;
    harness.client.dispose();
    expect(harness.client.state.status).toBe('idle');
    expect(harness.client.state.welcome).toBeNull();
    expect(harness.client.state.room).toBeNull();
    expect(transport.disposeCount).toBe(1);
    expect(harness.timers.callbacks.size).toBe(0);
    expect(states.length).toBe(notifications);
    harness.client.dispose();
    expect(transport.disposeCount).toBe(1);
    transport.receiveJson(roomState());
    expect(harness.client.state.status).toBe('idle');

    const freshStates: OnlineMatchState[] = [];
    harness.client.subscribe((state) => freshStates.push(state));
    const reconnect = harness.client.connect(CONNECT);
    await flushMicrotasks();
    const second = transportAt(harness, 1);
    second.openSocket();
    second.receiveJson(WELCOME);
    await reconnect;
    expect(harness.client.state.status).toBe('lobby');
    expect(freshStates.length).toBeGreaterThan(0);
    expect(harness.provider.calls).toHaveLength(2);
  });

  it('dispose during ticketing rejects connect with disconnected and ignores the late ticket', async () => {
    const harness = makeHarness();
    let resolveTicket: ((issued: IssuedMatchTicket) => void) | undefined;
    harness.provider.issueImpl = (_token, _request) =>
      new Promise<IssuedMatchTicket>((resolve) => {
        resolveTicket = resolve;
      });
    const pending = harness.client.connect(CONNECT);
    const rejection = expectClientError(pending);
    expect(harness.client.state.status).toBe('ticketing');
    harness.client.dispose();
    const error = await rejection;
    expect(error).toMatchObject({ code: 'disconnected', source: 'client' });
    expect(harness.client.state.status).toBe('idle');
    if (resolveTicket === undefined) throw new Error('ticket deferred was not created');
    resolveTicket({
      ticket: TICKET_SECRET,
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      expiresAt: '2026-12-28T18:00:30.000Z',
    });
    await flushMicrotasks();
    expect(harness.transports).toHaveLength(0);
    expect(harness.urls).toHaveLength(0);
    expect(harness.timers.callbacks.size).toBe(0);
  });

  it('dispose while authenticating clears the welcome timer and rejects connect', async () => {
    const harness = makeHarness({ welcomeTimeoutMs: 5000 });
    const pending = harness.client.connect(CONNECT);
    await flushMicrotasks();
    const transport = transportAt(harness);
    transport.openSocket();
    expect(harness.client.state.status).toBe('authenticating');
    expect(harness.timers.callbacks.size).toBe(1);
    const rejection = expectClientError(pending);
    harness.client.dispose();
    const error = await rejection;
    expect(error).toMatchObject({ code: 'disconnected', source: 'client' });
    expect(harness.client.state.status).toBe('idle');
    expect(harness.timers.callbacks.size).toBe(0);
    expect(transport.disposeCount).toBe(1);
  });

  it('dispose after ended closes the transport but preserves the final result', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    transport.receiveJson(matchEndMessage());
    const end = harness.client.state.matchEnd;
    expect(harness.client.state.status).toBe('ended');
    harness.client.dispose();
    expect(harness.client.state.status).toBe('ended');
    expect(harness.client.state.matchEnd).toBe(end);
    expect(transport.disposeCount).toBe(1);
    harness.client.dispose();
    expect(transport.disposeCount).toBe(1);
  });

  it('explicit disconnect is safe and idempotent, clearing an active session but preserving ended state', async () => {
    const active = makeHarness();
    const { transport } = await openToLobby(active);
    active.client.disconnect();
    expect(active.client.state.status).toBe('idle');
    expect(active.client.state.welcome).toBeNull();
    expect(transport.disposeCount).toBe(1);
    expect(active.timers.callbacks.size).toBe(0);
    active.client.disconnect();
    expect(transport.disposeCount).toBe(1);

    const ended = makeHarness();
    const { transport: endedTransport } = await openToMatch(ended);
    endedTransport.receiveJson(matchEndMessage());
    ended.client.disconnect();
    expect(ended.client.state.status).toBe('ended');
    expect(ended.client.state.matchEnd).not.toBeNull();
    expect(endedTransport.disposeCount).toBe(1);
    ended.client.disconnect();
    expect(endedTransport.disposeCount).toBe(1);
  });

  it('allows an explicit fresh connect after ended and closes the previous socket', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToMatch(harness);
    first.receiveJson(matchEndMessage());
    expect(harness.client.state.status).toBe('ended');
    const reconnect = harness.client.connect(CONNECT);
    expect(harness.client.state.status).toBe('ticketing');
    expect(harness.client.state.matchEnd).toBeNull();
    expect(first.disposeCount).toBe(1);
    await flushMicrotasks();
    const second = transportAt(harness, 1);
    expect(second).not.toBe(first);
    second.openSocket();
    second.receiveJson(WELCOME);
    await reconnect;
    expect(harness.client.state.status).toBe('lobby');
    expect(harness.provider.calls).toHaveLength(2);
  });
});

describe('OnlineMatchClient: compact snapshot_delta reconstruction', () => {
  it('negotiates opt-in delta capability and reconstructs full -> delta -> delta -> keyframe', async () => {
    const harness = makeHarness();
    const pending = harness.client.connect(CONNECT);
    await flushMicrotasks();
    const transport = transportAt(harness);
    transport.openSocket();
    transport.receiveJson({ ...WELCOME, snapshotDelta: true });
    const welcome = await pending;
    expect(welcome).toEqual({ ...WELCOME, snapshotDelta: true });
    expect(parseFrames(transport)).toEqual([
      { type: 'auth', ticket: TICKET_SECRET },
      { type: 'enable_snapshot_delta' },
    ]);

    expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' }).sent).toBe(true);
    transport.receiveJson(roomState());
    expect(harness.client.setReady(true).sent).toBe(true);
    transport.receiveJson(allReadyRoom());
    transport.receiveJson(matchReady());
    transport.receiveJson(matchStart());

    const first = fullKernel(12, { score: [0, 0], time: 59.9 });
    const second = fullKernel(24, { score: [1, 0], time: 59.8 });
    const third = fullKernel(36, { score: [1, 1], time: 59.7 });
    const fourth = fullKernel(48, { score: [2, 1], time: 59.6 });

    transport.receiveJson(snapshotMessage(1, 12, { snapshot: first }));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 1, tick: 12 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(first);

    transport.receiveJson(snapshotDeltaMessage(first, second, 1, 2, 24));
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.lastError).toBeNull();
    expect(harness.client.state.snapshot).toMatchObject({
      type: 'snapshot',
      seq: 2,
      tick: 24,
      serverTimeMs: Math.round((24 * 1000) / 180),
    });
    expect(harness.client.state.snapshot?.snapshot).toEqual(second);
    expect(Object.isFrozen(harness.client.state.snapshot)).toBe(true);

    transport.receiveJson(snapshotDeltaMessage(second, third, 2, 3, 36));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 3, tick: 36 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(third);

    transport.receiveJson(snapshotMessage(4, 48, { snapshot: fourth }));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 4, tick: 48 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(fourth);
    const enableFrames = parseFrames(transport).filter(
      (frame) =>
        typeof frame === 'object' &&
        frame !== null &&
        'type' in frame &&
        frame.type === 'enable_snapshot_delta',
    );
    expect(enableFrames).toHaveLength(1);
  });

  it('does not send the capability frame to a legacy server that did not advertise it', async () => {
    const harness = makeHarness();
    const { pending, transport } = await openToWelcome(harness);
    await pending;
    expect(parseFrames(transport)).toEqual([{ type: 'auth', ticket: TICKET_SECRET }]);
  });

  it('ignores missing-base, corrupt, invalid-result and stale deltas and recovers on a keyframe', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    const first = fullKernel(12, { score: [0, 0] });
    const second = fullKernel(24, { score: [1, 0] });
    const third = fullKernel(36, { score: [2, 0] });
    const fourth = fullKernel(48, { score: [3, 0] });

    // No baseline yet: a standalone delta is ignored without failing the match.
    transport.receiveJson(snapshotDeltaMessage(first, second, 1, 2, 24));
    expect(harness.client.state.snapshot).toBeNull();
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.lastError).toBeNull();

    transport.receiveJson(snapshotMessage(1, 12, { snapshot: first }));
    expect(harness.client.state.snapshot?.seq).toBe(1);

    // A mismatched baseSeq is ignored; the last confirmed snapshot stays intact.
    transport.receiveJson(snapshotDeltaMessage(second, third, 2, 4, 36));
    expect(harness.client.state.snapshot?.seq).toBe(1);
    expect(harness.client.state.snapshot?.snapshot).toEqual(first);

    // A structurally malicious/prototype-polluting patch is a recoverable decode failure.
    const validRaw = JSON.stringify(snapshotDeltaMessage(first, second, 1, 2, 24));
    const maliciousRaw = validRaw.replace('"patch":{', '"patch":{"__proto__":{"polluted":true},');
    transport.receiveRaw(maliciousRaw);
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.snapshot?.seq).toBe(1);
    expect(harness.client.state.lastError).toBeNull();
    const probe: Record<string, unknown> = {};
    expect(probe.polluted).toBeUndefined();
    expect(Object.getPrototypeOf(probe)).toBe(Object.prototype);

    // A syntactically valid patch that reconstructs an invalid KernelSnapshot is ignored.
    transport.receiveJson({
      type: 'snapshot_delta',
      protocolVersion: 1,
      roomId: ROOM_ID,
      matchId: MATCH_ID,
      baseSeq: 1,
      seq: 2,
      tick: 24,
      serverTimeMs: Math.round((24 * 1000) / 180),
      patch: { v: 1, kind: 'patch', patch: { score: 'broken' } },
    });
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.snapshot?.seq).toBe(1);
    expect(harness.client.state.lastError).toBeNull();

    // A semantically incompatible patch (array operation against root object) is also ignored.
    transport.receiveJson({
      type: 'snapshot_delta',
      protocolVersion: 1,
      roomId: ROOM_ID,
      matchId: MATCH_ID,
      baseSeq: 1,
      seq: 2,
      tick: 24,
      serverTimeMs: Math.round((24 * 1000) / 180),
      patch: { v: 1, kind: 'patch', patch: { $a: { n: 0 } } },
    });
    expect(harness.client.state.snapshot?.seq).toBe(1);
    expect(harness.client.state.lastError).toBeNull();

    // Full keyframe resynchronizes the stream, then deltas resume from its seq.
    transport.receiveJson(snapshotMessage(2, 24, { snapshot: second }));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 2, tick: 24 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(second);
    transport.receiveJson(snapshotDeltaMessage(second, third, 2, 3, 36));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 3, tick: 36 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(third);

    // Stale seq delta is rejected as unexpected without rewinding the baseline.
    transport.receiveJson(snapshotDeltaMessage(first, second, 1, 2, 24));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 3, tick: 36 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(third);
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');

    transport.receiveJson(snapshotMessage(4, 48, { snapshot: fourth }));
    expect(harness.client.state.snapshot?.snapshot).toEqual(fourth);
    transport.receiveJson(matchEndMessage());
    expect(harness.client.state.status).toBe('ended');
    expect(harness.client.state.matchEnd?.finalSnapshot).toMatchObject({ tick: 180, finished: true });
  });
});

describe('OnlineMatchClient: prediction metadata contract', () => {
  async function openToMatchWithStart(
    harness: Harness,
    start: Record<string, unknown>,
  ): Promise<FakeTransport> {
    const { transport } = await openToRoom(harness);
    expect(harness.client.setReady(true).sent).toBe(true);
    transport.receiveJson(allReadyRoom());
    transport.receiveJson(matchReady());
    transport.receiveJson(start);
    expect(harness.client.state.status).toBe('in-match');
    return transport;
  }

  it('exposes a frozen simulation config and updates ack metadata from full and delta frames', async () => {
    const harness = makeHarness();
    const simulation = {
      seed: 0x12345678,
      matchId: 1,
      hero: 1,
      mode: 'duel',
      levelId: 'ridge',
      humans: [{ index: 0 }, { index: 1 }],
      modifiers: { seconds: 60, surge: { interval: 3, warning: 1, damage: 4, push: 40 } },
    };
    const transport = await openToMatchWithStart(harness, matchStart({ simulation }));
    const client = harness.client;
    expect(client.simulationConfig).toEqual(simulation);
    expect(client.simulationConfig).not.toBe(simulation);
    expect(client.state.match?.simulation).toBe(client.simulationConfig);
    expect(Object.isFrozen(client.simulationConfig)).toBe(true);
    expect(Object.isFrozen(client.simulationConfig?.humans)).toBe(true);
    expect(Object.isFrozen(client.simulationConfig?.humans?.[0])).toBe(true);
    expect(Object.isFrozen(client.simulationConfig?.modifiers)).toBe(true);
    expect(Object.isFrozen(client.simulationConfig?.modifiers?.surge)).toBe(true);
    expect(client.ackedInputSeq).toEqual({});
    expect(Object.isFrozen(client.ackedInputSeq)).toBe(true);

    const first = fullKernel(12, { score: [0, 0] });
    const second = fullKernel(24, { score: [1, 0] });
    const third = fullKernel(36, { score: [2, 0] });
    transport.receiveJson(snapshotMessage(1, 12, { snapshot: first, ackedInputSeq: { '0': 3, '1': 2 } }));
    expect(client.state.snapshot?.snapshot).toEqual(first);
    expect(client.ackedInputSeq).toEqual({ '0': 3, '1': 2 });
    expect(Object.isFrozen(client.ackedInputSeq)).toBe(true);
    expect(client.state.snapshot?.ackedInputSeq).toBe(client.ackedInputSeq);

    transport.receiveJson(
      snapshotDeltaMessage(first, second, 1, 2, 24, { ackedInputSeq: { '0': 4, '1': 2 } }),
    );
    expect(client.state.snapshot).toMatchObject({ seq: 2, tick: 24 });
    expect(client.state.snapshot?.snapshot).toEqual(second);
    expect(client.ackedInputSeq).toEqual({ '0': 4, '1': 2 });
    expect(Object.isFrozen(client.ackedInputSeq)).toBe(true);
    expect(client.state.snapshot?.ackedInputSeq).toBe(client.ackedInputSeq);

    // Malformed ack metadata makes the delta recoverably invalid and cannot advance ack.
    transport.receiveJson(snapshotDeltaMessage(second, third, 2, 3, 36, { ackedInputSeq: { '01': 9 } }));
    expect(client.state.status).toBe('in-match');
    expect(client.state.lastError).toBeNull();
    expect(client.state.snapshot).toMatchObject({ seq: 2, tick: 24 });
    expect(client.ackedInputSeq).toEqual({ '0': 4, '1': 2 });

    // Legacy full frames without ack neither erase the last known ack nor simulation.
    transport.receiveJson(snapshotMessage(3, 36, { snapshot: third }));
    expect(client.state.snapshot).toMatchObject({ seq: 3, tick: 36 });
    expect(client.state.snapshot?.snapshot).toEqual(third);
    expect(client.ackedInputSeq).toEqual({ '0': 4, '1': 2 });
    expect(client.state.snapshot?.ackedInputSeq).toBeUndefined();
    expect(client.simulationConfig).toEqual(simulation);
  });

  it('handles legacy servers without metadata and resets ack/config on new match or room leave', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    const client = harness.client;
    expect(client.simulationConfig).toBeNull();
    expect(client.ackedInputSeq).toEqual({});

    transport.receiveJson(snapshotMessage(1, 12, { ackedInputSeq: { '0': 1 } }));
    expect(client.ackedInputSeq).toEqual({ '0': 1 });

    const nextSimulation = {
      seed: 99,
      matchId: 1,
      mode: 'duel',
      levelId: 'ridge',
      hero: 0,
      humans: [{ index: 0 }, { index: 1 }],
    };
    transport.receiveJson(matchStart({ matchId: 'match-2', simulation: nextSimulation }));
    expect(client.state.status).toBe('in-match');
    expect(client.state.snapshot).toBeNull();
    expect(client.simulationConfig).toEqual(nextSimulation);
    expect(client.ackedInputSeq).toEqual({});

    transport.receiveJson(snapshotMessage(1, 12, { matchId: 'match-2' }));
    expect(client.simulationConfig).toEqual(nextSimulation);
    expect(client.ackedInputSeq).toEqual({});

    expect(client.leaveRoom()).toEqual({ sent: true });
    transport.receiveJson({ type: 'room_left', roomId: ROOM_ID });
    expect(client.state.status).toBe('lobby');
    expect(client.simulationConfig).toBeNull();
    expect(client.ackedInputSeq).toEqual({});
  });
});
