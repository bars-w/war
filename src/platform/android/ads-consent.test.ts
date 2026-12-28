import { describe, expect, it, vi } from 'vitest';
import { ADS_CONSENT_STORAGE_KEY, AdsConsentStore, createAdsConsentStore } from './ads-consent';
import type { AdsConsentDecision, AdsConsentStorage } from './ads-consent';

function createMapStorage(initial: Readonly<Record<string, string>> = {}): {
  readonly map: Map<string, string>;
  readonly storage: AdsConsentStorage;
  readonly getItem: ReturnType<typeof vi.fn<(key: string) => string | null>>;
  readonly setItem: ReturnType<typeof vi.fn<(key: string, value: string) => void>>;
} {
  const map = new Map(Object.entries(initial));
  const getItem = vi.fn((key: string): string | null => map.get(key) ?? null);
  const setItem = vi.fn((key: string, value: string): void => {
    map.set(key, value);
  });
  return { map, storage: { getItem, setItem }, getItem, setItem };
}

describe('AdsConsentStore fixed key and strict values', () => {
  it('uses the fixed versioned key sector07.ads.consent.v1 and nothing else', () => {
    expect(ADS_CONSENT_STORAGE_KEY).toBe('sector07.ads.consent.v1');
    const { storage, getItem, setItem, map } = createMapStorage();
    const store = new AdsConsentStore(storage);
    expect(store.read()).toBe('unset');
    expect(store.resolve()).toBe(false);
    expect(store.requiresPrompt()).toBe(true);
    expect(getItem).toHaveBeenCalledWith('sector07.ads.consent.v1');

    store.write('granted');
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith('sector07.ads.consent.v1', 'granted');
    expect([...map.keys()]).toEqual(['sector07.ads.consent.v1']);
    expect([...map.values()]).toEqual(['granted']);
    expect(store.read()).toBe('granted');
    expect(store.resolve()).toBe(true);
    expect(store.requiresPrompt()).toBe(false);
  });

  it('stores and resolves an explicit denial without ever treating it as consent', () => {
    const { storage, setItem } = createMapStorage();
    const store = new AdsConsentStore(storage);
    store.write('denied');
    expect(setItem).toHaveBeenCalledWith('sector07.ads.consent.v1', 'denied');
    expect(store.read()).toBe('denied');
    expect(store.resolve()).toBe(false);
    expect(store.requiresPrompt()).toBe(false);
  });

  it('treats absent, null and empty values as unset and never guesses consent', () => {
    const { storage } = createMapStorage();
    expect(storage.getItem(ADS_CONSENT_STORAGE_KEY)).toBeNull();
    expect(new AdsConsentStore(storage).read()).toBe('unset');
    expect(new AdsConsentStore(storage).resolve()).toBe(false);
    expect(new AdsConsentStore(storage).requiresPrompt()).toBe(true);

    storage.setItem(ADS_CONSENT_STORAGE_KEY, '');
    expect(new AdsConsentStore(storage).read()).toBe('unset');
    expect(new AdsConsentStore(storage).resolve()).toBe(false);
  });

  it.each([
    'true',
    'false',
    '1',
    '0',
    'yes',
    'no',
    'GRANTED',
    'Denied',
    ' granted',
    'granted ',
    'granted\n',
    'denied\t',
    '{"consent":true}',
    'granted;denied',
    'unset',
    'invalid',
  ])('classifies unrecognised stored value %j as invalid and fail-closed', (raw) => {
    const { storage } = createMapStorage({ [ADS_CONSENT_STORAGE_KEY]: raw });
    const store = new AdsConsentStore(storage);
    expect(store.read()).toBe('invalid');
    expect(store.resolve()).toBe(false);
    expect(store.requiresPrompt()).toBe(true);
    expect(storage.getItem(ADS_CONSENT_STORAGE_KEY)).toBe(raw);
  });

  it('keeps the two valid decisions distinct and reads fresh storage each time', () => {
    const { storage } = createMapStorage({ [ADS_CONSENT_STORAGE_KEY]: 'granted' });
    const store = new AdsConsentStore(storage);
    expect(store.read()).toBe('granted');
    storage.setItem(ADS_CONSENT_STORAGE_KEY, 'denied');
    expect(store.read()).toBe('denied');
    expect(store.resolve()).toBe(false);
    storage.setItem(ADS_CONSENT_STORAGE_KEY, 'something-else');
    expect(store.read()).toBe('invalid');
    storage.setItem(ADS_CONSENT_STORAGE_KEY, 'granted');
    expect(store.resolve()).toBe(true);
  });

  it('never writes PII, timestamps or extra keys when granting', () => {
    const { storage, map } = createMapStorage();
    const store = new AdsConsentStore(storage);
    store.write('granted');
    expect(map.size).toBe(1);
    expect([...map.values()]).toEqual(['granted']);
    expect(JSON.stringify([...map.entries()])).not.toMatch(/@|token|email|user/i);
  });
});

describe('AdsConsentStore clear and validation', () => {
  it('clear writes an empty value, which AndroidSyncStorage treats as remove', () => {
    const { storage, setItem, map } = createMapStorage({ [ADS_CONSENT_STORAGE_KEY]: 'granted' });
    const store = new AdsConsentStore(storage);
    store.clear();
    expect(setItem).toHaveBeenCalledWith('sector07.ads.consent.v1', '');
    expect(map.get(ADS_CONSENT_STORAGE_KEY)).toBe('');
    expect(store.read()).toBe('unset');
    expect(store.resolve()).toBe(false);
    expect(store.requiresPrompt()).toBe(true);
  });

  it('clear is safe when unset and leaves other keys untouched', () => {
    const { storage, map } = createMapStorage({ 'sector07.career.v14': '{"meta":{}}' });
    const store = new AdsConsentStore(storage);
    store.clear();
    expect(store.read()).toBe('unset');
    expect(map.get('sector07.career.v14')).toBe('{"meta":{}}');
  });

  it('rejects values other than literal granted/denied without touching storage', () => {
    const { storage, setItem } = createMapStorage();
    const store = new AdsConsentStore(storage);
    const invalid: unknown[] = [
      'unset',
      'invalid',
      'GRANTED',
      'true',
      '',
      ' granted',
      null,
      undefined,
      true,
      1,
      {},
    ];
    for (const value of invalid) {
      expect(() => {
        store.write(value as AdsConsentDecision);
      }).toThrow(TypeError);
    }
    expect(setItem).not.toHaveBeenCalled();
    expect(store.read()).toBe('unset');
  });

  it('fail-closed resolve/requiresPrompt on a throwing read, while read propagates', () => {
    const storage: AdsConsentStorage = {
      getItem: () => {
        throw new Error('storage offline');
      },
      setItem: vi.fn(),
    };
    const store = new AdsConsentStore(storage);
    expect(() => store.read()).toThrow('storage offline');
    expect(store.resolve()).toBe(false);
    expect(store.requiresPrompt()).toBe(true);
  });

  it('propagates write/clear failures so the caller can report them', () => {
    const storage: AdsConsentStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('write rejected');
      },
    };
    const store = new AdsConsentStore(storage);
    expect(() => {
      store.write('granted');
    }).toThrow('write rejected');
    expect(() => {
      store.clear();
    }).toThrow('write rejected');
  });

  it('createAdsConsentStore returns a working store over the AndroidSyncStorage structural surface', () => {
    const { storage } = createMapStorage();
    const store = createAdsConsentStore(storage);
    expect(store).toBeInstanceOf(AdsConsentStore);
    expect(store.read()).toBe('unset');
    store.write('denied');
    expect(store.read()).toBe('denied');
  });
});
