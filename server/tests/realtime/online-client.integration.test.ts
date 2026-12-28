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

describe('OnlineMatchClient against the real HTTP + WebSocket gateway', () => {
  it('plays a short duel from ticket through welcome, lobby, input, snapshots and rated match_end', async () => {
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
        matchModifiers: { seconds: 1 },
        seedFactory: () => 7,
      });
      const guestA = await authService.registerAndroidGuest();
      const guestB = await authService.registerAndroidGuest();
      const fetchImpl: TicketFetch = (url, init) => fetch(url, init);
      const ticketProvider = new HttpMatchTicketProvider({ baseUrl, fetchImpl });
      const transportFactory = webSocketTransportFactory({ WebSocketCtor: WebSocket });
      const makeClient = (): OnlineMatchClient => {
        const client = new OnlineMatchClient({ ticketProvider, transportFactory });
        clients.push(client);
        return client;
      };
      const alice = makeClient();
      const bob = makeClient();
      const connectOptions = {
        mode: 'duel',
        inputClass: 'keyboard_mouse',
      } as const;

      const [welcomeA, welcomeB] = await Promise.all([
        alice.connect({ sessionToken: guestA.token, ...connectOptions }),
        bob.connect({ sessionToken: guestB.token, ...connectOptions }),
      ]);
      expect(welcomeA.playerId).toBe(guestA.playerId);
      expect(welcomeB.playerId).toBe(guestB.playerId);
      expect(alice.state.status).toBe('lobby');
      expect(bob.state.status).toBe('lobby');
      expect(alice.state.selfPlayerId).toBe(guestA.playerId);
      expect(alice.state.selfSeat).toBeNull();

      expect(alice.join(connectOptions)).toEqual({ sent: true });
      const aliceRoom = await waitForState(alice, (state) => state.room !== null, 'alice room');
      const roomId = aliceRoom.room?.roomId;
      if (roomId === undefined) throw new Error('missing alice room id');
      expect(bob.join({ ...connectOptions, roomId })).toEqual({ sent: true });
      await waitForState(alice, (state) => state.room?.participants.length === 2, 'alice sees the full room');
      await waitForState(
        bob,
        (state) => state.room?.roomId === roomId && state.room.participants.length === 2,
        'bob sees the full room',
      );
      expect(alice.state.status).toBe('lobby');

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
      const [startedA, startedB] = await Promise.all([
        waitForState(
          alice,
          (state) => state.status === 'in-match' && state.match !== null,
          'alice match_start',
        ),
        waitForState(bob, (state) => state.status === 'in-match' && state.match !== null, 'bob match_start'),
      ]);
      const match = startedA.match;
      if (match === null) throw new Error('missing match_start');
      expect(startedB.match?.matchId).toBe(match.matchId);
      expect(match.protocolVersion).toBe(1);
      expect(match.tickRate).toBe(180);
      expect(match.mode).toBe('duel');
      expect(match.inputClass).toBe('keyboard_mouse');
      expect(match.seats).toEqual([
        { playerId: guestA.playerId, seat: 0 },
        { playerId: guestB.playerId, seat: 1 },
      ]);
      expect(alice.state.selfSeat).toBe(0);
      expect(bob.state.selfSeat).toBe(1);
      expect(alice.state.snapshot).toBeNull();

      expect(alice.sendInput({ move: 1, aimX: 0, aimY: 0, fire: true })).toEqual({
        sent: true,
        seq: 1,
      });
      expect(alice.sendInput({ move: 1 })).toEqual({ sent: false, reason: 'throttled' });
      expect(bob.sendInput({ move: -1 })).toEqual({ sent: true, seq: 1 });
      expect(alice.ping()).toEqual({ sent: true });

      await gateway.advanceMatches(100);
      const firstSnapshot = await waitForState(
        alice,
        (state) => state.snapshot !== null && state.snapshot.seq >= 1,
        'alice first snapshot',
      );
      expect(firstSnapshot.snapshot?.seq).toBe(1);
      expect(firstSnapshot.snapshot?.tick).toBe(12);
      expect(firstSnapshot.snapshot?.snapshot.tick).toBe(12);
      expect(firstSnapshot.snapshot?.snapshot.fighters).toHaveLength(2);
      await waitForState(
        bob,
        (state) => state.snapshot !== null && state.snapshot.seq >= 1,
        'bob first snapshot',
      );

      await gateway.advanceMatches(1000);
      const [endedA, endedB] = await Promise.all([
        waitForState(
          alice,
          (state) => state.status === 'ended' && state.matchEnd !== null,
          'alice match_end',
        ),
        waitForState(bob, (state) => state.status === 'ended' && state.matchEnd !== null, 'bob match_end'),
      ]);
      const end = endedA.matchEnd;
      if (end === null) throw new Error('missing match_end');
      expect(end).toMatchObject({
        type: 'match_end',
        protocolVersion: 1,
        roomId,
        matchId: match.matchId,
        mode: 'duel',
        rulesetVersion: '1',
        reason: 'completed',
        outcome: 'draw',
        winnerPlayerIds: [],
        score: [0, 0],
        tick: 180,
        rating: { status: 'applied' },
      });
      expect(end.rating.deltas).toHaveLength(2);
      expect(end.rating.deltas?.find((delta) => delta.playerId === guestA.playerId)).toMatchObject({
        ratingBefore: 1000,
        ratingAfter: 1000,
        delta: 0,
      });
      expect(endedB.matchEnd?.matchId).toBe(match.matchId);
      expect(end.finalSnapshot).toMatchObject({ tick: 180, finished: true, score: [0, 0] });
      expect(endedA.snapshot).toMatchObject({ seq: 15, tick: 180 });
      expect(endedA.room).toBeNull();
      expect(endedA.selfSeat).toBe(0);
      expect(JSON.stringify(endedA)).not.toContain(guestA.token);
      expect(await ratings.getMatch(match.matchId)).toMatchObject({
        matchId: match.matchId,
        outcome: 'draw',
        ratingApplied: false,
      });
      expect(endedB.matchEnd?.finalSnapshot).toEqual(end.finalSnapshot);

      expect(alice.sendInput({ move: 0 })).toEqual({
        sent: false,
        reason: 'match_not_active',
      });
      // The authenticated socket remains usable for a new lobby after match_end.
      expect(alice.join(connectOptions)).toEqual({ sent: true });
      const nextRoom = await waitForState(
        alice,
        (state) => state.status === 'lobby' && state.room !== null,
        'alice fresh room after ended',
      );
      expect(nextRoom.matchEnd).toBeNull();
      expect(nextRoom.room?.roomId).not.toBe(roomId);
    } finally {
      for (const client of clients) client.dispose();
      if (gateway !== null) await gateway.close();
      await closeServer(server);
    }
  });
});
