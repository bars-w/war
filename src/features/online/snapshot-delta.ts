import type { KernelSnapshot } from '../battle/kernel/match-kernel';

export const SNAPSHOT_DELTA_VERSION = 1 as const;
export const MAX_SNAPSHOT_DELTA_DEPTH = 48;
export const MAX_SNAPSHOT_DELTA_NODES = 20_000;
export const MAX_SNAPSHOT_DELTA_ARRAY = 4_096;
export const MAX_SNAPSHOT_DELTA_STRING = 65_536;
const MAX_KEY_LENGTH = 128;

export type SnapshotPatchValue =
  | null
  | boolean
  | number
  | string
  | readonly SnapshotPatchValue[]
  | { readonly [key: string]: SnapshotPatchValue };

export type SnapshotPatchObject = { readonly [key: string]: SnapshotPatchValue };

export interface SnapshotPatchDelta {
  readonly v: typeof SNAPSHOT_DELTA_VERSION;
  readonly kind: 'patch';
  readonly patch: SnapshotPatchObject;
}

export interface SnapshotFullDelta {
  readonly v: typeof SNAPSHOT_DELTA_VERSION;
  readonly kind: 'full';
  readonly snapshot: KernelSnapshot;
}

export type SnapshotDelta = SnapshotPatchDelta | SnapshotFullDelta;

const NO_CHANGE: unique symbol = Symbol('snapshot-delta-no-change');
const FALLBACK: unique symbol = Symbol('snapshot-delta-fallback');
const FAIL: unique symbol = Symbol('snapshot-delta-fail');
type BuildResult = SnapshotPatchValue | typeof NO_CHANGE | typeof FALLBACK;
type ApplyResult = unknown;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const INDEX_KEY_PATTERN = /^(0|[1-9][0-9]*)$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === Object.prototype || prototype === null;
}

function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEYS.has(key);
}

function isSafeMapKey(key: string): boolean {
  return key.length > 0 && key.length <= MAX_KEY_LENGTH && !isForbiddenKey(key) && !key.startsWith('$');
}

function isCanonicalIndex(key: string): boolean {
  if (!INDEX_KEY_PATTERN.test(key)) return false;
  return Number(key) <= MAX_SNAPSHOT_DELTA_ARRAY;
}

/** Validation/advisory check: JSON-compatible, acyclic, no reserved `$`/prototype keys. */
function isPatchableJson(value: unknown, seen: Set<object>, depth: number): boolean {
  if (depth > MAX_SNAPSHOT_DELTA_DEPTH) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.length <= MAX_SNAPSHOT_DELTA_STRING;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (value.length > MAX_SNAPSHOT_DELTA_ARRAY || seen.has(value)) return false;
    seen.add(value);
    for (const entry of value) {
      if (!isPatchableJson(entry, seen, depth + 1)) return false;
    }
    seen.delete(value);
    return true;
  }
  if (!isPlainRecord(value) || seen.has(value)) return false;
  const keys = Object.keys(value);
  if (keys.length > MAX_SNAPSHOT_DELTA_ARRAY) return false;
  seen.add(value);
  for (const key of keys) {
    if (isForbiddenKey(key) || key.startsWith('$')) return false;
    if (!isPatchableJson(value[key], seen, depth + 1)) return false;
  }
  seen.delete(value);
  return true;
}

function cloneLiteral(value: unknown, seen: Set<object> = new Set(), allowDollar = false): ApplyResult {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : FAIL;
  if (Array.isArray(value)) {
    if (seen.has(value)) return FAIL;
    seen.add(value);
    const result: unknown[] = [];
    for (const entry of value) {
      const cloned = cloneLiteral(entry, seen, allowDollar);
      if (cloned === FAIL) return FAIL;
      result.push(cloned);
    }
    seen.delete(value);
    return result;
  }
  if (!isPlainRecord(value) || seen.has(value)) return FAIL;
  seen.add(value);
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (isForbiddenKey(key) || (!allowDollar && key.startsWith('$'))) return FAIL;
    const cloned = cloneLiteral(value[key], seen, allowDollar);
    if (cloned === FAIL) return FAIL;
    result[key] = cloned;
  }
  seen.delete(value);
  return result;
}

