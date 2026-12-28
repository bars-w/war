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
      }),
    ).toEqual({
      host: '127.0.0.1',
      port: 0,
      databaseUrl: null,
      vkAppId: null,
      vkAppSecret: null,
      sessionTtlSeconds: 2592000,
      vkLaunchMaxAgeSeconds: null,
    });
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
