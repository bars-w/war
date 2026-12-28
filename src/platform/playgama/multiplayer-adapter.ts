/**
 * Playgama Bridge 2.5.3 Multiplayer adapter.
 *
 * Official documented surface used here (the npm export is a typed proxy over
 * the local `window.bridge` runtime, so callers must `await bridge.initialize()`
 * before constructing this adapter):
 * - `bridge.multiplayer.{createRoom,joinOrCreateRoom,leaveRoom,setPlayerProperties,send}`
 * - `bridge.multiplayer.{isSupported,state,playerId,hostId,roomId,room,players,isHost}`
 * - `bridge.multiplayer.on/off(bridge.EVENT_NAME.MULTIPLAYER_*, handler)`
 *
 * Event payloads verified against the bundled 2.5.3 runtime
 * (`dist/playgama-bridge.js`, `MultiplayerModule`):
 * - STATE_CHANGED -> state string (`disconnected|connecting|connected|reconnecting`)
 * - ROOM_LEFT -> reason string (`left|connection_lost|room_closed`)
 * - MESSAGE_RECEIVED -> `{type, data, from}` (data is already JSON cloned)
 * - PLAYER_JOINED/LEFT/UPDATED -> a `MultiplayerPlayer` object
 * - HOST_CHANGED -> the new host `MultiplayerPlayer` or `null`
 * - ROOM_UPDATED -> a `MultiplayerRoom` snapshot
 * - SYNC_STATE_RECEIVED -> sync-state object (this game does not use SDK sync)
 *
 * For roster/room/host events the adapter reads the authoritative current
 * getters (`players`, `room`, `hostId`, `isHost`) after the SDK notification,
 * because those getters are updated before the SDK emits the event. No raw SDK
 * object or raw error message leaves this file.
 */
import officialBridge from '@playgama/bridge';
import {
  hasPlaygamaControlCharacters,
  PlaygamaMultiplayerError,
} from '../../features/online/playgama-multiplayer-port';
import type {
  PlaygamaIncomingMessage,
  PlaygamaJsonObject,
  PlaygamaJsonValue,
  PlaygamaMessageTarget,
  PlaygamaMultiplayerErrorCode,
  PlaygamaMultiplayerEventListener,
  PlaygamaMultiplayerOperation,
  PlaygamaMultiplayerPort,
  PlaygamaMultiplayerState,
  PlaygamaRoomEntryOptions,
  PlaygamaRoomInfo,
  PlaygamaRoomLeaveReason,
  PlaygamaRoomPlayer,
} from '../../features/online/playgama-multiplayer-port';

export { PlaygamaMultiplayerError } from '../../features/online/playgama-multiplayer-port';

/** Structural SDK player mirroring `MultiplayerPlayer` from 2.5.3 types. */
export interface PlaygamaSdkMultiplayerPlayer {
  readonly id: string;
  readonly name: string;
  readonly isHost: boolean;
  readonly isConnected: boolean;
  readonly properties: Readonly<Record<string, unknown>>;
}