function safeCloneLiteral(value: unknown): SnapshotPatchValue | typeof FALLBACK {
  const cloned = cloneLiteral(value);
  return cloned === FAIL ? FALLBACK : (cloned as SnapshotPatchValue);
}

function fullDelta(next: KernelSnapshot): SnapshotFullDelta {
  const cloned = cloneLiteral(next, new Set(), true);
  return {
    v: SNAPSHOT_DELTA_VERSION,
    kind: 'full',
    snapshot: (cloned === FAIL ? next : cloned) as KernelSnapshot,
  };
}

function arrayKeyField(path: readonly string[]): string | null {
  const last = path[path.length - 1];
  if (last === 'fighters') return 'index';
  if (last === 'devices') return 'owner';
  if (last === 'statuses') return 'effect';
  if (last === 'points') return 'id';
  return null;
}

function keyStringOf(value: unknown): string | null {
  if (typeof value === 'string') return isSafeMapKey(value) ? value : null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const key = String(value);
    return isSafeMapKey(key) ? key : null;
  }
  return null;
}

function objectKeyOf(value: unknown, keyField: string): string | null {
  if (!isPlainRecord(value)) return null;
  return keyStringOf(value[keyField]);
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function buildObjectPatch(
  base: Record<string, unknown>,
  next: Record<string, unknown>,
  depth: number,
  path: readonly string[],
): BuildResult {
  const result: Record<string, SnapshotPatchValue> = {};
  const removed: string[] = [];
  for (const key of Object.keys(base)) {
    if (!Object.hasOwn(next, key)) removed.push(key);
  }
  for (const key of Object.keys(next)) {
    if (Object.hasOwn(base, key)) {
      const child = buildPatch(base[key], next[key], depth + 1, [...path, key]);
      if (child === FALLBACK) return FALLBACK;
      if (child !== NO_CHANGE) result[key] = child;
    } else {
      const literal = safeCloneLiteral(next[key]);
      if (literal === FALLBACK) return FALLBACK;
      result[key] = literal;
    }
  }
  if (removed.length > 0) result.$d = removed;
  if (Object.keys(result).length === 0) return NO_CHANGE;
  return result;
}

function buildKeyedArrayPatch(
  base: readonly unknown[],
  next: readonly unknown[],
  keyField: string,
  depth: number,
  path: readonly string[],
): BuildResult {
  const baseByKey = new Map<string, Record<string, unknown>>();
  const baseKeys: string[] = [];
  for (const entry of base) {
    const key = objectKeyOf(entry, keyField);
    if (key === null || baseByKey.has(key) || !isPlainRecord(entry)) return FALLBACK;
    baseByKey.set(key, entry);
    baseKeys.push(key);
  }
  const nextByKey = new Map<string, Record<string, unknown>>();
  const nextKeys: string[] = [];
  for (const entry of next) {
    const key = objectKeyOf(entry, keyField);
    if (key === null || nextByKey.has(key) || !isPlainRecord(entry)) return FALLBACK;
    nextByKey.set(key, entry);
    nextKeys.push(key);
  }
  const updates: Record<string, SnapshotPatchValue> = {};
  for (const key of nextKeys) {
    const nextEntry = nextByKey.get(key);
    if (nextEntry === undefined) continue;
    const baseEntry = baseByKey.get(key);
    if (baseEntry !== undefined) {
      const child = buildPatch(baseEntry, nextEntry, depth + 1, [...path, key]);
      if (child === FALLBACK) return FALLBACK;
      if (child !== NO_CHANGE) updates[key] = child;
    } else {
      const literal = safeCloneLiteral(nextEntry);
      if (literal === FALLBACK) return FALLBACK;
      updates[key] = literal;
    }
  }
  const removed = baseKeys.filter((key) => !nextByKey.has(key));
  const updateKeys = Object.keys(updates);
  const expectedOrder = baseKeys.filter((key) => nextByKey.has(key));
  for (const key of updateKeys) {
    if (!baseByKey.has(key)) expectedOrder.push(key);
  }
  const reordered = !sameOrder(expectedOrder, nextKeys);
  if (updateKeys.length === 0 && removed.length === 0 && !reordered) return NO_CHANGE;
  const patch: Record<string, SnapshotPatchValue> = { k: keyField };
  if (updateKeys.length > 0) patch.u = updates;
  if (reordered) patch.o = [...nextKeys];
  if (removed.length > 0) patch.d = removed;
  return { $a: patch };
}

function buildIndexedArrayPatch(
  base: readonly unknown[],
  next: readonly unknown[],
  depth: number,
  path: readonly string[],
): BuildResult {
  const common = Math.min(base.length, next.length);
  const updates: Record<string, SnapshotPatchValue> = {};
  for (let index = 0; index < common; index += 1) {
    const child = buildPatch(base[index], next[index], depth + 1, [...path, String(index)]);
    if (child === FALLBACK) return FALLBACK;
    if (child !== NO_CHANGE) updates[String(index)] = child;
  }
  const updateKeys = Object.keys(updates);
  if (base.length === next.length) {
    if (updateKeys.length === 0) return NO_CHANGE;
    return { $a: { u: updates } };
  }
  if (next.length < base.length) {
    const patch: Record<string, SnapshotPatchValue> = {};
    if (updateKeys.length > 0) patch.u = updates;
    patch.n = next.length;
    return { $a: patch };
  }
  const appended: SnapshotPatchValue[] = [];
  for (let index = base.length; index < next.length; index += 1) {
    const literal = safeCloneLiteral(next[index]);
    if (literal === FALLBACK) return FALLBACK;
    appended.push(literal);
  }
  const patch: Record<string, SnapshotPatchValue> = {};
  if (updateKeys.length > 0) patch.u = updates;
  patch.a = appended;
  return { $a: patch };
}

function buildArrayPatch(
  base: readonly unknown[],
  next: readonly unknown[],
  depth: number,
  path: readonly string[],
): BuildResult {
  const keyField = arrayKeyField(path);
  if (keyField !== null) {
    const keyed = buildKeyedArrayPatch(base, next, keyField, depth, path);
    if (keyed !== FALLBACK) return keyed;
  }
  return buildIndexedArrayPatch(base, next, depth, path);
}

function buildPatch(base: unknown, next: unknown, depth: number, path: readonly string[]): BuildResult {
  if (depth > MAX_SNAPSHOT_DELTA_DEPTH) return FALLBACK;
  if (base === next) return NO_CHANGE;
  if (base === null || next === null || typeof base !== 'object' || typeof next !== 'object') {
    return base === next ? NO_CHANGE : safeCloneLiteral(next);
  }
  if (Array.isArray(base) && Array.isArray(next)) {
    return buildArrayPatch(base, next, depth, path);
  }
  if (isPlainRecord(base) && isPlainRecord(next)) {
    return buildObjectPatch(base, next, depth, path);
  }
  return safeCloneLiteral(next);
}

/**
 * Deterministically builds a JSON-serializable patch from `base` to `next`.
 * Object keys are added/replaced/deleted with `$d`; arrays use keyed patches
 * for stable roster/owner/status/point ids and indexed patches otherwise.
 * Incompatible or unsafe input falls back to a versioned full snapshot delta.
 */
export function createSnapshotDelta(base: KernelSnapshot, next: KernelSnapshot): SnapshotDelta {
  if (
    !isPlainRecord(base) ||
    !isPlainRecord(next) ||
    !isPatchableJson(base, new Set(), 0) ||
    !isPatchableJson(next, new Set(), 0)
  ) {
    return fullDelta(next);
  }
  const patch = buildPatch(base, next, 0, []);
  if (patch === FALLBACK) return fullDelta(next);
  if (patch === NO_CHANGE) {
    return { v: SNAPSHOT_DELTA_VERSION, kind: 'patch', patch: {} };
  }
  if (!isPlainRecord(patch)) return fullDelta(next);
  return { v: SNAPSHOT_DELTA_VERSION, kind: 'patch', patch };
}

interface ValidationState {
  nodes: number;
}

function countNode(state: ValidationState): boolean {
  state.nodes += 1;
  return state.nodes <= MAX_SNAPSHOT_DELTA_NODES;
}

function validateLiteral(
  value: unknown,
  depth: number,
  state: ValidationState,
  allowDollar: boolean,
): boolean {
  if (!countNode(state) || depth > MAX_SNAPSHOT_DELTA_DEPTH) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.length <= MAX_SNAPSHOT_DELTA_STRING;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (value.length > MAX_SNAPSHOT_DELTA_ARRAY) return false;
    for (const entry of value) {
      if (!validateLiteral(entry, depth + 1, state, allowDollar)) return false;
    }
    return true;
  }
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.length > MAX_SNAPSHOT_DELTA_ARRAY) return false;
  for (const key of keys) {
    if (isForbiddenKey(key) || (!allowDollar && key.startsWith('$'))) return false;
    if (!validateLiteral(value[key], depth + 1, state, allowDollar)) return false;
  }
  return true;
}

