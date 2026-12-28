import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '../src/config';

describe('loadConfig', () => {
  it('uses loopback defaults and no database URL when env is empty', () => {
    expect(loadConfig({})).toEqual({
      host: '127.0.0.1',
      port: 8787,
      databaseUrl: null,
      vkAppId: null,
      vkAppSecret: null,
      sessionTtlSeconds: 2592000,
      vkLaunchMaxAgeSeconds: null,
      corsAllowedOrigins: [
        'http://127.0.0.1:4173',
        'http://localhost:4173',
        'http://127.0.0.1:4174',
        'http://localhost:4174',
      ],
      vkPaymentsEnabled: false,
      vkPaymentsCatalogFile: null,
      vkPaymentsPathPrefix: '/vk/payments',
    });
  });

  it('reads server and auth settings from the provided environment only', () => {
    const config = loadConfig({
      HOST: ' 0.0.0.0 ',
      PORT: ' 9000 ',
      DATABASE_URL: ' postgres://war_user:local-test@db.example.test:5432/war ',
      VK_APP_ID: ' 6736218 ',
      VK_APP_SECRET: ' local-test-vk-secret ',
      SESSION_TTL_SECONDS: ' 3600 ',
      VK_LAUNCH_MAX_AGE_SECONDS: ' 600 ',
      CORS_ALLOWED_ORIGINS: 'https://game.example.test, https://admin.example.test:8443',
      UNRELATED: 'ignored',
    });

    expect(config).toEqual({
      host: '0.0.0.0',
      port: 9000,
      databaseUrl: 'postgres://war_user:local-test@db.example.test:5432/war',
      vkAppId: 6736218,
      vkAppSecret: 'local-test-vk-secret',
      sessionTtlSeconds: 3600,
      vkLaunchMaxAgeSeconds: 600,
      corsAllowedOrigins: ['https://game.example.test', 'https://admin.example.test:8443'],
      vkPaymentsEnabled: false,
      vkPaymentsCatalogFile: null,
      vkPaymentsPathPrefix: '/vk/payments',
    });
  });

  it('accepts an ephemeral port 0 and treats blank optional values as absent', () => {
    expect(
      loadConfig({
        PORT: '0',
        HOST: '  ',
        DATABASE_URL: '   ',
        VK_APP_ID: '  ',
        VK_APP_SECRET: '  ',
        SESSION_TTL_SECONDS: ' ',
        VK_LAUNCH_MAX_AGE_SECONDS: ' ',
        CORS_ALLOWED_ORIGINS: '   ',
      }),
    ).toEqual({
      host: '127.0.0.1',
      port: 0,
      databaseUrl: null,
      vkAppId: null,
      vkAppSecret: null,
      sessionTtlSeconds: 2592000,
      vkLaunchMaxAgeSeconds: null,
      corsAllowedOrigins: [],
      vkPaymentsEnabled: false,
      vkPaymentsCatalogFile: null,
      vkPaymentsPathPrefix: '/vk/payments',
    });
  });

  it('uses the documented loopback dev origin allowlist by default', () => {
    expect(loadConfig({}).corsAllowedOrigins).toEqual([
      'http://127.0.0.1:4173',
      'http://localhost:4173',
      'http://127.0.0.1:4174',
      'http://localhost:4174',
    ]);
  });

  it('normalizes explicit origins, trims entries and removes duplicates', () => {
    expect(
      loadConfig({
        CORS_ALLOWED_ORIGINS:
          ' HTTPS://Game.Example.Test , http://localhost:80 , https://example.com:443, https://game.example.test ',
      }).corsAllowedOrigins,
    ).toEqual(['https://game.example.test', 'http://localhost', 'https://example.com']);
  });

  it('accepts localhost without a port and IPv6 origins', () => {
    expect(
      loadConfig({ CORS_ALLOWED_ORIGINS: 'http://localhost,http://[::1]:4173' }).corsAllowedOrigins,
    ).toEqual(['http://localhost', 'http://[::1]:4173']);
  });

  it.each([
    '*',
    'https://*.example.com',
    'http://localhost:4173/path',
    'http://localhost:4173/',
    'https://user:do-not-print-me@game.example.com',
    'ftp://game.example.com',
    'javascript:alert(1)',
    'file:///tmp/index.html',
    'http://localhost:4173?x=1',
    'http://localhost:4173#frag',
    'not-an-origin',
    'http://',
    'http://localhost:99999',
    'http://localhost:abc',
    'http://localhost:',
    'http://localhost:4173,,https://game.example.com',
    'http://localhost:4173,',
    ',https://game.example.com',
    'http://localhost:4173 https://other.example',
  ])('rejects invalid CORS_ALLOWED_ORIGINS %j without echoing credentials', (value) => {
    let caught: unknown;
    try {
      loadConfig({ CORS_ALLOWED_ORIGINS: value });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as Error).message).toMatch(/CORS_ALLOWED_ORIGINS/);
    expect((caught as Error).message).not.toContain('do-not-print-me');
  });

  it.each(['0', 'abc', '-5', '1.5', '9007199254740993'])(
    'rejects invalid VK_APP_ID %j without echoing VK_APP_SECRET',
    (vkAppId) => {
      let caught: unknown;
      try {
        loadConfig({ VK_APP_ID: vkAppId, VK_APP_SECRET: 'do-not-print-this-secret' });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ConfigError);
      expect((caught as Error).message).toMatch(/VK_APP_ID/);
      expect((caught as Error).message).not.toContain('do-not-print-this-secret');
    },
  );

  it.each(['0', '-1', 'abc', '1.5', '12x'])('rejects invalid SESSION_TTL_SECONDS %j', (sessionTtlSeconds) => {
    expect(() => loadConfig({ SESSION_TTL_SECONDS: sessionTtlSeconds })).toThrow(ConfigError);
  });

  it.each(['-1', 'abc', '1.5', '10x'])(
    'rejects invalid VK_LAUNCH_MAX_AGE_SECONDS %j',
    (vkLaunchMaxAgeSeconds) => {
      expect(() => loadConfig({ VK_LAUNCH_MAX_AGE_SECONDS: vkLaunchMaxAgeSeconds })).toThrow(ConfigError);
    },
  );

  it('accepts zero VK_LAUNCH_MAX_AGE_SECONDS as disabled freshness policy', () => {
    expect(loadConfig({ VK_LAUNCH_MAX_AGE_SECONDS: '0' }).vkLaunchMaxAgeSeconds).toBeNull();
  });

  it.each(['abc', '-1', '70000', '1.5', '80x', '65536'])(
    'rejects invalid PORT %j with ConfigError without echoing secrets',
    (port) => {
      const secret = 'postgres://user:do-not-print-me@db.example.test/war';
      let caught: unknown;
      try {
        loadConfig({ PORT: port, DATABASE_URL: secret });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ConfigError);
      expect((caught as Error).message).toMatch(/PORT/);
      expect((caught as Error).message).not.toContain('do-not-print-me');
    },
  );

  it.each(['mysql://user:do-not-print-me@host/db', 'http://host/db', 'not a url'])(
    'rejects non-PostgreSQL DATABASE_URL %j without echoing it',
    (databaseUrl) => {
      let caught: unknown;
      try {
        loadConfig({ DATABASE_URL: databaseUrl });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ConfigError);
      expect((caught as Error).message).toMatch(/DATABASE_URL/);
      expect((caught as Error).message).not.toContain('do-not-print-me');
    },
  );
});

