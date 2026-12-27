import { ASSET_MANIFEST } from '../../src/assets/manifest.generated';
import type { AssetManifestEntry } from '../../src/assets/manifest.generated';

/** Runtime checks for indexed collections under noUncheckedIndexedAccess. */
export function at<T>(list: readonly T[], index: number): T {
  const value = list[index];
  if (value === undefined) throw new Error(`Missing item at index ${index}`);
  return value;
}

/** Narrow a nullable result where the behavioural test expects a value. */
export function must<T>(value: T | null | undefined, label = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Missing ${label}`);
  return value;
}

/** Deep JSON round trip used by the legacy persistence checks. */
export function jsonClone<T>(value: T): T {
  const parsed = JSON.parse(JSON.stringify(value)) as unknown;
  return parsed as T;
}

/** Typed access to deliberately malformed legacy payloads fed to restore() and saves. */
export function rawRecord<T extends object>(value: T): Record<string, unknown> {
  return value as unknown as Record<string, unknown>;
}

/** Installs a Node-side browser mock without widening the DOM global typings. */
export function setGlobal(name: string, value: unknown): void {
  Reflect.set(globalThis, name, value);
}

export function deleteGlobal(name: string): void {
  Reflect.deleteProperty(globalThis, name);
}

export function getGlobal(name: string): unknown {
  const value: unknown = Reflect.get(globalThis, name);
  return value;
}

export interface FakeWindow {
  onkeydown: (event: unknown) => void;
  onkeyup: (event: unknown) => void;
  onblur: () => void;
  onmouseup: (event: unknown) => void;
  oncontextmenu: (event: unknown) => void;
}

export function fakeWindow(): FakeWindow {
  return {
    onkeydown: () => {},
    onkeyup: () => {},
    onblur: () => {},
    onmouseup: () => {},
    oncontextmenu: () => {},
  };
}

/** Looks up a generated manifest entry by an asset id assembled at runtime. */
export function assetEntry(id: string): AssetManifestEntry | undefined {
  return ASSET_MANIFEST[id as keyof typeof ASSET_MANIFEST];
}