function validateStringList(value: unknown, state: ValidationState, allowDollar: boolean): value is string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SNAPSHOT_DELTA_ARRAY) {
    return false;
  }
  const seen = new Set<string>();
  for (const entry of value) {
    if (!countNode(state) || typeof entry !== 'string' || entry.length > MAX_KEY_LENGTH) {
      return false;
    }
    if (isForbiddenKey(entry) || (!allowDollar && entry.startsWith('$')) || seen.has(entry)) {
      return false;
    }
    seen.add(entry);
  }
  return true;
}

function validateArrayPatch(value: unknown, depth: number, state: ValidationState): boolean {
  if (!isPlainRecord(value) || depth > MAX_SNAPSHOT_DELTA_DEPTH || !countNode(state)) return false;
  const keys = Object.keys(value);
  if (keys.length === 0) return false;
  if (Object.hasOwn(value, 'k')) {
    for (const key of keys) {
      if (key !== 'k' && key !== 'u' && key !== 'o' && key !== 'd') return false;
    }
    const field = value.k;
    if (typeof field !== 'string' || !isSafeMapKey(field)) return false;
    let hasOperation = false;
    let updateKeys: Set<string> | null = null;
    if (Object.hasOwn(value, 'u')) {
      const updates = value.u;
      if (!isPlainRecord(updates)) return false;
      updateKeys = new Set<string>();
      const entries = Object.keys(updates);
      if (entries.length > MAX_SNAPSHOT_DELTA_ARRAY) return false;
      for (const key of entries) {
        if (!isSafeMapKey(key) || !validatePatchNode(updates[key], depth + 1, state)) return false;
        updateKeys.add(key);
      }
      if (entries.length > 0) hasOperation = true;
    }
    if (Object.hasOwn(value, 'o')) {
      if (!validateStringList(value.o, state, false)) return false;
      hasOperation = true;
    }
    if (Object.hasOwn(value, 'd')) {
      const removedKeys: unknown = value.d;
      if (!validateStringList(removedKeys, state, false)) return false;
      if (updateKeys !== null) {
        for (const key of removedKeys) {
          if (updateKeys.has(key)) return false;
        }
      }
      hasOperation = true;
    }
    return hasOperation;
  }
  for (const key of keys) {
    if (key !== 'u' && key !== 'a' && key !== 'n') return false;
  }
  if (Object.hasOwn(value, 'u') && Object.hasOwn(value, 'a')) {
    // An array patch either appends or truncates; updates may accompany either.
  }
  if (Object.hasOwn(value, 'a') && Object.hasOwn(value, 'n')) return false;
  let hasOperation = false;
  let updateIndices: number[] | null = null;
  if (Object.hasOwn(value, 'u')) {
    const updates = value.u;
    if (!isPlainRecord(updates)) return false;
    const entries = Object.keys(updates);
    if (entries.length === 0 || entries.length > MAX_SNAPSHOT_DELTA_ARRAY) return false;
    updateIndices = [];
    for (const key of entries) {
      if (!isCanonicalIndex(key) || !validatePatchNode(updates[key], depth + 1, state)) return false;
      updateIndices.push(Number(key));
    }
    hasOperation = true;
  }
  if (Object.hasOwn(value, 'a')) {
    const appended = value.a;
    if (!Array.isArray(appended) || appended.length === 0 || appended.length > MAX_SNAPSHOT_DELTA_ARRAY) {
      return false;
    }
    for (const entry of appended) {
      if (!validateLiteral(entry, depth + 1, state, false)) return false;
    }
    hasOperation = true;
  }
  if (Object.hasOwn(value, 'n')) {
    const length = value.n;
    if (
      typeof length !== 'number' ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > MAX_SNAPSHOT_DELTA_ARRAY
    ) {
      return false;
    }
    if (updateIndices !== null && updateIndices.some((index) => index >= length)) return false;
    hasOperation = true;
  }
  return hasOperation;
}