/** Structural SDK room mirroring `MultiplayerRoom` from 2.5.3 types. */
export interface PlaygamaSdkMultiplayerRoom {
  readonly id: string;
  readonly type: string;
  readonly maxPlayers: number;
  readonly isOpen: boolean;
  readonly isVisible: boolean;
  readonly hostId: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface PlaygamaSdkPlayerOptions {
  readonly playerName?: string;
  readonly playerProperties?: Record<string, unknown>;
}

/** Public `CreateRoomOptions` shape; the SDK converts `playerName` internally. */
export interface PlaygamaSdkCreateRoomOptions extends PlaygamaSdkPlayerOptions {
  readonly maxPlayers?: number;
  readonly isVisible?: boolean;
  readonly isOpen?: boolean;
  readonly filter?: Record<string, string | number | boolean>;
  readonly properties?: Record<string, unknown>;
}

/** Public `JoinOrCreateRoomOptions` shape (no visibility flags in quick match). */
export interface PlaygamaSdkJoinOrCreateRoomOptions extends PlaygamaSdkPlayerOptions {
  readonly maxPlayers?: number;
  readonly filter?: Record<string, string | number | boolean>;
  readonly properties?: Record<string, unknown>;
}

export interface PlaygamaSdkSendOptions {
  readonly to?: string | string[];
}

/** Narrow documented `bridge.multiplayer` surface used by this adapter. */
export interface PlaygamaSdkMultiplayer {
  readonly isSupported: boolean;
  readonly state: string;
  readonly isInRoom: boolean;
  readonly isHost: boolean;
  readonly playerId: string | null;
  readonly hostId: string | null;
  readonly roomId: string | null;
  readonly room: PlaygamaSdkMultiplayerRoom | null;
  readonly players: readonly PlaygamaSdkMultiplayerPlayer[];
  createRoom(options: PlaygamaSdkCreateRoomOptions): Promise<string>;
  joinOrCreateRoom(options: PlaygamaSdkJoinOrCreateRoomOptions): Promise<string>;
  leaveRoom(): void;
  setPlayerProperties(properties: Record<string, unknown>): void;
  send(type: string, data?: unknown, options?: PlaygamaSdkSendOptions): void;
  on(eventName: string, callback: (payload: unknown) => void): void;
  off(eventName: string, callback: (payload: unknown) => void): void;
}

export interface PlaygamaSdkEventNames {
  readonly MULTIPLAYER_STATE_CHANGED: string;
  readonly MULTIPLAYER_ROOM_LEFT: string;
  readonly MULTIPLAYER_ROOM_UPDATED: string;
  readonly MULTIPLAYER_PLAYER_JOINED: string;
  readonly MULTIPLAYER_PLAYER_LEFT: string;
  readonly MULTIPLAYER_PLAYER_UPDATED: string;
  readonly MULTIPLAYER_HOST_CHANGED: string;
  readonly MULTIPLAYER_MESSAGE_RECEIVED: string;
  readonly MULTIPLAYER_SYNC_STATE_RECEIVED: string;
}

/** Minimal injectable bridge; the official `@playgama/bridge` export satisfies it. */
export interface PlaygamaMultiplayerBridgeLike {
  readonly EVENT_NAME: PlaygamaSdkEventNames;
  readonly multiplayer: PlaygamaSdkMultiplayer;
}

/** Compile-time guard: update the adapter if the installed SDK changes shape. */
const officialBridgeForAdapter: PlaygamaMultiplayerBridgeLike = officialBridge;

const RAW_ERROR_CODE_MAP: Readonly<Record<string, PlaygamaMultiplayerErrorCode>> = Object.freeze({
  MULTIPLAYER_NOT_SUPPORTED: 'not_supported',
  SDK_NOT_INITIALIZED: 'not_initialized',
  MULTIPLAYER_ALREADY_IN_ROOM: 'already_in_room',
  MULTIPLAYER_NOT_IN_ROOM: 'not_in_room',
  MULTIPLAYER_ROOM_NOT_FOUND: 'room_not_found',
  MULTIPLAYER_ROOM_FULL: 'room_full',
  MULTIPLAYER_ROOM_CLOSED: 'room_closed',
  MULTIPLAYER_INVALID_REQUEST: 'invalid_request',
  MULTIPLAYER_CONNECTION_FAILED: 'connection_failed',
});

const MAX_FILTER_ENTRIES = 16;
const MAX_JSON_DEPTH = 40;
const MAX_PLAYER_NAME_LENGTH = 32;
const MAX_MESSAGE_TYPE_LENGTH = 64;
const MAX_ID_LENGTH = 128;
const MAX_PLAYERS_LIMIT = 16;

class InvalidShapeError extends Error {
  constructor() {
    super('invalid shape');
    this.name = 'InvalidShapeError';
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isValidId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH) return false;
  return value.trim().length > 0 && !hasPlaygamaControlCharacters(value);
}

function isValidMessageType(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_MESSAGE_TYPE_LENGTH) {
    return false;
  }
  return !hasPlaygamaControlCharacters(value);
}

