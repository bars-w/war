import { describe, expect, it, vi } from 'vitest';
import { createMatchKernel, type KernelSnapshot } from '../features/battle/kernel/match-kernel';
import type { AuthSession, OnlineAuthApi } from '../features/online/auth-client';
import { OnlineAuthError } from '../features/online/auth-client';
import {
  MATCH_PROTOCOL_VERSION,
  MATCH_RULESET_VERSION,
  type MatchAbortedMessage,
  type MatchEndMessage,
  type MatchMode,
  type MatchSeat,
  type MatchStartMessage,
  type RoomParticipant,
  type RoomStateMessage,
  type SnapshotMessage,
  type WelcomeMessage,
} from '../features/online/protocol';
import type {
  ConnectOptions,
  JoinRoomOptions,
  OnlineCommandResult,
  OnlineErrorInfo,
  OnlineMatchState,
  OnlineTimerApi,
  SendInputResult,
} from '../features/online/online-match-client';
import { OnlineClientError } from '../features/online/online-match-client';
import type { MatchState } from '../features/battle/match/model';
import type { OnlineNoticeView } from '../ui/components/ui.types';
import type { OnlineMatchConnectionNotice } from './online-connection';
import {
  OnlineController,
  buildOnlineResult,
  noticeFromAuthError,
  noticeFromClientError,
  noticeFromPlaybackFault,
  type OnlineControllerHost,
  type OnlineIdentityLike,
  type OnlineMatchClientLike,
  type OnlineMatchSession,
  type OnlineMatchTerminal,
  type OnlinePlaybackLike,
} from './online-controller';

const SELF = 'player-self';
const PEER = 'player-peer';
const ROOM_ID = 'room-1';
const MATCH_ID = 'match-1';
const GENERIC_SNAPSHOT = { tick: 0 } as unknown as MatchState;

function emptyState(patch: Partial<OnlineMatchState> = {}): OnlineMatchState {
  return {
    status: 'idle',
    welcome: null,
    room: null,
    match: null,
    snapshot: null,
    matchEnd: null,
    matchAborted: null,
    lastError: null,
    selfPlayerId: null,
    selfSeat: null,
    ...patch,
  };
}

function kernelSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 0x51a7,
    matchId: 1,
    mode: 'duel',
    levelId: 'ridge',
    hero: 0,
    humans: [
      { index: 0, callsign: 'Alpha' },
      { index: 1, callsign: 'Bravo' },
    ],
  });
  kernel.step({});
  return kernel.snapshot();
}

function participants(selfReady = false, peerReady = false): readonly RoomParticipant[] {
  return [
    { playerId: SELF, ready: selfReady, leader: true },
    { playerId: PEER, ready: peerReady, leader: false },
  ];
}

function roomState(
  mode: MatchMode = 'duel',
  selfReady = false,
  peerReady = false,
  status: RoomStateMessage['status'] = 'waiting',
): RoomStateMessage {
  return {
    type: 'room_state',
    roomId: ROOM_ID,
    mode,
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass: 'keyboard_mouse',
    maxPlayers: mode === 'duel' ? 2 : 4,
    status,
    participants: participants(selfReady, peerReady),
  };
}

function matchStart(mode: MatchMode = 'duel', matchId = MATCH_ID): MatchStartMessage {
  const seats: readonly MatchSeat[] = [
    { playerId: PEER, seat: 0 },
    { playerId: SELF, seat: 1 },
  ];
  return {
    type: 'match_start',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: ROOM_ID,
    matchId,
    mode,
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass: 'keyboard_mouse',
    tickRate: 180,
    seats,
    participants: participants(true, true),
  };
}

function matchEnd(
  patch: Partial<Omit<MatchEndMessage, 'type'>> = {},
  ratingPatch: Partial<MatchEndMessage['rating']> = {},
): MatchEndMessage {
  const snapshot = kernelSnapshot();
  return {
    type: 'match_end',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: ROOM_ID,
    matchId: MATCH_ID,
    mode: 'duel',
    rulesetVersion: MATCH_RULESET_VERSION,
    reason: 'completed',
    outcome: 'B',
    winnerPlayerIds: [SELF],
    score: [4, 9],
    tick: snapshot.tick,
    finalSnapshot: snapshot,
    rating: {
      status: 'applied',
      deltas: [
        {
          playerId: SELF,
          ratingBefore: 1000,
          ratingAfter: 1024,
          delta: 24,
          matchesPlayedBefore: 2,
          matchesPlayedAfter: 3,
          tierId: 'operator',
          tierName: 'Оператор',
        },
        {
          playerId: PEER,
          ratingBefore: 1000,
          ratingAfter: 976,
          delta: -24,
          matchesPlayedBefore: 2,
          matchesPlayedAfter: 3,
          tierId: 'operator',
          tierName: 'Оператор',
        },
      ],
      ...ratingPatch,
    },
    ...patch,
  };
}

const WELCOME: WelcomeMessage = { type: 'welcome', playerId: SELF, connectionId: 'conn-self' };
const ABORTED: MatchAbortedMessage = { type: 'match_aborted', roomId: ROOM_ID, reason: 'participant_left' };
const AUTH_SESSION: AuthSession = {
  token: 'session-secret-token-value',
  playerId: SELF,
  expiresAt: '2099-01-01T00:00:00.000Z',
};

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
    const pending = [...this.callbacks.values()];
    this.callbacks.clear();
    for (const timer of pending) timer.callback();
  }
}

class FakeIdentity implements OnlineIdentityLike {
  restoreCalls = 0;
  ensureCalls = 0;
  readonly signInCalls: Array<Readonly<Record<string, string>>> = [];
  current: AuthSession | null = null;
  restoreImpl: () => Promise<AuthSession> = () => {
    this.current = AUTH_SESSION;
    return Promise.resolve(AUTH_SESSION);
  };
  ensureImpl: () => Promise<AuthSession> = () => {
    this.current = AUTH_SESSION;
    return Promise.resolve(AUTH_SESSION);
  };
  signInImpl: (params: Readonly<Record<string, string>>) => Promise<AuthSession> = () => {
    this.current = AUTH_SESSION;
    return Promise.resolve(AUTH_SESSION);
  };

  restoreOrRegister(): Promise<AuthSession> {
    this.restoreCalls += 1;
    return this.restoreImpl();
  }

  ensureSession(): Promise<AuthSession> {
    this.ensureCalls += 1;
    return this.ensureImpl();
  }