function validatePatchNode(value: unknown, depth: number, state: ValidationState): boolean {
  if (!countNode(state) || depth > MAX_SNAPSHOT_DELTA_DEPTH) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.length <= MAX_SNAPSHOT_DELTA_STRING;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (value.length > MAX_SNAPSHOT_DELTA_ARRAY) return false;
    for (const entry of value) {
      if (!validateLiteral(entry, depth + 1, state, false)) return false;
    }
    return true;
  }
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.length > MAX_SNAPSHOT_DELTA_ARRAY) return false;
  for (const key of keys) {
    if (isForbiddenKey(key)) return false;
  }
  if (Object.hasOwn(value, '$a')) {
    return keys.length === 1 && validateArrayPatch(value.$a, depth + 1, state);
  }
  if (Object.hasOwn(value, '$d')) {
    if (!validateStringList(value.$d, state, false)) return false;
  }
  for (const key of keys) {
    if (key === '$d') continue;
    if (key.startsWith('$')) return false;
    if (!validatePatchNode(value[key], depth + 1, state)) return false;
  }
  return true;
}

/**
 * Strict structural validator for untrusted deltas. Returns the original
 * typed value when valid, otherwise null. Rejects prototype-polluting keys,
 * unknown control fields, non-finite numbers, excessive depth/node counts and
 * malformed array operations.
 */