function cloneJson(value: unknown, depth: number, seen: Set<object>): PlaygamaJsonValue {
  if (value === null) return null;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new InvalidShapeError();
    return value;
  }
  if (typeof value !== 'object') throw new InvalidShapeError();
  if (depth > MAX_JSON_DEPTH || seen.has(value)) throw new InvalidShapeError();
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const copy: PlaygamaJsonValue[] = [];
      for (const entry of value as readonly unknown[]) {
        copy.push(cloneJson(entry, depth + 1, seen));
      }
      return copy;
    }
    if (!isPlainRecord(value)) throw new InvalidShapeError();
    const copy: Record<string, PlaygamaJsonValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === '__proto__' || entry === undefined) throw new InvalidShapeError();
      copy[key] = cloneJson(entry, depth + 1, seen);
    }
    return copy;
  } finally {
    seen.delete(value);
  }
}

function cloneJsonValue(value: unknown): PlaygamaJsonValue {
  try {
    return cloneJson(value, 0, new Set<object>());
  } catch (error: unknown) {
    if (error instanceof InvalidShapeError) throw new InvalidShapeError();
    throw new InvalidShapeError();
  }
}

function cloneJsonObject(value: unknown): Record<string, PlaygamaJsonValue> {
  if (!isPlainRecord(value)) throw new InvalidShapeError();
  const cloned = cloneJsonValue(value);
  if (!isPlainRecord(cloned)) throw new InvalidShapeError();
  const copy: Record<string, PlaygamaJsonValue> = {};
  for (const [key, entry] of Object.entries(cloned)) {
    if (entry === undefined) throw new InvalidShapeError();
    copy[key] = entry;
  }
  return copy;
}

function cloneFilter(value: unknown): Record<string, string | number | boolean> {
  if (!isPlainRecord(value)) throw new InvalidShapeError();
  const entries = Object.entries(value);
  if (entries.length > MAX_FILTER_ENTRIES) throw new InvalidShapeError();
  const copy: Record<string, string | number | boolean> = {};
  for (const [key, entry] of entries) {
    if (key.length === 0 || key.length > 64) throw new InvalidShapeError();
    if (typeof entry === 'string' || typeof entry === 'boolean') {
      copy[key] = entry;
      continue;
    }
    if (typeof entry === 'number' && Number.isFinite(entry)) {
      copy[key] = entry;
      continue;
    }
    throw new InvalidShapeError();
  }
  return copy;
}

function readSdkProperties(raw: unknown): Readonly<Record<string, PlaygamaJsonValue>> {
  if (!isPlainRecord(raw)) return Object.freeze({});
  const copy: Record<string, PlaygamaJsonValue> = {};
  for (const [key, entry] of Object.entries(raw)) {
    try {
      copy[key] = cloneJson(entry, 0, new Set<object>());
    } catch (error: unknown) {
      if (!(error instanceof InvalidShapeError)) throw error;
      continue;
    }
  }
  return Object.freeze(copy);
}

function normalizeMultiplayerState(value: unknown): PlaygamaMultiplayerState | null {
  if (
    value === 'disconnected' ||
    value === 'connecting' ||
    value === 'connected' ||
    value === 'reconnecting'
  ) {
    return value;
  }
  return null;
}

function normalizeLeaveReason(value: unknown): PlaygamaRoomLeaveReason | null {
  if (value === 'left' || value === 'connection_lost' || value === 'room_closed') return value;
  return null;
}

function readOptionalId(value: unknown): string | null {
  return isValidId(value) ? value : null;
}

function readPlayer(raw: unknown): PlaygamaRoomPlayer | null {
  if (!isPlainRecord(raw) || !isValidId(raw.id)) return null;
  return Object.freeze({
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name.slice(0, MAX_PLAYER_NAME_LENGTH) : '',
    isHost: raw.isHost === true,
    properties: readSdkProperties(raw.properties),
  });
}

