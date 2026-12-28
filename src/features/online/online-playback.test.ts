import { describe, expect, it } from 'vitest';
import type { BattleSystem } from '../battle/battle.system';
import {
  KERNEL_STEP_SECONDS,
  createMatchKernel,
  type KernelSnapshot,
  type SeatInput,
} from '../battle/kernel/match-kernel';
import type { MatchCommand } from '../battle/match/model';
import type { OnlineErrorInfo, OnlineMatchState, SendInputResult } from './online-match-client';
import {
  OnlineMatchPlayback,
  type OnlineMatchEndPayload,
  type OnlineMatchPlaybackClient,
} from './online-playback';
import {
  MATCH_PROTOCOL_VERSION,
  MATCH_RULESET_VERSION,
  type MatchAbortedMessage,
  type MatchEndMessage,
  type MatchStartMessage,
  type SnapshotMessage,
} from './protocol';

const STEP = KERNEL_STEP_SECONDS;
const ROOM = 'room-1';
const MATCH = 'match-1';
const SELF = 'self';
const PEER = 'peer';

const ERROR: OnlineErrorInfo = {
  code: 'socket_closed',
  source: 'transport',
  message: 'WebSocket closed (code 1006)',
  httpStatus: null,
  retryable: true,
  closeCode: 1006,
  closeReason: '',
};

function baseSnapshot(): KernelSnapshot {
  const kernel = createMatchKernel({
    seed: 0x51a7,
    matchId: 1,
    mode: 'duel',
    levelId: 'ridge',
    hero: 0,
    humans: [
      { index: 0, callsign: 'Alpha' },
      { index: 1, callsign: 'Bravo' },
    ],
  });
  kernel.step({});
  return kernel.snapshot();
}

const BASE = baseSnapshot();

function snapshotAt(
  tick: number,
  x0?: number,
  x1?: number,
  extra: Partial<KernelSnapshot> = {},
): KernelSnapshot {
  const fighters = BASE.fighters.map((fighter, index) => {
    if (index === 0 && x0 !== undefined) return { ...fighter, x: x0 };
    if (index === 1 && x1 !== undefined) return { ...fighter, x: x1 };
    return { ...fighter };
  });
  return {
    ...BASE,
    tick,
    elapsedSeconds: tick * STEP,
    time: Math.max(0, 60 - tick * STEP),
    fighters,
    ...extra,
  };
}

function snapshotMessage(
  matchId: string,
  seq: number,
  tick: number,
  snapshot: KernelSnapshot = snapshotAt(tick),
): SnapshotMessage {
  return {
    type: 'snapshot',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: ROOM,
    matchId,
    seq,
    tick,
    serverTimeMs: Math.round((tick * 1000) / 180),
    snapshot,
  };
}

function matchStart(matchId: string = MATCH): MatchStartMessage {
  return {
    type: 'match_start',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: ROOM,
    matchId,
    mode: 'duel',
    rulesetVersion: MATCH_RULESET_VERSION,
    inputClass: 'keyboard_mouse',
    tickRate: 180,
    seats: [
      { playerId: PEER, seat: 0 },
      { playerId: SELF, seat: 1 },
    ],
    participants: [
      { playerId: SELF, ready: true, leader: true },
      { playerId: PEER, ready: true, leader: false },
    ],
  };
}

function matchEndMessage(
  matchId: string,
  finalSnapshot: KernelSnapshot,
  ratingStatus: 'applied' | 'not_applicable' = 'applied',
): MatchEndMessage {
  const base: MatchEndMessage = {
    type: 'match_end',
    protocolVersion: MATCH_PROTOCOL_VERSION,
    roomId: ROOM,
    matchId,
    mode: 'duel',
    rulesetVersion: MATCH_RULESET_VERSION,
    reason: 'completed',
    outcome: 'A',
    winnerPlayerIds: [SELF],
    score: [...finalSnapshot.score],
    tick: finalSnapshot.tick,
    finalSnapshot,
    rating: { status: ratingStatus },
  };
  if (ratingStatus !== 'applied') return base;
  return {
    ...base,
    rating: {
      status: 'applied',
      deltas: [
        {
          playerId: SELF,
          ratingBefore: 1000,
          ratingAfter: 1018,
          delta: 18,
          matchesPlayedBefore: 4,
          matchesPlayedAfter: 5,
          tierId: 'bronze',
          tierName: 'Bronze',
        },
      ],
    },
  };
}

function abortedMessage(): MatchAbortedMessage {
  return { type: 'match_aborted', roomId: ROOM, reason: 'participant_left' };
}