  currentSession(): AuthSession | null {
    return this.current;
  }

  logoutAndForget(): Promise<void> {
    this.current = null;
    return Promise.resolve();
  }

  signInVk(launchParams: Readonly<Record<string, string>>): Promise<AuthSession> {
    this.signInCalls.push({ ...launchParams });
    return this.signInImpl(launchParams);
  }
}

class FakePlayback implements OnlinePlaybackLike {
  snapshot: Readonly<MatchState> = GENERIC_SNAPSHOT;
  finished = false;
  end: MatchEndMessage | null = null;
  status: OnlinePlaybackLike['status'] = 'idle';
  error: OnlineErrorInfo | null = null;
  disposeCalls = 0;
  readonly steps: Array<{ readonly dt: number; readonly command: unknown }> = [];

  step(dt: number, command?: unknown): void {
    this.steps.push({ dt, command });
  }

  dispose(): void {
    this.disposeCalls += 1;
    if (!this.finished) this.status = 'disposed';
  }
}

class FakeClient implements OnlineMatchClientLike {
  private current: OnlineMatchState;
  private readonly listeners = new Set<(state: OnlineMatchState) => void>();
  readonly connectCalls: ConnectOptions[] = [];
  readonly joinCalls: JoinRoomOptions[] = [];
  readonly readyCalls: boolean[] = [];
  leaveCalls = 0;
  disposeCalls = 0;
  sendCalls = 0;
  joinResult: OnlineCommandResult = { sent: true };
  readyResult: OnlineCommandResult = { sent: true };
  connectImpl: (options: ConnectOptions, client: FakeClient) => Promise<unknown> = (_options, client) => {
    client.emit({
      status: 'lobby',
      welcome: WELCOME,
      selfPlayerId: SELF,
    });
    return Promise.resolve(WELCOME);
  };

  constructor(initial: OnlineMatchState = emptyState()) {
    this.current = initial;
  }

  get state(): OnlineMatchState {
    return this.current;
  }

