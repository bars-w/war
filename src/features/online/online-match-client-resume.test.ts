import { describe, expect, it } from 'vitest';

import type { KernelSnapshot } from '../battle/kernel/match-kernel';
import { OnlineMatchClient, type ConnectOptions, type OnlineTimerApi } from './online-match-client';
import { createSnapshotDelta } from './snapshot-delta';
import {
  TicketError,
  type IssuedMatchTicket,
  type MatchTicketProvider,
  type MatchTicketRequest,
  type ResumeTicket,
  type ResumeTicketProvider,
} from './tickets';
import type {
  OnlineTransport,
  OnlineTransportCloseEvent,
  OnlineTransportErrorEvent,
  OnlineTransportStatus,
} from './transport';

const SESSION_TOKEN = 'session-secret_abcdefghijklmnopqrstuvwxyz012345';
const TICKET_SECRET = 'ticket-secret_abcdefghijklmnopqrstuvwxyz012345';
const RESUME_TICKET_SECRET = 'resume-secret_abcdefghijklmnopqrstuvwxyz012345';
const SELF = 'guest-self';
const PEER = 'guest-peer';
const ROOM_ID = 'room-1';
const MATCH_ID = 'match-1';
const NOW = 1_000;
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

function allReadyRoom(): Record<string, unknown> {
  return roomState({
    participants: [
      { playerId: SELF, ready: true, leader: true },
      { playerId: PEER, ready: true, leader: false },
    ],
  });
}

function matchReady(): Record<string, unknown> {
  return {
    type: 'match_ready',
    roomId: ROOM_ID,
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
    rating: { status: 'applied' },
    ...overrides,
  };
}

function matchResumed(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'match_resumed',
    protocolVersion: 1,
    matchId: MATCH_ID,
    roomId: ROOM_ID,
    mode: 'duel',
    seat: 1,
    rulesetVersion: '1',
    inputClass: 'keyboard_mouse',
    tickRate: 180,
    seats: [
      { playerId: PEER, seat: 0 },
      { playerId: SELF, seat: 1 },
    ],
    reconnected: true,
    nextSeq: 1,
    snapshot: kernelSnapshot(40),
    ...overrides,
  };
}

