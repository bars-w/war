/**
 * Canonical replay history shared by Playgama host and guests.
 *
 * A chunk confirms a contiguous tick interval `[fromTick, toTick)` and carries
 * only the effective input replacements inside it: each change sets one seat's
 * input at `tick` and that input stays active on every later tick until the
 * next change for the same seat. Empty intervals still advance `tick`, so a
 * silent tick range is confirmed explicitly without serializing full frames.
 *
 * The log keeps only changes (O(accepted inputs)) and the host's last accepted
 * input seq per seat. A full per-tick `MatchReplay` is materialized only when
 * `toReplay()` is called for host migration. Cost is O(tick) at that point,
 * bounded by `PLAYGAMA_MAX_REPLAY_TICKS`.
 */
import {
  KERNEL_RULESET_VERSION,
  KERNEL_STEP_SECONDS,
  type MatchKernelConfig,
  type MatchReplay,
  type SeatInput,
  type SeatInputs,
} from '../battle/kernel/match-kernel';
import {
  PLAYGAMA_MAX_REPLAY_CHANGES_PER_CHUNK,
  PLAYGAMA_MAX_REPLAY_CHUNK_TICKS,
  PLAYGAMA_MAX_REPLAY_TICKS,
  normalizePlaygamaSeatInput,
} from './playgama-room-protocol';
import type {
  PlaygamaReplayChange,
  PlaygamaReplayChunk,
  PlaygamaReplaySeatSeq,
} from './playgama-room-protocol';

function clonePlainData<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry: unknown) => clonePlainData(entry)) as T;
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Readonly<Record<string, unknown>>;
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(source)) {
      if (entry !== undefined) copy[key] = clonePlainData(entry);
    }
    return copy as T;
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSeatIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 3;
}

export class PlaygamaReplayLog {
  private readonly configValue: MatchKernelConfig;
  private readonly changesList: PlaygamaReplayChange[] = [];
  private readonly ackBySeat = new Map<number, number>();
  private tickValue = 0;

  constructor(config: MatchKernelConfig) {
    if (!isRecord(config)) throw new TypeError('PlaygamaReplayLog config must be an object');
    this.configValue = clonePlainData(config);
  }

  /** Number of contiguous ticks `[0, tick)` confirmed by accepted chunks. */
  get tick(): number {
    return this.tickValue;
  }

  get changeCount(): number {
    return this.changesList.length;
  }

  lastSeq(): readonly PlaygamaReplaySeatSeq[] {
    return [...this.ackBySeat.entries()]
      .sort(([left], [right]) => left - right)
      .map(([seat, seq]) => ({ seat, seq }));
  }

  /**
   * Accepts the next contiguous chunk only. A gap, duplicate, malformed
   * change/ack or regressing last-seq acknowledgement is rejected atomically:
   * the log stays exactly as it was before the call.
   */
  applyChunk(chunk: PlaygamaReplayChunk): boolean {
    if (!isRecord(chunk)) return false;
    const fromTick = chunk.fromTick;
    const toTick = chunk.toTick;
    if (typeof fromTick !== 'number' || !Number.isSafeInteger(fromTick) || fromTick < 0) return false;
    if (typeof toTick !== 'number' || !Number.isSafeInteger(toTick)) return false;
    if (fromTick !== this.tickValue) return false;
    if (toTick <= fromTick || toTick > PLAYGAMA_MAX_REPLAY_TICKS) return false;
    if (toTick - fromTick > PLAYGAMA_MAX_REPLAY_CHUNK_TICKS) return false;
    const rawChanges: unknown = chunk.changes;
    const rawLastSeq: unknown = chunk.lastSeq;
    if (!Array.isArray(rawChanges) || !Array.isArray(rawLastSeq)) return false;
    const changes = rawChanges as readonly unknown[];
    const lastSeqEntries = rawLastSeq as readonly unknown[];
    if (changes.length > PLAYGAMA_MAX_REPLAY_CHANGES_PER_CHUNK) return false;
    if (changes.length > (toTick - fromTick) * 4) return false;
    if (lastSeqEntries.length > 4 || lastSeqEntries.length < this.ackBySeat.size) return false;

    const normalizedChanges: PlaygamaReplayChange[] = [];
    let previousTick = -1;
    let previousChangeSeat = -1;
    for (const raw of changes) {
      if (!isRecord(raw)) return false;
      const tick = raw.tick;
      const seat = raw.seat;
      if (typeof tick !== 'number' || !Number.isSafeInteger(tick) || tick < fromTick || tick >= toTick)
        return false;
      if (!isSeatIndex(seat)) return false;
      if (tick < previousTick || (tick === previousTick && seat <= previousChangeSeat)) return false;
      const normalized = normalizePlaygamaSeatInput(raw.input);
      if (!normalized.ok) return false;
      previousTick = tick;
      previousChangeSeat = seat;
      normalizedChanges.push({ tick, seat, input: normalized.input });
    }

    const nextAck = new Map(this.ackBySeat);
    const ackedSeats = new Set<number>();
    let previousAckSeat = -1;
    for (const raw of lastSeqEntries) {
      if (!isRecord(raw)) return false;
      const seat = raw.seat;
      const seq = raw.seq;
      if (!isSeatIndex(seat) || seat <= previousAckSeat) return false;
      if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return false;
      const previous = nextAck.get(seat);
      if (previous !== undefined && seq < previous) return false;
      nextAck.set(seat, seq);
      ackedSeats.add(seat);
      previousAckSeat = seat;
    }
    for (const seat of this.ackBySeat.keys()) {
      if (!ackedSeats.has(seat)) return false;
    }

    for (const change of normalizedChanges) {
      this.changesList.push(change);
    }
    this.ackBySeat.clear();
    for (const [seat, seq] of nextAck) this.ackBySeat.set(seat, seq);
    this.tickValue = toTick;
    return true;
  }

  /** Materializes the full deterministic replay checkpoint up to the confirmed tick. */
  toReplay(): MatchReplay {
    const inputs: SeatInputs[] = [];
    const active = new Map<number, SeatInput>();
    let changeIndex = 0;
    for (let tick = 0; tick < this.tickValue; tick += 1) {
      while (changeIndex < this.changesList.length) {
        const change = this.changesList[changeIndex];
        if (change === undefined || change.tick !== tick) break;
        active.set(change.seat, clonePlainData(change.input));
        changeIndex += 1;
      }
      const frame: { [seat: number]: SeatInput } = {};
      for (const seat of [...active.keys()].sort((left, right) => left - right)) {
        const input = active.get(seat);
        if (input !== undefined) frame[seat] = clonePlainData(input);
      }
      inputs.push(frame);
    }
    return {
      rulesetVersion: KERNEL_RULESET_VERSION,
      stepSeconds: KERNEL_STEP_SECONDS,
      config: clonePlainData(this.configValue),
      tick: this.tickValue,
      inputs,
    };
  }
}