export function validateSnapshotDelta(value: unknown): SnapshotDelta | null {
  if (!isPlainRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 3 || value.v !== SNAPSHOT_DELTA_VERSION) return null;
  if (!Object.hasOwn(value, 'v') || !Object.hasOwn(value, 'kind')) return null;
  const state: ValidationState = { nodes: 0 };
  if (value.kind === 'full') {
    if (!Object.hasOwn(value, 'snapshot')) return null;
    if (!validateLiteral(value.snapshot, 0, state, true)) return null;
    return value as unknown as SnapshotFullDelta;
  }
  if (value.kind === 'patch') {
    if (!Object.hasOwn(value, 'patch') || !isPlainRecord(value.patch)) return null;
    if (!validatePatchNode(value.patch, 0, state)) return null;
    return value as unknown as SnapshotPatchDelta;
  }
  return null;
}

function applyObjectPatch(base: Record<string, unknown>, patch: Record<string, unknown>): ApplyResult {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(base)) {
    if (isForbiddenKey(key)) return FAIL;
    const cloned = cloneLiteral(base[key]);
    if (cloned === FAIL) return FAIL;
    result[key] = cloned;
  }
  const deleted = new Set<string>();
  if (Object.hasOwn(patch, '$d')) {
    const list = patch.$d;
    if (!Array.isArray(list)) return FAIL;
    for (const key of list) {
      if (typeof key !== 'string' || isForbiddenKey(key)) return FAIL;
      deleted.add(key);
      if (!Object.hasOwn(base, key)) return FAIL;
      delete result[key];
    }
  }
  for (const key of Object.keys(patch)) {
    if (key === '$d') continue;
    if (isForbiddenKey(key) || key.startsWith('$')) return FAIL;
    if (deleted.has(key)) return FAIL;
    if (Object.hasOwn(base, key)) {
      const child = applyPatchNode(base[key], patch[key]);
      if (child === FAIL) return FAIL;
      result[key] = child;
    } else {
      const child = applyPatchNode(undefined, patch[key]);
      if (child === FAIL) return FAIL;
      result[key] = child;
    }
  }
  return result;
}

