/**
 * Synchronous cache and transparent chunking facade over VK Storage.
 *
 * Official protocol used (VK Bridge 3.1.0, `@vkontakte/vk-bridge`):
 * - `VKWebAppStorageGet({ keys }) -> { keys: [{ key, value }] }`
 * - `VKWebAppStorageSet({ key, value }) -> { result: true }`
 *
 * VK variable names allow only `[A-Za-z0-9_-]` (max 100 characters), while
 * the game uses dotted keys. Every game key is therefore mapped injectively
 * to `s07_<unpadded-base64url(UTF-8 key)>`; application code never sees the
 * encoded names. VK documents a 1000-variable / ~1000-call-per-hour budget
 * per user and truncates oversized values (English docs: first 4096 bytes;
 * Russian docs also mention 2236 characters for a serialized string).
 *
 * Values are stored as ASCII-only, integrity-checked envelopes:
 * - small:    `s07s1:<byteLength>:<fnv1a32>:<base64url(UTF-8)>`
 * - manifest: `s07m1:<generation>:<chunks>:<byteLength>:<fnv1a32>:<dataChars>`
 * - chunk:    `s07c1:<generation>:<base64url fragment>` (max 2048 data chars)
 *
 * At most 1536 raw bytes go into one envelope, so every stored string stays
 * below 2100 ASCII characters/bytes (below both documented limits: 4096
 * bytes and 2236 characters for a serialized value).
 * Larger values are split into generation-scoped chunk variables and a root
 * manifest. Parts are written and acknowledged first; the manifest commit is
 * the logical save point and happens last. Readers only follow the committed
 * manifest, so a failed/disconnected write never corrupts the previous value.
 * Old or uncommitted parts are cleaned with empty-value StorageSet calls after
 * commit/failure. VK Storage has no multi-key transaction or CAS: concurrent
 * sessions are last-manifest-wins and a cleanup interrupted by the host may
 * leave harmless orphan chunk variables that consume quota.
 *
 * Durability: `setItem` remains a synchronous cache write followed by a
 * background save. `status.durability` is `'confirmed'` only after every VK
 * call needed by the latest logical value returned `result: true`; it is
 * `'unconfirmed'` while pending or after a rejection. VK-reported persistence
 * is not an fsync/backup guarantee, and an accepted write can still be
 * superseded by another device.
 */

import {
  VkStorageError,
  VkStorageFormatError,
  VkStoragePreloadError,
  VkStorageQuotaError,
  VkStorageWriteError,
} from './errors';
import { describeVkError, isRecord, withVkTimeout } from './transport';
import type { VkBridgeLike } from './transport';

/** Logical keys read or written synchronously by CareerStore, the hangar and audio. */
export const CAREER_PROFILE_KEY = 'sector07.career.v14';
export const CAREER_BACKUP_KEY = 'sector07.career.v14.backup';
export const CAREER_QUARANTINE_KEY = 'sector07.career.v14.quarantine';
export const CAREER_FALLBACK_KEYS = [
  'sector07.career.v13',
  'sector07.career.v12',
  'sector07.career.v11',
  'sector07.career.v10',
  'sector07.career.v9',
  'sector07.career.v8',
  'sector07.career.v4',
] as const;
export const LEGACY_KIT_KEY = 'dock3kit';
export const SKIN_STORAGE_KEY = 'sector07.skin';
export const SHAKE_STORAGE_KEY = 'sector07.shake';
export const AUDIO_CHANNEL_KEYS = ['sector09.music', 'sector09.sfx', 'sector09.clicks'] as const;
/** Android/VK guest recovery credential for the own-server online session (never an access token). */
export const ONLINE_RECOVERY_STORAGE_KEY = 'sector07.online.recovery.v1';

/** Every logical key served by the synchronous facade, in preload order (no duplicates). */
export const VK_SYNC_STORAGE_KEYS: readonly string[] = Object.freeze([
  CAREER_PROFILE_KEY,
  CAREER_BACKUP_KEY,
  CAREER_QUARANTINE_KEY,
  ...CAREER_FALLBACK_KEYS,
  LEGACY_KIT_KEY,
  SKIN_STORAGE_KEY,
  SHAKE_STORAGE_KEY,
  ...AUDIO_CHANNEL_KEYS,
  ONLINE_RECOVERY_STORAGE_KEY,
]);

