import type { Server } from 'node:http';

import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

import { OnlineMatchClient, type OnlineMatchState } from '../../../src/features/online/online-match-client';
import { HttpMatchTicketProvider, type TicketFetch } from '../../../src/features/online/tickets';
import { webSocketTransportFactory } from '../../../src/platform/online/web-socket-transport';
import { AuthService } from '../../src/auth/auth-service';
import { InMemoryAuthRepository } from '../../src/auth/in-memory-auth-repository';
import { createHttpServer } from '../../src/http';
import { InMemoryRatingRepository } from '../../src/in-memory-rating-repository';
import { createRealtimeGateway, type RealtimeGateway } from '../../src/realtime/gateway';
import { InMemoryMatchTicketStore, MatchTicketService } from '../../src/realtime/match-tickets';

const START = new Date('2026-01-01T00:00:00.000Z');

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

describe('OnlineMatchClient delta path against the real WebSocket gateway', () => {
  it('negotiates opt-in deltas, reconstructs the stream and matches the final snapshot', async () => {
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
    const server = createHttpServer({
      readinessCheck: () => ({ ready: true }),
      auth: { authService },
      matchTickets: ticketService,
    });
    const baseUrl = await listen(server);
    let gateway: RealtimeGateway | null = null;
    const clients: OnlineMatchClient[] = [];
    try {
      gateway = createRealtimeGateway({
        server,
        authService,
        matchTicketService: ticketService,
        ratingRepository: ratings,
        autoAdvanceMatches: false,
        matchModifiers: { seconds: 2 },
        seedFactory: () => 7,
        snapshotDelta: true,
      });
      const guestA = await authService.registerAndroidGuest();
      const guestB = await authService.registerAndroidGuest();
      const fetchImpl: TicketFetch = (url, init) => fetch(url, init);
      const ticketProvider = new HttpMatchTicketProvider({ baseUrl, fetchImpl });
      const baseTransportFactory = webSocketTransportFactory({ WebSocketCtor: WebSocket });
      const receivedTypes: string[] = [];
      const recordingTransportFactory = (url: string) => {
        const transport = baseTransportFactory(url);
        const originalOnMessage = transport.onMessage.bind(transport);
        transport.onMessage = (listener) => {
          return originalOnMessage((raw) => {
            try {
              const parsed: unknown = JSON.parse(raw);
              if (
                typeof parsed === 'object' &&
                parsed !== null &&
                'type' in parsed &&
                typeof parsed.type === 'string'
              ) {
                receivedTypes.push(parsed.type);
              }
            } catch {
              // Non-JSON frames are still forwarded to the client unchanged.
            }
            listener(raw);
          });
        };
        return transport;
      };
      const makeClient = (): OnlineMatchClient => {
        const client = new OnlineMatchClient({
          ticketProvider,
          transportFactory: recordingTransportFactory,
        });
        clients.push(client);
        return client;
      };
      const alice = makeClient();
      const bob = makeClient();
      const connectOptions = { mode: 'duel', inputClass: 'keyboard_mouse' } as const;
      const [welcomeA, welcomeB] = await Promise.all([
        alice.connect({ sessionToken: guestA.token, ...connectOptions }),
        bob.connect({ sessionToken: guestB.token, ...connectOptions }),
      ]);
      expect(welcomeA.snapshotDelta).toBe(true);
      expect(welcomeB.snapshotDelta).toBe(true);

      expect(alice.join(connectOptions)).toEqual({ sent: true });
      const aliceRoom = await waitForState(alice, (state) => state.room !== null, 'alice room');
      const roomId = aliceRoom.room?.roomId;
      if (roomId === undefined) throw new Error('missing room id');
      expect(bob.join({ ...connectOptions, roomId })).toEqual({ sent: true });
      await waitForState(alice, (state) => state.room?.participants.length === 2, 'alice full room');
      await waitForState(
        bob,
        (state) => state.room?.roomId === roomId && state.room.participants.length === 2,
        'bob full room',
      );
      expect(alice.setReady(true)).toEqual({ sent: true });
      await waitForState(
        alice,
        (state) =>
          state.room?.participants.some(
            (participant) => participant.playerId === guestA.playerId && participant.ready,
          ) === true,
        'alice ready',
      );
      expect(bob.setReady(true)).toEqual({ sent: true });
      await Promise.all([
        waitForState(alice, (state) => state.status === 'in-match' && state.match !== null, 'alice match'),
        waitForState(bob, (state) => state.status === 'in-match' && state.match !== null, 'bob match'),
      ]);
      expect(alice.sendInput({ move: 1, aimX: 0, aimY: 0, fire: true }).sent).toBe(true);
      expect(bob.sendInput({ move: -1, fire: true }).sent).toBe(true);
      expect(alice.simulationConfig).toEqual({
        seed: 7,
        matchId: 1,
        hero: 0,
        mode: 'duel',
        levelId: 'ridge',
        humans: [{ index: 0 }, { index: 1 }],
        modifiers: { seconds: 2 },
      });
      expect(bob.simulationConfig).toEqual(alice.simulationConfig);
      expect(Object.isFrozen(alice.simulationConfig)).toBe(true);
      expect(alice.ackedInputSeq).toEqual({});
      await new Promise<void>((resolve) => setTimeout(resolve, 25));

      await gateway.advanceMatches(70);
      const first = await waitForState(
        alice,
        (state) => state.snapshot?.seq === 1,
        'alice first full snapshot',
      );
      expect(first.snapshot).toMatchObject({ seq: 1, tick: 12 });
      expect(alice.ackedInputSeq).toEqual({ '0': 1, '1': 1 });
      expect(first.snapshot?.ackedInputSeq).toBe(alice.ackedInputSeq);
      for (let index = 0; index < 5; index += 1) await gateway.advanceMatches(70);
      const partial = await waitForState(
        alice,
        (state) => (state.snapshot?.seq ?? 0) >= 6 && state.snapshot?.snapshot.time !== undefined,
        'alice delta snapshots',
      );
      expect(partial.snapshot?.seq).toBeGreaterThanOrEqual(6);
      expect(partial.snapshot?.snapshot.fighters).toHaveLength(2);
      expect(receivedTypes).toContain('snapshot_delta');
      expect(alice.state.lastError).toBeNull();
      expect(bob.state.lastError).toBeNull();

      await gateway.advanceMatches(2000);
      const [endedA, endedB] = await Promise.all([
        waitForState(alice, (state) => state.status === 'ended' && state.matchEnd !== null, 'alice end'),
        waitForState(bob, (state) => state.status === 'ended' && state.matchEnd !== null, 'bob end'),
      ]);
      const end = endedA.matchEnd;
      if (end === null) throw new Error('missing match_end');
      expect(end).toMatchObject({
        type: 'match_end',
        outcome: 'draw',
        tick: 360,
        rating: { status: 'applied' },
        finalSnapshot: { tick: 360, finished: true },
      });
      expect(endedB.matchEnd).toEqual(end);
      expect(endedA.snapshot).toMatchObject({ seq: 30, tick: 360 });
      expect(endedA.snapshot?.snapshot).toEqual(end.finalSnapshot);
      expect(endedB.snapshot?.snapshot).toEqual(end.finalSnapshot);
      expect(receivedTypes.filter((type) => type === 'snapshot_delta').length).toBeGreaterThan(10);
      expect(receivedTypes.filter((type) => type === 'snapshot').length).toBeGreaterThan(0);
      expect(alice.ackedInputSeq).toEqual({ '0': 1, '1': 1 });
      expect(endedA.snapshot?.ackedInputSeq).toBe(alice.ackedInputSeq);
      expect(await ratings.getMatch(end.matchId)).not.toBeNull();
    } finally {
      for (const client of clients) client.dispose();
      if (gateway !== null) await gateway.close();
      await closeServer(server);
    }
  });
});