function resumeTicket(overrides: Partial<ResumeTicket> = {}): ResumeTicket {
  return {
    ticket: RESUME_TICKET_SECRET,
    matchId: MATCH_ID,
    seat: 1,
    expiresAt: '2026-12-28T18:00:30.000Z',
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 10; index += 1) {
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

  delays(): number[] {
    return [...this.callbacks.values()].map((timer) => timer.delayMs);
  }

  fireDelay(delayMs: number): void {
    for (const [id, timer] of this.callbacks) {
      if (timer.delayMs !== delayMs) continue;
      this.callbacks.delete(id);
      timer.callback();
      return;
    }
    throw new Error(`No pending timer with delay ${delayMs}; pending: ${this.delays().join(',')}`);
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

  issue(sessionToken: string, request: MatchTicketRequest): Promise<IssuedMatchTicket> {
    this.calls.push({ sessionToken, request });
    return Promise.resolve({
      ticket: TICKET_SECRET,
      mode: request.mode,
      rulesetVersion: request.rulesetVersion,
      inputClass: request.inputClass,
      expiresAt: '2026-12-28T18:00:30.000Z',
    });
  }
}

class FakeResumeProvider implements ResumeTicketProvider {
  readonly calls: string[] = [];
  handler: (sessionToken: string) => Promise<ResumeTicket>;

  constructor(handler?: (sessionToken: string) => Promise<ResumeTicket>) {
    this.handler = handler ?? (() => Promise.resolve(resumeTicket()));
  }

  createResumeTicket(sessionToken: string): Promise<ResumeTicket> {
    this.calls.push(sessionToken);
    return this.handler(sessionToken);
  }
}

class FakeTransport implements OnlineTransport {
  status: OnlineTransportStatus = 'connecting';
  readonly sent: string[] = [];
  disposeCount = 0;
  failAuthSend = false;
  private readonly openListeners = new Set<() => void>();
  private readonly messageListeners = new Set<(data: string) => void>();
  private readonly closeListeners = new Set<(event: OnlineTransportCloseEvent) => void>();
  private readonly errorListeners = new Set<(event: OnlineTransportErrorEvent) => void>();
  // Deliberately retain every listener ever registered so tests can deliver
  // "late" events to a disposed/old transport and prove generation guards.
  private readonly everOpen: Array<() => void> = [];
  private readonly everMessage: Array<(data: string) => void> = [];
  private readonly everClose: Array<(event: OnlineTransportCloseEvent) => void> = [];
  private readonly everError: Array<(event: OnlineTransportErrorEvent) => void> = [];

  onOpen(listener: () => void): () => void {
    this.openListeners.add(listener);
    this.everOpen.push(listener);
    return () => this.openListeners.delete(listener);
  }

  onMessage(listener: (data: string) => void): () => void {
    this.messageListeners.add(listener);
    this.everMessage.push(listener);
    return () => this.messageListeners.delete(listener);
  }

  onClose(listener: (event: OnlineTransportCloseEvent) => void): () => void {
    this.closeListeners.add(listener);
    this.everClose.push(listener);
    return () => this.closeListeners.delete(listener);
  }

  onError(listener: (event: OnlineTransportErrorEvent) => void): () => void {
    this.errorListeners.add(listener);
    this.everError.push(listener);
    return () => this.errorListeners.delete(listener);
  }

  send(data: string): boolean {
    if (this.status !== 'open') return false;
    if (this.failAuthSend && data.includes('"type":"auth"')) return false;
    this.sent.push(data);
    return true;
  }

  close(code?: number, reason?: string): void {
    void code;
    void reason;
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

  receiveJson(payload: unknown): void {
    this.receiveRaw(JSON.stringify(payload));
  }

  receiveRaw(raw: string): void {
    for (const listener of [...this.messageListeners]) listener(raw);
  }

  failTransport(): void {
    this.status = 'closed';
    for (const listener of [...this.errorListeners]) listener({ message: 'transport error' });
  }

  remoteClose(code = 1006, reason = '', wasClean = false): void {
    this.status = 'closed';
    for (const listener of [...this.closeListeners]) listener({ code, reason, wasClean });
  }

  lateReceiveJson(payload: unknown): void {
    const raw = JSON.stringify(payload);
    for (const listener of [...this.everMessage]) listener(raw);
  }

  lateRemoteClose(code = 1006, reason = '', wasClean = false): void {
    for (const listener of [...this.everClose]) listener({ code, reason, wasClean });
  }

  lateError(): void {
    for (const listener of [...this.everError]) listener({ message: 'late transport error' });
  }
}

interface Harness {
  readonly client: OnlineMatchClient;
  readonly provider: FakeTicketProvider;
  readonly resume: FakeResumeProvider | null;
  readonly transports: FakeTransport[];
  readonly urls: string[];
  readonly timers: FakeTimers;
  readonly clock: { now: number };
}

interface HarnessOptions {
  readonly autoResume?: boolean;
  readonly resumeTimeoutMs?: number;
  readonly resumeRetryDelaysMs?: readonly number[];
  readonly noResumeProvider?: boolean;
  readonly inferResume?: boolean;
  readonly resumeHandler?: (sessionToken: string) => Promise<ResumeTicket>;
  readonly transportFactory?: (url: string) => OnlineTransport;
}

function makeHarness(options: HarnessOptions = {}): Harness {
  const provider = new FakeTicketProvider();
  const resume = options.noResumeProvider === true ? null : new FakeResumeProvider(options.resumeHandler);
  if (resume !== null && options.inferResume === true) {
    const combined = provider as FakeTicketProvider & ResumeTicketProvider;
    combined.createResumeTicket = (sessionToken) => resume.createResumeTicket(sessionToken);
  }
  const transports: FakeTransport[] = [];
  const urls: string[] = [];
  const timers = new FakeTimers();
  const clock = { now: NOW };
  const client = new OnlineMatchClient({
    transportFactory: (url) => {
      urls.push(url);
      if (options.transportFactory !== undefined) return options.transportFactory(url);
      const transport = new FakeTransport();
      transports.push(transport);
      return transport;
    },
    ticketProvider: provider,
    ...(resume !== null && options.inferResume !== true ? { resumeTicketProvider: resume } : {}),
    timers,
    nowMs: () => clock.now,
    ...(options.autoResume !== undefined ? { autoResume: options.autoResume } : {}),
    ...(options.resumeTimeoutMs !== undefined ? { resumeTimeoutMs: options.resumeTimeoutMs } : {}),
    ...(options.resumeRetryDelaysMs !== undefined
      ? { resumeRetryDelaysMs: options.resumeRetryDelaysMs }
      : {}),
  });
  return { client, provider, resume, transports, urls, timers, clock };
}

function resumeOf(harness: Harness): FakeResumeProvider {
  if (harness.resume === null) throw new Error('missing fake resume provider');
  return harness.resume;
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

async function openToMatch(harness: Harness): Promise<{ readonly transport: FakeTransport }> {
  const { transport } = await openToLobby(harness);
  expect(harness.client.join({ mode: 'duel', inputClass: 'keyboard_mouse' }).sent).toBe(true);
  transport.receiveJson(roomState());
  expect(harness.client.setReady(true).sent).toBe(true);
  transport.receiveJson(allReadyRoom());
  transport.receiveJson(matchReady());
  transport.receiveJson(matchStart());
  expect(harness.client.state.status).toBe('in-match');
  return { transport };
}

describe('OnlineMatchClient: automatic resume of an active match', () => {
  it('gets a resume ticket, authenticates on a fresh transport and continues from match_resumed/nextSeq', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToMatch(harness);
    harness.clock.now = NOW;
    expect(harness.client.sendInput({ move: 1, fire: true })).toEqual({ sent: true, seq: 1 });
    const firstFramesBeforeResume = first.sent.length;
    first.receiveJson(snapshotMessage(2, 24));
    const lastSnapshot = harness.client.state.snapshot;
    expect(lastSnapshot?.tick).toBe(24);
    const resume = resumeOf(harness);
    expect(resume.calls).toHaveLength(0);

    first.remoteClose(1006, 'network_lost', false);

    expect(harness.client.state).toMatchObject({
      status: 'in-match',
      reconnecting: true,
      reconnectDeadlineAt: NOW + 10_000,
      resumeAttempt: 1,
      lastError: null,
      selfPlayerId: SELF,
      selfSeat: 1,
      disconnectedPlayerIds: [],
    });
    expect(harness.client.state.snapshot).toBe(lastSnapshot);
    expect(first.disposeCount).toBe(1);
    expect(resume.calls).toEqual([SESSION_TOKEN]);
    expect(harness.timers.delays()).toEqual([10_000]);
    expect(harness.transports).toHaveLength(1);
    expect(JSON.stringify(harness.client.state)).not.toContain(SESSION_TOKEN);
    expect(JSON.stringify(harness.client.state)).not.toContain(RESUME_TICKET_SECRET);

    await flushMicrotasks();
    expect(harness.transports).toHaveLength(2);
    const second = transportAt(harness, 1);
    expect(harness.urls).toEqual(['ws://online.test/ws', 'ws://online.test/ws']);
    expect(second.sent).toEqual([]);
    second.openSocket();
    expect(parseFrames(second)).toEqual([{ type: 'auth', ticket: RESUME_TICKET_SECRET }]);
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.reconnecting).toBe(true);
    expect(harness.client.state.snapshot).toBe(lastSnapshot);
    // The candidate socket is not allowed to send input before match_resumed.
    expect(harness.client.sendInput({ move: 1 })).toEqual({
      sent: false,
      reason: 'transport_not_open',
    });
    expect(second.sent).toHaveLength(1);

    // Late events delivered to the old transport must be ignored entirely.
    first.lateReceiveJson(snapshotMessage(99, 999));
    first.lateReceiveJson(matchEndMessage());
    first.lateReceiveJson({
      type: 'participant_disconnected',
      playerId: PEER,
      seat: 0,
      graceMs: 10_000,
      reconnectDeadlineMs: 123,
    });
    first.lateRemoteClose(4001, 'session_replaced', true);
    first.lateError();
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.reconnecting).toBe(true);
    expect(harness.client.state.matchEnd).toBeNull();
    expect(harness.client.state.snapshot).toBe(lastSnapshot);
    expect(harness.client.state.disconnectedPlayerIds).toEqual([]);
    expect(harness.client.state.selfSeat).toBe(1);

    second.receiveJson(
      matchResumed({
        seats: [
          { playerId: SELF, seat: 1 },
          { playerId: PEER, seat: 0 },
        ],
        snapshot: kernelSnapshot(40),
      }),
    );
    const resumed = harness.client.state;
    expect(resumed.status).toBe('in-match');
    expect(resumed.reconnecting).toBe(false);
    expect(resumed.reconnectDeadlineAt).toBeNull();
    expect(resumed.resumeAttempt).toBe(0);
    expect(resumed.lastError).toBeNull();
    expect(resumed.selfPlayerId).toBe(SELF);
    expect(resumed.selfSeat).toBe(1);
    expect(resumed.welcome).toMatchObject({ playerId: SELF, connectionId: 'conn-self' });
    expect(resumed.match).toMatchObject({
      type: 'match_start',
      protocolVersion: 1,
      matchId: MATCH_ID,
      roomId: ROOM_ID,
      mode: 'duel',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
      tickRate: 180,
      seats: [
        { playerId: SELF, seat: 1 },
        { playerId: PEER, seat: 0 },
      ],
    });
    expect(resumed.snapshot).toMatchObject({
      type: 'snapshot',
      roomId: ROOM_ID,
      matchId: MATCH_ID,
      seq: 2,
      tick: 40,
      snapshot: { tick: 40 },
    });
    expect(resumed.participantConnections).toEqual([
      { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
      { playerId: PEER, seat: 0, connected: true, graceMs: null, reconnectDeadlineMs: null },
    ]);
    expect(resumed.disconnectedPlayerIds).toEqual([]);
    expect(harness.timers.callbacks.size).toBe(0);
    expect(JSON.stringify(resumed)).not.toContain(SESSION_TOKEN);
    expect(JSON.stringify(resumed)).not.toContain(RESUME_TICKET_SECRET);
    expect(JSON.stringify(resumed)).not.toContain(TICKET_SECRET);

    // Same clock tick as before the drop: throttle state was reset too.
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 1 });
    expect(parseFrames(second).at(-1)).toEqual({ type: 'input', seq: 1, input: { move: 1 } });
    expect(first.sent).toHaveLength(firstFramesBeforeResume);
    harness.clock.now += 100;
    expect(harness.client.sendInput({ move: 0.5 })).toEqual({ sent: true, seq: 2 });
    expect(parseFrames(second).at(-1)).toEqual({ type: 'input', seq: 2, input: { move: 0.5 } });

    // Regular snapshots resume on the new socket with the server's global seq.
    second.receiveJson(snapshotMessage(3, 52));
    expect(harness.client.state.snapshot?.seq).toBe(3);
    expect(harness.client.state.snapshot?.snapshot.tick).toBe(52);
    first.lateReceiveJson(snapshotMessage(100, 1000));
    expect(harness.client.state.snapshot?.seq).toBe(3);

    second.receiveJson(matchEndMessage());
    expect(harness.client.state.status).toBe('ended');
    expect(harness.client.state.matchEnd?.rating.status).toBe('applied');
    expect(harness.client.state.reconnecting).toBe(false);
    expect(harness.client.state.lastError).toBeNull();
    expect(harness.timers.callbacks.size).toBe(0);
    expect(resume.calls).toHaveLength(1);
    expect(first.disposeCount).toBe(1);
  });

  it('honours a non-default nextSeq, preserves a missing snapshot until resume and accepts the first snapshot', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToMatch(harness);
    expect(harness.client.state.snapshot).toBeNull();

    first.remoteClose();
    expect(harness.client.state).toMatchObject({ status: 'in-match', reconnecting: true });
    expect(harness.client.state.snapshot).toBeNull();
    await flushMicrotasks();
    const second = transportAt(harness, 1);
    second.openSocket();
    second.receiveJson(matchResumed({ nextSeq: 5, snapshot: kernelSnapshot(55) }));

    expect(harness.client.state.snapshot).toMatchObject({ seq: 0, tick: 55, snapshot: { tick: 55 } });
    expect(harness.client.sendInput({ move: 1 })).toEqual({ sent: true, seq: 5 });
    harness.clock.now = NOW + 100;
    expect(harness.client.sendInput({ move: 0 })).toEqual({ sent: true, seq: 6 });
    expect(parseFrames(second).slice(1)).toEqual([
      { type: 'input', seq: 5, input: { move: 1 } },
      { type: 'input', seq: 6, input: { move: 0 } },
    ]);
    second.receiveJson(snapshotMessage(1, 67));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 1, tick: 67 });
    expect(harness.client.state.lastError).toBeNull();
  });

  it('infers createResumeTicket from ticketProvider when no explicit resume provider is passed', async () => {
    const harness = makeHarness({ inferResume: true });
    const { transport: first } = await openToMatch(harness);
    const resume = resumeOf(harness);
    first.remoteClose();
    expect(harness.client.state.reconnecting).toBe(true);
    expect(resume.calls).toEqual([SESSION_TOKEN]);
    await flushMicrotasks();
    const second = transportAt(harness, 1);
    second.openSocket();
    expect(parseFrames(second)).toEqual([{ type: 'auth', ticket: RESUME_TICKET_SECRET }]);
    second.receiveJson(matchResumed());
    expect(harness.client.state).toMatchObject({ status: 'in-match', reconnecting: false, resumeAttempt: 0 });
    expect(harness.client.state.snapshot?.tick).toBe(40);
  });

  it('retries 503, network, transport error and early-close failures with backoff until resume succeeds', async () => {
    const harness = makeHarness({
      resumeTimeoutMs: 10_000,
      resumeRetryDelaysMs: [150, 300, 600, 1000, 1500],
    });
    const { transport: first } = await openToMatch(harness);
    const resume = resumeOf(harness);
    const outcomes: Array<() => Promise<ResumeTicket>> = [
      () => Promise.reject(new TicketError('tickets_unavailable', 503)),
      () => Promise.reject(new TicketError('network_error', null)),
      () => Promise.resolve(resumeTicket()),
      () => Promise.resolve(resumeTicket()),
      () => Promise.resolve(resumeTicket()),
    ];
    resume.handler = () => {
      const outcome = outcomes[resume.calls.length - 1];
      if (outcome === undefined) return Promise.reject(new Error('unexpected resume call'));
      return outcome();
    };

    first.remoteClose(1006, 'lost', false);
    await flushMicrotasks();
    expect(harness.client.state).toMatchObject({
      status: 'in-match',
      reconnecting: true,
      resumeAttempt: 1,
      lastError: null,
    });
    expect(harness.timers.delays()).toEqual([10_000, 150]);
    expect(harness.transports).toHaveLength(1);

    harness.timers.fireDelay(150);
    await flushMicrotasks();
    expect(harness.client.state).toMatchObject({ reconnecting: true, resumeAttempt: 2, lastError: null });
    expect(harness.timers.delays()).toEqual([10_000, 300]);
    expect(resume.calls).toHaveLength(2);
    expect(harness.transports).toHaveLength(1);

    harness.timers.fireDelay(300);
    await flushMicrotasks();
    expect(harness.client.state).toMatchObject({ reconnecting: true, resumeAttempt: 3, lastError: null });
    expect(harness.transports).toHaveLength(2);
    const firstCandidate = transportAt(harness, 1);
    expect(firstCandidate.sent).toEqual([]);
    firstCandidate.failTransport();
    await flushMicrotasks();
    expect(firstCandidate.disposeCount).toBe(1);
    expect(harness.client.state).toMatchObject({ reconnecting: true, resumeAttempt: 3, lastError: null });
    expect(harness.timers.delays()).toEqual([10_000, 600]);

    harness.timers.fireDelay(600);
    await flushMicrotasks();
    expect(harness.client.state).toMatchObject({ reconnecting: true, resumeAttempt: 4, lastError: null });
    expect(harness.transports).toHaveLength(3);
    const secondCandidate = transportAt(harness, 2);
    secondCandidate.openSocket();
    expect(parseFrames(secondCandidate)).toEqual([{ type: 'auth', ticket: RESUME_TICKET_SECRET }]);
    secondCandidate.remoteClose(1006, 'dropped_again', false);
    await flushMicrotasks();
    expect(secondCandidate.disposeCount).toBe(1);
    expect(harness.client.state).toMatchObject({ reconnecting: true, resumeAttempt: 4, lastError: null });
    expect(harness.timers.delays()).toEqual([10_000, 1000]);

    harness.timers.fireDelay(1000);
    await flushMicrotasks();
    expect(harness.client.state).toMatchObject({ reconnecting: true, resumeAttempt: 5, lastError: null });
    expect(harness.transports).toHaveLength(4);
    const thirdCandidate = transportAt(harness, 3);
    thirdCandidate.openSocket();
    thirdCandidate.receiveJson(matchResumed({ snapshot: kernelSnapshot(80) }));
    expect(harness.client.state).toMatchObject({
      status: 'in-match',
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      lastError: null,
    });
    expect(harness.client.state.snapshot?.tick).toBe(80);
    expect(harness.timers.callbacks.size).toBe(0);
    expect(resume.calls).toHaveLength(5);
    expect(resume.calls.every((token) => token === SESSION_TOKEN)).toBe(true);

    // Stale late events from failed candidates cannot affect the restored match.
    firstCandidate.lateReceiveJson(matchResumed({ snapshot: kernelSnapshot(999) }));
    secondCandidate.lateReceiveJson(matchEndMessage());
    secondCandidate.lateError();
    expect(harness.client.state).toMatchObject({ status: 'in-match', reconnecting: false });
    expect(harness.client.state.matchEnd).toBeNull();
    expect(harness.client.state.snapshot?.tick).toBe(80);
  });

  it('fails terminally on no_active_match and unauthorized without further retries, then allows explicit connect', async () => {
    for (const [code, httpStatus] of [
      ['no_active_match', 404],
      ['unauthorized', 401],
    ] as const) {
      const harness = makeHarness({
        resumeHandler: () => Promise.reject(new TicketError(code, httpStatus)),
      });
      const { transport: first } = await openToMatch(harness);
      first.remoteClose();
      expect(harness.client.state.reconnecting).toBe(true);
      await flushMicrotasks();
      expect(harness.client.state.status).toBe('failed');
      expect(harness.client.state.lastError).toMatchObject({
        code,
        source: 'ticket',
        httpStatus,
        retryable: false,
      });
      expect(harness.client.state.reconnecting).toBe(false);
      expect(harness.client.state.reconnectDeadlineAt).toBeNull();
      expect(harness.client.state.resumeAttempt).toBe(0);
      expect(harness.client.state.disconnectedPlayerIds).toEqual([]);
      expect(resumeOf(harness).calls).toHaveLength(1);
      expect(harness.transports).toHaveLength(1);
      expect(harness.timers.callbacks.size).toBe(0);
      expect(JSON.stringify(harness.client.state)).not.toContain(SESSION_TOKEN);
      expect(harness.client.state.lastError?.message ?? '').not.toContain(SESSION_TOKEN);
      harness.timers.fireAll();
      await flushMicrotasks();
      expect(harness.transports).toHaveLength(1);
      expect(resumeOf(harness).calls).toHaveLength(1);

      const reconnect = harness.client.connect(CONNECT);
      expect(harness.client.state.status).toBe('ticketing');
      expect(harness.client.state.lastError).toBeNull();
      await flushMicrotasks();
      expect(harness.transports).toHaveLength(2);
      const fresh = transportAt(harness, 1);
      fresh.openSocket();
      fresh.receiveJson(WELCOME);
      await expect(reconnect).resolves.toMatchObject({ playerId: SELF });
      expect(harness.client.state.status).toBe('lobby');
      expect(harness.client.state.reconnecting).toBe(false);
    }
  });

  it('fails terminally on invalid resume ticket, auth rejection, malformed match_resumed and candidate 4001', async () => {
    // Invalid ticket scope from the resume provider: terminal, no retry.
    const invalid = makeHarness({
      resumeHandler: () => Promise.resolve(resumeTicket({ matchId: 'match-other' })),
    });
    const { transport: invalidFirst } = await openToMatch(invalid);
    invalidFirst.remoteClose();
    await flushMicrotasks();
    expect(invalid.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      resumeAttempt: 0,
      lastError: { code: 'invalid_response', source: 'ticket', retryable: false },
    });
    expect(resumeOf(invalid).calls).toHaveLength(1);
    expect(invalid.timers.callbacks.size).toBe(0);

    // Wrong seat in the ticket is invalid too.
    const wrongSeat = makeHarness({
      resumeHandler: () => Promise.resolve(resumeTicket({ seat: 0 })),
    });
    const { transport: wrongSeatFirst } = await openToMatch(wrongSeat);
    wrongSeatFirst.remoteClose();
    await flushMicrotasks();
    expect(wrongSeat.client.state.lastError?.code).toBe('invalid_response');
    expect(wrongSeat.transports).toHaveLength(1);

    // Server auth rejection stops immediately with a typed resume_failed.
    const rejected = makeHarness();
    const { transport: rejectedFirst } = await openToMatch(rejected);
    rejectedFirst.remoteClose();
    await flushMicrotasks();
    const rejectedCandidate = transportAt(rejected, 1);
    rejectedCandidate.openSocket();
    rejectedCandidate.receiveJson({ type: 'error', code: 'auth_failed' });
    expect(rejected.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      resumeAttempt: 0,
      lastError: { code: 'resume_failed', source: 'server', retryable: false },
    });
    expect(rejected.client.state.lastError?.message).toContain('auth_failed');
    expect(rejected.client.state.lastError?.message).not.toContain(RESUME_TICKET_SECRET);
    expect(rejectedCandidate.disposeCount).toBe(1);
    expect(rejected.timers.callbacks.size).toBe(0);
    expect(resumeOf(rejected).calls).toHaveLength(1);
    rejectedCandidate.lateReceiveJson(matchResumed());
    expect(rejected.client.state.status).toBe('failed');

    // Malformed match_resumed frame on the candidate is terminal as well.
    const malformed = makeHarness();
    const { transport: malformedFirst } = await openToMatch(malformed);
    malformedFirst.remoteClose();
    await flushMicrotasks();
    const malformedCandidate = transportAt(malformed, 1);
    malformedCandidate.openSocket();
    malformedCandidate.receiveJson({ ...matchResumed(), snapshot: {} });
    expect(malformed.client.state).toMatchObject({
      status: 'failed',
      lastError: { code: 'resume_failed', source: 'server', retryable: false },
    });
    expect(malformed.timers.callbacks.size).toBe(0);
    expect(malformedCandidate.disposeCount).toBe(1);

    // A fresh resume socket closed with 4001 (replaced) must not fight back.
    const replaced = makeHarness();
    const { transport: replacedFirst } = await openToMatch(replaced);
    replacedFirst.remoteClose();
    await flushMicrotasks();
    const replacedCandidate = transportAt(replaced, 1);
    replacedCandidate.openSocket();
    replacedCandidate.remoteClose(4001, 'session_replaced', true);
    expect(replaced.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      lastError: { code: 'resume_failed', source: 'transport', closeCode: 4001, retryable: false },
    });
    expect(replaced.timers.callbacks.size).toBe(0);
    expect(resumeOf(replaced).calls).toHaveLength(1);
    expect(replaced.transports).toHaveLength(2);
  });

  it('times out a stuck ticket request or silent candidate and ignores late async results', async () => {
    let resolveTicket: ((ticket: ResumeTicket) => void) | undefined;
    const pending = new Promise<ResumeTicket>((resolve) => {
      resolveTicket = resolve;
    });
    const harness = makeHarness({ resumeTimeoutMs: 10_000, resumeHandler: () => pending });
    const { transport: first } = await openToMatch(harness);
    first.remoteClose();
    expect(harness.client.state).toMatchObject({ status: 'in-match', reconnecting: true, resumeAttempt: 1 });
    expect(harness.timers.delays()).toEqual([10_000]);
    harness.timers.fireDelay(10_000);
    expect(harness.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      lastError: { code: 'resume_timeout', source: 'client', retryable: false },
    });
    expect(harness.timers.callbacks.size).toBe(0);
    expect(harness.transports).toHaveLength(1);
    expect(resumeOf(harness).calls).toHaveLength(1);
    if (resolveTicket === undefined) throw new Error('resume ticket deferred was not created');
    resolveTicket(resumeTicket());
    await flushMicrotasks();
    expect(harness.transports).toHaveLength(1);
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError?.code).toBe('resume_timeout');

    // Candidate connected and authenticated but never answers match_resumed.
    const silent = makeHarness({ resumeTimeoutMs: 10_000 });
    const { transport: silentFirst } = await openToMatch(silent);
    silentFirst.remoteClose();
    await flushMicrotasks();
    const candidate = transportAt(silent, 1);
    candidate.openSocket();
    expect(parseFrames(candidate)).toEqual([{ type: 'auth', ticket: RESUME_TICKET_SECRET }]);
    expect(silent.timers.delays()).toEqual([10_000]);
    silent.timers.fireDelay(10_000);
    expect(silent.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      lastError: { code: 'resume_timeout', source: 'client' },
    });
    expect(candidate.disposeCount).toBe(1);
    expect(silent.timers.callbacks.size).toBe(0);
    candidate.lateReceiveJson(matchResumed());
    expect(silent.client.state.status).toBe('failed');
    expect(silent.client.state.match).not.toBeNull();

    // Timeout while waiting for a retry cancels the pending backoff timer.
    const retrying = makeHarness({
      resumeTimeoutMs: 10_000,
      resumeHandler: () => Promise.reject(new TicketError('network_error', null)),
    });
    const { transport: retryFirst } = await openToMatch(retrying);
    retryFirst.remoteClose();
    await flushMicrotasks();
    expect(retrying.timers.delays()).toEqual([10_000, 150]);
    retrying.timers.fireDelay(10_000);
    expect(retrying.client.state.lastError?.code).toBe('resume_timeout');
    expect(retrying.timers.callbacks.size).toBe(0);
    expect(retrying.transports).toHaveLength(1);
    expect(resumeOf(retrying).calls).toHaveLength(1);
  });

  it('cancels resume timers on disconnect, dispose and leave without opening another transport', async () => {
    for (const action of ['disconnect', 'dispose', 'leave'] as const) {
      let resolveTicket: ((ticket: ResumeTicket) => void) | undefined;
      const pending = new Promise<ResumeTicket>((resolve) => {
        resolveTicket = resolve;
      });
      const harness = makeHarness({ resumeHandler: () => pending });
      const { transport: first } = await openToMatch(harness);
      first.remoteClose();
      expect(harness.client.state.reconnecting).toBe(true);
      expect(resumeOf(harness).calls).toHaveLength(1);
      expect(harness.timers.callbacks.size).toBe(1);

      if (action === 'disconnect') harness.client.disconnect();
      else if (action === 'dispose') harness.client.dispose();
      else expect(harness.client.leaveRoom()).toEqual({ sent: false, reason: 'transport_not_open' });

      expect(harness.client.state.status).toBe('idle');
      expect(harness.client.state.reconnecting).toBe(false);
      expect(harness.client.state.match).toBeNull();
      expect(harness.timers.callbacks.size).toBe(0);
      expect(harness.transports).toHaveLength(1);
      if (resolveTicket === undefined) throw new Error('resume ticket deferred was not created');
      resolveTicket(resumeTicket());
      await flushMicrotasks();
      expect(harness.transports).toHaveLength(1);
      expect(resumeOf(harness).calls).toHaveLength(1);
      expect(harness.timers.callbacks.size).toBe(0);
      expect(harness.client.state.status).toBe('idle');
      harness.timers.fireAll();
      await flushMicrotasks();
      expect(harness.transports).toHaveLength(1);
    }
  });

  it('leave during reconnect disposes an already-created candidate and blocks late match_resumed', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToMatch(harness);
    first.remoteClose();
    await flushMicrotasks();
    const candidate = transportAt(harness, 1);
    candidate.openSocket();
    expect(harness.client.state.reconnecting).toBe(true);
    expect(harness.client.leaveRoom()).toEqual({ sent: false, reason: 'transport_not_open' });
    expect(candidate.disposeCount).toBe(1);
    expect(harness.client.state.status).toBe('idle');
    expect(harness.client.state.reconnecting).toBe(false);
    expect(harness.timers.callbacks.size).toBe(0);
    candidate.lateReceiveJson(matchResumed());
    first.lateReceiveJson(matchEndMessage());
    expect(harness.client.state.status).toBe('idle');
    expect(harness.client.state.matchEnd).toBeNull();
    expect(harness.transports).toHaveLength(2);
  });

  it('explicit leave before a socket drop suppresses auto-resume even if the socket fails before room_left', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    expect(harness.client.leaveRoom()).toEqual({ sent: true });
    expect(parseFrames(transport).at(-1)).toEqual({ type: 'leave' });
    transport.remoteClose(1006, 'lost_after_leave', false);
    expect(harness.client.state.status).toBe('failed');
    expect(harness.client.state.lastError?.code).toBe('socket_closed');
    expect(harness.client.state.reconnecting).toBe(false);
    expect(resumeOf(harness).calls).toHaveLength(0);
    expect(harness.timers.callbacks.size).toBe(0);
    expect(harness.transports).toHaveLength(1);
  });

  it('does not auto-resume lobby disconnects, after match_end, when disabled or without a provider', async () => {
    // Lobby drop: ordinary terminal failure, no resume ticket.
    const lobby = makeHarness();
    const { transport: lobbySocket } = await openToLobby(lobby);
    lobbySocket.remoteClose(1006, '', false);
    expect(lobby.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      lastError: { code: 'socket_closed', closeCode: 1006 },
    });
    expect(resumeOf(lobby).calls).toHaveLength(0);
    expect(lobby.timers.callbacks.size).toBe(0);
    expect(lobby.transports).toHaveLength(1);

    // Explicitly disabled.
    const disabled = makeHarness({ autoResume: false });
    const { transport: disabledSocket } = await openToMatch(disabled);
    disabledSocket.remoteClose();
    expect(disabled.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      lastError: { code: 'socket_closed', source: 'transport', retryable: true },
    });
    expect(resumeOf(disabled).calls).toHaveLength(0);
    expect(disabled.timers.callbacks.size).toBe(0);
    expect(disabled.transports).toHaveLength(1);

    // Legacy provider without createResumeTicket + default autoResume: legacy terminal failure.
    const missing = makeHarness({ noResumeProvider: true });
    const { transport: missingSocket } = await openToMatch(missing);
    missingSocket.remoteClose();
    expect(missing.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      lastError: { code: 'socket_closed' },
    });
    expect(missing.timers.callbacks.size).toBe(0);
    expect(missing.transports).toHaveLength(1);

    // Explicit autoResume:true without any provider is an honest configuration failure.
    const explicit = makeHarness({ noResumeProvider: true, autoResume: true });
    const { transport: explicitSocket } = await openToMatch(explicit);
    explicitSocket.remoteClose();
    expect(explicit.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      lastError: { code: 'resume_unavailable', source: 'client', retryable: false },
    });
    expect(explicit.timers.callbacks.size).toBe(0);
    expect(explicit.transports).toHaveLength(1);

    // Active socket replaced by another connection (4001): fail, never fight back.
    const replaced = makeHarness();
    const { transport: replacedSocket } = await openToMatch(replaced);
    replacedSocket.remoteClose(4001, 'session_replaced', true);
    expect(replaced.client.state).toMatchObject({
      status: 'failed',
      reconnecting: false,
      lastError: { code: 'session_replaced', source: 'transport', closeCode: 4001, retryable: false },
    });
    expect(resumeOf(replaced).calls).toHaveLength(0);
    expect(replaced.timers.callbacks.size).toBe(0);
    expect(replaced.transports).toHaveLength(1);

    // Completed match: closing the socket afterwards never starts a resume cycle.
    const ended = makeHarness();
    const { transport: endedSocket } = await openToMatch(ended);
    endedSocket.receiveJson(matchEndMessage());
    expect(ended.client.state.status).toBe('ended');
    const finalEnd = ended.client.state.matchEnd;
    endedSocket.remoteClose(1006, 'closed_after_end', false);
    expect(ended.client.state.status).toBe('failed');
    expect(ended.client.state.reconnecting).toBe(false);
    expect(ended.client.state.lastError?.code).toBe('socket_closed');
    expect(ended.client.state.matchEnd).toBe(finalEnd);
    expect(resumeOf(ended).calls).toHaveLength(0);
    expect(ended.timers.callbacks.size).toBe(0);
    expect(ended.transports).toHaveLength(1);
  });

  it('updates peer connection state from participant events without touching status, selfSeat or snapshot', async () => {
    const harness = makeHarness();
    const { transport } = await openToMatch(harness);
    transport.receiveJson(snapshotMessage(1, 12));
    const snapshot = harness.client.state.snapshot;
    expect(harness.client.state.participantConnections).toEqual([
      { playerId: PEER, seat: 0, connected: true, graceMs: null, reconnectDeadlineMs: null },
      { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
    ]);
    expect(harness.client.state.disconnectedPlayerIds).toEqual([]);

    transport.receiveJson({
      type: 'participant_disconnected',
      playerId: PEER,
      seat: 0,
      graceMs: 10_000,
      reconnectDeadlineMs: 1_797_000_010_000,
    });
    let state = harness.client.state;
    expect(state).toMatchObject({
      status: 'in-match',
      selfSeat: 1,
      selfPlayerId: SELF,
      reconnecting: false,
      disconnectedPlayerIds: [PEER],
      lastError: null,
    });
    expect(state.snapshot).toBe(snapshot);
    expect(state.participantConnections).toEqual([
      {
        playerId: PEER,
        seat: 0,
        connected: false,
        graceMs: 10_000,
        reconnectDeadlineMs: 1_797_000_010_000,
      },
      { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
    ]);
    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(state.participantConnections)).toBe(true);
    expect(Object.isFrozen(state.disconnectedPlayerIds)).toBe(true);
    expect(Object.isFrozen(state.participantConnections?.[0])).toBe(true);

    // Duplicate disconnect keeps a single entry per seat.
    transport.receiveJson({
      type: 'participant_disconnected',
      playerId: PEER,
      seat: 0,
      graceMs: 10_000,
      reconnectDeadlineMs: 1_797_000_010_500,
    });
    expect(harness.client.state.disconnectedPlayerIds).toEqual([PEER]);
    expect(harness.client.state.participantConnections?.[0]?.reconnectDeadlineMs).toBe(1_797_000_010_500);

    transport.receiveJson({ type: 'participant_reconnected', playerId: PEER, seat: 0 });
    state = harness.client.state;
    expect(state).toMatchObject({
      status: 'in-match',
      selfSeat: 1,
      reconnecting: false,
      disconnectedPlayerIds: [],
      lastError: null,
    });
    expect(state.snapshot).toBe(snapshot);
    expect(state.participantConnections).toEqual([
      { playerId: PEER, seat: 0, connected: true, graceMs: null, reconnectDeadlineMs: null },
      { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
    ]);

    // Events for a seat/player mismatch are rejected as unexpected without mutating presence.
    transport.receiveJson({ type: 'participant_reconnected', playerId: PEER, seat: 1 });
    expect(harness.client.state.lastError?.code).toBe('unexpected_message');
    expect(harness.client.state.participantConnections).toEqual([
      { playerId: PEER, seat: 0, connected: true, graceMs: null, reconnectDeadlineMs: null },
      { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
    ]);
    transport.receiveJson({
      type: 'participant_disconnected',
      playerId: PEER,
      seat: 0,
      graceMs: 10_000,
      reconnectDeadlineMs: 1,
    });
    transport.receiveJson(matchEndMessage());
    expect(harness.client.state.status).toBe('ended');
    expect(harness.client.state.disconnectedPlayerIds).toEqual([]);
    expect(harness.client.state.participantConnections).toEqual([]);
  });

  it('accepts match_end on the current replacement socket during reconnect and cancels the cycle', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToMatch(harness);
    first.remoteClose();
    await flushMicrotasks();
    expect(harness.client.state.reconnecting).toBe(true);
    expect(harness.timers.delays()).toEqual([10_000]);
    const candidate = transportAt(harness, 1);
    // Old socket cannot finish the match while the resume cycle is active.
    first.lateReceiveJson(matchEndMessage());
    expect(harness.client.state).toMatchObject({ status: 'in-match', reconnecting: true });
    expect(harness.client.state.matchEnd).toBeNull();

    candidate.openSocket();
    candidate.receiveJson(matchEndMessage({ reason: 'forfeit', outcome: 'B', winnerPlayerIds: [PEER] }));
    const state = harness.client.state;
    expect(state.status).toBe('ended');
    expect(state.reconnecting).toBe(false);
    expect(state.reconnectDeadlineAt).toBeNull();
    expect(state.resumeAttempt).toBe(0);
    expect(state.matchEnd).toMatchObject({ reason: 'forfeit', outcome: 'B', winnerPlayerIds: [PEER] });
    expect(state.participantConnections).toEqual([]);
    expect(state.disconnectedPlayerIds).toEqual([]);
    expect(harness.timers.callbacks.size).toBe(0);
    expect(harness.transports).toHaveLength(2);
    expect(resumeOf(harness).calls).toHaveLength(1);
  });

  it('validates resume options and never stores secrets in observable state', () => {
    const base = {
      transportFactory: () => new FakeTransport(),
      ticketProvider: new FakeTicketProvider(),
    };
    expect(() => new OnlineMatchClient({ ...base, resumeTimeoutMs: 0 })).toThrow(RangeError);
    expect(() => new OnlineMatchClient({ ...base, resumeTimeoutMs: -1 })).toThrow(RangeError);
    expect(() => new OnlineMatchClient({ ...base, resumeTimeoutMs: Number.NaN })).toThrow(RangeError);
    expect(() => new OnlineMatchClient({ ...base, resumeRetryDelaysMs: [] })).toThrow(RangeError);
    expect(() => new OnlineMatchClient({ ...base, resumeRetryDelaysMs: [-1] })).toThrow(RangeError);
    expect(() => new OnlineMatchClient({ ...base, resumeRetryDelaysMs: [Number.POSITIVE_INFINITY] })).toThrow(
      RangeError,
    );
    expect(() => new OnlineMatchClient({ ...base, autoResume: 'yes' as unknown as boolean })).toThrow(
      TypeError,
    );
    expect(
      () =>
        new OnlineMatchClient({
          ...base,
          resumeTicketProvider: {} as unknown as ResumeTicketProvider,
        }),
    ).toThrow(TypeError);
  });
});