  subscribe(listener: (state: OnlineMatchState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  sendInput(): SendInputResult {
    this.sendCalls += 1;
    return { sent: true, seq: this.sendCalls };
  }

  connect(options: ConnectOptions): Promise<unknown> {
    this.connectCalls.push(options);
    return this.connectImpl(options, this);
  }

  join(options: JoinRoomOptions): OnlineCommandResult {
    this.joinCalls.push(options);
    return this.joinResult;
  }

  setReady(ready: boolean): OnlineCommandResult {
    this.readyCalls.push(ready);
    return this.readyResult;
  }

  leaveRoom(): OnlineCommandResult {
    this.leaveCalls += 1;
    return { sent: true };
  }

  disconnect(): void {
    this.current = emptyState();
  }

  dispose(): void {
    this.disposeCalls += 1;
    this.listeners.clear();
  }

  emit(patch: Partial<OnlineMatchState>): void {
    this.emitState(Object.freeze({ ...this.current, ...patch }));
  }

  emitState(next: OnlineMatchState): void {
    this.current = next;
    for (const listener of [...this.listeners]) listener(next);
  }
}

interface Harness {
  readonly controller: OnlineController;
  readonly identity: FakeIdentity;
  readonly timers: FakeTimers;
  readonly clients: FakeClient[];
  readonly playbacks: FakePlayback[];
  readonly starts: OnlineMatchSession[];
  readonly terminals: Array<{ readonly session: OnlineMatchSession; readonly terminal: OnlineMatchTerminal }>;
  readonly connections: Array<{
    readonly session: OnlineMatchSession;
    readonly notice: OnlineMatchConnectionNotice | null;
  }>;
  readonly storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  readonly storageWrites: Array<{ readonly key: string; readonly value: string }>;
  readonly createdAuth: OnlineAuthApi[];
}

function createHarness(
  options: {
    readonly serverUrl?: string | null;
    readonly snapshotTimeoutMs?: number;
    readonly client?: FakeClient;
    readonly vkLaunchParams?: () => Promise<Record<string, string>>;
  } = {},
): Harness {
  const identity = new FakeIdentity();
  const timers = new FakeTimers();
  const clients: FakeClient[] = [];
  const playbacks: FakePlayback[] = [];
  const starts: OnlineMatchSession[] = [];
  const terminals: Harness['terminals'] = [];
  const connections: Harness['connections'] = [];
  const createdAuth: OnlineAuthApi[] = [];
  const storageWrites: Harness['storageWrites'] = [];
  const storage = {
    getItem: () => null,
    setItem: (key: string, value: string) => {
      storageWrites.push({ key, value });
    },
  };
  const host: OnlineControllerHost = {
    onMatchStart: (session) => {
      starts.push(session);
      const playback = session.playback;
      if (playback instanceof FakePlayback) playback.status = 'live';
    },
    onMatchTerminal: (session, terminal) => {
      terminals.push({ session, terminal });
    },
    onMatchConnection: (session, notice) => {
      connections.push({ session, notice });
    },
  };
  const controller = new OnlineController({
    serverUrl: options.serverUrl === undefined ? 'http://online.test' : options.serverUrl,
    storage,
    host,
    timers,
    snapshotTimeoutMs: options.snapshotTimeoutMs ?? 5000,
    ...(options.vkLaunchParams !== undefined ? { vkLaunchParams: options.vkLaunchParams } : {}),
    createAuth: () => {
      const auth = {} as OnlineAuthApi;
      createdAuth.push(auth);
      return auth;
    },
    createIdentity: () => identity,
    createClient: () => {
      const client = options.client ?? new FakeClient();
      clients.push(client);
      return client;
    },
    createPlayback: () => {
      const playback = new FakePlayback();
      playbacks.push(playback);
      return playback;
    },
  });
  return {
    controller,
    identity,
    timers,
    clients,
    playbacks,
    starts,
    terminals,
    connections,
    storage,
    storageWrites,
    createdAuth,
  };
}

async function flush(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

async function reachReady(h: Harness): Promise<void> {
  h.controller.open();
  await flush();
  expect(h.controller.view().phase).toBe('ready');
}

async function reachWaiting(h: Harness, mode: MatchMode = 'duel'): Promise<{ client: FakeClient }> {
  await reachReady(h);
  if (mode !== 'duel') h.controller.selectMode(mode);
  h.controller.find();
  await flush();
  const client = h.clients.at(-1);
  if (!client) throw new Error('client was not created');
  client.emit({ status: 'lobby', room: roomState(mode) });
  expect(h.controller.view().phase).toBe('waiting');
  return { client };
}

async function reachMatch(
  h: Harness,
  mode: MatchMode = 'duel',
  matchId = MATCH_ID,
): Promise<{ client: FakeClient; playback: FakePlayback; session: OnlineMatchSession }> {
  const { client } = await reachWaiting(h, mode);
  client.emit({
    status: 'in-match',
    room: null,
    match: matchStart(mode, matchId),
    selfSeat: 1,
  });
  const session = h.starts.at(-1);
  const playback = h.playbacks.at(-1);
  if (!session || !playback) throw new Error('match_start did not create a session');
  return { client, playback, session };
}

describe('online notice builders', () => {
  it('maps auth failures to secret-free Russian messages', () => {
    const network = noticeFromAuthError(new OnlineAuthError('network_error', null));
    expect(network.code).toBe('network_error');
    expect(network.message).toContain('Нет связи');
    expect(network.message).not.toContain('token');
    expect(noticeFromAuthError(new OnlineAuthError('auth_unavailable', 503)).message).toContain('недоступен');
    expect(noticeFromAuthError(new OnlineAuthError('storage_error', null)).code).toBe('storage_error');
    expect(noticeFromAuthError(new OnlineAuthError('timeout', null)).message).toContain('не ответил');
  });

  it('maps ticket/socket/server codes to clear messages and keeps only safe codes', () => {
    const make = (code: OnlineErrorInfo['code'], message = 'internal raw'): OnlineErrorInfo => ({
      code,
      source: 'client',
      message,
      httpStatus: null,
      retryable: true,
      closeCode: null,
      closeReason: null,
    });
    expect(noticeFromClientError(make('ticket_provider_failed', 'Bearer secret')).message).toContain(
      'Нет связи',
    );
    expect(noticeFromClientError(make('socket_closed', 'ws://secret-ticket'))).not.toContain('secret');
    expect(noticeFromClientError(make('unauthorized')).message).toContain('отклонил вход');
    expect(noticeFromClientError(make('room_full')).message).toContain('заполнена');
    expect(noticeFromClientError(make('rate_limited')).message).toContain('Слишком много');
    expect(noticeFromClientError(make('auth_timeout')).message).toContain('не ответил');
    expect(noticeFromClientError(make('tickets_unavailable')).message).toContain('недоступен');
    for (const notice of [
      noticeFromClientError(make('room_full')),
      noticeFromClientError(make('ticket_provider_failed')),
    ]) {
      expect(notice.message).not.toContain('internal raw');
      expect(notice.message).not.toContain('secret');
    }
  });

  it('maps playback faults without inventing a result', () => {
    expect(noticeFromPlaybackFault('aborted', null, 'participant_left')).toMatchObject({
      code: 'match_aborted',
    });
    expect(noticeFromPlaybackFault('aborted', null, 'participant_left').message).toContain('покинул комнату');
    expect(noticeFromPlaybackFault('disconnected', null, null).code).toBe('disconnected');
    expect(noticeFromPlaybackFault('disconnected', null, null).message).toContain('не начислены');
    expect(noticeFromPlaybackFault('failed', null, null).code).toBe('match_failed');
    expect(noticeFromPlaybackFault('disposed', null, null).code).toBe('match_closed');
  });
});

describe('online result builder', () => {
  it('converts a duel outcome and score to seat 1 perspective', () => {
    const end = matchEnd({ outcome: 'B', score: [4, 9] });
    const result = buildOnlineResult(end, SELF, 1);
    expect(result).toMatchObject({
      mode: 'duel',
      outcome: 'victory',
      serverOutcome: 'B',
      ownScore: 9,
      opponentScore: 4,
      title: 'Победа',
      rating: { status: 'applied', delta: 24, ratingBefore: 1000, ratingAfter: 1024, tierName: 'Оператор' },
    });
    const seatZero = buildOnlineResult(matchEnd({ outcome: 'B', score: [4, 9] }), SELF, 0);
    expect(seatZero.outcome).toBe('defeat');
    expect(seatZero.ownScore).toBe(4);
    expect(seatZero.opponentScore).toBe(9);
    expect(seatZero.title).toBe('Поражение');
  });

  it('handles draw, annulled, forfeit and rating statuses explicitly', () => {
    expect(buildOnlineResult(matchEnd({ outcome: 'draw', score: [5, 5] }), SELF, 0)).toMatchObject({
      outcome: 'draw',
      title: 'Ничья',
    });
    const annulled = buildOnlineResult(
      matchEnd({ outcome: 'annulled', rating: { status: 'not_applicable' } }),
      SELF,
      0,
    );
    expect(annulled).toMatchObject({ outcome: 'annulled', title: 'Матч аннулирован' });
    expect(annulled.rating).toEqual({
      status: 'not_applicable',
      delta: null,
      ratingBefore: null,
      ratingAfter: null,
      tierName: null,
    });
    const forfeitWin = buildOnlineResult(matchEnd({ reason: 'forfeit', outcome: 'B' }), SELF, 1);
    expect(forfeitWin.outcome).toBe('victory');
    expect(forfeitWin.detail).toContain('покинул матч');
    const forfeitLoss = buildOnlineResult(matchEnd({ reason: 'forfeit', outcome: 'A' }), SELF, 1);
    expect(forfeitLoss.outcome).toBe('defeat');
    expect(forfeitLoss.detail).toContain('досрочно');

    const duplicate = buildOnlineResult(
      matchEnd({}, { status: 'duplicate', deltas: matchEnd().rating.deltas }),
      SELF,
      0,
    );
    expect(duplicate.rating).toMatchObject({ status: 'duplicate', delta: 24 });
    const failed = buildOnlineResult(matchEnd({}, { status: 'failed', deltas: [] }), SELF, 0);
    expect(failed.rating).toEqual({
      status: 'failed',
      delta: null,
      ratingBefore: null,
      ratingAfter: null,
      tierName: null,
    });
    // Never picks the opponent's delta.
    const onlyOpponent = buildOnlineResult(
      matchEnd({}, { deltas: matchEnd().rating.deltas?.filter((delta) => delta.playerId === PEER) }),
      SELF,
      0,
    );
    expect(onlyOpponent.rating.delta).toBeNull();
    expect(onlyOpponent.rating.status).toBe('applied');
  });

  it('always rates siege from team A perspective and reports not_applicable', () => {
    const siegeWin = buildOnlineResult(
      matchEnd({
        mode: 'siege',
        outcome: 'A',
        score: [120, 40],
        rating: { status: 'not_applicable' },
      }),
      SELF,
      2,
    );
    expect(siegeWin).toMatchObject({
      mode: 'siege',
      outcome: 'victory',
      ownScore: 120,
      opponentScore: 40,
      title: 'Победа',
      rating: { status: 'not_applicable', delta: null },
    });
    const siegeLoss = buildOnlineResult(
      matchEnd({ mode: 'siege', outcome: 'B', score: [2, 3], rating: { status: 'not_applicable' } }),
      SELF,
      0,
    );
    expect(siegeLoss.outcome).toBe('defeat');
    expect(siegeLoss.detail).toContain('Осада провалена');
  });
});

describe('OnlineController — configuration and identity', () => {
  it('shows a clear not-configured state and never touches the network', () => {
    const h = createHarness({ serverUrl: null });
    const view = h.controller.view();
    expect(view.phase).toBe('unavailable');
    expect(view.configured).toBe(false);
    expect(view.canFind).toBe(false);
    expect(view.error?.code).toBe('server_not_configured');
    expect(view.error?.message).toContain('не настроен');
    h.controller.open();
    h.controller.find();
    h.controller.retry();
    expect(h.controller.view().phase).toBe('unavailable');
    expect(h.createdAuth).toHaveLength(0);
    expect(h.clients).toHaveLength(0);
    // The mode choice still works locally for the disabled lobby.
    h.controller.selectMode('siege');
    expect(h.controller.view().mode).toBe('siege');
    h.controller.close();
    expect(h.controller.view().phase).toBe('unavailable');
  });

  it('warms the guest identity on open and exposes preparing → ready', async () => {
    const h = createHarness();
    let release: (() => void) | undefined;
    h.identity.restoreImpl = () =>
      new Promise<AuthSession>((resolve) => {
        release = () => {
          h.identity.current = AUTH_SESSION;
          resolve(AUTH_SESSION);
        };
      });
    h.controller.open();
    expect(h.controller.view().phase).toBe('preparing');
    expect(h.identity.restoreCalls).toBe(1);
    h.controller.open();
    expect(h.identity.restoreCalls).toBe(1);
    release?.();
    await flush();
    expect(h.controller.view().phase).toBe('ready');
    expect(h.controller.view().canFind).toBe(true);
    expect(h.controller.view().canSelectMode).toBe(true);
  });

  it('reports a network auth error without leaking details and allows retry', async () => {
    const h = createHarness();
    h.identity.restoreImpl = () => Promise.reject(new OnlineAuthError('network_error', null));
    h.controller.open();
    await flush();
    const view = h.controller.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('network_error');
    expect(view.error?.message).toContain('Нет связи');
    expect(view.canFind).toBe(true);
    expect(view.error?.message).not.toContain('session-secret');
    expect(h.clients).toHaveLength(0);
    // Retry goes through ensureSession and succeeds this time.
    h.identity.ensureImpl = () => {
      h.identity.current = AUTH_SESSION;
      return Promise.resolve(AUTH_SESSION);
    };
    h.controller.retry();
    await flush();
    expect(h.identity.ensureCalls).toBe(1);
    expect(h.controller.view().phase).toBe('searching');
    expect(h.clients[0]?.connectCalls[0]).toEqual({
      sessionToken: AUTH_SESSION.token,
      mode: 'duel',
      inputClass: 'keyboard_mouse',
    });
  });
});

describe('OnlineController — lobby orchestration with a fake client', () => {
  it('connects, joins, tracks room participants, toggles ready and leaves rooms', async () => {
    const h = createHarness();
    await reachReady(h);
    h.controller.selectMode('siege');
    expect(h.controller.view().mode).toBe('siege');
    h.controller.find();
    expect(h.controller.view().phase).toBe('searching');
    // Mode cannot change while a search is in flight.
    h.controller.selectMode('duel');
    expect(h.controller.view().mode).toBe('siege');
    await flush();
    // The session restored by open() is still live in memory, so no extra auth call is made.
    expect(h.identity.ensureCalls).toBe(0);
    const client = h.clients[0];
    if (!client) throw new Error('client was not created');
    expect(client.connectCalls[0]).toEqual({
      sessionToken: AUTH_SESSION.token,
      mode: 'siege',
      inputClass: 'keyboard_mouse',
    });
    expect(client.joinCalls).toEqual([{ mode: 'siege', inputClass: 'keyboard_mouse' }]);

    client.emit({ status: 'lobby', room: roomState('siege', false, true) });
    let view = h.controller.view();
    expect(view.phase).toBe('waiting');
    expect(view.participants).toHaveLength(2);
    expect(view.participants[0]).toMatchObject({ label: 'Вы', self: true, ready: false, leader: true });
    expect(view.participants[1]).toMatchObject({ label: 'Игрок 2', self: false, ready: true });
    expect(view.selfReady).toBe(false);
    expect(view.canReady).toBe(true);
    expect(view.canLeave).toBe(true);

    h.controller.setReady(true);
    expect(client.readyCalls).toEqual([true]);
    client.emit({ room: roomState('siege', true, true) });
    expect(h.controller.view().selfReady).toBe(true);
    h.controller.setReady(false);
    expect(client.readyCalls).toEqual([true, false]);

    h.controller.leave();
    expect(client.leaveCalls).toBe(1);
    expect(client.disposeCalls).toBe(1);
    view = h.controller.view();
    expect(view.phase).toBe('ready');
    expect(view.participants).toEqual([]);
  });

  it('reports connect/ticket failures and drops the failed client', async () => {
    const failing = new FakeClient();
    failing.connectImpl = (_options, client) => {
      const info: OnlineErrorInfo = {
        code: 'tickets_unavailable',
        source: 'ticket',
        message: 'Ticket request failed with HTTP 503',
        httpStatus: 503,
        retryable: true,
        closeCode: null,
        closeReason: null,
      };
      client.emit({ status: 'failed', lastError: info });
      return Promise.reject(new OnlineClientError(info));
    };
    const h = createHarness({ client: failing });
    await reachReady(h);
    h.controller.find();
    await flush();
    const view = h.controller.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('tickets_unavailable');
    expect(view.error?.message).toContain('недоступен');
    expect(view.error?.message).not.toContain('ticket request failed');
    expect(failing.disposeCalls).toBe(1);
    expect(view.result).toBeNull();
  });

  it('turns a rejected join into an error and releases the socket', async () => {
    const rejecting = new FakeClient();
    rejecting.connectImpl = (_options, client) => {
      client.emit({ status: 'lobby', welcome: WELCOME, selfPlayerId: SELF });
      return Promise.resolve(WELCOME);
    };
    rejecting.joinResult = { sent: false, reason: 'transport_not_open' };
    const h = createHarness({ client: rejecting });
    await reachReady(h);
    h.controller.find();
    await flush();
    expect(h.controller.view().phase).toBe('error');
    expect(h.controller.view().error?.code).toBe('transport_not_open');
    expect(rejecting.disposeCalls).toBe(1);
    expect(rejecting.joinCalls).toHaveLength(1);
  });

  it('surfaces non-fatal server errors such as a full room and retries on the same socket', async () => {
    const client = new FakeClient();
    client.connectImpl = (_options, inner) => {
      inner.emit({ status: 'lobby', welcome: WELCOME, selfPlayerId: SELF });
      return Promise.resolve(WELCOME);
    };
    const h = createHarness({ client });
    await reachReady(h);
    h.controller.find();
    await flush();
    const roomFull: OnlineErrorInfo = {
      code: 'room_full',
      source: 'server',
      message: 'Server error: room_full',
      httpStatus: null,
      retryable: false,
      closeCode: null,
      closeReason: null,
    };
    client.emit({ status: 'lobby', lastError: roomFull });
    expect(h.controller.view().phase).toBe('error');
    expect(h.controller.view().error?.code).toBe('room_full');
    expect(h.controller.view().error?.message).toContain('заполнена');
    // Retry reuses the still-open lobby socket instead of issuing a new ticket.
    h.controller.retry();
    await flush();
    expect(client.connectCalls).toHaveLength(1);
    expect(client.joinCalls).toHaveLength(2);
  });
});

describe('OnlineController — authoritative match, snapshot wait and results', () => {
  it('creates playback on match_start, marks playing and resolves the snapshot wait', async () => {
    const h = createHarness({ snapshotTimeoutMs: 500 });
    const { client, playback, session } = await reachMatch(h);
    expect(h.starts).toEqual([session]);
    expect(h.controller.view().phase).toBe('syncing');
    expect(session).toMatchObject({ mode: 'duel', matchId: MATCH_ID, selfSeat: 1, selfPlayerId: SELF });
    expect(session.playback).toBe(playback);

    h.controller.markPlaying(session);
    expect(h.controller.view().phase).toBe('playing');
    h.controller.markPlaying(session);
    expect(h.controller.view().phase).toBe('playing');

    const wait = h.controller.waitForFirstSnapshot(session);
    const snapshot: SnapshotMessage = {
      type: 'snapshot',
      protocolVersion: MATCH_PROTOCOL_VERSION,
      roomId: ROOM_ID,
      matchId: MATCH_ID,
      seq: 1,
      tick: 1,
      serverTimeMs: 6,
      snapshot: kernelSnapshot(),
    };
    client.emit({ snapshot });
    await expect(wait).resolves.toBe('ready');
    await expect(h.controller.waitForFirstSnapshot(session)).resolves.toBe('ready');
  });

  it('times out the snapshot wait instead of hanging', async () => {
    const h = createHarness({ snapshotTimeoutMs: 500 });
    const { session } = await reachMatch(h);
    const pending = h.controller.waitForFirstSnapshot(session);
    expect(h.timers.callbacks.size).toBe(1);
    h.timers.fireAll();
    await expect(pending).resolves.toBe('timeout');
    // After a timeout the controller still holds the session for WarApp to fail cleanly.
    expect(h.controller.view().phase).toBe('syncing');
    expect(h.controller.view().result).toBeNull();
  });

  it('captures match_end once, exposes the result, then requeues on the same socket', async () => {
    const h = createHarness();
    const { client, playback, session } = await reachMatch(h);
    h.controller.markPlaying(session);
    const end = matchEnd();
    playback.finished = true;
    playback.end = end;
    client.emit({ status: 'ended', room: null, matchEnd: end });
    await flush();

    const view = h.controller.view();
    expect(view.phase).toBe('result');
    expect(view.result).toMatchObject({
      mode: 'duel',
      outcome: 'victory',
      ownScore: 9,
      opponentScore: 4,
      title: 'Победа',
      rating: { status: 'applied', delta: 24 },
    });
    expect(h.terminals).toHaveLength(1);
    expect(h.terminals[0]?.terminal.kind).toBe('ended');
    expect(h.terminals[0]?.session).toBe(session);
    // The finished playback stays with the host, the socket stays open for a rematch.
    expect(playback.disposeCalls).toBe(0);
    expect(client.disposeCalls).toBe(0);

    h.controller.returnToLobby();
    expect(h.controller.view().phase).toBe('ready');
    expect(h.controller.view().result).toBeNull();
    h.controller.find();
    await flush();
    expect(h.clients).toHaveLength(1);
    expect(client.connectCalls).toHaveLength(1);
    expect(client.joinCalls).toHaveLength(2);
    expect(client.joinCalls[1]).toEqual({ mode: 'duel', inputClass: 'keyboard_mouse' });
  });

  it('opens a fresh client when the mode changes after the result', async () => {
    const h = createHarness();
    const first = await reachMatch(h);
    h.controller.markPlaying(first.session);
    first.playback.finished = true;
    first.playback.end = matchEnd();
    first.client.emit({ status: 'ended', room: null, matchEnd: first.playback.end });
    await flush();
    h.controller.returnToLobby();
    h.controller.selectMode('siege');
    h.controller.find();
    await flush();
    expect(h.clients).toHaveLength(2);
    expect(first.client.disposeCalls).toBe(1);
    const second = h.clients[1];
    expect(second?.connectCalls[0]).toMatchObject({ mode: 'siege', inputClass: 'keyboard_mouse' });
    expect(second?.joinCalls[0]).toEqual({ mode: 'siege', inputClass: 'keyboard_mouse' });
  });

  it('turns participant_left and socket loss into errors without a fake result', async () => {
    const h = createHarness();
    const first = await reachMatch(h);
    h.controller.markPlaying(first.session);
    first.playback.status = 'aborted';
    first.client.emit({ status: 'ended', room: null, matchAborted: ABORTED });
    await flush();
    let view = h.controller.view();
    expect(view.phase).toBe('error');
    expect(view.result).toBeNull();
    expect(view.error?.code).toBe('match_aborted');
    expect(view.error?.message).toContain('покинул комнату');
    expect(first.playback.disposeCalls).toBe(1);
    expect(h.terminals.at(-1)?.terminal.kind).toBe('aborted');
    // An aborted match leaves the authenticated socket usable for another search.
    expect(first.client.disposeCalls).toBe(0);
    h.controller.retry();
    await flush();
    expect(first.client.joinCalls).toHaveLength(2);

    // Now lose the socket during a fresh match.
    first.client.emit({
      status: 'in-match',
      match: matchStart('duel', 'match-3'),
      selfSeat: 1,
      matchEnd: null,
      matchAborted: null,
      snapshot: null,
    });
    const second = h.playbacks.at(-1);
    if (!second) throw new Error('second playback missing');
    second.status = 'failed';
    second.error = {
      code: 'socket_closed',
      source: 'transport',
      message: 'WebSocket closed (code 1006)',
      httpStatus: null,
      retryable: true,
      closeCode: 1006,
      closeReason: '',
    };
    first.client.emit({ status: 'failed', lastError: second.error });
    await flush();
    view = h.controller.view();
    expect(view.phase).toBe('error');
    expect(view.result).toBeNull();
    expect(view.error?.code).toBe('socket_closed');
    expect(view.error?.message).toContain('потеряно');
    expect(first.client.disposeCalls).toBe(1);
    expect(second.disposeCalls).toBe(1);
  });

  it('interrupts the snapshot wait when the match ends during loading', async () => {
    const h = createHarness();
    const { client, playback, session } = await reachMatch(h);
    const wait = h.controller.waitForFirstSnapshot(session);
    playback.finished = true;
    playback.end = matchEnd();
    client.emit({ status: 'ended', room: null, matchEnd: playback.end });
    await expect(wait).resolves.toBe('interrupted');
    await flush();
    expect(h.controller.view().phase).toBe('result');
    expect(h.terminals).toHaveLength(1);
  });

  it('cancels a syncing match on close() and reports a load failure cleanly', async () => {
    const h = createHarness();
    const { playback, session, client } = await reachMatch(h);
    const wait = h.controller.waitForFirstSnapshot(session);
    h.controller.close();
    await expect(wait).resolves.toBe('interrupted');
    expect(playback.disposeCalls).toBe(1);
    expect(client.disposeCalls).toBe(1);
    expect(h.terminals.at(-1)?.terminal.kind).toBe('aborted');
    // The hidden idle phase is presented as the preparing state until the dialog re-opens.
    expect(h.controller.view().phase).toBe('preparing');
    expect(h.controller.view().result).toBeNull();

    // failMatch (e.g. asset/snapshot failure in WarApp) disposes everything and shows the notice.
    const h2 = createHarness();
    const second = await reachMatch(h2);
    const notice: OnlineNoticeView = {
      code: 'snapshot_timeout',
      message: 'Сервер не прислал состояние боя.',
    };
    h2.controller.failMatch(second.session, notice);
    expect(h2.controller.view()).toMatchObject({ phase: 'error', result: null, error: notice });
    expect(second.playback.disposeCalls).toBe(1);
    expect(second.client.disposeCalls).toBe(1);
    expect(h2.terminals).toHaveLength(0);
    // A late markPlaying from the abandoned load is ignored.
    h2.controller.markPlaying(second.session);
    expect(h2.controller.view().phase).toBe('error');
  });

  it('dispose releases playback, socket, listeners and pending waiters idempotently', async () => {
    const h = createHarness();
    const { client, playback, session } = await reachMatch(h);
    const listener = vi.fn();
    h.controller.subscribe(listener);
    const wait = h.controller.waitForFirstSnapshot(session);
    h.controller.dispose();
    await expect(wait).resolves.toBe('interrupted');
    expect(playback.disposeCalls).toBe(1);
    expect(client.disposeCalls).toBe(1);
    const callsAfterDispose = listener.mock.calls.length;
    h.controller.dispose();
    h.controller.open();
    h.controller.find();
    h.controller.setReady(true);
    h.controller.close();
    await flush();
    expect(playback.disposeCalls).toBe(1);
    expect(client.disposeCalls).toBe(1);
    expect(listener.mock.calls.length).toBe(callsAfterDispose);
    // Public surface still answers after dispose.
    expect(h.controller.view().configured).toBe(true);
  });
});

describe('OnlineController — in-match connection and presence notices', () => {
  it('publishes our reconnect attempt with priority over a disconnected peer and clears on recovery', async () => {
    const h = createHarness();
    const { client, session } = await reachMatch(h);
    h.controller.markPlaying(session);
    expect(h.connections).toEqual([]);

    client.emit({
      reconnecting: true,
      resumeAttempt: 2,
      reconnectDeadlineAt: 9000,
      participantConnections: [
        { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
        { playerId: PEER, seat: 0, connected: false, graceMs: 5000, reconnectDeadlineMs: 9000 },
      ],
    });
    expect(h.connections.at(-1)).toMatchObject({
      session,
      notice: { kind: 'self_reconnecting', attempt: 2, deadlineAt: 9000 },
    });
    const afterFirst = h.connections.length;
    // The same state is not republished on every tick.
    client.emit({ resumeAttempt: 2 });
    expect(h.connections).toHaveLength(afterFirst);

    // A retry increments the attempt and updates the notice.
    client.emit({ resumeAttempt: 3 });
    expect(h.connections.at(-1)?.notice).toMatchObject({ kind: 'self_reconnecting', attempt: 3 });

    client.emit({
      reconnecting: false,
      resumeAttempt: 0,
      reconnectDeadlineAt: null,
      participantConnections: [
        { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
        { playerId: PEER, seat: 0, connected: true, graceMs: null, reconnectDeadlineMs: null },
      ],
    });
    expect(h.connections.at(-1)).toEqual({ session, notice: null });
    await flush();
    expect(h.controller.view().phase).toBe('playing');
    expect(h.terminals).toHaveLength(0);
  });

  it('publishes a disconnected opponent and hides the notice when they reconnect', async () => {
    const h = createHarness();
    const { client, session } = await reachMatch(h);
    h.controller.markPlaying(session);
    client.emit({
      participantConnections: [
        { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
        { playerId: PEER, seat: 0, connected: false, graceMs: 5000, reconnectDeadlineMs: 9000 },
      ],
      disconnectedPlayerIds: [PEER],
    });
    expect(h.connections.at(-1)).toEqual({
      session,
      notice: { kind: 'peer_reconnecting', playerIds: [PEER] },
    });
    await flush();
    expect(h.controller.view().phase).toBe('playing');
    expect(h.terminals).toHaveLength(0);

    client.emit({
      participantConnections: [
        { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
        { playerId: PEER, seat: 0, connected: true, graceMs: null, reconnectDeadlineMs: null },
      ],
      disconnectedPlayerIds: [],
    });
    expect(h.connections.at(-1)).toEqual({ session, notice: null });
  });

  it('clears the notice on match_end before presenting the result', async () => {
    const h = createHarness();
    const { client, playback, session } = await reachMatch(h);
    h.controller.markPlaying(session);
    client.emit({
      reconnecting: true,
      resumeAttempt: 1,
      participantConnections: [
        { playerId: SELF, seat: 1, connected: true, graceMs: null, reconnectDeadlineMs: null },
        { playerId: PEER, seat: 0, connected: false, graceMs: 5000, reconnectDeadlineMs: 9000 },
      ],
    });
    expect(h.connections.at(-1)?.notice).not.toBeNull();
    const end = matchEnd();
    playback.finished = true;
    playback.end = end;
    client.emit({ status: 'ended', room: null, matchEnd: end, reconnecting: false, resumeAttempt: 0 });
    expect(h.connections.at(-1)).toEqual({ session, notice: null });
    await flush();
    expect(h.controller.view().phase).toBe('result');
    expect(h.connections.at(-1)).toEqual({ session, notice: null });
  });

  it('clears the notice on terminal failure, load failure, leave, close and dispose', async () => {
    // Terminal playback failure.
    const failed = createHarness();
    const first = await reachMatch(failed);
    failed.controller.markPlaying(first.session);
    first.client.emit({ reconnecting: true, resumeAttempt: 1 });
    expect(failed.connections.at(-1)?.notice?.kind).toBe('self_reconnecting');
    first.playback.status = 'failed';
    first.playback.error = {
      code: 'socket_closed',
      source: 'transport',
      message: 'WebSocket closed (code 1006)',
      httpStatus: null,
      retryable: false,
      closeCode: 1006,
      closeReason: '',
    };
    first.client.emit({ status: 'failed', lastError: first.playback.error, reconnecting: false });
    expect(failed.connections.at(-1)).toEqual({ session: first.session, notice: null });
    await flush();
    expect(failed.controller.view().phase).toBe('error');

    // WarApp failMatch during loading.
    const failingLoad = createHarness();
    const second = await reachMatch(failingLoad);
    failingLoad.controller.markPlaying(second.session);
    second.client.emit({ reconnecting: true, resumeAttempt: 1 });
    failingLoad.controller.failMatch(second.session, {
      code: 'snapshot_timeout',
      message: 'Сервер не прислал состояние боя.',
    });
    expect(failingLoad.connections.at(-1)).toEqual({ session: second.session, notice: null });

    // Leave while syncing.
    const leaving = createHarness();
    const third = await reachMatch(leaving);
    third.client.emit({ reconnecting: true, resumeAttempt: 1 });
    expect(leaving.connections.at(-1)?.notice).not.toBeNull();
    leaving.controller.leave();
    expect(leaving.connections.at(-1)).toEqual({ session: third.session, notice: null });

    // Close while syncing.
    const closing = createHarness();
    const fourth = await reachMatch(closing);
    fourth.client.emit({ reconnecting: true, resumeAttempt: 1 });
    closing.controller.close();
    expect(closing.connections.at(-1)).toEqual({ session: fourth.session, notice: null });

    // Abandon (WarApp leave / context loss) while playing.
    const abandoned = createHarness();
    const fifth = await reachMatch(abandoned);
    abandoned.controller.markPlaying(fifth.session);
    fifth.client.emit({ reconnecting: true, resumeAttempt: 1 });
    abandoned.controller.abandon();
    expect(abandoned.connections.at(-1)).toEqual({ session: fifth.session, notice: null });

    // Dispose.
    const disposed = createHarness();
    const sixth = await reachMatch(disposed);
    disposed.controller.markPlaying(sixth.session);
    sixth.client.emit({ reconnecting: true, resumeAttempt: 1 });
    disposed.controller.dispose();
    expect(disposed.connections.at(-1)).toEqual({ session: sixth.session, notice: null });
    const countAfterDispose = disposed.connections.length;
    disposed.controller.dispose();
    expect(disposed.connections).toHaveLength(countAfterDispose);
  });
});

describe('OnlineController — VK launch-param authentication', () => {
  const VK_PARAMS = Object.freeze({
    vk_user_id: '777000111',
    vk_app_id: '51600000',
    vk_ts: '1700000123',
    vk_platform: 'desktop_web',
    vk_is_app_user: '1',
    sign: 'fresh-vk-sign-must-stay-in-memory',
  });

  it('signs in with VK launch params on open and never touches the guest flow or recovery storage', async () => {
    const provider = vi.fn(() => Promise.resolve({ ...VK_PARAMS }));
    const h = createHarness({ vkLaunchParams: provider });
    h.controller.open();
    await flush();
    expect(h.controller.view()).toMatchObject({ phase: 'ready', error: null });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(h.identity.signInCalls).toEqual([VK_PARAMS]);
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);
    expect(h.storageWrites).toEqual([]);

    h.controller.find();
    await flush();
    expect(h.clients[0]?.connectCalls[0]?.sessionToken).toBe(AUTH_SESSION.token);
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);
    expect(JSON.stringify(h.controller.view())).not.toContain(VK_PARAMS.sign);
    expect(JSON.stringify(h.controller.view())).not.toContain(VK_PARAMS.vk_user_id);
  });

  it('keeps the web guest flow when the VK launch-params capability is absent', async () => {
    const h = createHarness();
    h.controller.open();
    await flush();
    expect(h.controller.view().phase).toBe('ready');
    expect(h.identity.restoreCalls).toBe(1);
    expect(h.identity.signInCalls).toEqual([]);
    expect(h.identity.ensureCalls).toBe(0);
  });

  it('maps VK launch-params failure to a clear notice without leaking raw values and retries with fresh params', async () => {
    const secret = 'sign=leaked-secret-vk-value';
    let calls = 0;
    const provider = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.reject(new Error(secret));
      return Promise.resolve({ ...VK_PARAMS, vk_ts: '1700000999' });
    });
    const h = createHarness({ vkLaunchParams: provider });
    h.controller.open();
    await flush();
    const view = h.controller.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('vk_launch_params_unavailable');
    expect(view.error?.message).toContain('VK');
    expect(JSON.stringify(view)).not.toContain('leaked-secret');
    expect(h.identity.signInCalls).toEqual([]);
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);
    expect(h.storageWrites).toEqual([]);

    h.controller.retry();
    await flush();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(h.identity.signInCalls).toHaveLength(1);
    expect(h.identity.signInCalls[0]).toMatchObject({ vk_ts: '1700000999' });
    expect(h.controller.view().phase).toBe('searching');
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);
  });

  it('surfaces server 401 invalid_launch_params and 503 vk_auth_not_configured safely, retrying with fresh launch params', async () => {
    let calls = 0;
    const provider = vi.fn(() => {
      calls += 1;
      return Promise.resolve({ ...VK_PARAMS, vk_ts: String(1700000000 + calls) });
    });
    const h = createHarness({ vkLaunchParams: provider });
    let signCalls = 0;
    h.identity.signInImpl = () => {
      signCalls += 1;
      if (signCalls === 1) return Promise.reject(new OnlineAuthError('invalid_launch_params', 401));
      return Promise.resolve(AUTH_SESSION);
    };
    h.controller.open();
    await flush();
    let view = h.controller.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('invalid_launch_params');
    expect(view.error?.message).toContain('VK');
    expect(JSON.stringify(view)).not.toContain(VK_PARAMS.sign);
    expect(JSON.stringify(view)).not.toContain(VK_PARAMS.vk_user_id);
    expect(h.storageWrites).toEqual([]);
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);

    h.controller.retry();
    await flush();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(h.identity.signInCalls).toHaveLength(2);
    expect(h.identity.signInCalls[0]?.vk_ts).not.toBe(h.identity.signInCalls[1]?.vk_ts);
    expect(h.controller.view().phase).toBe('searching');
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);

    const unavailable = createHarness({ vkLaunchParams: () => Promise.resolve({ ...VK_PARAMS }) });
    unavailable.identity.signInImpl = () =>
      Promise.reject(new OnlineAuthError('vk_auth_not_configured', 503));
    unavailable.controller.open();
    await flush();
    view = unavailable.controller.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('vk_auth_not_configured');
    expect(view.error?.message).toContain('VK');
    expect(view.error?.message).not.toContain(VK_PARAMS.sign);
    expect(unavailable.identity.restoreCalls).toBe(0);
    expect(unavailable.storageWrites).toEqual([]);
  });