function emptyState(patch: Partial<OnlineMatchState> = {}): OnlineMatchState {
  return {
    status: 'idle',
    welcome: null,
    room: null,
    match: null,
    snapshot: null,
    matchEnd: null,
    matchAborted: null,
    lastError: null,
    selfPlayerId: null,
    selfSeat: null,
    ...patch,
  };
}

function liveState(
  snapshotMessageValue: SnapshotMessage | null,
  matchId: string = MATCH,
  selfSeat: number | null = 1,
): OnlineMatchState {
  return emptyState({
    status: 'in-match',
    match: matchStart(matchId),
    snapshot: snapshotMessageValue,
    selfPlayerId: SELF,
    selfSeat,
  });
}

type SendHandler = (input: SeatInput, call: number) => SendInputResult;

class FakePlaybackClient implements OnlineMatchPlaybackClient {
  private current: OnlineMatchState;
  private readonly listeners = new Set<(state: OnlineMatchState) => void>();
  readonly attempts: SeatInput[] = [];
  readonly accepted: SeatInput[] = [];
  sendCalls = 0;
  unsubscribeCalls = 0;
  handler: SendHandler = () => ({ sent: true, seq: this.accepted.length + 1 });

  constructor(initial: OnlineMatchState = emptyState()) {
    this.current = initial;
  }

  get state(): OnlineMatchState {
    return this.current;
  }

  subscribe(listener: (state: OnlineMatchState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      this.unsubscribeCalls += 1;
    };
  }

  sendInput(input: SeatInput): SendInputResult {
    this.sendCalls += 1;
    this.attempts.push({ ...input });
    const result = this.handler(input, this.sendCalls);
    if (result.sent) this.accepted.push({ ...input });
    return result;
  }

  emit(patch: Partial<OnlineMatchState>): OnlineMatchState {
    this.current = Object.freeze({ ...this.current, ...patch });
    for (const listener of [...this.listeners]) listener(this.current);
    return this.current;
  }

  emitNext(next: OnlineMatchState): void {
    this.current = next;
    for (const listener of [...this.listeners]) listener(this.current);
  }

  listenerCount(): number {
    return this.listeners.size;
  }
}

function acceptedInput(client: FakePlaybackClient, index: number): SeatInput {
  const input = client.accepted[index];
  if (!input) throw new Error(`Missing accepted input ${index}`);
  return input;
}

