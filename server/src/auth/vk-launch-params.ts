/**
 * Strict server-side verification of VK Mini Apps / Games launch parameters.
 *
 * Official sources checked on 2026-12-28:
 * - https://dev.vk.ru/ru/development/launch/launch-params-sign
 * - https://github.com/VKCOM/vk-apps-launch-params (examples/typescript.ts, examples/node.js)
 *
 * Algorithm: keep decoded parameters whose names start with `vk_`, sort names
 * ascending, join `name=encodeURIComponent(value)` with `&`, compute
 * HMAC-SHA256 with the app's protected key, and compare against `sign` encoded
 * as unpadded base64url (the docs' PHP/Java snippets on the page print a stale
 * `exTIB...` sign for the sample; the official repository and independent
 * HMAC computation both give `htQF...` for that sample).
 *
 * Timestamp: the official page defines `vk_ts` as the generation time but does
 * not specify a signature lifetime or require an expiry check. The official
 * Go example's comment mentions expiry, yet its code (and all other official
 * examples) never checks a TTL. Default verification therefore does not invent
 * one; callers may opt into `maxAgeSeconds` / `maxFutureSkewSeconds` as an
 * explicit application policy. The server exchanges verified launch params for
 * its own short-lived opaque session token immediately.
 *
 * Values in raw queries are percent-decoded once with decodeURIComponent
 * semantics (`+` stays a literal plus, as in the official Node example; spaces
 * are `%20` per the docs) and re-encoded canonically with encodeURIComponent.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_VK_LAUNCH_QUERY_LENGTH = 8192;
export const MAX_VK_LAUNCH_PARAMS = 64;
export const VK_SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const DEFAULT_VK_MAX_FUTURE_SKEW_SECONDS = 60;

export type VkLaunchVerificationReason =
  | 'invalid_configuration'
  | 'invalid_input'
  | 'too_large'
  | 'malformed_query'
  | 'missing_signature'
  | 'missing_vk_params'
  | 'invalid_signature'
  | 'missing_required_param'
  | 'invalid_param'
  | 'app_id_mismatch'
  | 'timestamp_expired'
  | 'timestamp_in_future';

export interface VkLaunchVerificationOptions {
  /** If set, `vk_app_id` must equal this application id. */
  readonly expectedAppId?: number;
  /**
   * Optional freshness policy. When set, a signed `vk_ts` is required and
   * timestamps older than this many seconds are rejected. Not an official VK
   * rule; disabled by default because the official docs specify no TTL.
   */
  readonly maxAgeSeconds?: number;
  /** Tolerance for clock skew / future `vk_ts` when freshness is enabled. Default 60. */
  readonly maxFutureSkewSeconds?: number;
  /** Injectable Unix time in seconds for deterministic tests. */
  readonly nowSeconds?: number;
}

export interface VerifiedVkLaunchParams {
  readonly vk_user_id: number;
  readonly vk_app_id: number;
  readonly vk_ts: number | null;
  readonly vk_platform: string | null;
  readonly vk_language: string | null;
  /** All decoded signed `vk_*` parameters, including future ones. */
  readonly params: Readonly<Record<string, string>>;
}

export type VkLaunchVerificationResult =
  | { readonly ok: true; readonly launch: VerifiedVkLaunchParams }
  | {
      readonly ok: false;
      readonly reason: VkLaunchVerificationReason;
      readonly message: string;
    };

interface ParsedValues {
  readonly sign: string | undefined;
  readonly signed: ReadonlyMap<string, string>;
}

type ParseResult =
  | { readonly ok: true; readonly value: ParsedValues }
  | {
      readonly ok: false;
      readonly reason: VkLaunchVerificationReason;
      readonly message: string;
    };

function failure(reason: VkLaunchVerificationReason, message: string): VkLaunchVerificationResult {
  return { ok: false, reason, message };
}

function parseFailure(reason: VkLaunchVerificationReason, message: string): ParseResult {
  return { ok: false, reason, message };
}

function containsControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isSignedName(key: string): boolean {
  return key === 'sign' || key.startsWith('vk_');
}

