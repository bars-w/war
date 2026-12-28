import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { OnlineMatchClient, type OnlineMatchState } from '../../../src/features/online/online-match-client';
import type { ResumeTicketProvider } from '../../../src/features/online/tickets';
import { HttpMatchTicketProvider, type TicketFetch } from '../../../src/features/online/tickets';
import type { OnlineTransport } from '../../../src/features/online/transport';
import { webSocketTransportFactory } from '../../../src/platform/online/web-socket-transport';
import { AuthService } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { createHttpServer } from '../../src/http';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import { createRealtimeGateway, type RealtimeGateway } from '../../src/realtime/gateway';
import { InMemoryMatchTicketStore, MatchTicketService } from '../../src/realtime/match-tickets';

const START = new Date('2026-01-01T00:00:00.000Z');
const DUEL_OPTIONS = { mode: 'duel', inputClass: 'keyboard_mouse' } as const;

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

function waitForState(
  client: OnlineMatchClient,
  predicate: (state: OnlineMatchState) => boolean,
  label: string,
  timeoutMs = 4000,
): Promise<OnlineMatchState> {
  if (predicate(client.state)) return Promise.resolve(client.state);
  return new Promise<OnlineMatchState>((resolve, reject) => {
    let unsubscribe: () => void = () => undefined;
    const timer = setTimeout(() => {
      unsubscribe();
      reject(
        new Error(
          `Timed out waiting for ${label}; last status ${client.state.status}, last error ${client.state.lastError?.code ?? 'none'}`,
        ),
      );
    }, timeoutMs);
    unsubscribe = client.subscribe((state) => {
      if (!predicate(state)) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(state);
    });
  });
}

interface ResumeApp {
  readonly baseUrl: string;
  readonly ratings: InMemoryRatingRepository;
  readonly authService: AuthService;
  readonly ticketProvider: HttpMatchTicketProvider;
  readonly ticketRequests: string[];
  readonly gateway: RealtimeGateway;
}

async function withResumeApp(
  reconnectGraceMs: number,
  run: (app: ResumeApp) => Promise<void>,
): Promise<void> {
  const now = (): Date => new Date(START.getTime());
  const ratings = new InMemoryRatingRepository();
  const authRepository = new InMemoryAuthRepository(ratings);
  const authService = new AuthService(authRepository, ratings, {
    sessionTtlSeconds: 3600,
    now,
  });
  const ticketService = new MatchTicketService(new InMemoryMatchTicketStore(), authService, {
    ttlSeconds: 30,
    now,
  });
  let gateway: RealtimeGateway | null = null;
  const server = createHttpServer({
    readinessCheck: () => ({ ready: true }),
    auth: { authService },
    matchTickets: ticketService,
    activeMatchLookup: (playerId) => gateway?.getActiveMatchForPlayer(playerId) ?? null,
  });
  const baseUrl = await listen(server);
  const ticketRequests: string[] = [];
  const fetchImpl: TicketFetch = (url, init) => {
    ticketRequests.push(url);
    return fetch(url, init);
  };
  const ticketProvider = new HttpMatchTicketProvider({ baseUrl, fetchImpl });
  gateway = createRealtimeGateway({
    server,
    authService,
    matchTicketService: ticketService,
    ratingRepository: ratings,
    autoAdvanceMatches: false,
    matchModifiers: { seconds: 1 },
    seedFactory: () => 7,
    reconnectGraceMs,
  });
  const activeGateway = gateway;
  try {
    await run({ baseUrl, ratings, authService, ticketProvider, ticketRequests, gateway: activeGateway });
  } finally {
    await activeGateway.close();
    await closeServer(server);
  }
}