describe('OnlineMatchPlayback', () => {
  it('exposes a finite standby view, tracks selfSeat, projects snapshots and follows the local fighter', () => {
    const fake = new FakePlaybackClient();
    const playback = new OnlineMatchPlayback(fake);
    expect(playback.finished).toBe(false);
    expect(playback.end).toBeNull();
    expect(playback.localSeat).toBeNull();
    expect(playback.status).toBe('idle');
    expect(playback.snapshot.X + playback.snapshot.Y + playback.snapshot.zoom).toBeGreaterThan(0);
    expect(Number.isFinite(playback.snapshot.X)).toBe(true);
    expect(Number.isFinite(playback.snapshot.Y)).toBe(true);
    expect(playback.snapshot.P.length).toBeGreaterThan(0);
    expect(playback.snapshot.p.max).toBeGreaterThan(0);

    fake.emit({
      status: 'in-match',
      match: matchStart(),
      selfPlayerId: SELF,
      selfSeat: 1,
    });
    expect(playback.status).toBe('live');
    expect(playback.localSeat).toBe(1);

    const first = snapshotAt(10, undefined, 4400);
    const firstMessage = snapshotMessage(MATCH, 1, 10, first);
    fake.emit({ snapshot: firstMessage });
    const initialView = playback.snapshot;
    expect(initialView.p.i).toBe(1);
    expect(initialView.p.x).toBe(first.fighters[1]?.x);
    expect(initialView.t).toBe(first.time);
    expect(initialView.id).toBe(first.matchId);
    expect(initialView).not.toBe(first);
    expect(initialView.P[1]).not.toBe(first.fighters[1]);
    expect([initialView.X, initialView.Y, initialView.zoom].every(Number.isFinite)).toBe(true);
    expect(initialView.zoom).toBeGreaterThan(0);
    expect(initialView.X).toBeGreaterThan(0);
    expect(initialView.p.x).toBeGreaterThanOrEqual(initialView.X);
    expect(initialView.p.x).toBeLessThanOrEqual(initialView.X + 1280 / initialView.zoom);

    const second = snapshotAt(40, undefined, 4000);
    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 40, second) });
    const movedView = playback.snapshot;
    expect(movedView).not.toBe(initialView);
    expect(movedView.p.x).toBe(4000);
    expect(movedView.t).toBe(second.time);
    const beforeX = movedView.X;
    const beforeY = movedView.Y;

    for (let index = 0; index < 90; index += 1) {
      playback.step(STEP, { mx: 800, my: 300, zoom: 2.3 });
      expect([playback.snapshot.X, playback.snapshot.Y, playback.snapshot.zoom].every(Number.isFinite)).toBe(
        true,
      );
    }
    expect(playback.snapshot.X).not.toBe(beforeX);
    expect(playback.snapshot.Y).not.toBe(beforeY);
    expect(playback.snapshot.p.x).toBe(4000);
    expect(playback.snapshot.t).toBe(second.time);
    expect(fake.accepted.length).toBe(90);
    playback.dispose();
  });

  it('does not simulate locally: stepping changes only camera/sends, never time, positions or ammo', () => {
    const snapshot = snapshotAt(20, 170, 4400);
    const fake = new FakePlaybackClient();
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 20, snapshot)));
    const playback = new OnlineMatchPlayback(fake);
    const initial = playback.snapshot;
    const initialTime = initial.t;
    const initialX = initial.P[0]?.x;
    const initialAmmo = [...(initial.P[0]?.ammo ?? [])];
    const initialB = initial.B.length;

    for (let index = 0; index < 60; index += 1) {
      playback.step(STEP, {
        K: { KeyD: true },
        fire: true,
        jump: index === 5,
        mx: 700,
        my: 350,
      });
    }
    expect(playback.snapshot.t).toBe(initialTime);
    expect(playback.snapshot.P[0]?.x).toBe(initialX);
    expect(playback.snapshot.P[0]?.ammo).toEqual(initialAmmo);
    expect(playback.snapshot.B).toHaveLength(initialB);
    expect(playback.finished).toBe(false);
    expect(playback.snapshot.score).toEqual(initial.score);
    expect(fake.accepted.length).toBe(60);
    expect(acceptedInput(fake, 0).move).toBe(1);
    expect(acceptedInput(fake, 0).fire).toBe(true);
    expect(acceptedInput(fake, 0).jump).toBe(false);
    expect(acceptedInput(fake, 5).jump).toBe(true);
    expect(acceptedInput(fake, 6).jump).toBe(false);
    expect(acceptedInput(fake, 0).aimX).toBeTypeOf('number');
    expect(acceptedInput(fake, 0).aimY).toBeTypeOf('number');
    playback.dispose();
  });

  it('preserves jump/swap/order/spawn/deploy edges and held states across throttled sends', () => {
    const snapshot = snapshotAt(5, 170, 4400);
    const fake = new FakePlaybackClient();
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 5, snapshot)));
    let calls = 0;
    fake.handler = () => {
      calls += 1;
      if (calls <= 2) return { sent: false, reason: 'throttled' };
      return { sent: true, seq: calls - 2 };
    };
    const playback = new OnlineMatchPlayback(fake);

    playback.step(STEP, {
      K: { KeyD: true, KeyG: true },
      mx: 800,
      my: 300,
      fire: true,
      jump: true,
      swap: 2,
      order: 1,
      spawnChoice: 1,
    });
    playback.step(STEP, { K: { KeyD: true }, mx: 820, my: 310, fire: true });
    expect(fake.accepted).toHaveLength(0);
    expect(fake.attempts).toHaveLength(2);

    const camera = { X: playback.snapshot.X, Y: playback.snapshot.Y, zoom: playback.snapshot.zoom };
    playback.step(STEP, { K: { KeyD: true }, mx: 840, my: 320, fire: false });
    expect(fake.accepted).toHaveLength(1);
    const frame = acceptedInput(fake, 0);
    expect(frame.move).toBe(1);
    expect(frame.aimX).toBeCloseTo(camera.X + 840 / camera.zoom, 10);
    expect(frame.aimY).toBeCloseTo(camera.Y + 320 / camera.zoom, 10);
    expect(frame.fire).toBe(true);
    expect(frame.deploy).toBe(true);
    expect(frame.jump).toBe(true);
    expect(frame.swap).toBe(2);
    expect(frame.order).toBe(1);
    expect(frame.spawnChoice).toBe(1);
    expect(frame.jet).toBe(false);
    expect(frame.reload).toBe(false);

    playback.step(STEP, { K: { KeyD: false }, fire: false });
    expect(fake.accepted).toHaveLength(2);
    const released = acceptedInput(fake, 1);
    expect(released.move).toBe(0);
    expect(released.fire).toBe(false);
    expect(released.deploy).toBe(false);
    expect(released.jump).toBe(false);
    expect(released.swap).toBe(false);
    expect(released).not.toHaveProperty('order');
    expect(released).not.toHaveProperty('spawnChoice');
    playback.dispose();
  });

  it('queues repeated swaps, deduplicates jump, accumulates orders and keeps latest spawn choice', () => {
    const fake = new FakePlaybackClient();
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 5, snapshotAt(5, 170, 4400))));
    let calls = 0;
    fake.handler = () => {
      calls += 1;
      if (calls <= 2) return { sent: false, reason: 'throttled' };
      return { sent: true, seq: calls - 2 };
    };
    const playback = new OnlineMatchPlayback(fake);
    playback.step(STEP, { jump: true, swap: 2, order: 1, spawnChoice: 1 });
    playback.step(STEP, { jump: true, swap: 3, order: 1, spawnChoice: 2 });
    playback.step(STEP, {});
    playback.step(STEP, {});
    playback.step(STEP, {});

    expect(fake.accepted).toHaveLength(3);
    const first = acceptedInput(fake, 0);
    expect(first.jump).toBe(true);
    expect(first.swap).toBe(2);
    expect(first.order).toBe(2);
    expect(first.spawnChoice).toBe(2);

    const second = acceptedInput(fake, 1);
    expect(second.jump).toBe(false);
    expect(second.swap).toBe(3);
    expect(second).not.toHaveProperty('order');
    expect(second).not.toHaveProperty('spawnChoice');

    const third = acceptedInput(fake, 2);
    expect(third.jump).toBe(false);
    expect(third.swap).toBe(false);
    expect(third).not.toHaveProperty('order');
    expect(third).not.toHaveProperty('spawnChoice');
    playback.dispose();
  });

  it('finishes with the authoritative final snapshot and rating preserved', () => {
    const fake = new FakePlaybackClient();
    const live = snapshotMessage(MATCH, 1, 10, snapshotAt(10, 170, 4400));
    fake.emitNext(liveState(live));
    const playback = new OnlineMatchPlayback(fake);
    expect(playback.finished).toBe(false);

    const finalSnapshot = snapshotAt(90, 1500, 3100, {
      finished: true,
      phase: 3,
      time: 0,
      score: [5, 1],
    });
    const endMessage = matchEndMessage(MATCH, finalSnapshot);
    fake.emit({
      status: 'ended',
      snapshot: live,
      matchEnd: endMessage,
    });
    const payload: OnlineMatchEndPayload | null = playback.end;
    expect(payload).toBe(endMessage);
    expect(playback.finished).toBe(true);
    expect(playback.status).toBe('finished');
    expect(playback.end?.rating.status).toBe('applied');
    expect(playback.end?.rating.deltas?.[0]?.delta).toBe(18);
    expect(playback.end?.rating.deltas?.[0]?.ratingAfter).toBe(1018);
    expect(playback.end?.winnerPlayerIds).toEqual([SELF]);
    expect(playback.snapshot.p.i).toBe(1);
    expect(playback.snapshot.p.x).toBe(finalSnapshot.fighters[1]?.x);
    expect(playback.snapshot.score).toEqual([5, 1]);
    expect(playback.snapshot.mode).toBe(3);
    expect(playback.snapshot.t).toBe(0);

    const calls = fake.sendCalls;
    playback.step(STEP, { jump: true, fire: true, K: { KeyD: true } });
    expect(fake.sendCalls).toBe(calls);
    expect(playback.finished).toBe(true);

    fake.emit({ lastError: ERROR });
    expect(playback.finished).toBe(true);
    expect(playback.end).toBe(endMessage);
    playback.dispose();
    expect(playback.finished).toBe(true);
    expect(playback.end).toBe(endMessage);
  });

  it('never invents a result on failed, disconnected or aborted matches', () => {
    const live = snapshotMessage(MATCH, 1, 12, snapshotAt(12, 170, 4400));

    const failedClient = new FakePlaybackClient();
    failedClient.emitNext(liveState(live));
    const failed = new OnlineMatchPlayback(failedClient);
    failedClient.emit({ status: 'failed', lastError: ERROR, matchEnd: null });
    expect(failed.status).toBe('failed');
    expect(failed.finished).toBe(false);
    expect(failed.end).toBeNull();
    expect(failed.error).toEqual(ERROR);
    const failedCalls = failedClient.sendCalls;
    failed.step(STEP, { jump: true, fire: true });
    expect(failedClient.sendCalls).toBe(failedCalls);
    expect(failed.end).toBeNull();

    const disconnectedClient = new FakePlaybackClient();
    disconnectedClient.emitNext(liveState(live));
    const disconnected = new OnlineMatchPlayback(disconnectedClient);
    disconnectedClient.emit({
      status: 'idle',
      match: null,
      snapshot: null,
      selfSeat: null,
      matchEnd: null,
      matchAborted: null,
    });
    expect(disconnected.status).toBe('disconnected');
    expect(disconnected.finished).toBe(false);
    expect(disconnected.end).toBeNull();
    const disconnectedCalls = disconnectedClient.sendCalls;
    disconnected.step(STEP, { jump: true });
    expect(disconnectedClient.sendCalls).toBe(disconnectedCalls);

    const abortedClient = new FakePlaybackClient();
    abortedClient.emitNext(liveState(live));
    const aborted = new OnlineMatchPlayback(abortedClient);
    abortedClient.emit({
      status: 'ended',
      matchEnd: null,
      matchAborted: abortedMessage(),
    });
    expect(aborted.status).toBe('aborted');
    expect(aborted.finished).toBe(false);
    expect(aborted.end).toBeNull();
    const abortedCalls = abortedClient.sendCalls;
    aborted.step(STEP, { fire: true, jump: true });
    expect(abortedClient.sendCalls).toBe(abortedCalls);
  });

  it('clears pending edges on a new match and snaps to the new local seat', () => {
    const fake = new FakePlaybackClient();
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 10, snapshotAt(10, 170, 4400))));
    let calls = 0;
    fake.handler = () => {
      calls += 1;
      if (calls === 1) return { sent: false, reason: 'throttled' };
      return { sent: true, seq: calls - 1 };
    };
    const playback = new OnlineMatchPlayback(fake);
    playback.step(STEP, { jump: true, swap: 2, order: 1, spawnChoice: 1, K: { KeyG: true }, fire: true });
    expect(fake.accepted).toHaveLength(0);

    const secondMatchStart = matchStart('match-2');
    fake.emit({
      status: 'in-match',
      match: secondMatchStart,
      snapshot: null,
      selfSeat: 0,
      matchEnd: null,
      matchAborted: null,
    });
    expect(playback.finished).toBe(false);
    expect(playback.end).toBeNull();
    expect(playback.status).toBe('live');
    expect(playback.localSeat).toBe(0);
    expect(playback.snapshot.p.i).toBe(0);

    const newSnapshot = snapshotAt(3, 170, 4420);
    fake.emit({ snapshot: snapshotMessage('match-2', 1, 3, newSnapshot) });
    expect(playback.snapshot.p.i).toBe(0);
    expect(playback.snapshot.p.x).toBe(170);
    playback.step(STEP, {});
    expect(fake.accepted).toHaveLength(1);
    const fresh = acceptedInput(fake, 0);
    expect(fresh.jump).toBe(false);
    expect(fresh.deploy).toBe(false);
    expect(fresh.fire).toBe(false);
    expect(fresh.swap).toBe(false);
    expect(fresh).not.toHaveProperty('order');
    expect(fresh).not.toHaveProperty('spawnChoice');
    playback.dispose();
  });

  it('stops sending on match_not_active, clears retries and unblocks only after a new client state', () => {
    const fake = new FakePlaybackClient();
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 5, snapshotAt(5, 170, 4400))));
    fake.handler = () => ({ sent: false, reason: 'match_not_active' });
    const playback = new OnlineMatchPlayback(fake);
    playback.step(STEP, { jump: true, swap: 2, order: 1, K: { KeyD: true, KeyG: true } });
    expect(fake.sendCalls).toBe(1);
    playback.step(STEP, { jump: true, swap: 3, order: 1, K: { KeyD: true, KeyG: true } });
    expect(fake.sendCalls).toBe(1);
    expect(playback.finished).toBe(false);
    expect(playback.end).toBeNull();

    let sentMode = false;
    fake.handler = () => {
      if (!sentMode) {
        sentMode = true;
        return { sent: true, seq: 1 };
      }
      return { sent: true, seq: 2 };
    };
    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 6, snapshotAt(6, 170, 4405)) });
    playback.step(STEP, { K: { KeyD: true } });
    expect(fake.sendCalls).toBe(2);
    const fresh = acceptedInput(fake, 0);
    expect(fresh.move).toBe(1);
    expect(fresh.jump).toBe(false);
    expect(fresh.deploy).toBe(false);
    expect(fresh.swap).toBe(false);
    expect(fresh).not.toHaveProperty('order');

    const idleClient = new FakePlaybackClient();
    const idle = new OnlineMatchPlayback(idleClient);
    idle.step(STEP, { jump: true, fire: true });
    expect(idleClient.sendCalls).toBe(0);
    idle.dispose();
    playback.dispose();
  });

  it('unsubscribes idempotently and stops sending, updates and camera work after dispose', () => {
    const fake = new FakePlaybackClient();
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 5, snapshotAt(5, 170, 4400))));
    const playback = new OnlineMatchPlayback(fake);
    expect(fake.listenerCount()).toBe(1);
    playback.dispose();
    expect(fake.listenerCount()).toBe(0);
    expect(fake.unsubscribeCalls).toBe(1);
    playback.dispose();
    expect(fake.unsubscribeCalls).toBe(1);
    expect(playback.status).toBe('disposed');

    const before = playback.snapshot;
    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 10, snapshotAt(10, 170, 4300)) });
    expect(playback.snapshot).toBe(before);
    const calls = fake.sendCalls;
    playback.step(STEP, { jump: true, K: { KeyD: true } });
    expect(fake.sendCalls).toBe(calls);
    expect(playback.snapshot).toBe(before);
  });

  it('fits the BattleSystem-like snapshot/step/finished surface and honours an explicit localSeat', () => {
    const fake = new FakePlaybackClient();
    const message = snapshotMessage(MATCH, 1, 7, snapshotAt(7, 170, 4400));
    fake.emitNext(liveState(message));
    const playback = new OnlineMatchPlayback(fake);
    const system: Pick<BattleSystem, 'snapshot' | 'step' | 'finished'> = playback;
    expect('summary' in playback).toBe(false);
    const commands: MatchCommand[] = [
      { K: { KeyD: true }, mx: 800, my: 320, fire: true },
      { K: { KeyD: true }, mx: 810, my: 325, fire: true },
      { K: { KeyA: true }, mx: 820, my: 330, jump: true },
      { K: { KeyD: true }, mx: 830, my: 335 },
    ];
    for (const command of commands) system.step(STEP, command);
    expect(system.finished).toBe(false);
    expect(system.snapshot.P).toHaveLength(2);
    expect(system.snapshot.p.i).toBe(1);
    expect(fake.attempts).toHaveLength(commands.length);
    expect(system.snapshot.p.x).toBe(message.snapshot.fighters[1]?.x);

    const explicitZero = new OnlineMatchPlayback(fake, { localSeat: 0 });
    expect(explicitZero.localSeat).toBe(0);
    expect(explicitZero.snapshot.p.i).toBe(0);
    expect(explicitZero.snapshot.p.x).toBe(message.snapshot.fighters[0]?.x);
    explicitZero.dispose();
    playback.dispose();
  });

  it('keeps the last snapshot while reconnecting, resumes on match_resumed data and fails only terminally', () => {
    const fake = new FakePlaybackClient();
    const first = snapshotMessage(MATCH, 3, 24, snapshotAt(24, 170, 4400));
    fake.emitNext(liveState(first));
    const playback = new OnlineMatchPlayback(fake);
    expect(playback.status).toBe('live');
    const beforeReconnect = playback.snapshot;
    const sendsBefore = fake.sendCalls;

    fake.emit({
      reconnecting: true,
      reconnectDeadlineAt: 11_000,
      resumeAttempt: 1,
      status: 'in-match',
      snapshot: first,
    });
    expect(playback.status).toBe('live');
    expect(playback.finished).toBe(false);
    expect(playback.error).toBeNull();
    expect(playback.snapshot).toBe(beforeReconnect);
    expect(playback.snapshot.p.x).toBe(4400);
    playback.step(STEP, { jump: true, K: { KeyD: true } });
    expect(fake.sendCalls).toBe(sendsBefore);

    const resumed = snapshotAt(36, 170, 4300);
    fake.emit({
      status: 'in-match',
      snapshot: snapshotMessage(MATCH, 4, 36, resumed),
      selfSeat: 1,
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
    });
    expect(playback.status).toBe('live');
    expect(playback.finished).toBe(false);
    expect(playback.snapshot.p.i).toBe(1);
    expect(playback.snapshot.p.x).toBe(4300);
    expect(playback.snapshot.t).toBe(resumed.time);
    playback.step(STEP, { K: { KeyD: true } });
    expect(fake.accepted).toHaveLength(1);
    playback.dispose();

    const failedClient = new FakePlaybackClient();
    failedClient.emitNext(liveState(first));
    const failed = new OnlineMatchPlayback(failedClient);
    failedClient.emit({
      reconnecting: true,
      reconnectDeadlineAt: 11_000,
      resumeAttempt: 2,
      lastError: ERROR,
    });
    expect(failed.status).toBe('live');
    failedClient.emit({
      status: 'failed',
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
      lastError: { ...ERROR, code: 'resume_timeout' },
    });
    expect(failed.status).toBe('failed');
    expect(failed.error?.code).toBe('resume_timeout');
    expect(failed.finished).toBe(false);
    expect(failed.end).toBeNull();
    failed.dispose();
  });

  it('interpolates presentation motion between confirmed snapshots while taking HUD fields from the newer edge', () => {
    const fake = new FakePlaybackClient();
    const firstFighters = BASE.fighters.map((fighter, index) =>
      index === 1
        ? {
            ...fighter,
            x: 4400,
            y: 700,
            vx: 100,
            vy: 0,
            angle: 0.2,
            hp: 100,
            shield: 80,
            ammo: fighter.ammo.map(() => 30),
          }
        : { ...fighter },
    );
    const secondFighters = firstFighters.map((fighter, index) =>
      index === 1
        ? {
            ...fighter,
            x: 4300,
            y: 680,
            vx: 300,
            vy: -20,
            angle: 0.4,
            hp: 55,
            shield: 20,
            ammo: fighter.ammo.map(() => 8),
          }
        : fighter,
    );
    const first = snapshotAt(10, undefined, undefined, { score: [0, 0], fighters: firstFighters });
    const second = snapshotAt(16, undefined, undefined, { score: [2, 1], fighters: secondFighters });
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 10, first)));
    const playback = new OnlineMatchPlayback(fake);
    expect(playback.snapshot.p.x).toBe(4400);

    playback.step(0.05, {});
    expect(playback.snapshot.p.x).toBe(4400);
    expect(playback.snapshot.p.hp).toBe(100);

    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 16, second) });
    expect(playback.snapshot.p.x).toBe(4400);
    expect(playback.snapshot.p.hp).toBe(100);

    playback.step(0.075, {});
    const mid = playback.snapshot;
    expect(mid.p.x).toBe(4350);
    expect(mid.p.y).toBe(690);
    expect(mid.p.u).toBeCloseTo(200, 10);
    expect(mid.p.v).toBeCloseTo(-10, 10);
    expect(mid.p.ang).toBeCloseTo(0.3, 10);
    expect(mid.p.hp).toBe(55);
    expect(mid.p.shield).toBe(20);
    expect(mid.p.ammo).toEqual(secondFighters[1]?.ammo);
    expect(mid.score).toEqual([2, 1]);
    expect(mid.t).toBe(second.time);
    expect([mid.X, mid.Y, mid.zoom].every(Number.isFinite)).toBe(true);
    expect(mid.p.x).toBeGreaterThanOrEqual(mid.X);
    expect(mid.p.x).toBeLessThanOrEqual(mid.X + 1280 / mid.zoom);

    playback.step(0.1, {});
    expect(playback.snapshot.p.x).toBe(4300);
    expect(playback.snapshot.p.u).toBe(300);
    expect(playback.snapshot.p.ang).toBeCloseTo(0.4, 10);
    expect(playback.snapshot.p.hp).toBe(55);
    playback.dispose();
  });

  it('keeps the match_end finalSnapshot exact while interpolation is active', () => {
    const fake = new FakePlaybackClient();
    const first = snapshotAt(10, undefined, 4400, { score: [0, 0] });
    const second = snapshotAt(16, undefined, 4300, { score: [1, 0] });
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 10, first)));
    const playback = new OnlineMatchPlayback(fake);
    playback.step(0.05, {});
    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 16, second) });
    playback.step(0.075, {});
    expect(playback.snapshot.p.x).toBe(4350);

    const finalSnapshot = snapshotAt(90, 1500, 3100, {
      finished: true,
      phase: 3,
      time: 0,
      score: [5, 1],
    });
    const endMessage = matchEndMessage(MATCH, finalSnapshot);
    fake.emit({ status: 'ended', snapshot: snapshotMessage(MATCH, 2, 16, second), matchEnd: endMessage });
    expect(playback.finished).toBe(true);
    expect(playback.end).toBe(endMessage);
    expect(playback.snapshot.p.x).toBe(3100);
    expect(playback.snapshot.score).toEqual([5, 1]);
    expect(playback.snapshot.t).toBe(0);
    expect(playback.snapshot.mode).toBe(3);

    playback.step(0.2, { jump: true, fire: true });
    expect(playback.snapshot.p.x).toBe(3100);
    expect(playback.snapshot.score).toEqual([5, 1]);
    playback.dispose();
  });

  it('freezes interpolation while reconnecting and resumes from a fresh confirmed snapshot', () => {
    let nowMs = 0;
    const fake = new FakePlaybackClient();
    const first = snapshotAt(10, undefined, 4400, { score: [0, 0] });
    const second = snapshotAt(16, undefined, 4300, { score: [1, 0] });
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 10, first)));
    const playback = new OnlineMatchPlayback(fake, { interpolation: { nowMs: () => nowMs } });

    nowMs = 60;
    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 16, second) });
    nowMs = 130;
    playback.step(STEP, { mx: 800, my: 300 });
    const frozen = playback.snapshot;
    expect(frozen.p.x).toBe(4350);
    const sendsBeforeReconnect = fake.sendCalls;

    fake.emit({
      reconnecting: true,
      reconnectDeadlineAt: 11_000,
      resumeAttempt: 1,
      status: 'in-match',
      snapshot: snapshotMessage(MATCH, 2, 16, second),
    });
    nowMs = 400;
    playback.step(STEP, { jump: true, K: { KeyD: true } });
    expect(playback.snapshot).toBe(frozen);
    expect(playback.snapshot.p.x).toBe(4350);
    expect(fake.sendCalls).toBe(sendsBeforeReconnect);

    const resumed = snapshotAt(24, 170, 4200, { score: [1, 0] });
    fake.emit({
      status: 'in-match',
      snapshot: snapshotMessage(MATCH, 4, 24, resumed),
      selfSeat: 1,
      reconnecting: false,
      reconnectDeadlineAt: null,
      resumeAttempt: 0,
    });
    expect(playback.status).toBe('live');
    expect(playback.snapshot.p.x).toBe(4200);
    expect(playback.snapshot.t).toBe(resumed.time);
    expect([playback.snapshot.X, playback.snapshot.Y, playback.snapshot.zoom].every(Number.isFinite)).toBe(
      true,
    );

    nowMs = 460;
    playback.step(STEP, { K: { KeyD: true } });
    expect(playback.snapshot.p.x).toBe(4200);
    expect(fake.sendCalls).toBe(sendsBeforeReconnect + 1);
    playback.dispose();
  });

  it('ignores out-of-order or stale-tick snapshot messages', () => {
    const fake = new FakePlaybackClient();
    const current = snapshotAt(20, undefined, 4400);
    fake.emitNext(liveState(snapshotMessage(MATCH, 2, 20, current)));
    const playback = new OnlineMatchPlayback(fake);
    expect(playback.snapshot.p.x).toBe(4400);

    fake.emit({ snapshot: snapshotMessage(MATCH, 1, 10, snapshotAt(10, undefined, 9999)) });
    expect(playback.snapshot.p.x).toBe(4400);
    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 19, snapshotAt(19, undefined, 9998)) });
    expect(playback.snapshot.p.x).toBe(4400);
    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 20, snapshotAt(20, undefined, 9997)) });
    expect(playback.snapshot.p.x).toBe(4400);

    const next = snapshotAt(30, undefined, 4300);
    fake.emit({ snapshot: snapshotMessage(MATCH, 3, 30, next) });
    expect(playback.snapshot.p.x).toBe(4300);
    expect(playback.snapshot.t).toBe(next.time);
    playback.dispose();
  });

  it('clears interpolation state on a new match and honours the disabled option', () => {
    const fake = new FakePlaybackClient();
    const first = snapshotAt(10, undefined, 4400, { score: [0, 0] });
    const second = snapshotAt(16, undefined, 4300, { score: [1, 0] });
    fake.emitNext(liveState(snapshotMessage(MATCH, 1, 10, first)));
    const playback = new OnlineMatchPlayback(fake);
    playback.step(0.05, {});
    fake.emit({ snapshot: snapshotMessage(MATCH, 2, 16, second) });
    playback.step(0.075, {});
    expect(playback.snapshot.p.x).toBe(4350);

    fake.emit({
      status: 'in-match',
      match: matchStart('match-2'),
      snapshot: null,
      selfSeat: 1,
      matchEnd: null,
      matchAborted: null,
    });
    expect(playback.status).toBe('live');
    const freshMatchSnapshot = snapshotAt(3, 170, 4420);
    fake.emit({ snapshot: snapshotMessage('match-2', 1, 3, freshMatchSnapshot) });
    expect(playback.snapshot.p.x).toBe(4420);
    expect(playback.snapshot.t).toBe(freshMatchSnapshot.time);

    fake.emit({ snapshot: snapshotMessage(MATCH, 9, 99, snapshotAt(99, 1400, 9999)) });
    expect(playback.snapshot.p.x).toBe(4420);
    playback.dispose();

    const legacyClient = new FakePlaybackClient();
    const legacyFirst = snapshotAt(10, undefined, 4400);
    legacyClient.emitNext(liveState(snapshotMessage(MATCH, 1, 10, legacyFirst)));
    const legacy = new OnlineMatchPlayback(legacyClient, { interpolation: false });
    legacy.step(STEP, {});
    legacyClient.emit({ snapshot: snapshotMessage(MATCH, 2, 16, snapshotAt(16, undefined, 4300)) });
    expect(legacy.snapshot.p.x).toBe(4300);
    legacy.dispose();
  });
});