export const DEFAULT_VK_REQUEST_TIMEOUT_MS = 30_000;
/** Official per-user variable limit for VK Storage. */
export const VK_STORAGE_MAX_VARIABLES = 1000;
export const VK_STORAGE_MAX_KEY_LENGTH = 100;
/** Raw UTF-8 bytes per envelope: base64url expands 1536 bytes to exactly 2048 chars. */
export const VK_STORAGE_CHUNK_RAW_BYTES = 1536;
export const VK_STORAGE_CHUNK_DATA_CHARS = 2048;
/** Documented character cap for a serialized VK Storage value (Russian docs). */
export const VK_STORAGE_SERIALIZED_VALUE_LIMIT_CHARS = 2236;
/** Documented byte cap for a VK Storage value (English docs). */
export const VK_STORAGE_RAW_VALUE_LIMIT_BYTES = 4096;

const KEY_ALIAS_PREFIX = 's07_';
const SINGLE_PREFIX = 's07s1:';
const MANIFEST_PREFIX = 's07m1:';
const CHUNK_PREFIX = 's07c1:';
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const GENERATION_PATTERN = /^[a-z0-9]{1,24}$/;
const CHECKSUM_PATTERN = /^[0-9a-f]{8}$/;
const PART_PRELOAD_BATCH_SIZE = 100;
const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
const BASE64URL_DECODE = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let index = 0; index < BASE64URL_ALPHABET.length; index += 1) {
    table[BASE64URL_ALPHABET.charCodeAt(index)] = index;
  }
  return table;
})();

let generationCounter = 0;

/** Logging sink; tests inject a spy instead of touching the console. */
export interface VkLogger {
  readonly info: (message: string, ...args: unknown[]) => void;
  readonly warn: (message: string, ...args: unknown[]) => void;
  readonly error: (message: string, ...args: unknown[]) => void;
}

export type VkStoragePhase = 'idle' | 'loading' | 'ready' | 'failed';
export type VkWriteState = 'idle' | 'pending' | 'accepted' | 'rejected';
export type VkStorageDurability = 'unconfirmed' | 'confirmed';

/** Observable state of the synchronous facade. Snapshots are frozen. */
export interface VkStorageStatus {
  readonly phase: VkStoragePhase;
  /** Logical application keys requested by the root preload read. */
  readonly preloadedKeys: number;
  /** Committed chunk variables fetched by follow-up preload reads. */
  readonly preloadedChunks: number;
  readonly preloadError: string | null;
  /** Logical synchronous writes still waiting for their VK calls to settle. */
  readonly pendingWrites: number;
  /** Logical writes confirmed by VK `result: true` for every required call. */
  readonly acceptedWrites: number;
  /** Logical writes rejected by VK, a timeout, invalid result or local quota. */
  readonly rejectedWrites: number;
  readonly lastWriteState: VkWriteState;
  readonly lastRejectedKey: string | null;
  readonly lastError: string | null;
  /**
   * `'confirmed'` only when no logical write is pending and the latest write
   * received its documented VK acknowledgement. Otherwise `'unconfirmed'`.
   */
  readonly durability: VkStorageDurability;
}

export type VkStorageStatusListener = (status: VkStorageStatus) => void;

export interface VkSyncStorageOptions {
  /** Maximum wait for each VK Bridge request; defaults to 30 seconds. */
  readonly timeoutMs?: number;
  /** Test/tuning seam. Production defaults to VK's official 1000 variables. */
  readonly maxVariables?: number;
}

interface StoredGeneration {
  /** `null` for a single-value envelope, otherwise the committed manifest generation. */
  readonly generation: string | null;
  /** Number of committed chunk variables; zero for a single/absent value. */
  readonly chunks: number;
}

interface SinglePlan {
  readonly kind: 'single';
  readonly value: string;
}

interface ChunkedPlan {
  readonly kind: 'chunked';
  readonly chunks: readonly string[];
  readonly byteLength: number;
  readonly checksum: string;
}

interface DeletePlan {
  readonly kind: 'delete';
}

type VkWritePlan = SinglePlan | ChunkedPlan | DeletePlan;

interface ParsedManifest {
  readonly generation: string;
  readonly chunks: number;
  readonly byteLength: number;
  readonly checksum: string;
  readonly dataChars: number;
}