function applyIndexedArrayPatch(base: readonly unknown[], patch: Record<string, unknown>): ApplyResult {
  if (Object.hasOwn(patch, 'a') && Object.hasOwn(patch, 'n')) return FAIL;
  const result: unknown[] = [];
  for (const entry of base) {
    const cloned = cloneLiteral(entry);
    if (cloned === FAIL) return FAIL;
    result.push(cloned);
  }
  let targetLength = base.length;
  if (Object.hasOwn(patch, 'n')) {
    const nextLength = patch.n;
    if (
      typeof nextLength !== 'number' ||
      !Number.isSafeInteger(nextLength) ||
      nextLength < 0 ||
      nextLength > base.length
    ) {
      return FAIL;
    }
    targetLength = nextLength;
  }
  if (Object.hasOwn(patch, 'a')) {
    const appended = patch.a;
    if (!Array.isArray(appended) || appended.length === 0) return FAIL;
    targetLength = base.length + appended.length;
  }
  if (Object.hasOwn(patch, 'u')) {
    const updates = patch.u;
    if (!isPlainRecord(updates)) return FAIL;
    for (const key of Object.keys(updates)) {
      if (!isCanonicalIndex(key)) return FAIL;
      const index = Number(key);
      if (index >= base.length || index >= targetLength) return FAIL;
      const child = applyPatchNode(base[index], updates[key]);
      if (child === FAIL) return FAIL;
      result[index] = child;
    }
  }
  if (Object.hasOwn(patch, 'a')) {
    const appended = patch.a;
    if (!Array.isArray(appended)) return FAIL;
    for (const entry of appended) {
      const cloned = cloneLiteral(entry);
      if (cloned === FAIL) return FAIL;
      result.push(cloned);
    }
  }
  if (Object.hasOwn(patch, 'n') && typeof patch.n === 'number') result.length = patch.n;
  return result;
}