function readPlayersValue(raw: unknown): readonly PlaygamaRoomPlayer[] {
  if (!Array.isArray(raw)) return Object.freeze([]);
  const players: PlaygamaRoomPlayer[] = [];
  const seen = new Set<string>();
  for (const entry of raw as readonly unknown[]) {
    const player = readPlayer(entry);
    if (player === null || seen.has(player.id)) continue;
    seen.add(player.id);
    players.push(player);
  }
  return Object.freeze(players);
}

function readRoomValue(raw: unknown): PlaygamaRoomInfo | null {
  if (!isPlainRecord(raw) || !isValidId(raw.id)) return null;
  const maxPlayers = raw.maxPlayers;
  if (
    typeof maxPlayers !== 'number' ||
    !Number.isSafeInteger(maxPlayers) ||
    maxPlayers < 2 ||
    maxPlayers > MAX_PLAYERS_LIMIT
  ) {
    return null;
  }
  if (typeof raw.isOpen !== 'boolean' || typeof raw.isVisible !== 'boolean') return null;
  return Object.freeze({
    id: raw.id,
    maxPlayers,
    isOpen: raw.isOpen,
    isVisible: raw.isVisible,
    hostId: readOptionalId(raw.hostId),
    properties: readSdkProperties(raw.properties),
  });
}

function readIncomingMessage(raw: unknown): PlaygamaIncomingMessage | null {
  if (!isPlainRecord(raw)) return null;
  if (!isValidMessageType(raw.type) || !isValidId(raw.from)) return null;
  if (!Object.hasOwn(raw, 'data') || raw.data === undefined) return null;
  let data: PlaygamaJsonValue;
  try {
    data = cloneJsonValue(raw.data);
  } catch (error: unknown) {
    if (error instanceof InvalidShapeError) return null;
    throw error;
  }
  return Object.freeze({ type: raw.type, data, from: raw.from });
}

function normalizeSdkError(
  error: unknown,
  operation: PlaygamaMultiplayerOperation,
): PlaygamaMultiplayerError {
  if (error instanceof PlaygamaMultiplayerError) return error;
  let rawCode: unknown;
  try {
    if (typeof error === 'object' && error !== null) {
      rawCode = (error as { readonly code?: unknown }).code;
    }
  } catch {
    rawCode = undefined;
  }
  const code =
    typeof rawCode === 'string' && Object.hasOwn(RAW_ERROR_CODE_MAP, rawCode)
      ? (RAW_ERROR_CODE_MAP[rawCode] ?? 'unknown')
      : 'unknown';
  return new PlaygamaMultiplayerError(code, operation);
}

function invalidRequest(operation: PlaygamaMultiplayerOperation): PlaygamaMultiplayerError {
  return new PlaygamaMultiplayerError('invalid_request', operation);
}

interface NormalizedEntryOptions {
  readonly maxPlayers: number;
  readonly filter: Record<string, string | number | boolean>;
  readonly properties: Record<string, PlaygamaJsonValue>;
  readonly playerName?: string;
  readonly playerProperties?: Record<string, PlaygamaJsonValue>;
  readonly isVisible?: boolean;
  readonly isOpen?: boolean;
}