interface PendingManifest {
  readonly key: string;
  readonly alias: string;
  readonly manifest: ParsedManifest;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const hasSecond = index + 1 < bytes.length;
    const hasThird = index + 2 < bytes.length;
    const second = hasSecond ? (bytes[index + 1] ?? 0) : 0;
    const third = hasThird ? (bytes[index + 2] ?? 0) : 0;
    output += BASE64URL_ALPHABET[first >> 2] ?? '';
    output += BASE64URL_ALPHABET[((first & 0x03) << 4) | (second >> 4)] ?? '';
    if (hasSecond) output += BASE64URL_ALPHABET[((second & 0x0f) << 2) | (third >> 6)] ?? '';
    if (hasThird) output += BASE64URL_ALPHABET[third & 0x3f] ?? '';
  }
  return output;
}

function decodeBase64Url(text: string): Uint8Array {
  if (text.length === 0 || text.length % 4 === 1 || !BASE64URL_PATTERN.test(text)) {
    throw new VkStorageFormatError('VK storage value contains malformed base64url data');
  }
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of text) {
    const code = character.charCodeAt(0);
    const value = code < 128 ? (BASE64URL_DECODE[code] ?? -1) : -1;
    if (value < 0) throw new VkStorageFormatError('VK storage value contains malformed base64url data');
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= bits === 0 ? 0 : (1 << bits) - 1;
    }
  }
  if (buffer !== 0) {
    throw new VkStorageFormatError('VK storage value contains non-canonical base64url trailing bits');
  }
  return Uint8Array.from(bytes);
}

function fnv1aHex(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function decodeUtf8(bytes: Uint8Array, key: string): string {
  try {
    return UTF8_DECODER.decode(bytes);
  } catch (error: unknown) {
    throw new VkStorageFormatError(`VK storage value for key "${key}" is not valid UTF-8`, {
      cause: error,
    });
  }
}

function createGeneration(): string {
  generationCounter = (generationCounter + 1) % 46_656;
  const time = Date.now().toString(36);
  const sequence = generationCounter.toString(36);
  const random = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  return `${time}${sequence}${random}`;
}

/**
 * Maps a dotted application key to a documented-valid VK variable name.
 * Base64url is injective, so differently spelled application keys never alias.
 */
export function vkStorageKey(appKey: string): string {
  if (typeof appKey !== 'string' || appKey.length === 0) {
    throw new VkStorageError('VK storage key must be a non-empty string');
  }
  const alias = `${KEY_ALIAS_PREFIX}${encodeBase64Url(UTF8_ENCODER.encode(appKey))}`;
  if (alias.length > VK_STORAGE_MAX_KEY_LENGTH || !BASE64URL_PATTERN.test(alias)) {
    throw new VkStorageError(
      `VK variable name for application key "${appKey}" exceeds ${VK_STORAGE_MAX_KEY_LENGTH} characters or contains invalid symbols`,
    );
  }
  return alias;
}

function encodeVkWriteValue(raw: string): VkWritePlan {
  if (raw === '') return { kind: 'delete' };
  const bytes = UTF8_ENCODER.encode(raw);
  const checksum = fnv1aHex(bytes);
  const base64 = encodeBase64Url(bytes);
  if (bytes.length <= VK_STORAGE_CHUNK_RAW_BYTES) {
    return { kind: 'single', value: `${SINGLE_PREFIX}${bytes.length}:${checksum}:${base64}` };
  }
  const chunks: string[] = [];
  for (let offset = 0; offset < base64.length; offset += VK_STORAGE_CHUNK_DATA_CHARS) {
    chunks.push(base64.slice(offset, offset + VK_STORAGE_CHUNK_DATA_CHARS));
  }
  return { kind: 'chunked', chunks, byteLength: bytes.length, checksum };
}

function buildManifest(generation: string, plan: ChunkedPlan): string {
  const dataChars = plan.chunks.reduce((total, chunk) => total + chunk.length, 0);
  return `${MANIFEST_PREFIX}${generation}:${plan.chunks.length}:${plan.byteLength}:${plan.checksum}:${dataChars}`;
}

function decodeSingleStored(stored: string, key: string): string {
  if (!stored.startsWith(SINGLE_PREFIX)) {
    throw new VkStorageFormatError(`VK storage value for key "${key}" has an unsupported format`);
  }
  const fields = stored.slice(SINGLE_PREFIX.length).split(':');
  if (fields.length !== 3) {
    throw new VkStorageFormatError(`VK storage value for key "${key}" is malformed`);
  }
  const [lengthText = '', checksum = '', base64 = ''] = fields;
  if (!/^\d+$/.test(lengthText) || !CHECKSUM_PATTERN.test(checksum)) {
    throw new VkStorageFormatError(`VK storage value for key "${key}" is malformed`);
  }
  const expectedBytes = Number(lengthText);
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes <= 0) {
    throw new VkStorageFormatError(`VK storage value for key "${key}" has an invalid byte length`);
  }
  const bytes = decodeBase64Url(base64);
  if (bytes.length !== expectedBytes) {
    throw new VkStorageFormatError(`VK storage value for key "${key}" failed the byte length check`);
  }
  if (fnv1aHex(bytes) !== checksum) {
    throw new VkStorageFormatError(`VK storage value for key "${key}" failed the checksum check`);
  }
  return decodeUtf8(bytes, key);
}