function applyKeyedArrayPatch(base: readonly unknown[], patch: Record<string, unknown>): ApplyResult {
  const keyField = patch.k;
  if (typeof keyField !== 'string' || !isSafeMapKey(keyField)) return FAIL;
  const byKey = new Map<string, unknown>();
  const baseKeys: string[] = [];
  for (const entry of base) {
    const key = objectKeyOf(entry, keyField);
    if (key === null || byKey.has(key)) return FAIL;
    byKey.set(key, entry);
    baseKeys.push(key);
  }
  const deleted = new Set<string>();
  if (Object.hasOwn(patch, 'd')) {
    const list = patch.d;
    if (!Array.isArray(list)) return FAIL;
    for (const key of list) {
      if (typeof key !== 'string' || !byKey.has(key)) return FAIL;
      deleted.add(key);
    }
  }
  const addedKeys: string[] = [];
  if (Object.hasOwn(patch, 'u')) {
    const updates = patch.u;
    if (!isPlainRecord(updates)) return FAIL;
    for (const key of Object.keys(updates)) {
      if (!isSafeMapKey(key) || deleted.has(key)) return FAIL;
      if (byKey.has(key)) {
        const current = byKey.get(key);
        const child = applyPatchNode(current, updates[key]);
        if (child === FAIL) return FAIL;
        byKey.set(key, child);
      } else {
        const child = applyPatchNode(undefined, updates[key]);
        if (child === FAIL) return FAIL;
        byKey.set(key, child);
        addedKeys.push(key);
      }
    }
  }
  for (const key of deleted) {
    if (!byKey.delete(key)) return FAIL;
  }
  if (Object.hasOwn(patch, 'o')) {
    const order = patch.o;
    if (!Array.isArray(order) || order.length !== byKey.size) return FAIL;
    const seen = new Set<string>();
    const result: unknown[] = [];
    for (const key of order) {
      if (typeof key !== 'string' || seen.has(key) || !byKey.has(key)) return FAIL;
      seen.add(key);
      result.push(byKey.get(key));
    }
    return result;
  }
  const result: unknown[] = [];
  const emitted = new Set<string>();
  for (const key of baseKeys) {
    if (!byKey.has(key) || emitted.has(key)) continue;
    result.push(byKey.get(key));
    emitted.add(key);
  }
  for (const key of addedKeys) {
    if (!byKey.has(key) || emitted.has(key)) continue;
    result.push(byKey.get(key));
    emitted.add(key);
  }
  if (emitted.size !== byKey.size) return FAIL;
  return result;
}

function applyArrayPatch(base: readonly unknown[], patch: unknown): ApplyResult {
  if (!isPlainRecord(patch)) return FAIL;
  if (Object.hasOwn(patch, 'k')) return applyKeyedArrayPatch(base, patch);
  return applyIndexedArrayPatch(base, patch);
}

function applyPatchNode(base: unknown, node: unknown): ApplyResult {
  if (node === null || typeof node === 'boolean' || typeof node === 'string') return node;
  if (typeof node === 'number') return Number.isFinite(node) ? node : FAIL;
  if (typeof node !== 'object') return FAIL;
  if (Array.isArray(node)) return cloneLiteral(node);
  if (!isPlainRecord(node)) return FAIL;
  if (Object.hasOwn(node, '$a')) {
    if (!Array.isArray(base) || Object.keys(node).length !== 1) return FAIL;
    return applyArrayPatch(base, node.$a);
  }
  if (Array.isArray(base)) {
    if (Object.hasOwn(node, '$d')) return FAIL;
    return cloneLiteral(node);
  }
  if (isPlainRecord(base)) return applyObjectPatch(base, node);
  if (Object.hasOwn(node, '$d')) return FAIL;
  return cloneLiteral(node);
}

/**
 * Pure application of a validated delta to `base`. Never mutates `base` or
 * `delta`; returns a fresh plain `KernelSnapshot` or null for any invalid,
 * unsafe or base-incompatible patch.
 */
export function applySnapshotDelta(base: KernelSnapshot, delta: SnapshotDelta): KernelSnapshot | null {
  const validated = validateSnapshotDelta(delta);
  if (validated === null) return null;
  if (validated.kind === 'full') {
    const cloned = cloneLiteral(validated.snapshot, new Set(), true);
    return cloned === FAIL ? null : (cloned as KernelSnapshot);
  }
  if (!isPlainRecord(base)) return null;
  const applied = applyPatchNode(base, validated.patch);
  if (applied === FAIL || !isPlainRecord(applied)) return null;
  return applied as unknown as KernelSnapshot;
}