  it('reacquires VK launch params when the in-memory session expires or reauth is required, only on retry', async () => {
    const provider = vi.fn(() => Promise.resolve({ ...VK_PARAMS }));
    const h = createHarness({ vkLaunchParams: provider });
    h.controller.open();
    await flush();
    expect(h.controller.view().phase).toBe('ready');
    expect(provider).toHaveBeenCalledTimes(1);

    // Expired in-memory session: find() must reacquire launch params and sign in again.
    h.identity.current = null;
    h.controller.find();
    await flush();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(h.identity.signInCalls).toHaveLength(2);
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);
    expect(h.controller.view().phase).toBe('searching');

    // A fresh VK identity starts from zero; reauth_required surfaces as an error,
    // and only the explicit retry asks VK for launch params again.
    const reauth = createHarness({ vkLaunchParams: provider });
    reauth.controller.open();
    await flush();
    expect(provider).toHaveBeenCalledTimes(3);
    reauth.identity.current = null;
    let reauthCalls = 0;
    reauth.identity.signInImpl = () => {
      reauthCalls += 1;
      if (reauthCalls === 1) return Promise.reject(new OnlineAuthError('reauth_required', null));
      return Promise.resolve(AUTH_SESSION);
    };
    reauth.controller.find();
    await flush();
    const view = reauth.controller.view();
    expect(view.phase).toBe('error');
    expect(view.error?.code).toBe('reauth_required');
    expect(view.error?.message).toContain('VK');
    expect(provider).toHaveBeenCalledTimes(4);
    expect(reauth.identity.restoreCalls).toBe(0);
    expect(reauth.identity.ensureCalls).toBe(0);

    reauth.controller.retry();
    await flush();
    expect(provider).toHaveBeenCalledTimes(5);
    expect(reauth.identity.signInCalls).toHaveLength(3);
    expect(reauth.identity.restoreCalls).toBe(0);
    expect(reauth.identity.ensureCalls).toBe(0);
    expect(reauth.controller.view().phase).toBe('searching');
  });

  it('reacquires VK launch params after the server rejects the session token on connect', async () => {
    const provider = vi.fn(() => Promise.resolve({ ...VK_PARAMS }));
    const rejecting = new FakeClient();
    let rejectFirst = true;
    rejecting.connectImpl = (_options, client) => {
      if (rejectFirst) {
        rejectFirst = false;
        const info: OnlineErrorInfo = {
          code: 'unauthorized',
          source: 'ticket',
          message: 'Ticket request failed with HTTP 401',
          httpStatus: 401,
          retryable: false,
          closeCode: null,
          closeReason: null,
        };
        client.emit({ status: 'failed', lastError: info });
        return Promise.reject(new OnlineClientError(info));
      }
      client.emit({ status: 'lobby', welcome: WELCOME, selfPlayerId: SELF });
      return Promise.resolve(WELCOME);
    };
    const h = createHarness({ vkLaunchParams: provider, client: rejecting });
    h.controller.open();
    await flush();
    expect(provider).toHaveBeenCalledTimes(1);
    expect(h.controller.view().phase).toBe('ready');

    h.controller.find();
    await flush();
    expect(h.controller.view().phase).toBe('error');
    expect(h.controller.view().error?.code).toBe('unauthorized');
    expect(h.identity.signInCalls).toHaveLength(1);

    h.controller.retry();
    await flush();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(h.identity.signInCalls).toHaveLength(2);
    expect(h.controller.view().phase).toBe('searching');
    expect(rejecting.joinCalls).toHaveLength(1);
    expect(h.identity.restoreCalls).toBe(0);
    expect(h.identity.ensureCalls).toBe(0);
    expect(h.storageWrites).toEqual([]);
  });
});
