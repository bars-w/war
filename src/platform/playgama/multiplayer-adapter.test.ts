import { describe, expect, it } from 'vitest';
import { PlaygamaMultiplayerAdapter, PlaygamaMultiplayerError } from './multiplayer-adapter';
import type {
  PlaygamaMultiplayerBridgeLike,
  PlaygamaSdkCreateRoomOptions,
  PlaygamaSdkJoinOrCreateRoomOptions,
  PlaygamaSdkMultiplayer,
  PlaygamaSdkMultiplayerPlayer,
  PlaygamaSdkMultiplayerRoom,
  PlaygamaSdkSendOptions,
} from './multiplayer-adapter';
import type {
  PlaygamaJsonObject,
  PlaygamaMultiplayerEvent,
  PlaygamaRoomPlayer,
} from '../../features/online/playgama-multiplayer-port';

type EventCallback = (payload: unknown) => void;

const EVENT_NAME = {
  MULTIPLAYER_STATE_CHANGED: 'multiplayer_state_changed',
  MULTIPLAYER_ROOM_LEFT: 'multiplayer_room_left',
  MULTIPLAYER_ROOM_UPDATED: 'multiplayer_room_updated',
  MULTIPLAYER_PLAYER_JOINED: 'multiplayer_player_joined',
  MULTIPLAYER_PLAYER_LEFT: 'multiplayer_player_left',
  MULTIPLAYER_PLAYER_UPDATED: 'multiplayer_player_updated',
  MULTIPLAYER_HOST_CHANGED: 'multiplayer_host_changed',
  MULTIPLAYER_MESSAGE_RECEIVED: 'multiplayer_message_received',
  MULTIPLAYER_SYNC_STATE_RECEIVED: 'multiplayer_sync_state_received',
} as const;

function player(
  id: string,
  overrides: Partial<PlaygamaSdkMultiplayerPlayer> = {},
): PlaygamaSdkMultiplayerPlayer {
  return {
    id,
    name: `Pilot ${id}`,
    isHost: false,
    isConnected: true,
    properties: {},
    ...overrides,
  };
}

class FakeSdkMultiplayer implements PlaygamaSdkMultiplayer {
  isSupported = true;
  state: string = 'disconnected';
  isInRoom = false;
  isHost = false;
  playerId: string | null = 'p1';
  hostId: string | null = null;
  roomId: string | null = null;
  room: PlaygamaSdkMultiplayerRoom | null = null;
  players: readonly PlaygamaSdkMultiplayerPlayer[] = [];
  region: string | null = 'eu';
  isInviteSupported = false;
  isInviteLinkSupported = false;
  launchRoomId: string | null = null;
  syncState: Record<string, unknown> = {};

  readonly listeners = new Map<string, Set<EventCallback>>();
  readonly onCalls: string[] = [];
  readonly offCalls: { readonly eventName: string; readonly callback: EventCallback }[] = [];
  readonly createCalls: PlaygamaSdkCreateRoomOptions[] = [];
  readonly joinOrCreateCalls: PlaygamaSdkJoinOrCreateRoomOptions[] = [];
  readonly sendCalls: {
    readonly type: string;
    readonly data: unknown;
    readonly options: PlaygamaSdkSendOptions | undefined;
  }[] = [];
  readonly playerPropertyCalls: Record<string, unknown>[] = [];
  leaveCalls = 0;
  createError: unknown = null;
  joinError: unknown = null;
  createResult: unknown = 'ROOM0001';
  joinResult: unknown = 'ROOM0001';
  leaveError: unknown = null;
  sendError: unknown = null;
  propertyError: unknown = null;
  onError: unknown = null;

  on(eventName: string, callback: EventCallback): void {
    this.onCalls.push(eventName);
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (this.onError !== null) throw this.onError;
    const set = this.listeners.get(eventName) ?? new Set<EventCallback>();
    set.add(callback);
    this.listeners.set(eventName, set);
  }