function makeTrackedClientFactory(
  ticketProvider: HttpMatchTicketProvider,
  transportsByClient: Map<OnlineMatchClient, OnlineTransport[]>,
  clients: OnlineMatchClient[],
  inputIntervalMs = 0,
): (extra?: { readonly resumeTicketProvider?: ResumeTicketProvider }) => OnlineMatchClient {
  const socketFactory = webSocketTransportFactory({ WebSocketCtor: WebSocket });
  return (extra = {}) => {
    let holder: OnlineMatchClient | null = null;
    const client = new OnlineMatchClient({
      ticketProvider,
      ...extra,
      inputIntervalMs,
      transportFactory: (url) => {
        const transport = socketFactory(url);
        if (holder !== null) {
          const list = transportsByClient.get(holder) ?? [];
          list.push(transport);
          transportsByClient.set(holder, list);
        }
        return transport;
      },
    });
    holder = client;
    transportsByClient.set(client, []);
    clients.push(client);
    return client;
  };
}

async function startDuel(
  alice: OnlineMatchClient,
  bob: OnlineMatchClient,
  aliceToken: string,
  bobToken: string,
  alicePlayerId: string,
  bobPlayerId: string,
): Promise<{ readonly roomId: string; readonly matchId: string }> {
  const [welcomeAlice, welcomeBob] = await Promise.all([
    alice.connect({ sessionToken: aliceToken, ...DUEL_OPTIONS }),
    bob.connect({ sessionToken: bobToken, ...DUEL_OPTIONS }),
  ]);
  expect(welcomeAlice.playerId).toBe(alicePlayerId);
  expect(welcomeBob.playerId).toBe(bobPlayerId);
  expect(alice.state.status).toBe('lobby');
  expect(bob.state.status).toBe('lobby');

  expect(alice.join(DUEL_OPTIONS)).toEqual({ sent: true });
  const aliceRoom = await waitForState(alice, (state) => state.room !== null, 'alice room');
  const roomId = aliceRoom.room?.roomId;
  if (roomId === undefined) throw new Error('missing alice room id');
  expect(bob.join({ ...DUEL_OPTIONS, roomId })).toEqual({ sent: true });
  await waitForState(
    alice,
    (state) => state.room?.roomId === roomId && state.room.participants.length === 2,
    'alice sees the full room',
  );
  await waitForState(
    bob,
    (state) => state.room?.roomId === roomId && state.room.participants.length === 2,
    'bob sees the full room',
  );

  expect(alice.setReady(true)).toEqual({ sent: true });
  await waitForState(
    alice,
    (state) =>
      state.room?.participants.some(
        (participant) => participant.playerId === alicePlayerId && participant.ready,
      ) === true,
    'alice ready',
  );
  expect(bob.setReady(true)).toEqual({ sent: true });
  const [startedAlice, startedBob] = await Promise.all([
    waitForState(alice, (state) => state.status === 'in-match' && state.match !== null, 'alice match_start'),
    waitForState(bob, (state) => state.status === 'in-match' && state.match !== null, 'bob match_start'),
  ]);
  const match = startedAlice.match;
  if (match === null) throw new Error('missing match_start');
  expect(startedBob.match?.matchId).toBe(match.matchId);
  expect(startedAlice.selfSeat).toBe(0);
  expect(startedBob.selfSeat).toBe(1);
  return { roomId, matchId: match.matchId };
}