function parseQueryString(query: string): ParseResult {
  if (query.length > MAX_VK_LAUNCH_QUERY_LENGTH) {
    return parseFailure('too_large', 'launch params query exceeds the size limit');
  }
  if (containsControlCharacter(query)) {
    return parseFailure('malformed_query', 'launch params query contains control characters');
  }
  const withoutQuestion = query.startsWith('?') ? query.slice(1) : query;
  if (withoutQuestion === '') {
    return { ok: true, value: { sign: undefined, signed: new Map() } };
  }
  const segments = withoutQuestion.split('&');
  if (segments.length > MAX_VK_LAUNCH_PARAMS) {
    return parseFailure('too_large', 'too many launch parameters');
  }

  const signed = new Map<string, string>();
  let sign: string | undefined;
  for (const segment of segments) {
    if (segment === '') {
      return parseFailure('malformed_query', 'launch params contain an empty pair');
    }
    const equalsIndex = segment.indexOf('=');
    if (equalsIndex <= 0) {
      return parseFailure('malformed_query', 'launch params contain a pair without a name or equals sign');
    }
    const rawKey = segment.slice(0, equalsIndex);
    const rawValue = segment.slice(equalsIndex + 1);
    let key: string;
    let value: string;
    try {
      key = decodeURIComponent(rawKey);
      value = decodeURIComponent(rawValue);
    } catch {
      return parseFailure('malformed_query', 'launch params contain malformed percent-encoding');
    }
    if (key === '' || containsControlCharacter(key) || containsControlCharacter(value)) {
      return parseFailure('malformed_query', 'launch params contain unsafe characters');
    }
    if (isSignedName(key)) {
      if (key === 'sign') {
        if (sign !== undefined) {
          return parseFailure('malformed_query', 'launch params contain duplicate sign');
        }
        sign = value;
      } else {
        if (signed.has(key)) {
          return parseFailure('malformed_query', 'launch params contain a duplicate signed parameter');
        }
        signed.set(key, value);
      }
    }
  }
  return { ok: true, value: { sign, signed } };
}

function parseObject(input: Readonly<Record<string, unknown>>): ParseResult {
  let keys: string[];
  try {
    keys = Object.keys(input);
  } catch {
    return parseFailure('invalid_input', 'launch params object cannot be read');
  }
  if (keys.length > MAX_VK_LAUNCH_PARAMS) {
    return parseFailure('too_large', 'too many launch parameters');
  }
  const signed = new Map<string, string>();
  let sign: string | undefined;
  let estimatedLength = 0;
  for (const key of keys) {
    let value: unknown;
    try {
      value = input[key];
    } catch {
      return parseFailure('invalid_input', 'launch params object cannot be read');
    }
    if (typeof value !== 'string') {
      return parseFailure('invalid_input', 'launch params object values must be strings');
    }
    estimatedLength += key.length + value.length + 2;
    if (estimatedLength > MAX_VK_LAUNCH_QUERY_LENGTH) {
      return parseFailure('too_large', 'launch params exceed the size limit');
    }
    if (key === '' || containsControlCharacter(key) || containsControlCharacter(value)) {
      return parseFailure('invalid_input', 'launch params contain unsafe characters');
    }
    if (key === 'sign') {
      sign = value;
    } else if (key.startsWith('vk_')) {
      signed.set(key, value);
    }
  }
  return { ok: true, value: { sign, signed } };
}

function parseInput(input: unknown): ParseResult {
  if (typeof input === 'string') return parseQueryString(input);
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    return parseObject(input as Readonly<Record<string, unknown>>);
  }
  return parseFailure('invalid_input', 'launch params must be a query string or a string-valued object');
}

function constantTimeEquals(expected: string, provided: string): boolean {
  const expectedBytes = Buffer.from(expected, 'utf8');
  const providedBytes = Buffer.from(provided, 'utf8');
  if (expectedBytes.length !== providedBytes.length) return false;
  return timingSafeEqual(expectedBytes, providedBytes);
}

function canonicalSignedQuery(signed: ReadonlyMap<string, string>): string | null {
  const keys = [...signed.keys()].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  const pairs: string[] = [];
  for (const key of keys) {
    const value = signed.get(key);
    if (value === undefined) return null;
    try {
      pairs.push(`${key}=${encodeURIComponent(value)}`);
    } catch {
      return null;
    }
  }
  return pairs.join('&');
}

