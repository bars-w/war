/**
 * Server entrypoint. Importing this module has no side effects: it neither
 * listens on a socket nor opens a database connection. Running it directly
 * starts the HTTP skeleton; without DATABASE_URL it still serves /healthz and
 * reports /readyz as not ready, so local smoke checks need no PostgreSQL.
 */
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { Pool } from 'pg';

import { AuthService } from './auth/auth-service';
import { PostgresAuthRepository } from './auth/postgres-auth-repository';
import { loadConfig, type ServerConfig, type ServerEnv } from './config';
import { createHttpServer, type HttpAuthDependencies, type ReadinessStatus } from './http';
import { loadVkPaymentsCatalogFile } from './payments/vk-payments';
import { PostgresVkOrderRepository } from './payments/postgres-vk-order-repository';
import { VkPaymentsService } from './payments/vk-payments-service';
import { PostgresRatingRepository } from './postgres-rating-repository';
import { createRealtimeGateway, type RealtimeGateway } from './realtime/gateway';
import { InMemoryMatchTicketStore, MatchTicketService } from './realtime/match-tickets';

export interface StartedServer {
  readonly host: string;
  readonly port: number;
  readonly config: ServerConfig;
  readonly server: Server;
  /** WebSocket lobby gateway attached on `/ws`, or null when no auth/database stack is configured. */
  readonly realtime: RealtimeGateway | null;
  /** Idempotent graceful shutdown: closes realtime sockets, HTTP, then a configured pool. */
  close(): Promise<void>;
}

function log(level: 'info' | 'error', event: string, fields: Readonly<Record<string, unknown>> = {}): void {
  const line = `${JSON.stringify({ level, event, ...fields })}\n`;
  if (level === 'error') process.stderr.write(line);
  else process.stdout.write(line);
}

/**
 * Starts the HTTP skeleton. A configured DATABASE_URL creates a lazy pg Pool;
 * the pool is only touched by /readyz and auth routes, so startup and liveness
 * never block on an unavailable database. VK sign-in is enabled only when both
 * VK_APP_ID and VK_APP_SECRET are configured; secrets are never logged.
 */
export async function startServer(env: ServerEnv = process.env): Promise<StartedServer> {
  const config = loadConfig(env);
  let pool: Pool | null = null;
  if (config.databaseUrl !== null) {
    pool = new Pool({ connectionString: config.databaseUrl, connectionTimeoutMillis: 2000 });
    // Idle pg clients can emit errors; keep them observed without logging connection details.
    pool.on('error', (error) => {
      log('error', 'pg_pool_error', { errorName: error.name });
    });
  }

  const readinessCheck = async (): Promise<ReadinessStatus> => {
    if (pool === null) return { ready: false, reason: 'database_not_configured' };
    try {
      await pool.query('SELECT 1');
      return { ready: true };
    } catch {
      return { ready: false, reason: 'database_unreachable' };
    }
  };

  let auth: HttpAuthDependencies | undefined;
  let ratingRepository: PostgresRatingRepository | null = null;
  if (pool !== null) {
    ratingRepository = new PostgresRatingRepository(pool);
    const authService = new AuthService(new PostgresAuthRepository(pool), ratingRepository, {
      sessionTtlSeconds: config.sessionTtlSeconds,
    });
    auth = {
      authService,
      ...(config.vkAppId !== null && config.vkAppSecret !== null
        ? {
            vk: {
              appId: config.vkAppId,
              appSecret: config.vkAppSecret,
              maxAgeSeconds: config.vkLaunchMaxAgeSeconds,
            },
          }
        : {}),
    };
  }

  let ticketService: MatchTicketService | null = null;
  if (pool !== null && auth !== undefined) {
    ticketService = new MatchTicketService(new InMemoryMatchTicketStore(), auth.authService);
  }

  let vkPayments: VkPaymentsService | null = null;
  if (
    config.vkPaymentsEnabled &&
    pool !== null &&
    config.vkAppId !== null &&
    config.vkAppSecret !== null &&
    config.vkPaymentsCatalogFile !== null
  ) {
    try {
      const catalog = loadVkPaymentsCatalogFile(config.vkPaymentsCatalogFile);
      vkPayments = new VkPaymentsService({
        appId: config.vkAppId,
        appSecret: config.vkAppSecret,
        catalog,
        repository: new PostgresVkOrderRepository(pool),
      });
    } catch (error) {
      await pool.end().catch(() => undefined);
      throw error;
    }
  }

  let realtime: RealtimeGateway | null = null;
  const server = createHttpServer({
    readinessCheck,
    auth,
    matchTickets: ticketService ?? undefined,
    activeMatchLookup: (playerId) => realtime?.getActiveMatchForPlayer(playerId) ?? null,
    vkPayments: vkPayments ?? undefined,
    vkPaymentsPathPrefix: config.vkPaymentsPathPrefix,
    corsAllowedOrigins: config.corsAllowedOrigins,
  });
  const closePool = async (): Promise<void> => {
    if (pool === null) return;
    const activePool = pool;
    pool = null;
    await activePool.end();
  };

  try {
    await new Promise<void>((resolveListening, rejectListening) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening);
        rejectListening(error);
      };
      const onListening = (): void => {
        server.off('error', onError);
        resolveListening();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(config.port, config.host);
    });
  } catch (error) {
    await closePool().catch(() => undefined);
    throw error;
  }

  const address = server.address();
  if (address === null || typeof address === 'string') {
    await new Promise<void>((resolveClosed) => {
      server.close(() => resolveClosed());
    });
    await closePool().catch(() => undefined);
    throw new Error('server: expected a TCP listening address');
  }

  try {
    if (auth !== undefined && ticketService !== null && ratingRepository !== null) {
      realtime = createRealtimeGateway({
        server,
        authService: auth.authService,
        matchTicketService: ticketService,
        ratingRepository,
        allowedOrigins: config.corsAllowedOrigins,
        snapshotDelta: true,
      });
    }
  } catch (error) {
    await new Promise<void>((resolveClosed) => {
      server.close(() => resolveClosed());
    });
    await closePool().catch(() => undefined);
    throw error;
  }

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    if (realtime !== null) await realtime.close();
    await new Promise<void>((resolveClosed, rejectClosed) => {
      server.close((error) => {
        if (error) rejectClosed(error);
        else resolveClosed();
      });
    });
    await closePool();
  };

  return { host: config.host, port: address.port, config, server, realtime, close };
}

/** Starts the server, logs one safe startup line, and wires graceful SIGINT/SIGTERM handling. */
export async function main(env: ServerEnv = process.env): Promise<StartedServer> {
  const started = await startServer(env);
  log('info', 'server_listening', {
    host: started.host,
    port: started.port,
    database: started.config.databaseUrl === null ? 'not_configured' : 'configured',
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void started.close().then(
      () => {
        log('info', 'server_stopped', { signal });
      },
      (error: unknown) => {
        log('error', 'server_stop_failed', {
          errorName: error instanceof Error ? error.name : 'UnknownError',
        });
        process.exitCode = 1;
      },
    );
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  return started;
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && pathToFileURL(resolve(entry)).href === import.meta.url;
}

if (isDirectRun()) {
  void main().catch((error: unknown) => {
    log('error', 'server_start_failed', { errorName: error instanceof Error ? error.name : 'UnknownError' });
    process.exitCode = 1;
  });
}