  off(eventName: string, callback: EventCallback): void {
    this.offCalls.push({ eventName, callback });
    this.listeners.get(eventName)?.delete(callback);
  }

  emit(eventName: string, payload: unknown): void {
    for (const callback of [...(this.listeners.get(eventName) ?? [])]) callback(payload);
  }

  listenerCount(eventName: string): number {
    return this.listeners.get(eventName)?.size ?? 0;
  }

  createRoom(options: PlaygamaSdkCreateRoomOptions): Promise<string> {
    this.createCalls.push(options);
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    if (this.createError !== null) return Promise.reject(this.createError);
    return Promise.resolve(this.createResult as string);
  }

  joinOrCreateRoom(options: PlaygamaSdkJoinOrCreateRoomOptions): Promise<string> {
    this.joinOrCreateCalls.push(options);
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    if (this.joinError !== null) return Promise.reject(this.joinError);
    return Promise.resolve(this.joinResult as string);
  }

  leaveRoom(): void {
    this.leaveCalls += 1;
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (this.leaveError !== null) throw this.leaveError;
  }

  setPlayerProperties(properties: Record<string, unknown>): void {
    this.playerPropertyCalls.push(properties);
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (this.propertyError !== null) throw this.propertyError;
  }

  send(type: string, data?: unknown, options?: PlaygamaSdkSendOptions): void {
    this.sendCalls.push({ type, data, options });
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    if (this.sendError !== null) throw this.sendError;
  }
}

class FakeBridge implements PlaygamaMultiplayerBridgeLike {
  readonly EVENT_NAME = EVENT_NAME;
  readonly multiplayer: FakeSdkMultiplayer;

  constructor(multiplayer = new FakeSdkMultiplayer()) {
    this.multiplayer = multiplayer;
  }
}

function setup(): {
  readonly sdk: FakeSdkMultiplayer;
  readonly bridge: FakeBridge;
  readonly adapter: PlaygamaMultiplayerAdapter;
  readonly events: PlaygamaMultiplayerEvent[];
} {
  const sdk = new FakeSdkMultiplayer();
  const bridge = new FakeBridge(sdk);
  const adapter = new PlaygamaMultiplayerAdapter(bridge);
  const events: PlaygamaMultiplayerEvent[] = [];
  adapter.subscribe((event) => events.push(event));
  return { sdk, bridge, adapter, events };
}

function expectTypedError(action: () => unknown, code: string, operation: string): PlaygamaMultiplayerError {
  try {
    action();
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(PlaygamaMultiplayerError);
    const typed = error as PlaygamaMultiplayerError;
    expect(typed.code).toBe(code);
    expect(typed.operation).toBe(operation);
    return typed;
  }
  throw new Error('Expected a typed PlaygamaMultiplayerError');
}

async function expectRejectedTyped(
  action: () => Promise<unknown>,
  code: string,
  operation: string,
): Promise<PlaygamaMultiplayerError> {
  try {
    await action();
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(PlaygamaMultiplayerError);
    const typed = error as PlaygamaMultiplayerError;
    expect(typed.code).toBe(code);
    expect(typed.operation).toBe(operation);
    return typed;
  }
  throw new Error('Expected a rejected typed PlaygamaMultiplayerError');
}