function parsePositiveId(raw: string): number | null {
  if (!/^[1-9][0-9]{0,15}$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function parseTimestamp(raw: string): number | null {
  if (!/^(0|[1-9][0-9]{0,15})$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

function parseOptionalText(
  signed: ReadonlyMap<string, string>,
  key: string,
  pattern: RegExp,
): string | null | undefined {
  const value = signed.get(key);
  if (value === undefined) return null;
  if (value.length === 0 || value.length > 64 || !pattern.test(value)) return undefined;
  return value;
}

/**
 * Verifies VK launch parameters. Never throws for attacker-controlled input and
 * never echoes the secret or signature in error messages.
 */
export function verifyVkLaunchParams(
  input: string | Readonly<Record<string, unknown>>,
  appSecret: string,
  options: VkLaunchVerificationOptions = {},
): VkLaunchVerificationResult {
  if (typeof appSecret !== 'string' || appSecret.trim() === '') {
    return failure('invalid_configuration', 'VK application secret is not configured');
  }
  if (typeof options !== 'object' || options === null) {
    return failure('invalid_configuration', 'verification options must be an object');
  }
  const { expectedAppId, maxAgeSeconds, maxFutureSkewSeconds, nowSeconds } = options;
  if (
    expectedAppId !== undefined &&
    (typeof expectedAppId !== 'number' || !Number.isSafeInteger(expectedAppId) || expectedAppId <= 0)
  ) {
    return failure('invalid_configuration', 'expectedAppId must be a positive safe integer');
  }
  if (
    maxAgeSeconds !== undefined &&
    (typeof maxAgeSeconds !== 'number' || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0)
  ) {
    return failure('invalid_configuration', 'maxAgeSeconds must be a positive finite number');
  }
  if (
    maxFutureSkewSeconds !== undefined &&
    (typeof maxFutureSkewSeconds !== 'number' ||
      !Number.isFinite(maxFutureSkewSeconds) ||
      maxFutureSkewSeconds < 0)
  ) {
    return failure('invalid_configuration', 'maxFutureSkewSeconds must be a non-negative finite number');
  }
  if (
    nowSeconds !== undefined &&
    (typeof nowSeconds !== 'number' || !Number.isFinite(nowSeconds) || nowSeconds < 0)
  ) {
    return failure('invalid_configuration', 'nowSeconds must be a non-negative finite number');
  }

  const parsed = parseInput(input);
  if (!parsed.ok) return failure(parsed.reason, parsed.message);
  const { sign, signed } = parsed.value;
  if (sign === undefined || sign === '') {
    return failure('missing_signature', 'launch params do not contain a signature');
  }
  if (signed.size === 0) {
    return failure('missing_vk_params', 'launch params do not contain signed vk_ parameters');
  }

  const canonical = canonicalSignedQuery(signed);
  if (canonical === null) {
    return failure('invalid_param', 'launch params cannot be URL-encoded');
  }
  const expectedSignature = createHmac('sha256', appSecret).update(canonical, 'utf8').digest('base64url');
  if (!VK_SIGNATURE_PATTERN.test(sign) || !constantTimeEquals(expectedSignature, sign)) {
    return failure('invalid_signature', 'launch params signature does not match');
  }

  const rawUserId = signed.get('vk_user_id');
  if (rawUserId === undefined) {
    return failure('missing_required_param', 'signed launch params lack vk_user_id');
  }
  const rawAppId = signed.get('vk_app_id');
  if (rawAppId === undefined) {
    return failure('missing_required_param', 'signed launch params lack vk_app_id');
  }
  const vkUserId = parsePositiveId(rawUserId);
  if (vkUserId === null) {
    return failure('invalid_param', 'vk_user_id must be a positive safe integer');
  }
  const vkAppId = parsePositiveId(rawAppId);
  if (vkAppId === null) {
    return failure('invalid_param', 'vk_app_id must be a positive safe integer');
  }

  let vkTs: number | null = null;
  const rawTs = signed.get('vk_ts');
  if (rawTs !== undefined) {
    const parsedTs = parseTimestamp(rawTs);
    if (parsedTs === null) {
      return failure('invalid_param', 'vk_ts must be a non-negative safe integer');
    }
    vkTs = parsedTs;
  }
  const vkPlatform = parseOptionalText(signed, 'vk_platform', /^[A-Za-z0-9_.:-]+$/);
  if (vkPlatform === undefined) {
    return failure('invalid_param', 'vk_platform has an invalid format');
  }
  const vkLanguage = parseOptionalText(signed, 'vk_language', /^[A-Za-z0-9_-]+$/);
  if (vkLanguage === undefined) {
    return failure('invalid_param', 'vk_language has an invalid format');
  }

  if (expectedAppId !== undefined && vkAppId !== expectedAppId) {
    return failure('app_id_mismatch', 'launch params were issued for a different VK application');
  }

  if (maxAgeSeconds !== undefined) {
    if (vkTs === null) {
      return failure('missing_required_param', 'vk_ts is required when a launch freshness policy is enabled');
    }
    const now = nowSeconds ?? Math.floor(Date.now() / 1000);
    const maxFuture = maxFutureSkewSeconds ?? DEFAULT_VK_MAX_FUTURE_SKEW_SECONDS;
    if (vkTs - now > maxFuture) {
      return failure('timestamp_in_future', 'launch params timestamp is too far in the future');
    }
    if (now - vkTs > maxAgeSeconds) {
      return failure('timestamp_expired', 'launch params are older than the allowed age');
    }
  }

  return {
    ok: true,
    launch: {
      vk_user_id: vkUserId,
      vk_app_id: vkAppId,
      vk_ts: vkTs,
      vk_platform: vkPlatform,
      vk_language: vkLanguage,
      params: Object.freeze(Object.fromEntries(signed)),
    },
  };
}