function normalizeEntryOptions(
  options: PlaygamaRoomEntryOptions,
  operation: 'createRoom' | 'joinOrCreateRoom',
): NormalizedEntryOptions {
  try {
    if (!isPlainRecord(options)) throw new InvalidShapeError();
    const maxPlayers = options.maxPlayers;
    if (
      typeof maxPlayers !== 'number' ||
      !Number.isSafeInteger(maxPlayers) ||
      maxPlayers < 2 ||
      maxPlayers > MAX_PLAYERS_LIMIT
    ) {
      throw new InvalidShapeError();
    }
    const filter = cloneFilter(options.filter);
    const properties = cloneJsonObject(options.properties);
    let playerName: string | undefined;
    if (options.playerName !== undefined) {
      if (
        typeof options.playerName !== 'string' ||
        options.playerName.length === 0 ||
        options.playerName.length > MAX_PLAYER_NAME_LENGTH ||
        hasPlaygamaControlCharacters(options.playerName)
      ) {
        throw new InvalidShapeError();
      }
      playerName = options.playerName;
    }
    let playerProperties: Record<string, PlaygamaJsonValue> | undefined;
    if (options.playerProperties !== undefined) {
      playerProperties = cloneJsonObject(options.playerProperties);
    }
    let isVisible: boolean | undefined;
    let isOpen: boolean | undefined;
    if (operation === 'createRoom') {
      if (options.isVisible !== undefined) {
        if (typeof options.isVisible !== 'boolean') throw new InvalidShapeError();
        isVisible = options.isVisible;
      }
      if (options.isOpen !== undefined) {
        if (typeof options.isOpen !== 'boolean') throw new InvalidShapeError();
        isOpen = options.isOpen;
      }
    }
    return {
      maxPlayers,
      filter,
      properties,
      ...(playerName !== undefined ? { playerName } : {}),
      ...(playerProperties !== undefined ? { playerProperties } : {}),
      ...(isVisible !== undefined ? { isVisible } : {}),
      ...(isOpen !== undefined ? { isOpen } : {}),
    };
  } catch (error: unknown) {
    if (error instanceof InvalidShapeError) throw invalidRequest(operation);
    throw error;
  }
}

function normalizeTarget(
  to: PlaygamaMessageTarget | undefined,
  operation: PlaygamaMultiplayerOperation,
): string | string[] {
  if (to === undefined) return 'others';
  if (typeof to === 'string') {
    if (to === 'all' || to === 'others' || to === 'host' || isValidId(to)) return to;
    throw invalidRequest(operation);
  }
  const raw: unknown = to;
  if (!Array.isArray(raw)) throw invalidRequest(operation);
  const entries = raw as readonly unknown[];
  if (entries.length === 0 || entries.length > MAX_PLAYERS_LIMIT) throw invalidRequest(operation);
  const copy: string[] = [];
  for (const entry of entries) {
    if (!isValidId(entry)) throw invalidRequest(operation);
    copy.push(entry);
  }
  return copy;
}

interface RegisteredListener {
  readonly eventName: string;
  readonly handler: (payload: unknown) => void;
}

/**
 * Real Bridge Multiplayer adapter. It only forwards documented 2.5.3 calls and
 * keeps every SDK object/listener inside this instance.
 */
export class PlaygamaMultiplayerAdapter implements PlaygamaMultiplayerPort {
  private readonly sdk: PlaygamaSdkMultiplayer;
  private readonly eventNames: PlaygamaSdkEventNames;
  private readonly listeners = new Set<PlaygamaMultiplayerEventListener>();
  private registered: RegisteredListener[] = [];
  private sdkSubscribed = false;
  private disposed = false;

