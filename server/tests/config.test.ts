import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '../src/config';

describe('loadConfig', () => {
  it('uses loopback defaults and no database URL when env is empty', () => {
    expect(loadConfig({})).toEqual({ host: '127.0.0.1', port: 8787, databaseUrl: null });
  });

  it('reads HOST, PORT and DATABASE_URL from the provided environment only', () => {
    const config = loadConfig({
      HOST: ' 0.0.0.0 ',
      PORT: ' 9000 ',
      DATABASE_URL: ' postgres://war_user:local-test@db.example.test:5432/war ',
      UNRELATED: 'ignored',
    });

    expect(config).toEqual({
      host: '0.0.0.0',
      port: 9000,
      databaseUrl: 'postgres://war_user:local-test@db.example.test:5432/war',
    });
  });

  it('accepts an ephemeral port 0 and treats blank optional values as absent', () => {
    expect(loadConfig({ PORT: '0', HOST: '  ', DATABASE_URL: '   ' })).toEqual({
      host: '127.0.0.1',
      port: 0,
      databaseUrl: null,
    });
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