describe('VK payments config', () => {
  it('enables VK payments only with explicit flag, app credentials and catalog file', () => {
    const config = loadConfig({
      VK_PAYMENTS_ENABLED: ' true ',
      VK_APP_ID: '6736218',
      VK_APP_SECRET: ' local-payment-secret ',
      VK_PAYMENTS_CATALOG_FILE: ' config/vk-payments-catalog.json ',
      VK_PAYMENTS_PATH_PREFIX: '/hooks/vk-payments',
    });
    expect(config.vkPaymentsEnabled).toBe(true);
    expect(config.vkPaymentsCatalogFile).toBe('config/vk-payments-catalog.json');
    expect(config.vkPaymentsPathPrefix).toBe('/hooks/vk-payments');
    expect(config.vkAppSecret).toBe('local-payment-secret');
  });

  it('treats false, 0 and blank VK_PAYMENTS_ENABLED as disabled without requiring VK credentials/catalog', () => {
    for (const value of ['false', 'FALSE', '0', '', '  ']) {
      const config = loadConfig({ VK_PAYMENTS_ENABLED: value });
      expect(config.vkPaymentsEnabled).toBe(false);
      expect(config.vkPaymentsCatalogFile).toBeNull();
    }
    expect(
      loadConfig({
        VK_PAYMENTS_ENABLED: '1',
        VK_APP_ID: '1',
        VK_APP_SECRET: 's',
        VK_PAYMENTS_CATALOG_FILE: 'c.json',
      }).vkPaymentsEnabled,
    ).toBe(true);
  });

  it.each(['yes', 'on', 'maybe', '2'])('rejects invalid VK_PAYMENTS_ENABLED %j', (value) => {
    expect(() => loadConfig({ VK_PAYMENTS_ENABLED: value })).toThrow(ConfigError);
  });

  it.each([
    {
      label: 'missing app id',
      env: { VK_APP_SECRET: 'do-not-print-me', VK_PAYMENTS_CATALOG_FILE: 'c.json' },
    },
    {
      label: 'missing app secret',
      env: { VK_APP_ID: '1', VK_PAYMENTS_CATALOG_FILE: 'c.json' },
    },
    {
      label: 'missing catalog file',
      env: { VK_APP_ID: '1', VK_APP_SECRET: 'do-not-print-me' },
    },
  ])('rejects enabled payments with $label without echoing secret', ({ env }) => {
    let caught: unknown;
    try {
      loadConfig({ VK_PAYMENTS_ENABLED: 'true', ...env });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as Error).message).toMatch(/VK_PAYMENTS_ENABLED requires/);
    expect((caught as Error).message).not.toContain('do-not-print-me');
  });

  it.each([
    'vk/payments',
    '/',
    '/vk/payments/',
    '/vk//payments',
    '/vk/payments/../x',
    '/vk/payments?x=1',
    '/vk/payments#x',
    '/vk/payments/вы',
  ])('rejects invalid VK_PAYMENTS_PATH_PREFIX %j', (value) => {
    expect(() => loadConfig({ VK_PAYMENTS_PATH_PREFIX: value })).toThrow(ConfigError);
  });

  it('rejects control characters in VK_PAYMENTS_CATALOG_FILE and accepts blank as absent', () => {
    expect(loadConfig({ VK_PAYMENTS_CATALOG_FILE: '   ' }).vkPaymentsCatalogFile).toBeNull();
    expect(() => loadConfig({ VK_PAYMENTS_CATALOG_FILE: 'catalog\n.json' })).toThrow(ConfigError);
    expect(() => loadConfig({ VK_PAYMENTS_CATALOG_FILE: 'x'.repeat(4097) })).toThrow(ConfigError);
  });
});