describe('OnlineMatchClient auto-resume against the real HTTP + WebSocket gateway', () => {
  it('recovers an abruptly closed duel socket via a real resume ticket, keeps the peer informed and finishes rated once', async () => {
    await withResumeApp(1000, async (app) => {
      let ratingApplications = 0;
      const applyRatedMatch = app.ratings.applyRatedMatch.bind(app.ratings);
      app.ratings.applyRatedMatch = (request) => {
        ratingApplications += 1;
        return applyRatedMatch(request);
      };
      const guestAlice = await app.authService.registerAndroidGuest();
      const guestBob = await app.authService.registerAndroidGuest();
      const transportsByClient = new Map<OnlineMatchClient, OnlineTransport[]>();
      const clients: OnlineMatchClient[] = [];
      const makeClient = makeTrackedClientFactory(app.ticketProvider, transportsByClient, clients);
      const alice = makeClient();
      const bob = makeClient();
      try {
        const { roomId, matchId } = await startDuel(
          alice,
          bob,
          guestAlice.token,
          guestBob.token,
          guestAlice.playerId,
          guestBob.playerId,
        );
        expect(app.ticketRequests.some((url) => url.endsWith('/matches/resume-tickets'))).toBe(false);

        expect(alice.sendInput({ move: 1, fire: false })).toEqual({ sent: true, seq: 1 });
        expect(alice.sendInput({ move: 1, fire: false })).toEqual({ sent: true, seq: 2 });
        expect(bob.sendInput({ move: -1 })).toEqual({ sent: true, seq: 1 });
        await app.gateway.advanceMatches(100);
        await waitForState(
          alice,
          (state) => state.snapshot !== null && state.snapshot.seq >= 1,
          'alice first snapshot',
        );
        await waitForState(
          bob,
          (state) => state.snapshot !== null && state.snapshot.seq >= 1,
          'bob first snapshot',
        );
        const tickBeforeDrop = alice.state.snapshot?.tick ?? 0;
        expect(tickBeforeDrop).toBeGreaterThanOrEqual(12);

        const aliceTransportsBefore = transportsByClient.get(alice) ?? [];
        const bobTransportsBefore = transportsByClient.get(bob) ?? [];
        expect(aliceTransportsBefore).toHaveLength(1);
        expect(bobTransportsBefore).toHaveLength(1);
        const aliceOldTransport = aliceTransportsBefore[0];
        if (aliceOldTransport === undefined) throw new Error('missing initial alice transport');

        const bobSeesDisconnect = waitForState(
          bob,
          (state) =>
            state.disconnectedPlayerIds?.includes(guestAlice.playerId) === true &&
            state.participantConnections?.some(
              (connection) => connection.playerId === guestAlice.playerId && !connection.connected,
            ) === true,
          'bob participant_disconnected',
        );
        const aliceReconnecting = waitForState(
          alice,
          (state) => state.reconnecting === true && (state.resumeAttempt ?? 0) >= 1,
          'alice reconnecting',
        );

        // Simulated unexpected transport loss of only Alice's socket.
        aliceOldTransport.close(4000, 'test_network_drop');

        const [aliceReconnectingState, bobDisconnectedState] = await Promise.all([
          aliceReconnecting,
          bobSeesDisconnect,
        ]);
        expect(aliceReconnectingState).toMatchObject({
          status: 'in-match',
          reconnecting: true,
          resumeAttempt: 1,
          lastError: null,
          selfPlayerId: guestAlice.playerId,
          selfSeat: 0,
        });
        expect(aliceReconnectingState.match?.matchId).toBe(matchId);
        expect(aliceReconnectingState.snapshot?.tick ?? 0).toBeGreaterThanOrEqual(tickBeforeDrop);
        expect(bobDisconnectedState).toMatchObject({
          status: 'in-match',
          reconnecting: false,
          matchEnd: null,
          lastError: null,
          selfPlayerId: guestBob.playerId,
          selfSeat: 1,
          disconnectedPlayerIds: [guestAlice.playerId],
        });
        const aliceConnection = bobDisconnectedState.participantConnections?.find(
          (connection) => connection.playerId === guestAlice.playerId,
        );
        expect(aliceConnection).toMatchObject({
          playerId: guestAlice.playerId,
          seat: 0,
          connected: false,
          graceMs: 1000,
        });
        expect(aliceConnection?.reconnectDeadlineMs).toBeTypeOf('number');
        expect(bobDisconnectedState.snapshot?.tick ?? 0).toBeGreaterThanOrEqual(12);
        expect(await app.ratings.getMatch(matchId)).toBeNull();
        expect(ratingApplications).toBe(0);

        // Automatic resume: real HTTP ticket -> fresh WebSocket -> auth -> match_resumed.
        const aliceResumedState = await waitForState(
          alice,
          (state) =>
            state.status === 'in-match' &&
            state.reconnecting === false &&
            state.resumeAttempt === 0 &&
            state.lastError === null &&
            (transportsByClient.get(alice)?.length ?? 0) >= 2,
          'alice automatic resume',
        );
        expect(app.ticketRequests.filter((url) => url.endsWith('/matches/resume-tickets'))).toHaveLength(1);
        const aliceTransportsAfter = transportsByClient.get(alice) ?? [];
        expect(aliceTransportsAfter).toHaveLength(2);
        const aliceNewTransport = aliceTransportsAfter[1];
        if (aliceNewTransport === undefined) throw new Error('missing resumed alice transport');
        expect(aliceNewTransport).not.toBe(aliceOldTransport);
        expect(aliceOldTransport.status).toBe('closed');
        expect(bobTransportsBefore).toHaveLength(1);
        expect(aliceResumedState).toMatchObject({
          status: 'in-match',
          reconnecting: false,
          reconnectDeadlineAt: null,
          resumeAttempt: 0,
          lastError: null,
          selfPlayerId: guestAlice.playerId,
          selfSeat: 0,
          disconnectedPlayerIds: [],
        });
        expect(aliceResumedState.welcome?.playerId).toBe(guestAlice.playerId);
        expect(aliceResumedState.match).toMatchObject({
          matchId,
          roomId,
          mode: 'duel',
        });
        expect(aliceResumedState.match?.matchId).toBe(matchId);
        expect(aliceResumedState.match?.roomId).toBe(roomId);
        expect(aliceResumedState.match?.seats).toEqual([
          { playerId: guestAlice.playerId, seat: 0 },
          { playerId: guestBob.playerId, seat: 1 },
        ]);
        expect(aliceResumedState.snapshot?.matchId).toBe(matchId);
        expect(aliceResumedState.snapshot?.tick ?? 0).toBeGreaterThanOrEqual(tickBeforeDrop);
        expect(aliceResumedState.snapshot?.snapshot.fighters).toHaveLength(2);

        const bobReconnectedState = await waitForState(
          bob,
          (state) =>
            state.status === 'in-match' &&
            (state.disconnectedPlayerIds?.length ?? 0) === 0 &&
            state.participantConnections?.some(
              (connection) => connection.playerId === guestAlice.playerId && connection.connected,
            ) === true,
          'bob participant_reconnected',
        );
        expect(bobReconnectedState.matchEnd).toBeNull();
        expect(bobReconnectedState.lastError).toBeNull();
        expect(bobReconnectedState.match?.matchId).toBe(matchId);
        expect(bobReconnectedState.selfSeat).toBe(1);

        // Input after resume restarts at nextSeq=1 on the replacement socket.
        expect(aliceResumedState.resumeAttempt).toBe(0);
        expect(alice.sendInput({ move: 1, fire: false })).toEqual({ sent: true, seq: 1 });
        expect(alice.sendInput({ move: 0, fire: false })).toEqual({ sent: true, seq: 2 });
        expect(bob.sendInput({ move: 0 })).toEqual({ sent: true, seq: 2 });
        await app.gateway.advanceMatches(100);
        const afterResumeSnapshot = await waitForState(
          alice,
          (state) => state.snapshot !== null && state.snapshot.tick >= tickBeforeDrop + 12,
          'alice snapshot after resume',
        );
        expect(afterResumeSnapshot.snapshot?.tick ?? 0).toBeGreaterThanOrEqual(tickBeforeDrop + 12);
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 40);
        });
        expect(alice.state.lastError).toBeNull();
        expect(bob.state.lastError).toBeNull();
        expect(JSON.stringify(alice.state)).not.toContain(guestAlice.token);
        expect(JSON.stringify(bob.state)).not.toContain(guestBob.token);

        await app.gateway.advanceMatches(1000);
        const [endedAlice, endedBob] = await Promise.all([
          waitForState(
            alice,
            (state) => state.status === 'ended' && state.matchEnd !== null,
            'alice match_end',
          ),
          waitForState(bob, (state) => state.status === 'ended' && state.matchEnd !== null, 'bob match_end'),
        ]);
        const end = endedAlice.matchEnd;
        if (end === null) throw new Error('missing match_end');
        expect(end).toMatchObject({
          type: 'match_end',
          protocolVersion: 1,
          roomId,
          matchId,
          mode: 'duel',
          rulesetVersion: '1',
          reason: 'completed',
          outcome: 'draw',
          winnerPlayerIds: [],
          tick: 180,
        });
        expect(end.rating.status).toBe('applied');
        expect(end.rating.deltas).toHaveLength(2);
        expect(endedBob.matchEnd).toEqual(end);
        expect(endedAlice).toMatchObject({
          status: 'ended',
          reconnecting: false,
          reconnectDeadlineAt: null,
          resumeAttempt: 0,
          disconnectedPlayerIds: [],
          participantConnections: [],
        });
        expect(endedAlice.snapshot).toMatchObject({ tick: 180 });
        expect(endedBob.snapshot).toMatchObject({ tick: 180 });
        expect(ratingApplications).toBe(1);
        const record = await app.ratings.getMatch(matchId);
        expect(record).toMatchObject({ matchId, outcome: 'draw', ratingApplied: false });
        expect(await app.ratings.getMatch(matchId)).toEqual(record);
        expect(await app.ratings.getPlayer(guestAlice.playerId)).toEqual({
          rating: 1000,
          matchesPlayed: 0,
        });
        expect(await app.ratings.getPlayer(guestBob.playerId)).toEqual({
          rating: 1000,
          matchesPlayed: 0,
        });
        await app.gateway.advanceMatches(50);
        expect(ratingApplications).toBe(1);
        expect(alice.sendInput({ move: 1 })).toEqual({ sent: false, reason: 'match_not_active' });
      } finally {
        for (const client of clients) client.dispose();
      }
    });
  });

  it('forfeits once when real grace expires before a delayed resume ticket and then reports no_active_match', async () => {
    await withResumeApp(200, async (app) => {
      let ratingApplications = 0;
      const applyRatedMatch = app.ratings.applyRatedMatch.bind(app.ratings);
      app.ratings.applyRatedMatch = (request) => {
        ratingApplications += 1;
        return applyRatedMatch(request);
      };
      const guestAlice = await app.authService.registerAndroidGuest();
      const guestBob = await app.authService.registerAndroidGuest();
      const transportsByClient = new Map<OnlineMatchClient, OnlineTransport[]>();
      const clients: OnlineMatchClient[] = [];
      const makeClient = makeTrackedClientFactory(app.ticketProvider, transportsByClient, clients);
      let resumeCalls = 0;
      // Slower than the server's 200 ms grace: the match forfeits first and the
      // real resume-ticket endpoint then answers 404 no_active_match.
      const delayedResumeProvider: ResumeTicketProvider = {
        async createResumeTicket(sessionToken: string) {
          resumeCalls += 1;
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 500);
          });
          return app.ticketProvider.createResumeTicket(sessionToken);
        },
      };
      const alice = makeClient({ resumeTicketProvider: delayedResumeProvider });
      const bob = makeClient();
      try {
        const { matchId } = await startDuel(
          alice,
          bob,
          guestAlice.token,
          guestBob.token,
          guestAlice.playerId,
          guestBob.playerId,
        );
        const aliceTransport = (transportsByClient.get(alice) ?? [])[0];
        if (aliceTransport === undefined) throw new Error('missing initial alice transport');

        const bobSeesDisconnect = waitForState(
          bob,
          (state) => state.disconnectedPlayerIds?.includes(guestAlice.playerId) === true,
          'bob participant_disconnected before expiry',
        );
        const aliceReconnecting = waitForState(
          alice,
          (state) => state.reconnecting === true,
          'alice reconnecting attempt',
        );
        const bobEnd = waitForState(
          bob,
          (state) => state.status === 'ended' && state.matchEnd !== null,
          'bob forfeit match_end',
        );

        aliceTransport.close(4000, 'test_unexpected_drop');

        const [disconnected, reconnecting] = await Promise.all([bobSeesDisconnect, aliceReconnecting]);
        expect(disconnected.status).toBe('in-match');
        expect(disconnected.matchEnd).toBeNull();
        expect(disconnected.disconnectedPlayerIds).toEqual([guestAlice.playerId]);
        expect(reconnecting).toMatchObject({
          status: 'in-match',
          reconnecting: true,
          lastError: null,
        });
        expect(await app.ratings.getMatch(matchId)).toBeNull();

        const endedBob = await bobEnd;
        const end = endedBob.matchEnd;
        if (end === null) throw new Error('missing forfeit match_end');
        expect(end).toMatchObject({
          type: 'match_end',
          matchId,
          mode: 'duel',
          reason: 'forfeit',
          outcome: 'B',
          winnerPlayerIds: [guestBob.playerId],
          rating: { status: 'applied' },
        });
        const deltas = end.rating.deltas ?? [];
        expect(deltas).toHaveLength(2);
        expect(deltas.find((delta) => delta.playerId === guestAlice.playerId)).toMatchObject({
          ratingBefore: 1000,
          ratingAfter: 984,
          delta: -16,
        });
        expect(deltas.find((delta) => delta.playerId === guestBob.playerId)).toMatchObject({
          ratingBefore: 1000,
          ratingAfter: 1016,
          delta: 16,
        });
        expect(endedBob).toMatchObject({
          status: 'ended',
          reconnecting: false,
          disconnectedPlayerIds: [],
          participantConnections: [],
        });
        expect(ratingApplications).toBe(1);
        expect(await app.ratings.getMatch(matchId)).toMatchObject({
          matchId,
          outcome: 'B',
          ratingApplied: true,
        });
        expect(await app.ratings.getPlayer(guestAlice.playerId)).toEqual({
          rating: 984,
          matchesPlayed: 1,
        });
        expect(await app.ratings.getPlayer(guestBob.playerId)).toEqual({
          rating: 1016,
          matchesPlayed: 1,
        });

        const failedAlice = await waitForState(
          alice,
          (state) => state.status === 'failed' && state.lastError !== null,
          'alice no_active_match after grace expiry',
        );
        expect(failedAlice).toMatchObject({
          status: 'failed',
          reconnecting: false,
          reconnectDeadlineAt: null,
          resumeAttempt: 0,
          matchEnd: null,
          lastError: {
            code: 'no_active_match',
            source: 'ticket',
            httpStatus: 404,
            retryable: false,
          },
        });
        expect(failedAlice.lastError?.message).not.toContain(guestAlice.token);
        expect(resumeCalls).toBe(1);
        expect(transportsByClient.get(alice)).toHaveLength(1);
        expect(JSON.stringify(failedAlice)).not.toContain(guestAlice.token);
        await app.gateway.advanceMatches(100);
        expect(ratingApplications).toBe(1);
        await expect(app.ticketProvider.createResumeTicket(guestAlice.token)).rejects.toMatchObject({
          code: 'no_active_match',
          status: 404,
          retryable: false,
        });
        await expect(app.ticketProvider.createResumeTicket(guestBob.token)).rejects.toMatchObject({
          code: 'no_active_match',
          status: 404,
          retryable: false,
        });
        expect(resumeCalls).toBe(1);
      } finally {
        for (const client of clients) client.dispose();
      }
    });
  });
});
