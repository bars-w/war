/**
 * Minimal Node HTTP surface for the server skeleton.
 * Liveness is independent of PostgreSQL; readiness asks an injected check and
 * never returns raw exception text to the caller.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export type ReadinessStatus = { readonly ready: true } | { readonly ready: false; readonly reason: string };

export interface HttpServerDependencies {
  readonly readinessCheck: () => ReadinessStatus | Promise<ReadinessStatus>;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
} as const;

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: Readonly<Record<string, string>> = {},
): void {
  if (response.headersSent || response.writableEnded) return;
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    ...JSON_HEADERS,
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  response.end(body);
}

function requestPathname(request: IncomingMessage): string | null {
  try {
    return new URL(request.url ?? '/', 'http://localhost').pathname;
  } catch {
    return null;
  }
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  dependencies: HttpServerDependencies,
): Promise<void> {
  const pathname = requestPathname(request);
  if (pathname === null) {
    sendJson(response, 400, { error: 'bad_request' });
    return;
  }
  if (pathname !== '/healthz' && pathname !== '/readyz') {
    sendJson(response, 404, { error: 'not_found' });
    return;
  }
  if (request.method !== 'GET') {
    sendJson(response, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
    return;
  }
  if (pathname === '/healthz') {
    sendJson(response, 200, { status: 'ok' });
    return;
  }

  let readiness: ReadinessStatus;
  try {
    readiness = await dependencies.readinessCheck();
  } catch {
    sendJson(response, 503, { status: 'not_ready', reason: 'readiness_check_failed' });
    return;
  }
  if (readiness.ready) {
    sendJson(response, 200, { status: 'ready' });
    return;
  }
  sendJson(response, 503, {
    status: 'not_ready',
    reason: readiness.reason.trim() === '' ? 'not_ready' : readiness.reason,
  });
}

/** Creates an unbound HTTP server; callers own listen(), shutdown and the readiness probe. */
export function createHttpServer(dependencies: HttpServerDependencies): Server {
  return createServer((request, response) => {
    void handleRequest(request, response, dependencies).catch(() => {
      sendJson(response, 500, { error: 'internal_error' });
    });
  });
}