describe('OnlineMatchClient: snapshot_delta baseline across resume', () => {
  it('keeps the resumed full snapshot until a regular keyframe re-enables deltas', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToMatch(harness);
    const before = kernelSnapshot(12, { score: [0, 0] }) as unknown as KernelSnapshot;
    first.receiveJson(snapshotMessage(3, 12, { snapshot: before }));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 3, tick: 12 });

    first.remoteClose();
    await flushMicrotasks();
    expect(harness.client.state.reconnecting).toBe(true);
    const second = transportAt(harness, 1);
    second.openSocket();
    const resumed = kernelSnapshot(40, { score: [1, 0] }) as unknown as KernelSnapshot;
    second.receiveJson(matchResumed({ snapshotDelta: true, snapshot: resumed }));
    expect(harness.client.state.status).toBe('in-match');
    expect(harness.client.state.reconnecting).toBe(false);
    expect(parseFrames(second)).toEqual([
      { type: 'auth', ticket: RESUME_TICKET_SECRET },
      { type: 'enable_snapshot_delta' },
    ]);
    expect(harness.client.state.snapshot).toMatchObject({ seq: 3, tick: 40 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(resumed);
    const resumedSnapshotState = harness.client.state.snapshot;

    const next = kernelSnapshot(52, { score: [2, 0] }) as unknown as KernelSnapshot;
    // Even a baseSeq equal to the synthetic resumed seq must not resume deltas;
    // the server contract sends a regular full keyframe first after resume.
    second.receiveJson({
      type: 'snapshot_delta',
      protocolVersion: 1,
      roomId: ROOM_ID,
      matchId: MATCH_ID,
      baseSeq: 3,
      seq: 4,
      tick: 52,
      serverTimeMs: Math.round((52 * 1000) / 180),
      patch: createSnapshotDelta(resumed, next),
    });
    expect(harness.client.state.snapshot).toBe(resumedSnapshotState);
    expect(harness.client.state.snapshot?.snapshot).toEqual(resumed);

    second.receiveJson(snapshotMessage(7, 52, { snapshot: next }));
    expect(harness.client.state.snapshot).toMatchObject({ seq: 7, tick: 52 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(next);

    const later = kernelSnapshot(64, { score: [3, 0] }) as unknown as KernelSnapshot;
    second.receiveJson({
      type: 'snapshot_delta',
      protocolVersion: 1,
      roomId: ROOM_ID,
      matchId: MATCH_ID,
      baseSeq: 7,
      seq: 8,
      tick: 64,
      serverTimeMs: Math.round((64 * 1000) / 180),
      patch: createSnapshotDelta(next, later),
    });
    expect(harness.client.state.snapshot).toMatchObject({ seq: 8, tick: 64 });
    expect(harness.client.state.snapshot?.snapshot).toEqual(later);
  });
});

describe('OnlineMatchClient: prediction metadata across resume', () => {
  it('preserves the frozen simulation config and applies server ack metadata from match_resumed', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToLobby(harness);
    const client = harness.client;
    const simulation = {
      seed: 0x51a7,
      matchId: 1,
      mode: 'duel',
      levelId: 'ridge',
      hero: 0,
      humans: [{ index: 0 }, { index: 1 }],
      modifiers: { seconds: 5 },
    };
    expect(client.join({ mode: 'duel', inputClass: 'keyboard_mouse' }).sent).toBe(true);
    first.receiveJson(roomState());
    expect(client.setReady(true).sent).toBe(true);
    first.receiveJson(allReadyRoom());
    first.receiveJson(matchReady());
    first.receiveJson(matchStart({ simulation }));
    expect(client.state.status).toBe('in-match');
    const simulationBefore = client.simulationConfig;
    expect(simulationBefore).toEqual(simulation);
    expect(Object.isFrozen(simulationBefore)).toBe(true);

    first.receiveJson(
      snapshotMessage(3, 12, {
        snapshot: kernelSnapshot(12),
        ackedInputSeq: { '0': 5, '1': 2 },
      }),
    );
    expect(client.ackedInputSeq).toEqual({ '0': 5, '1': 2 });

    first.remoteClose();
    await flushMicrotasks();
    expect(client.state.reconnecting).toBe(true);
    expect(client.ackedInputSeq).toEqual({ '0': 5, '1': 2 });
    const second = transportAt(harness, 1);
    second.openSocket();
    second.receiveJson(
      matchResumed({
        snapshot: kernelSnapshot(40),
        ackedInputSeq: { '0': 5 },
      }),
    );
    expect(client.state.reconnecting).toBe(false);
    expect(client.status).toBe('in-match');
    // The resumed seat was reset server-side; absence means no accepted seq yet.
    expect(client.ackedInputSeq).toEqual({ '0': 5 });
    expect(Object.isFrozen(client.ackedInputSeq)).toBe(true);
    expect(client.state.snapshot?.ackedInputSeq).toEqual({ '0': 5 });
    expect(client.simulationConfig).toEqual(simulation);
    expect(client.simulationConfig).toBe(simulationBefore);
    expect(Object.isFrozen(client.simulationConfig)).toBe(true);

    second.receiveJson(
      snapshotMessage(7, 52, {
        snapshot: kernelSnapshot(52),
        ackedInputSeq: { '0': 5, '1': 1 },
      }),
    );
    expect(client.ackedInputSeq).toEqual({ '0': 5, '1': 1 });
    expect(client.state.snapshot?.ackedInputSeq).toBe(client.ackedInputSeq);
    expect(client.simulationConfig).toBe(simulationBefore);
  });

  it('keeps last known ack metadata when a legacy match_resumed omits ack and simulation', async () => {
    const harness = makeHarness();
    const { transport: first } = await openToMatch(harness);
    const client = harness.client;
    expect(client.simulationConfig).toBeNull();
    first.receiveJson(
      snapshotMessage(2, 12, {
        snapshot: kernelSnapshot(12),
        ackedInputSeq: { '0': 4, '1': 3 },
      }),
    );
    expect(client.ackedInputSeq).toEqual({ '0': 4, '1': 3 });
    first.remoteClose();
    await flushMicrotasks();
    const second = transportAt(harness, 1);
    second.openSocket();
    second.receiveJson(matchResumed({ snapshot: kernelSnapshot(40) }));
    expect(client.status).toBe('in-match');
    expect(client.simulationConfig).toBeNull();
    expect(client.ackedInputSeq).toEqual({ '0': 4, '1': 3 });
    expect(client.state.snapshot?.ackedInputSeq).toEqual({ '0': 4, '1': 3 });
  });
});