  constructor(bridge: PlaygamaMultiplayerBridgeLike = officialBridgeForAdapter) {
    let sdk: PlaygamaSdkMultiplayer;
    let eventNames: PlaygamaSdkEventNames;
    try {
      if (typeof bridge !== 'object' || bridge === null) {
        throw new PlaygamaMultiplayerError('sdk_unavailable', 'init');
      }
      const candidate: unknown = bridge.multiplayer;
      if (
        typeof candidate !== 'object' ||
        candidate === null ||
        typeof (candidate as Partial<PlaygamaSdkMultiplayer>).createRoom !== 'function' ||
        typeof (candidate as Partial<PlaygamaSdkMultiplayer>).joinOrCreateRoom !== 'function' ||
        typeof (candidate as Partial<PlaygamaSdkMultiplayer>).leaveRoom !== 'function' ||
        typeof (candidate as Partial<PlaygamaSdkMultiplayer>).setPlayerProperties !== 'function' ||
        typeof (candidate as Partial<PlaygamaSdkMultiplayer>).send !== 'function' ||
        typeof (candidate as Partial<PlaygamaSdkMultiplayer>).on !== 'function' ||
        typeof (candidate as Partial<PlaygamaSdkMultiplayer>).off !== 'function'
      ) {
        throw new PlaygamaMultiplayerError('sdk_unavailable', 'init');
      }
      sdk = candidate as PlaygamaSdkMultiplayer;
      const source: unknown = bridge.EVENT_NAME;
      if (typeof source !== 'object' || source === null) {
        throw new PlaygamaMultiplayerError('sdk_unavailable', 'init');
      }
      const names: Record<string, unknown> = source as Record<string, unknown>;
      const required = [
        'MULTIPLAYER_STATE_CHANGED',
        'MULTIPLAYER_ROOM_LEFT',
        'MULTIPLAYER_ROOM_UPDATED',
        'MULTIPLAYER_PLAYER_JOINED',
        'MULTIPLAYER_PLAYER_LEFT',
        'MULTIPLAYER_PLAYER_UPDATED',
        'MULTIPLAYER_HOST_CHANGED',
        'MULTIPLAYER_MESSAGE_RECEIVED',
        'MULTIPLAYER_SYNC_STATE_RECEIVED',
      ] as const;
      for (const key of required) {
        const name = names[key];
        if (typeof name !== 'string' || name.length === 0) {
          throw new PlaygamaMultiplayerError('sdk_unavailable', 'init');
        }
      }
      eventNames = {
        MULTIPLAYER_STATE_CHANGED: names.MULTIPLAYER_STATE_CHANGED as string,
        MULTIPLAYER_ROOM_LEFT: names.MULTIPLAYER_ROOM_LEFT as string,
        MULTIPLAYER_ROOM_UPDATED: names.MULTIPLAYER_ROOM_UPDATED as string,
        MULTIPLAYER_PLAYER_JOINED: names.MULTIPLAYER_PLAYER_JOINED as string,
        MULTIPLAYER_PLAYER_LEFT: names.MULTIPLAYER_PLAYER_LEFT as string,
        MULTIPLAYER_PLAYER_UPDATED: names.MULTIPLAYER_PLAYER_UPDATED as string,
        MULTIPLAYER_HOST_CHANGED: names.MULTIPLAYER_HOST_CHANGED as string,
        MULTIPLAYER_MESSAGE_RECEIVED: names.MULTIPLAYER_MESSAGE_RECEIVED as string,
        MULTIPLAYER_SYNC_STATE_RECEIVED: names.MULTIPLAYER_SYNC_STATE_RECEIVED as string,
      };
    } catch (error: unknown) {
      if (error instanceof PlaygamaMultiplayerError) throw error;
      throw new PlaygamaMultiplayerError('sdk_unavailable', 'init');
    }
    this.sdk = sdk;
    this.eventNames = eventNames;
  }

  get isSupported(): boolean {
    if (this.disposed) return false;
    try {
      return this.sdk.isSupported === true;
    } catch (error: unknown) {
      void error;
      return false;
    }
  }

  get state(): PlaygamaMultiplayerState {
    if (this.disposed) return 'disconnected';
    try {
      return normalizeMultiplayerState(this.sdk.state) ?? 'disconnected';
    } catch (error: unknown) {
      void error;
      return 'disconnected';
    }
  }

  get playerId(): string | null {
    if (this.disposed) return null;
    return this.readGetter((sdk) => sdk.playerId, readOptionalId, null);
  }

  get hostId(): string | null {
    if (this.disposed) return null;
    return this.readGetter((sdk) => sdk.hostId, readOptionalId, null);
  }

  get roomId(): string | null {
    if (this.disposed) return null;
    return this.readGetter((sdk) => sdk.roomId, readOptionalId, null);
  }

  get players(): readonly PlaygamaRoomPlayer[] {
    if (this.disposed) return Object.freeze([]);
    return this.readGetter((sdk) => sdk.players, readPlayersValue, Object.freeze([]));
  }

  get room(): PlaygamaRoomInfo | null {
    if (this.disposed) return null;
    return this.readGetter((sdk) => sdk.room, readRoomValue, null);
  }