function parseManifestStored(stored: string, key: string): ParsedManifest {
  if (!stored.startsWith(MANIFEST_PREFIX)) {
    throw new VkStorageFormatError(`VK storage manifest for key "${key}" is malformed`);
  }
  const fields = stored.slice(MANIFEST_PREFIX.length).split(':');
  if (fields.length !== 5) {
    throw new VkStorageFormatError(`VK storage manifest for key "${key}" is malformed`);
  }
  const [generation = '', chunksText = '', bytesText = '', checksum = '', charsText = ''] = fields;
  if (
    !GENERATION_PATTERN.test(generation) ||
    !/^\d+$/.test(chunksText) ||
    !/^\d+$/.test(bytesText) ||
    !CHECKSUM_PATTERN.test(checksum) ||
    !/^\d+$/.test(charsText)
  ) {
    throw new VkStorageFormatError(`VK storage manifest for key "${key}" is malformed`);
  }
  const chunks = Number(chunksText);
  const byteLength = Number(bytesText);
  const dataChars = Number(charsText);
  if (
    !Number.isSafeInteger(chunks) ||
    chunks <= 0 ||
    chunks > VK_STORAGE_MAX_VARIABLES ||
    !Number.isSafeInteger(byteLength) ||
    byteLength <= VK_STORAGE_CHUNK_RAW_BYTES ||
    !Number.isSafeInteger(dataChars) ||
    chunks !== Math.ceil(dataChars / VK_STORAGE_CHUNK_DATA_CHARS) ||
    dataChars !== Math.ceil((byteLength * 4) / 3) ||
    byteLength > chunks * VK_STORAGE_CHUNK_RAW_BYTES
  ) {
    throw new VkStorageFormatError(`VK storage manifest for key "${key}" is malformed`);
  }
  return { generation, chunks, byteLength, checksum, dataChars };
}

function decodeChunkedStored(
  manifest: ParsedManifest,
  alias: string,
  rawParts: ReadonlyMap<string, string>,
  key: string,
): string {
  let base64 = '';
  for (let index = 0; index < manifest.chunks; index += 1) {
    const partKey = `${alias}_${manifest.generation}_${index}`;
    const stored = rawParts.get(partKey);
    if (stored === undefined || stored === '') {
      throw new VkStorageFormatError(
        `VK storage is missing chunk ${index} of ${manifest.chunks} for key "${key}"`,
      );
    }
    if (!stored.startsWith(CHUNK_PREFIX)) {
      throw new VkStorageFormatError(`VK storage chunk ${index} for key "${key}" is malformed`);
    }
    const rest = stored.slice(CHUNK_PREFIX.length);
    const separator = rest.indexOf(':');
    if (separator <= 0) {
      throw new VkStorageFormatError(`VK storage chunk ${index} for key "${key}" is malformed`);
    }
    const generation = rest.slice(0, separator);
    const data = rest.slice(separator + 1);
    if (generation !== manifest.generation) {
      throw new VkStorageFormatError(
        `VK storage chunk ${index} for key "${key}" has a mismatched generation`,
      );
    }
    if (
      !GENERATION_PATTERN.test(generation) ||
      data.length === 0 ||
      data.length > VK_STORAGE_CHUNK_DATA_CHARS ||
      !BASE64URL_PATTERN.test(data) ||
      (index < manifest.chunks - 1 && data.length !== VK_STORAGE_CHUNK_DATA_CHARS)
    ) {
      throw new VkStorageFormatError(`VK storage chunk ${index} for key "${key}" is malformed`);
    }
    base64 += data;
  }
  if (base64.length !== manifest.dataChars) {
    throw new VkStorageFormatError(`VK storage chunks for key "${key}" failed the length check`);
  }
  const bytes = decodeBase64Url(base64);
  if (bytes.length !== manifest.byteLength) {
    throw new VkStorageFormatError(`VK storage chunks for key "${key}" failed the byte length check`);
  }
  if (fnv1aHex(bytes) !== manifest.checksum) {
    throw new VkStorageFormatError(`VK storage chunks for key "${key}" failed the checksum check`);
  }
  return decodeUtf8(bytes, key);
}