describe('PlaygamaMultiplayerAdapter', () => {
  it('maps read-only SDK getters into validated plain snapshots', () => {
    const { sdk, adapter } = setup();
    sdk.isSupported = true;
    sdk.state = 'connected';
    sdk.isHost = true;
    sdk.playerId = 'p1';
    sdk.hostId = 'p1';
    sdk.roomId = 'K7M4X9TR';
    sdk.players = [
      player('p1', { isHost: true, properties: { ready: true, nested: { n: 2 } } }),
      player('p2', { properties: { ready: false } }),
      player('', { name: 'invalid id is dropped' }),
    ];
    sdk.room = {
      id: 'K7M4X9TR',
      type: 'relay',
      maxPlayers: 4,
      isOpen: true,
      isVisible: true,
      hostId: 'p1',
      properties: { game: 'war-sector-07', mode: 'siege', rulesetVersion: '1' },
    };

    expect(adapter.isSupported).toBe(true);
    expect(adapter.state).toBe('connected');
    expect(adapter.isHost).toBe(true);
    expect(adapter.playerId).toBe('p1');
    expect(adapter.hostId).toBe('p1');
    expect(adapter.roomId).toBe('K7M4X9TR');
    expect(adapter.players).toEqual([
      {
        id: 'p1',
        name: 'Pilot p1',
        isHost: true,
        properties: { ready: true, nested: { n: 2 } },
      },
      { id: 'p2', name: 'Pilot p2', isHost: false, properties: { ready: false } },
    ] satisfies readonly PlaygamaRoomPlayer[]);
    expect(adapter.players[0]?.properties).not.toBe(sdk.players[0]?.properties);
    expect(adapter.room).toEqual({
      id: 'K7M4X9TR',
      maxPlayers: 4,
      isOpen: true,
      isVisible: true,
      hostId: 'p1',
      properties: { game: 'war-sector-07', mode: 'siege', rulesetVersion: '1' },
    });

    sdk.playerId = '';
    sdk.hostId = 'bad\u0000id';
    sdk.roomId = 42 as unknown as string;
    sdk.state = 'mystery';
    sdk.room = {
      id: '   ',
      type: 'relay',
      maxPlayers: 2,
      isOpen: true,
      isVisible: false,
      hostId: '',
      properties: {},
    };
    expect(adapter.playerId).toBeNull();
    expect(adapter.hostId).toBeNull();
    expect(adapter.roomId).toBeNull();
    expect(adapter.state).toBe('disconnected');
    expect(adapter.room).toBeNull();
  });

  it('subscribes to every documented SDK event and maps actual 2.5.3 payloads', () => {
    const { sdk, adapter, events } = setup();
    expect(new Set(sdk.onCalls)).toEqual(new Set(Object.values(EVENT_NAME)));
    expect(sdk.onCalls).toHaveLength(9);

    sdk.state = 'connected';
    sdk.emit(EVENT_NAME.MULTIPLAYER_STATE_CHANGED, 'connected');
    expect(events.at(-1)).toEqual({ type: 'state', state: 'connected' });

    // SDK 2.5.3 emits a MultiplayerPlayer payload; the adapter reads fresh getters.
    sdk.players = [player('p1', { isHost: true }), player('p2', { properties: { ready: true } })];
    sdk.emit(EVENT_NAME.MULTIPLAYER_PLAYER_JOINED, sdk.players[1]);
    expect(events.at(-1)).toEqual({
      type: 'players-changed',
      players: [
        { id: 'p1', name: 'Pilot p1', isHost: true, properties: {} },
        { id: 'p2', name: 'Pilot p2', isHost: false, properties: { ready: true } },
      ],
    });

    sdk.players = [player('p1', { isHost: true })];
    sdk.emit(EVENT_NAME.MULTIPLAYER_PLAYER_LEFT, player('p2'));
    expect(events.at(-1)).toEqual({
      type: 'players-changed',
      players: [{ id: 'p1', name: 'Pilot p1', isHost: true, properties: {} }],
    });

    sdk.players = [player('p1', { isHost: true, properties: { ready: true } })];
    sdk.emit(EVENT_NAME.MULTIPLAYER_PLAYER_UPDATED, sdk.players[0]);
    expect(events.at(-1)).toEqual({
      type: 'players-changed',
      players: [{ id: 'p1', name: 'Pilot p1', isHost: true, properties: { ready: true } }],
    });

    // SDK emits the new host player (or null); hostId/isHost come from the getters.
    sdk.hostId = 'p2';
    sdk.isHost = false;
    const newHost = player('p2', { isHost: true });
    sdk.emit(EVENT_NAME.MULTIPLAYER_HOST_CHANGED, newHost);
    expect(events.at(-1)).toEqual({ type: 'host-changed', hostId: 'p2', isHost: false });

    sdk.room = {
      id: 'K7M4X9TR',
      type: 'relay',
      maxPlayers: 2,
      isOpen: true,
      isVisible: false,
      hostId: 'p2',
      properties: { map: 'ridge' },
    };
    sdk.emit(EVENT_NAME.MULTIPLAYER_ROOM_UPDATED, sdk.room);
    expect(events.at(-1)).toEqual({
      type: 'room-updated',
      room: {
        id: 'K7M4X9TR',
        maxPlayers: 2,
        isOpen: true,
        isVisible: false,
        hostId: 'p2',
        properties: { map: 'ridge' },
      },
    });

    const message = {
      type: 'input',
      data: { seq: 7, input: { move: 1, fire: true } },
      from: 'p2',
    };
    sdk.emit(EVENT_NAME.MULTIPLAYER_MESSAGE_RECEIVED, message);
    expect(events.at(-1)).toEqual({ type: 'message', message });

    sdk.emit(EVENT_NAME.MULTIPLAYER_ROOM_LEFT, 'connection_lost');
    expect(events.at(-1)).toEqual({ type: 'left', reason: 'connection_lost' });

    sdk.emit(EVENT_NAME.MULTIPLAYER_SYNC_STATE_RECEIVED, { ignored: true });
    sdk.emit(EVENT_NAME.MULTIPLAYER_STATE_CHANGED, 'not-a-state');
    expect(events.at(-1)).toEqual({ type: 'left', reason: 'connection_lost' });
    expect(adapter.isHost).toBe(false);
  });

  it('ignores malformed SDK event payloads instead of leaking unknown objects', () => {
    const { sdk, events } = setup();
    sdk.emit(EVENT_NAME.MULTIPLAYER_MESSAGE_RECEIVED, null);
    sdk.emit(EVENT_NAME.MULTIPLAYER_MESSAGE_RECEIVED, { type: 'input', from: 'p2' });
    sdk.emit(EVENT_NAME.MULTIPLAYER_MESSAGE_RECEIVED, {
      type: 'input',
      from: '',
      data: { seq: 1 },
    });
    sdk.emit(EVENT_NAME.MULTIPLAYER_MESSAGE_RECEIVED, {
      type: 'input',
      from: 'p2',
      data: { bad: Number.NaN },
    });
    sdk.emit(EVENT_NAME.MULTIPLAYER_ROOM_LEFT, { reason: 'secret' });
    sdk.emit(EVENT_NAME.MULTIPLAYER_HOST_CHANGED, { id: 42 });
    expect(events).toEqual([{ type: 'host-changed', hostId: null, isHost: false }]);
  });

  it('unsubscribes listeners independently and dispose removes every SDK listener', () => {
    const { sdk, adapter, events } = setup();
    const second: PlaygamaMultiplayerEvent[] = [];
    const unsubscribeSecond = adapter.subscribe((event) => second.push(event));
    unsubscribeSecond();
    unsubscribeSecond();
    sdk.emit(EVENT_NAME.MULTIPLAYER_STATE_CHANGED, 'reconnecting');
    expect(events).toEqual([{ type: 'state', state: 'reconnecting' }]);
    expect(second).toEqual([]);
    expect(sdk.offCalls).toHaveLength(0);

    adapter.dispose();
    adapter.dispose();
    expect(sdk.offCalls).toHaveLength(9);
    expect(sdk.offCalls.map((call) => call.eventName).sort()).toEqual(Object.values(EVENT_NAME).sort());
    expect(Object.values(EVENT_NAME).map((name) => sdk.listenerCount(name))).toEqual(
      Array.from({ length: 9 }, () => 0),
    );
    sdk.emit(EVENT_NAME.MULTIPLAYER_STATE_CHANGED, 'connected');
    expect(events).toHaveLength(1);
    expectTypedError(() => adapter.subscribe(() => undefined), 'disposed', 'subscribe');
    expectTypedError(() => adapter.send('input', {}), 'disposed', 'send');
    expectTypedError(() => adapter.leaveRoom(), 'disposed', 'leaveRoom');
  });

  it('rolls back partial SDK subscriptions when an SDK on() call fails', () => {
    const sdk = new FakeSdkMultiplayer();
    const adapter = new PlaygamaMultiplayerAdapter(new FakeBridge(sdk));
    let calls = 0;
    sdk.on = (eventName, callback) => {
      calls += 1;
      if (calls === 3) throw new Error('secret on error');
      sdk.onCalls.push(eventName);
      const set = sdk.listeners.get(eventName) ?? new Set<EventCallback>();
      set.add(callback);
      sdk.listeners.set(eventName, set);
    };
    const error = expectTypedError(() => adapter.subscribe(() => undefined), 'unknown', 'subscribe');
    expect(error.message).not.toContain('secret');
    expect(sdk.offCalls).toHaveLength(2);
    expect(Object.values(EVENT_NAME).map((name) => sdk.listenerCount(name))).toEqual(
      Array.from({ length: 9 }, () => 0),
    );
  });

  it('createRoom forwards documented CreateRoomOptions and returns the room code', async () => {
    const { sdk, adapter } = setup();
    const filter = { game: 'war-sector-07', mode: 'duel', rulesetVersion: '1', inputClass: 'touch' };
    const properties: PlaygamaJsonObject = { ...filter };
    const playerProperties: PlaygamaJsonObject = { game: 'war-sector-07', ready: false };
    const roomId = await adapter.createRoom({
      maxPlayers: 2,
      filter,
      properties,
      playerName: 'Pilot',
      playerProperties,
    });
    expect(roomId).toBe('ROOM0001');
    expect(sdk.createCalls).toEqual([
      {
        playerName: 'Pilot',
        playerProperties,
        maxPlayers: 2,
        isVisible: false,
        isOpen: true,
        filter,
        properties,
      },
    ]);
    expect(sdk.createCalls[0]).not.toHaveProperty('type');

    sdk.createResult = { roomCode: 'secret' };
    const error = await expectRejectedTyped(
      () => adapter.createRoom({ maxPlayers: 2, filter, properties }),
      'invalid_response',
      'createRoom',
    );
    expect(error.message).not.toContain('secret');
  });

  it('joinOrCreateRoom forwards only supported quick-match options', async () => {
    const { sdk, adapter } = setup();
    const filter = {
      game: 'war-sector-07',
      mode: 'siege',
      rulesetVersion: '1',
      inputClass: 'keyboard_mouse',
    };
    const properties: PlaygamaJsonObject = { ...filter };
    const roomId = await adapter.joinOrCreateRoom({
      maxPlayers: 4,
      filter,
      properties,
      playerName: 'Gunner',
      playerProperties: { ready: false },
      isVisible: true,
      isOpen: false,
    });
    expect(roomId).toBe('ROOM0001');
    expect(sdk.joinOrCreateCalls).toEqual([
      {
        playerName: 'Gunner',
        playerProperties: { ready: false },
        maxPlayers: 4,
        filter,
        properties,
      },
    ]);
    expect(sdk.joinOrCreateCalls[0]).not.toHaveProperty('isVisible');
    expect(sdk.joinOrCreateCalls[0]).not.toHaveProperty('isOpen');
    expect(sdk.joinOrCreateCalls[0]).not.toHaveProperty('type');
  });

  it('rejects unsupported multiplayer before calling the SDK', async () => {
    const { sdk, adapter } = setup();
    sdk.isSupported = false;
    const options = { maxPlayers: 2, filter: { mode: 'duel' }, properties: { mode: 'duel' } };
    expect(
      await expectRejectedTyped(() => adapter.createRoom(options), 'not_supported', 'createRoom'),
    ).toBeInstanceOf(PlaygamaMultiplayerError);
    expect(
      await expectRejectedTyped(() => adapter.joinOrCreateRoom(options), 'not_supported', 'joinOrCreateRoom'),
    ).toBeInstanceOf(PlaygamaMultiplayerError);
    expectTypedError(
      () => adapter.setPlayerProperties({ ready: true }),
      'not_supported',
      'setPlayerProperties',
    );
    expect(sdk.createCalls).toHaveLength(0);
    expect(sdk.joinOrCreateCalls).toHaveLength(0);
    expect(sdk.playerPropertyCalls).toHaveLength(0);
  });

  it('normalizes SDK failures to closed typed codes without raw messages or causes', async () => {
    const { sdk, adapter } = setup();
    const options = { maxPlayers: 2, filter: { mode: 'duel' }, properties: { mode: 'duel' } };
    sdk.createError = { code: 'MULTIPLAYER_ROOM_FULL', message: 'token=SUPER_SECRET', stack: 'secret stack' };
    const error = await expectRejectedTyped(() => adapter.createRoom(options), 'room_full', 'createRoom');
    expect(error.message).not.toContain('SUPER_SECRET');
    expect(error.message).not.toContain('secret');
    expect(JSON.stringify(error)).not.toContain('SUPER_SECRET');
    expect(Object.getOwnPropertyNames(error)).not.toContain('cause');
    expect((error as { cause?: unknown }).cause).toBeUndefined();

    sdk.joinError = Object.assign(new Error('authorization=Bearer SECRET'), {
      code: 'MULTIPLAYER_CONNECTION_FAILED',
    });
    const joinError = await expectRejectedTyped(
      () => adapter.joinOrCreateRoom(options),
      'connection_failed',
      'joinOrCreateRoom',
    );
    expect(joinError.message).not.toContain('SECRET');
    expect(joinError.message).not.toContain('Bearer');

    sdk.joinError = { code: 'SOMETHING_NEW', message: 'raw provider detail' };
    const unknownError = await expectRejectedTyped(
      () => adapter.joinOrCreateRoom(options),
      'unknown',
      'joinOrCreateRoom',
    );
    expect(unknownError.message).not.toContain('raw provider detail');

    sdk.leaveError = { code: 'MULTIPLAYER_NOT_IN_ROOM', message: 'raw' };
    expectTypedError(() => adapter.leaveRoom(), 'not_in_room', 'leaveRoom');
    sdk.propertyError = { code: 'MULTIPLAYER_NOT_IN_ROOM' };
    expectTypedError(
      () => adapter.setPlayerProperties({ ready: true }),
      'not_in_room',
      'setPlayerProperties',
    );
  });

  it('send maps port arguments to SDK send(type, data, { to }) and validates plain JSON', () => {
    const { sdk, adapter } = setup();
    const snapshot = { seq: 1, snapshot: { tick: 12, score: [0, 0] } };
    adapter.send('snapshot', snapshot, 'others');
    adapter.send('input', { seq: 3, input: { fire: true } }, 'host');
    adapter.send('ping', undefined);
    adapter.send('targeted', { ok: true }, 'p2');
    adapter.send('broadcast', [1, 2], 'all');
    const arrayTarget = ['p2', 'p3'];
    adapter.send('fanout', null, arrayTarget);
    adapter.send('pong', { move: -1 }, 'p2');

    expect(sdk.sendCalls).toEqual([
      { type: 'snapshot', data: snapshot, options: { to: 'others' } },
      { type: 'input', data: { seq: 3, input: { fire: true } }, options: { to: 'host' } },
      { type: 'ping', data: null, options: { to: 'others' } },
      { type: 'targeted', data: { ok: true }, options: { to: 'p2' } },
      { type: 'broadcast', data: [1, 2], options: { to: 'all' } },
      { type: 'fanout', data: null, options: { to: ['p2', 'p3'] } },
      { type: 'pong', data: { move: -1 }, options: { to: 'p2' } },
    ]);
    expect(sdk.sendCalls[5]?.options?.to).not.toBe(arrayTarget);
    expect(sdk.sendCalls[5]?.options?.to).toEqual(['p2', 'p3']);

    const invalidPayloads: unknown[] = [
      () => undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      new Date(),
      { nested: undefined },
      { nested: Number.NaN },
      ['ok', () => undefined],
    ];
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;
    invalidPayloads.push(circular);
    for (const payload of invalidPayloads) {
      expectTypedError(() => adapter.send('input', payload, 'host'), 'invalid_request', 'send');
    }
    expectTypedError(() => adapter.send('', { ok: true }), 'invalid_request', 'send');
    expectTypedError(() => adapter.send('x'.repeat(65), { ok: true }), 'invalid_request', 'send');
    expectTypedError(() => adapter.send('input', { ok: true }, ''), 'invalid_request', 'send');
    expectTypedError(() => adapter.send('input', { ok: true }, []), 'invalid_request', 'send');
    expect(sdk.sendCalls).toHaveLength(7);

    sdk.sendError = { code: 'MULTIPLAYER_NOT_IN_ROOM', message: 'raw' };
    expectTypedError(() => adapter.send('input', { seq: 1 }), 'not_in_room', 'send');
  });

  it('setPlayerProperties and leaveRoom map one-to-one onto the SDK', () => {
    const { sdk, adapter } = setup();
    adapter.setPlayerProperties({ ready: true, rating: { rating: 1000, matchesPlayed: 0 } });
    expect(sdk.playerPropertyCalls).toEqual([{ ready: true, rating: { rating: 1000, matchesPlayed: 0 } }]);
    expectTypedError(
      () => adapter.setPlayerProperties({ bad: Number.NaN }),
      'invalid_request',
      'setPlayerProperties',
    );
    expectTypedError(
      () => adapter.setPlayerProperties([] as unknown as PlaygamaJsonObject),
      'invalid_request',
      'setPlayerProperties',
    );
    adapter.leaveRoom();
    expect(sdk.leaveCalls).toBe(1);
    expect(sdk.playerPropertyCalls).toHaveLength(1);
  });

  it('rejects malformed entry options and invalid room filters', async () => {
    const { sdk, adapter } = setup();
    const base = { maxPlayers: 2, filter: { mode: 'duel' }, properties: { mode: 'duel' } };
    await expectRejectedTyped(
      () => adapter.createRoom({ ...base, maxPlayers: 1 }),
      'invalid_request',
      'createRoom',
    );
    await expectRejectedTyped(
      () => adapter.createRoom({ ...base, maxPlayers: 17 }),
      'invalid_request',
      'createRoom',
    );
    await expectRejectedTyped(
      () => adapter.joinOrCreateRoom({ ...base, filter: { mode: 'duel', bad: null as never } }),
      'invalid_request',
      'joinOrCreateRoom',
    );
    await expectRejectedTyped(
      () => adapter.joinOrCreateRoom({ ...base, properties: { answer: 42, bad: undefined as never } }),
      'invalid_request',
      'joinOrCreateRoom',
    );
    await expectRejectedTyped(
      () => adapter.createRoom({ ...base, playerName: 'x'.repeat(33) }),
      'invalid_request',
      'createRoom',
    );
    await expectRejectedTyped(
      () => adapter.createRoom({ ...base, filter: { x: Number.NaN } }),
      'invalid_request',
      'createRoom',
    );
    expect(sdk.createCalls).toHaveLength(0);
    expect(sdk.joinOrCreateCalls).toHaveLength(0);
  });
});
