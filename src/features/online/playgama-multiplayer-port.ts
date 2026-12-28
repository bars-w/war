/**
 * SDK-free port for the Playgama Bridge Multiplayer relay room.
 *
 * Feature code depends only on this file. The concrete `@playgama/bridge`
 * adapter lives in `src/platform/playgama/multiplayer-adapter.ts`; tests
 * inject an in-memory fake port with the same contract.
 */

export const PLAYGAMA_GAME_ID = 'war-sector-07' as const;
export const PLAYGAMA_RULESET_VERSION = '1' as const;

export type PlaygamaJsonPrimitive = string | number | boolean | null;
export type PlaygamaJsonValue =
  PlaygamaJsonPrimitive | readonly PlaygamaJsonValue[] | { readonly [key: string]: PlaygamaJsonValue };
export type PlaygamaJsonObject = { readonly [key: string]: PlaygamaJsonValue };
export type PlaygamaFilter = Readonly<Record<string, string | number | boolean>>;

export type PlaygamaMultiplayerState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type PlaygamaRoomLeaveReason = 'left' | 'connection_lost' | 'room_closed';

export interface PlaygamaRoomPlayer {
  readonly id: string;
  readonly name: string;
  readonly isHost: boolean;
  readonly properties: Readonly<Record<string, PlaygamaJsonValue>>;
}

export interface PlaygamaRoomInfo {
  readonly id: string;
  readonly maxPlayers: number;
  readonly isOpen: boolean;
  readonly isVisible: boolean;
  readonly hostId: string | null;
  readonly properties: Readonly<Record<string, PlaygamaJsonValue>>;
}

export interface PlaygamaIncomingMessage {
  readonly type: string;
  readonly data: PlaygamaJsonValue;
  readonly from: string;
}

/**
 * `all`, `others`, `host`, a specific player id, or a list of player ids.
 * Kept as `string | string[]` because the literal names are ordinary strings.
 */
export type PlaygamaMessageTarget = string | string[];

/** True when a string contains C0 control characters or DEL. */
export function hasPlaygamaControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export interface PlaygamaRoomEntryOptions {
  readonly maxPlayers: number;
  readonly filter: PlaygamaFilter;
  readonly properties: PlaygamaJsonObject;
  readonly playerName?: string;
  readonly playerProperties?: PlaygamaJsonObject;
  /** `createRoom` only; quick match ignores these flags. */
  readonly isVisible?: boolean;
  readonly isOpen?: boolean;
}

export type PlaygamaMultiplayerEvent =
  | { readonly type: 'state'; readonly state: PlaygamaMultiplayerState }
  | { readonly type: 'players-changed'; readonly players: readonly PlaygamaRoomPlayer[] }
  | { readonly type: 'room-updated'; readonly room: PlaygamaRoomInfo | null }
  | { readonly type: 'host-changed'; readonly hostId: string | null; readonly isHost: boolean }
  | { readonly type: 'message'; readonly message: PlaygamaIncomingMessage }
  | { readonly type: 'left'; readonly reason: PlaygamaRoomLeaveReason };

export type PlaygamaMultiplayerEventType = PlaygamaMultiplayerEvent['type'];

export type PlaygamaMultiplayerEventListener = (event: PlaygamaMultiplayerEvent) => void;

export const PLAYGAMA_MULTIPLAYER_ERROR_CODES = [
  'not_supported',
  'not_initialized',
  'already_in_room',
  'not_in_room',
  'room_not_found',
  'room_full',
  'room_closed',
  'invalid_request',
  'connection_failed',
  'invalid_response',
  'sdk_unavailable',
  'disposed',
  'unknown',
] as const;

export type PlaygamaMultiplayerErrorCode = (typeof PLAYGAMA_MULTIPLAYER_ERROR_CODES)[number];

export type PlaygamaMultiplayerOperation =
  | 'init'
  | 'createRoom'
  | 'joinOrCreateRoom'
  | 'leaveRoom'
  | 'setPlayerProperties'
  | 'send'
  | 'subscribe'
  | 'unsubscribe'
  | 'session';

const SAFE_ERROR_MESSAGES: Readonly<Record<PlaygamaMultiplayerErrorCode, string>> = Object.freeze({
  not_supported: 'Playgama Bridge Multiplayer is not supported by this platform or config',
  not_initialized: 'Playgama Bridge is not initialized',
  already_in_room: 'The player is already in a Playgama multiplayer room',
  not_in_room: 'The player is not in a Playgama multiplayer room',
  room_not_found: 'Playgama multiplayer room was not found',
  room_full: 'Playgama multiplayer room is full',
  room_closed: 'Playgama multiplayer room is closed for new players',
  invalid_request: 'Invalid Playgama multiplayer request',
  connection_failed: 'Playgama multiplayer connection failed',
  invalid_response: 'Playgama Bridge returned an invalid multiplayer response',
  sdk_unavailable: 'Playgama Bridge Multiplayer API is unavailable',
  disposed: 'Playgama multiplayer adapter or session is disposed',
  unknown: 'Unknown Playgama multiplayer error',
});

/**
 * Typed, closed error surfaced by the adapter and session. Raw SDK errors are
 * never attached as `cause`, and raw messages (which may contain credentials)
 * are never copied into this error.
 */
export class PlaygamaMultiplayerError extends Error {
  readonly code: PlaygamaMultiplayerErrorCode;
  readonly operation: PlaygamaMultiplayerOperation;

  constructor(code: PlaygamaMultiplayerErrorCode, operation: PlaygamaMultiplayerOperation, message?: string) {
    super(message ?? SAFE_ERROR_MESSAGES[code]);
    this.name = 'PlaygamaMultiplayerError';
    this.code = code;
    this.operation = operation;
  }
}

/** Narrow transport port consumed by `PlaygamaRoomSession`. */
export interface PlaygamaMultiplayerPort {
  readonly isSupported: boolean;
  readonly state: PlaygamaMultiplayerState;
  readonly playerId: string | null;
  readonly hostId: string | null;
  readonly roomId: string | null;
  readonly players: readonly PlaygamaRoomPlayer[];
  readonly room: PlaygamaRoomInfo | null;
  readonly isHost: boolean;
  createRoom(options: PlaygamaRoomEntryOptions): Promise<string>;
  joinOrCreateRoom(options: PlaygamaRoomEntryOptions): Promise<string>;
  leaveRoom(): void;
  setPlayerProperties(properties: PlaygamaJsonObject): void;
  /** `data` must be plain JSON; the adapter validates and clones it before SDK send. */
  send(type: string, data?: unknown, to?: PlaygamaMessageTarget): void;
  /** Subscribe to all normalized events. The returned function is idempotent. */
  subscribe(listener: PlaygamaMultiplayerEventListener): () => void;
}
