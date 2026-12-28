import type { Server } from 'node:http';
import { describe, expect, it, vi } from 'vitest';

import { createHttpServer, type ReadinessStatus } from '../src/http';
import { startServer } from '../src/main';

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected a TCP address');
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function readJson(response: Response): Promise<unknown> {
  return response.json();
}

describe('HTTP skeleton: /healthz and /readyz', () => {
  it('answers /healthz without consulting readiness and sends no-store JSON', async () => {
    const readinessCheck = vi.fn((): Promise<ReadinessStatus> => Promise.resolve({ ready: true }));
    const server = createHttpServer({ readinessCheck });
    const baseUrl = await listen(server);
    try {
      const response = await fetch(`${baseUrl}/healthz`);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await readJson(response)).toEqual({ status: 'ok' });
      expect(readinessCheck).not.toHaveBeenCalled();
    } finally {
      await closeServer(server);
    }
  });

  it('answers /readyz 200 only when the injected readiness check is ready', async () => {
    const readinessCheck = vi.fn((): Promise<ReadinessStatus> => Promise.resolve({ ready: true }));
    const server = createHttpServer({ readinessCheck });
    const baseUrl = await listen(server);
    try {
      const response = await fetch(`${baseUrl}/readyz?probe=1`);

      expect(response.status).toBe(200);
      expect(await readJson(response)).toEqual({ status: 'ready' });
      expect(readinessCheck).toHaveBeenCalledTimes(1);
    } finally {
      await closeServer(server);
    }
  });

  it('answers /readyz 503 with a safe reason when a dependency is not configured', async () => {
    const server = createHttpServer({
      readinessCheck: () => Promise.resolve({ ready: false, reason: 'database_not_configured' }),
    });
    const baseUrl = await listen(server);
    try {
      const response = await fetch(`${baseUrl}/readyz`);

      expect(response.status).toBe(503);
      expect(await readJson(response)).toEqual({
        status: 'not_ready',
        reason: 'database_not_configured',
      });
    } finally {
      await closeServer(server);
    }
  });

  it('answers /readyz 503 without leaking an exception message from the readiness check', async () => {
    const server = createHttpServer({
      readinessCheck: () =>
        Promise.reject(new Error('connect failed postgres://user:super-secret@db.internal/war')),
    });
    const baseUrl = await listen(server);
    try {
      const response = await fetch(`${baseUrl}/readyz`);
      const text = await response.text();

      expect(response.status).toBe(503);
      expect(JSON.parse(text)).toEqual({ status: 'not_ready', reason: 'readiness_check_failed' });
      expect(text).not.toContain('super-secret');
      expect(text).not.toContain('postgres://');
    } finally {
      await closeServer(server);
    }
  });

  it('returns JSON 404 for unknown routes and 405 for unsupported methods', async () => {
    const server = createHttpServer({ readinessCheck: () => Promise.resolve({ ready: true }) });
    const baseUrl = await listen(server);
    try {
      const missing = await fetch(`${baseUrl}/does-not-exist`);
      expect(missing.status).toBe(404);
      expect(await readJson(missing)).toEqual({ error: 'not_found' });

      const wrongMethod = await fetch(`${baseUrl}/healthz`, { method: 'POST' });
      expect(wrongMethod.status).toBe(405);
      expect(wrongMethod.headers.get('allow')).toBe('GET');
      expect(await readJson(wrongMethod)).toEqual({ error: 'method_not_allowed' });

      const wrongMethodReady = await fetch(`${baseUrl}/readyz`, { method: 'DELETE' });
      expect(wrongMethodReady.status).toBe(405);
      expect(await readJson(wrongMethodReady)).toEqual({ error: 'method_not_allowed' });
    } finally {
      await closeServer(server);
    }
  });
});

describe('main.ts: startServer without a real database', () => {
  it('starts on an ephemeral port, serves liveness, and reports not-ready without DATABASE_URL', async () => {
    const started = await startServer({ HOST: '127.0.0.1', PORT: '0' });
    try {
      expect(started.host).toBe('127.0.0.1');
      expect(started.port).toBeGreaterThan(0);
      const baseUrl = `http://127.0.0.1:${started.port}`;

      const health = await fetch(`${baseUrl}/healthz`);
      expect(health.status).toBe(200);
      expect(await readJson(health)).toEqual({ status: 'ok' });

      const ready = await fetch(`${baseUrl}/readyz`);
      expect(ready.status).toBe(503);
      expect(await readJson(ready)).toEqual({
        status: 'not_ready',
        reason: 'database_not_configured',
      });
    } finally {
      await started.close();
      await started.close();
    }
  });
});