  get isHost(): boolean {
    if (this.disposed) return false;
    try {
      return this.sdk.isHost === true;
    } catch (error: unknown) {
      void error;
      return false;
    }
  }

  async createRoom(options: PlaygamaRoomEntryOptions): Promise<string> {
    this.assertNotDisposed('createRoom');
    const normalized = normalizeEntryOptions(options, 'createRoom');
    this.assertSupported('createRoom');
    const sdkOptions: PlaygamaSdkCreateRoomOptions = {
      maxPlayers: normalized.maxPlayers,
      isVisible: normalized.isVisible ?? false,
      isOpen: normalized.isOpen ?? true,
      filter: normalized.filter,
      properties: normalized.properties,
      ...(normalized.playerName !== undefined ? { playerName: normalized.playerName } : {}),
      ...(normalized.playerProperties !== undefined ? { playerProperties: normalized.playerProperties } : {}),
    };
    let result: unknown;
    try {
      result = await this.sdk.createRoom(sdkOptions);
    } catch (error: unknown) {
      throw normalizeSdkError(error, 'createRoom');
    }
    if (!isValidId(result)) throw new PlaygamaMultiplayerError('invalid_response', 'createRoom');
    return result;
  }

  async joinOrCreateRoom(options: PlaygamaRoomEntryOptions): Promise<string> {
    this.assertNotDisposed('joinOrCreateRoom');
    const normalized = normalizeEntryOptions(options, 'joinOrCreateRoom');
    this.assertSupported('joinOrCreateRoom');
    const sdkOptions: PlaygamaSdkJoinOrCreateRoomOptions = {
      maxPlayers: normalized.maxPlayers,
      filter: normalized.filter,
      properties: normalized.properties,
      ...(normalized.playerName !== undefined ? { playerName: normalized.playerName } : {}),
      ...(normalized.playerProperties !== undefined ? { playerProperties: normalized.playerProperties } : {}),
    };
    let result: unknown;
    try {
      result = await this.sdk.joinOrCreateRoom(sdkOptions);
    } catch (error: unknown) {
      throw normalizeSdkError(error, 'joinOrCreateRoom');
    }
    if (!isValidId(result)) throw new PlaygamaMultiplayerError('invalid_response', 'joinOrCreateRoom');
    return result;
  }

  leaveRoom(): void {
    this.assertNotDisposed('leaveRoom');
    this.assertSupported('leaveRoom');
    try {
      this.sdk.leaveRoom();
    } catch (error: unknown) {
      throw normalizeSdkError(error, 'leaveRoom');
    }
  }

  setPlayerProperties(properties: PlaygamaJsonObject): void {
    this.assertNotDisposed('setPlayerProperties');
    let copy: Record<string, PlaygamaJsonValue>;
    try {
      copy = cloneJsonObject(properties);
    } catch (error: unknown) {
      if (error instanceof InvalidShapeError) throw invalidRequest('setPlayerProperties');
      throw error;
    }
    this.assertSupported('setPlayerProperties');
    try {
      this.sdk.setPlayerProperties(copy);
    } catch (error: unknown) {
      throw normalizeSdkError(error, 'setPlayerProperties');
    }
  }

  send(type: string, data?: unknown, to?: PlaygamaMessageTarget): void {
    this.assertNotDisposed('send');
    if (!isValidMessageType(type)) throw invalidRequest('send');
    let normalizedData: PlaygamaJsonValue;
    const normalizedTarget: string | string[] = normalizeTarget(to, 'send');
    try {
      normalizedData = data === undefined ? null : cloneJsonValue(data);
    } catch (error: unknown) {
      if (error instanceof InvalidShapeError) throw invalidRequest('send');
      throw error;
    }
    try {
      this.sdk.send(type, normalizedData, { to: normalizedTarget });
    } catch (error: unknown) {
      throw normalizeSdkError(error, 'send');
    }
  }