function decodeGetResponse(response: unknown, requestedAliases: readonly string[]): Map<string, string> {
  if (!isRecord(response) || !Array.isArray(response.keys)) {
    throw new VkStorageFormatError(
      'VK storage returned a malformed VKWebAppStorageGet response: keys must be an array',
    );
  }
  const requested = new Set(requestedAliases);
  const found = new Map<string, string>();
  for (const entry of response.keys as unknown[]) {
    if (!isRecord(entry) || typeof entry.key !== 'string' || typeof entry.value !== 'string') {
      throw new VkStorageFormatError(
        'VK storage returned a malformed VKWebAppStorageGet response: each key and value must be a string',
      );
    }
    if (!requested.has(entry.key)) {
      throw new VkStorageFormatError(
        'VK storage returned an unexpected variable in a VKWebAppStorageGet response',
      );
    }
    if (found.has(entry.key)) {
      throw new VkStorageFormatError(
        'VK storage returned a duplicate variable in a VKWebAppStorageGet response',
      );
    }
    if (entry.value !== '') found.set(entry.key, entry.value);
  }
  return found;
}

export class VkSyncStorage {
  private readonly keys: readonly string[];
  private readonly aliasByKey: ReadonlyMap<string, string>;
  private readonly timeoutMs: number;
  private readonly maxVariables: number;
  private readonly cache = new Map<string, string>();
  /** Committed generation metadata for every present logical key. */
  private readonly committed = new Map<string, StoredGeneration>();
  /** Token -> extra VK variables reserved above the committed footprint. */
  private readonly reservations = new Map<string, number>();
  /** Tail of the serialized write chain for each logical key. */
  private readonly writeQueues = new Map<string, Promise<void>>();
  private readonly listeners = new Set<VkStorageStatusListener>();
  private phase: VkStoragePhase = 'idle';
  private preloadedKeys = 0;
  private preloadedChunks = 0;
  private preloadError: string | null = null;
  private acceptedWrites = 0;
  private rejectedWrites = 0;
  private lastWriteState: VkWriteState = 'idle';
  private lastRejectedKey: string | null = null;
  private lastError: string | null = null;
  private committedFootprint = 0;
  private writeSequence = 0;

