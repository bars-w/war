import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCAL_ONLINE_SERVER_URL,
  normalizeOnlineServerUrl,
  resolveOnlineRuntime,
  resolveOnlineServerUrl,
} from './online-config';

describe('normalizeOnlineServerUrl', () => {
  it('accepts http(s) origins and drops a trailing slash', () => {
    expect(normalizeOnlineServerUrl('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787');
    expect(normalizeOnlineServerUrl('  https://war.example.test  ')).toBe('https://war.example.test');
    expect(normalizeOnlineServerUrl('HTTPS://War.Example.Test:8443')).toBe('https://war.example.test:8443');
  });

  it('rejects blanks, non-strings, other protocols, paths, queries, fragments and credentials', () => {
    const invalid: readonly unknown[] = [
      undefined,
      null,
      42,
      {},
      '',
      '   ',
      'ftp://war.example.test',
      'javascript:alert(1)',
      'ws://war.example.test',
      'http://war.example.test/api',
      'http://war.example.test/?a=1',
      'http://war.example.test/#hash',
      'http://user:pass@war.example.test',
      'not a url',
    ];
    for (const [index, raw] of invalid.entries()) {
      expect(normalizeOnlineServerUrl(raw), 'invalid case ' + index).toBeNull();
    }
  });
});

describe('resolveOnlineServerUrl', () => {
  it('prefers an explicit build-time VITE_ONLINE_SERVER_URL in production and development', () => {
    expect(
      resolveOnlineServerUrl(
        { VITE_ONLINE_SERVER_URL: 'https://online.example.test/', DEV: false, PROD: true },
        { hostname: 'game.example.test', protocol: 'https:' },
      ),
    ).toEqual({ serverUrl: 'https://online.example.test', source: 'env' });
    expect(
      resolveOnlineServerUrl(
        { VITE_ONLINE_SERVER_URL: 'http://127.0.0.1:9000', DEV: true, PROD: false },
        { hostname: '127.0.0.1', protocol: 'http:' },
      ),
    ).toEqual({ serverUrl: 'http://127.0.0.1:9000', source: 'env' });
  });

  it('treats an empty explicit variable as unset and an invalid one as not configured', () => {
    expect(
      resolveOnlineServerUrl(
        { VITE_ONLINE_SERVER_URL: '   ', DEV: true, PROD: false },
        { hostname: '127.0.0.1', protocol: 'http:' },
      ),
    ).toEqual({ serverUrl: DEFAULT_LOCAL_ONLINE_SERVER_URL, source: 'local-dev' });
    expect(
      resolveOnlineServerUrl(
        { VITE_ONLINE_SERVER_URL: 'ftp://bad', DEV: false, PROD: true },
        { hostname: 'game.example.test', protocol: 'https:' },
      ),
    ).toEqual({ serverUrl: null, source: 'invalid-env' });
    // An explicit broken value never silently falls back to localhost.
    expect(
      resolveOnlineServerUrl(
        { VITE_ONLINE_SERVER_URL: 'ftp://bad', DEV: true, PROD: false },
        { hostname: 'localhost', protocol: 'http:' },
      ),
    ).toEqual({ serverUrl: null, source: 'invalid-env' });
  });

  it('defaults to the local server only for a development build on a loopback host', () => {
    for (const hostname of ['127.0.0.1', 'localhost', '[::1]']) {
      expect(resolveOnlineServerUrl({ DEV: true, PROD: false }, { hostname, protocol: 'http:' })).toEqual({
        serverUrl: DEFAULT_LOCAL_ONLINE_SERVER_URL,
        source: 'local-dev',
      });
    }
    expect(
      resolveOnlineServerUrl({ DEV: true, PROD: false }, { hostname: '192.168.1.20', protocol: 'http:' }),
    ).toEqual({ serverUrl: null, source: 'none' });
    expect(
      resolveOnlineServerUrl(
        { DEV: true, PROD: false },
        { hostname: 'game.example.test', protocol: 'https:' },
      ),
    ).toEqual({ serverUrl: null, source: 'none' });
    expect(resolveOnlineServerUrl({ DEV: true, PROD: false }, null)).toEqual({
      serverUrl: null,
      source: 'none',
    });
  });

  it('never uses the localhost default in a production build without an explicit URL', () => {
    expect(
      resolveOnlineServerUrl({ DEV: false, PROD: true }, { hostname: '127.0.0.1', protocol: 'http:' }),
    ).toEqual({ serverUrl: null, source: 'none' });
    expect(resolveOnlineServerUrl({}, { hostname: 'localhost', protocol: 'http:' })).toEqual({
      serverUrl: null,
      source: 'none',
    });
  });
});

describe('resolveOnlineRuntime', () => {
  it('wires own-server online only for own-server/web/VK builds', () => {
    const env = { VITE_ONLINE_SERVER_URL: 'https://online.example.test', DEV: false, PROD: true };
    expect(resolveOnlineRuntime(undefined, env)).toEqual({ serverUrl: 'https://online.example.test' });
    expect(resolveOnlineRuntime('own-server', env)).toEqual({ serverUrl: 'https://online.example.test' });
  });

  it('never exposes an own-server URL to Playgama even when the env variable is present', () => {
    const env = { VITE_ONLINE_SERVER_URL: 'https://online.example.test', DEV: true, PROD: false };
    expect(
      resolveOnlineRuntime('playgama', env, { hostname: 'localhost', protocol: 'http:' }),
    ).toBeUndefined();
    expect(resolveOnlineRuntime('none', env)).toBeUndefined();
  });
});