  subscribe(listener: PlaygamaMultiplayerEventListener): () => void {
    this.assertNotDisposed('subscribe');
    this.listeners.add(listener);
    if (!this.sdkSubscribed) this.registerSdkListeners();
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.listeners.delete(listener);
    };
  }

  /** Unsubscribes all SDK listeners. Idempotent; does not itself leave the room. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    for (const entry of this.registered) this.safeOff(entry);
    this.registered = [];
    this.sdkSubscribed = false;
  }

  private readGetter<T>(
    read: (sdk: PlaygamaSdkMultiplayer) => unknown,
    normalize: (value: unknown) => T,
    fallback: T,
  ): T {
    try {
      return normalize(read(this.sdk));
    } catch (error: unknown) {
      void error;
      return fallback;
    }
  }

  private assertNotDisposed(operation: PlaygamaMultiplayerOperation): void {
    if (this.disposed) throw new PlaygamaMultiplayerError('disposed', operation);
  }

  private assertSupported(operation: PlaygamaMultiplayerOperation): void {
    if (!this.isSupported) throw new PlaygamaMultiplayerError('not_supported', operation);
  }

  private registerSdkListeners(): void {
    const entries: {
      readonly eventName: string;
      readonly handler: (payload: unknown) => void;
    }[] = [
      {
        eventName: this.eventNames.MULTIPLAYER_STATE_CHANGED,
        handler: (payload) => {
          const state = normalizeMultiplayerState(payload);
          if (state !== null) this.emit({ type: 'state', state });
        },
      },
      {
        eventName: this.eventNames.MULTIPLAYER_PLAYER_JOINED,
        handler: () => this.emit({ type: 'players-changed', players: this.players }),
      },
      {
        eventName: this.eventNames.MULTIPLAYER_PLAYER_LEFT,
        handler: () => this.emit({ type: 'players-changed', players: this.players }),
      },
      {
        eventName: this.eventNames.MULTIPLAYER_PLAYER_UPDATED,
        handler: () => this.emit({ type: 'players-changed', players: this.players }),
      },
      {
        eventName: this.eventNames.MULTIPLAYER_HOST_CHANGED,
        handler: () => this.emit({ type: 'host-changed', hostId: this.hostId, isHost: this.isHost }),
      },
      {
        eventName: this.eventNames.MULTIPLAYER_ROOM_UPDATED,
        handler: () => this.emit({ type: 'room-updated', room: this.room }),
      },
      {
        eventName: this.eventNames.MULTIPLAYER_MESSAGE_RECEIVED,
        handler: (payload) => {
          const message = readIncomingMessage(payload);
          if (message !== null) this.emit({ type: 'message', message });
        },
      },
      {
        eventName: this.eventNames.MULTIPLAYER_ROOM_LEFT,
        handler: (payload) => {
          const reason = normalizeLeaveReason(payload);
          if (reason !== null) this.emit({ type: 'left', reason });
        },
      },
      // Documented SDK event, intentionally not used: the game sends its own
      // authoritative snapshots as messages rather than through SDK syncState.
      {
        eventName: this.eventNames.MULTIPLAYER_SYNC_STATE_RECEIVED,
        handler: () => undefined,
      },
    ];
    const registered: RegisteredListener[] = [];
    try {
      for (const entry of entries) {
        this.sdk.on(entry.eventName, entry.handler);
        registered.push(entry);
      }
    } catch (error: unknown) {
      for (const entry of registered) this.safeOff(entry);
      throw normalizeSdkError(error, 'subscribe');
    }
    this.registered = registered;
    this.sdkSubscribed = true;
  }

  private safeOff(entry: RegisteredListener): void {
    try {
      this.sdk.off(entry.eventName, entry.handler);
    } catch (error: unknown) {
      void error;
    }
  }

  private emit(event: Parameters<PlaygamaMultiplayerEventListener>[0]): void {
    if (this.disposed) return;
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (error: unknown) {
        void error;
      }
    }
  }
}

export function createPlaygamaMultiplayerAdapter(
  bridge: PlaygamaMultiplayerBridgeLike = officialBridgeForAdapter,
): PlaygamaMultiplayerAdapter {
  return new PlaygamaMultiplayerAdapter(bridge);
}