  constructor(
    private readonly bridge: VkBridgeLike,
    keys: readonly string[] = VK_SYNC_STORAGE_KEYS,
    private readonly logger: VkLogger = console,
    options: VkSyncStorageOptions = {},
  ) {
    const timeoutMs = options.timeoutMs ?? DEFAULT_VK_REQUEST_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new RangeError('VK storage timeoutMs must be a positive finite number');
    }
    const maxVariables = options.maxVariables ?? VK_STORAGE_MAX_VARIABLES;
    if (!Number.isInteger(maxVariables) || maxVariables <= 0) {
      throw new RangeError('VK storage maxVariables must be a positive integer');
    }
    this.timeoutMs = timeoutMs;
    this.maxVariables = maxVariables;
    this.keys = Object.freeze([...keys]);
    const aliases = new Map<string, string>();
    const reverse = new Map<string, string>();
    for (const key of this.keys) {
      if (aliases.has(key) || reverse.has(key)) {
        throw new VkStorageError(`VK storage key list contains a duplicate: "${key}"`);
      }
      const alias = vkStorageKey(key);
      if (reverse.has(alias)) {
        throw new VkStorageError(`VK storage key alias collision for "${key}"`);
      }
      aliases.set(key, alias);
      reverse.set(alias, key);
    }
    this.aliasByKey = aliases;
  }

  get status(): VkStorageStatus {
    const pendingWrites = this.reservations.size;
    return Object.freeze({
      phase: this.phase,
      preloadedKeys: this.preloadedKeys,
      preloadedChunks: this.preloadedChunks,
      preloadError: this.preloadError,
      pendingWrites,
      acceptedWrites: this.acceptedWrites,
      rejectedWrites: this.rejectedWrites,
      lastWriteState: this.lastWriteState,
      lastRejectedKey: this.lastRejectedKey,
      lastError: this.lastError,
      durability: this.lastWriteState === 'accepted' && pendingWrites === 0 ? 'confirmed' : 'unconfirmed',
    });
  }

  /** Observe status changes, including rejected background writes. */
  onChange(listener: VkStorageStatusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Reads all root variables in one VKWebAppStorageGet call, then reads any
   * committed chunk variables in follow-up calls. Any protocol/envelope error
   * rejects and leaves the facade unusable: the game never starts with an
   * empty cache that could overwrite real progress.
   */
  async preload(): Promise<void> {
    if (this.phase === 'ready') return;
    if (this.phase === 'loading') {
      throw new VkStoragePreloadError('VK storage preload is already in progress');
    }
    this.phase = 'loading';
    this.preloadError = null;
    this.notify();
    try {
      const rootAliases = this.keys.map((key) => this.requireAlias(key));
      const rawRoots = await this.readRemote(rootAliases, 'application keys');
      const nextCache = new Map<string, string>();
      const nextCommitted = new Map<string, StoredGeneration>();
      const pendingManifests: PendingManifest[] = [];
      for (const key of this.keys) {
        const alias = this.requireAlias(key);
        const stored = rawRoots.get(alias);
        if (stored === undefined) continue;
        if (stored.startsWith(MANIFEST_PREFIX)) {
          pendingManifests.push({ key, alias, manifest: parseManifestStored(stored, key) });
        } else if (stored.startsWith(SINGLE_PREFIX)) {
          nextCache.set(key, decodeSingleStored(stored, key));
          nextCommitted.set(key, { generation: null, chunks: 0 });
        } else {
          throw new VkStorageFormatError(`VK storage value for key "${key}" has an unsupported format`);
        }
      }
      const allPartKeys = pendingManifests.flatMap(({ alias, manifest }) =>
        Array.from(
          { length: manifest.chunks },
          (_unused, index) => `${alias}_${manifest.generation}_${index}`,
        ),
      );
      const rawParts = new Map<string, string>();
      for (let offset = 0; offset < allPartKeys.length; offset += PART_PRELOAD_BATCH_SIZE) {
        const batch = allPartKeys.slice(offset, offset + PART_PRELOAD_BATCH_SIZE);
        const loaded = await this.readRemote(batch, 'committed chunk variables');
        for (const [partKey, value] of loaded) rawParts.set(partKey, value);
      }
      let totalChunks = 0;
      let footprint = 0;
      for (const { key, alias, manifest } of pendingManifests) {
        const text = decodeChunkedStored(manifest, alias, rawParts, key);
        nextCache.set(key, text);
        nextCommitted.set(key, { generation: manifest.generation, chunks: manifest.chunks });
        totalChunks += manifest.chunks;
      }
      for (const info of nextCommitted.values()) footprint += 1 + info.chunks;
      if (footprint > this.maxVariables) {
        throw new VkStorageQuotaError(
          `VK storage quota: facade-managed state uses ${footprint} variables, exceeding the configured VK Storage limit of ${this.maxVariables}; refusing to start with an empty profile`,
        );
      }
      this.cache.clear();
      for (const [key, value] of nextCache) this.cache.set(key, value);
      this.committed.clear();
      for (const [key, info] of nextCommitted) this.committed.set(key, info);
      this.committedFootprint = footprint;
      this.preloadedKeys = this.keys.length;
      this.preloadedChunks = totalChunks;
      this.phase = 'ready';
      this.notify();
    } catch (error: unknown) {
      const described = describeVkError(error);
      this.phase = 'failed';
      this.preloadError = described;
      this.preloadedKeys = 0;
      this.preloadedChunks = 0;
      this.cache.clear();
      this.committed.clear();
      this.committedFootprint = 0;
      this.notify();
      if (error instanceof VkStorageFormatError) {
        throw new VkStorageFormatError(`${described}; refusing to start with an empty profile`, {
          cause: error,
        });
      }
      if (error instanceof VkStorageError) throw error;
      throw new VkStoragePreloadError(
        `VK storage preload failed; refusing to start with an empty profile: ${described}`,
        { cause: error },
      );
    }
  }

  /** Synchronous cache read. Throws instead of pretending storage is empty. */
  getItem(key: string): string | null {
    this.assertReady();
    return this.cache.get(key) ?? null;
  }

  /**
   * Updates the cache immediately and queues a background VK Storage save.
   * The returned logical write is accepted only after VK acknowledges every
   * required StorageSet call. Failures are logged and exposed through
   * status/onChange; background calls never reject into the UI.
   */
  setItem(key: string, value: string): void {
    this.assertReady();
    if (typeof key !== 'string' || key.length === 0) {
      throw new VkStorageError('VK storage key must be a non-empty string');
    }
    const alias = this.aliasByKey.get(key);
    if (alias === undefined) {
      throw new VkStorageError(`VK storage key "${key}" was not preloaded; add it to VK_SYNC_STORAGE_KEYS`);
    }
    if (typeof value !== 'string') {
      throw new VkStorageError(`VK storage value for key "${key}" must be a string`);
    }
    const plan = encodeVkWriteValue(value);
    const newChunks = plan.kind === 'chunked' ? plan.chunks.length : 0;
    const newPresent = plan.kind !== 'delete';
    const oldPresent = this.committed.has(key);
    // New chunk keys are allocated before the old generation is deleted. A new
    // logical root also adds one variable when the key does not exist yet.
    const reservedVariables = newChunks + (!oldPresent && newPresent ? 1 : 0);
    const projectedPeak = this.committedFootprint + this.totalReservedVariables() + reservedVariables;
    if (projectedPeak > this.maxVariables) {
      const quotaError = new VkStorageQuotaError(
        `VK storage quota: writing key "${key}" would use up to ${projectedPeak} facade-managed variables, but the configured VK Storage limit is ${this.maxVariables}`,
      );
      this.failWrite(key, quotaError);
      throw quotaError;
    }
    const token = `w${(this.writeSequence += 1).toString(36)}`;
    this.reservations.set(token, reservedVariables);
    if (plan.kind === 'delete') this.cache.delete(key);
    else this.cache.set(key, value);
    this.lastWriteState = 'pending';
    this.notify();

    const previous = this.writeQueues.get(key) ?? Promise.resolve();
    const task = previous.then(() => this.performWrite(key, alias, plan, token));
    this.writeQueues.set(key, task);
    void task.then(() => {
      if (this.writeQueues.get(key) === task) this.writeQueues.delete(key);
    });
  }

  private totalReservedVariables(): number {
    let total = 0;
    for (const count of this.reservations.values()) total += count;
    return total;
  }

  private requireAlias(key: string): string {
    const alias = this.aliasByKey.get(key);
    if (alias === undefined) throw new VkStorageError(`VK storage key "${key}" was not preloaded`);
    return alias;
  }

  private async readRemote(keys: readonly string[], context: string): Promise<Map<string, string>> {
    if (keys.length === 0) return new Map();
    let response: unknown;
    try {
      response = await withVkTimeout(
        () => this.bridge.send('VKWebAppStorageGet', { keys: [...keys] }),
        this.timeoutMs,
        () =>
          new VkStoragePreloadError(
            `VK storage preload failed: VKWebAppStorageGet timed out after ${this.timeoutMs} ms while reading ${context}; refusing to start with an empty profile`,
          ),
      );
    } catch (error: unknown) {
      if (error instanceof VkStorageError) throw error;
      throw new VkStoragePreloadError(
        `VK storage preload failed while reading ${context}; refusing to start with an empty profile: ${describeVkError(error)}`,
        { cause: error },
      );
    }
    return decodeGetResponse(response, keys);
  }

  private async setRemote(key: string, value: string): Promise<void> {
    let response: unknown;
    try {
      response = await withVkTimeout(
        () => this.bridge.send('VKWebAppStorageSet', { key, value }),
        this.timeoutMs,
        () =>
          new VkStorageWriteError(
            `VKWebAppStorageSet timed out after ${this.timeoutMs} ms for VK key "${key}"`,
          ),
      );
    } catch (error: unknown) {
      if (error instanceof VkStorageWriteError) throw error;
      throw new VkStorageWriteError(
        `VK storage write failed for VK key "${key}": ${describeVkError(error)}`,
        { cause: error },
      );
    }
    if (!isRecord(response) || response.result !== true) {
      throw new VkStorageWriteError(`VK storage write for VK key "${key}" did not return result: true`);
    }
  }

  private async performWrite(key: string, alias: string, plan: VkWritePlan, token: string): Promise<void> {
    try {
      if (plan.kind === 'single') {
        const oldInfo = this.committed.get(key);
        await this.setRemote(alias, plan.value);
        if (oldInfo && oldInfo.generation !== null && oldInfo.chunks > 0) {
          await this.cleanupParts(alias, oldInfo, key, 'replaced');
        }
        this.acceptSingle(key, token);
        return;
      }
      if (plan.kind === 'delete') {
        const oldInfo = this.committed.get(key);
        await this.setRemote(alias, '');
        if (oldInfo && oldInfo.generation !== null && oldInfo.chunks > 0) {
          await this.cleanupParts(alias, oldInfo, key, 'replaced');
        }
        this.acceptDelete(key, token);
        return;
      }
      const generation = createGeneration();
      const partKeys = plan.chunks.map((_chunk, index) => `${alias}_${generation}_${index}`);
      const written: string[] = [];
      try {
        for (let index = 0; index < plan.chunks.length; index += 1) {
          const partKey = partKeys[index];
          const chunk = plan.chunks[index];
          if (partKey === undefined || chunk === undefined) {
            throw new VkStorageWriteError('VK storage chunk plan is inconsistent');
          }
          await this.setRemote(partKey, `${CHUNK_PREFIX}${generation}:${chunk}`);
          written.push(partKey);
        }
        await this.setRemote(alias, buildManifest(generation, plan));
      } catch (error: unknown) {
        await this.cleanupKeys(written, key, 'uncommitted');
        throw error;
      }
      const oldInfo = this.committed.get(key);
      if (oldInfo && oldInfo.generation !== null && oldInfo.chunks > 0) {
        await this.cleanupParts(alias, oldInfo, key, 'replaced');
      }
      this.acceptChunked(key, generation, plan.chunks.length, token);
    } catch (error: unknown) {
      const typed =
        error instanceof VkStorageError
          ? error
          : new VkStorageWriteError(describeVkError(error), { cause: error });
      this.failWrite(key, typed, token);
    }
  }

  private async cleanupParts(
    alias: string,
    info: StoredGeneration,
    key: string,
    reason: 'uncommitted' | 'replaced',
  ): Promise<void> {
    if (info.generation === null || info.chunks <= 0) return;
    const keys = Array.from(
      { length: info.chunks },
      (_unused, index) => `${alias}_${info.generation ?? ''}_${index}`,
    );
    await this.cleanupKeys(keys, key, reason);
  }

  private async cleanupKeys(
    keys: readonly string[],
    logicalKey: string,
    reason: 'uncommitted' | 'replaced' | 'old',
  ): Promise<void> {
    let failures = 0;
    let lastFailure = '';
    for (const key of keys) {
      try {
        await this.setRemote(key, '');
      } catch (error: unknown) {
        failures += 1;
        lastFailure = describeVkError(error);
      }
    }
    if (failures > 0) {
      this.logger.warn(
        `[vk] failed to remove ${failures} ${reason} storage chunk(s) for key "${logicalKey}": ${lastFailure}`,
      );
    }
  }

  private acceptSingle(key: string, token: string): void {
    this.replaceCommitted(key, { generation: null, chunks: 0 });
    this.acceptWrite(token);
  }

  private acceptChunked(key: string, generation: string, chunks: number, token: string): void {
    this.replaceCommitted(key, { generation, chunks });
    this.acceptWrite(token);
  }

  private acceptDelete(key: string, token: string): void {
    const old = this.committed.get(key);
    if (old) {
      this.committedFootprint -= 1 + old.chunks;
      this.committed.delete(key);
    }
    this.acceptWrite(token);
  }

  private replaceCommitted(key: string, next: StoredGeneration): void {
    const old = this.committed.get(key);
    if (old) this.committedFootprint -= 1 + old.chunks;
    this.committed.set(key, next);
    this.committedFootprint += 1 + next.chunks;
  }

  private acceptWrite(token: string): void {
    this.reservations.delete(token);
    this.acceptedWrites += 1;
    this.lastWriteState = 'accepted';
    this.lastError = null;
    this.notify();
  }

  private failWrite(key: string, error: unknown, token?: string): void {
    if (token !== undefined) this.reservations.delete(token);
    const message = describeVkError(error);
    this.rejectedWrites += 1;
    this.lastWriteState = 'rejected';
    this.lastRejectedKey = key;
    this.lastError = message;
    this.logger.error(`[vk] storage write rejected for key "${key}": ${message}`);
    this.notify();
  }

  private assertReady(): void {
    if (this.phase === 'ready') return;
    if (this.phase === 'failed') {
      throw new VkStorageError(`VK storage is unavailable: ${this.preloadError ?? 'preload failed'}`);
    }
    if (this.phase === 'loading') throw new VkStorageError('VK storage is still loading');
    throw new VkStorageError('VK storage has not been initialized');
  }

  private notify(): void {
    if (this.listeners.size === 0) return;
    const snapshot = this.status;
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot);
      } catch (error: unknown) {
        this.logger.error(`[vk] storage status listener failed: ${describeVkError(error)}`);
      }
    }
  }
}
