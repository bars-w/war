import { describe, expect, it } from 'vitest';
import {
  ELO_DIVISOR,
  K_ESTABLISHED,
  K_NEW,
  K_NEW_MATCHES,
  RATING_FLOOR,
  RATING_START,
  RATING_TIERS,
  RATING_TIER_THRESHOLDS,
  RatingValidationError,
  calculateRatedMatch,
  expectedScore,
  kFactorForMatches,
  publicRatingFromDeltas,
  publicRatingFromScore,
  tierForRating,
  verifyRatedMatchProposal,
} from './rating';
import type { MatchOutcome, RatingMatchInput, RatingPlayer, RatingProposal, RatingTierId } from './rating';

const player = (rating: number, matchesPlayed: number): RatingPlayer => ({ rating, matchesPlayed });

const match = (a: RatingPlayer, b: RatingPlayer, outcome: MatchOutcome): RatingMatchInput => ({
  a,
  b,
  outcome,
});

const rawPlayer = (rating: unknown, matchesPlayed: unknown): unknown => ({ rating, matchesPlayed });

const rawMatch = (a: unknown, b: unknown, outcome: unknown): unknown => ({ a, b, outcome });

const asInput = (value: unknown): RatingMatchInput => value as RatingMatchInput;

const errorFrom = (run: () => unknown): RatingValidationError => {
  try {
    run();
  } catch (error) {
    if (error instanceof RatingValidationError) return error;
    throw error;
  }
  throw new Error('Expected RatingValidationError');
};

function rejectedErrors(input: unknown, proposal: unknown): readonly string[] {
  const verdict = verifyRatedMatchProposal(asInput(input), proposal as RatingProposal);
  expect(verdict.ok).toBe(false);
  if (verdict.ok) throw new Error('Expected proposal to be rejected');
  expect(verdict.errors.length).toBeGreaterThan(0);
  return verdict.errors;
}

describe('rating constants and Elo calculation', () => {
  it('exports the plan constants', () => {
    expect(RATING_START).toBe(1000);
    expect(RATING_FLOOR).toBe(100);
    expect(K_NEW).toBe(32);
    expect(K_ESTABLISHED).toBe(20);
    expect(K_NEW_MATCHES).toBe(10);
    expect(ELO_DIVISOR).toBe(400);
  });

  it('starts both players at 1000 and gives the A winner +16/-16 with K=32', () => {
    const result = calculateRatedMatch(match(player(1000, 0), player(1000, 0), 'A'));
    expect(result.outcome).toBe('A');
    expect(result.rated).toBe(true);
    expect(result.a.rating).toBe(1016);
    expect(result.a.delta).toBe(16);
    expect(result.a.matchesPlayed).toBe(1);
    expect(result.a.tier.id).toBe('operator');
    expect(result.a.tier.name).toBe('Оператор');
    expect(result.b.rating).toBe(984);
    expect(result.b.delta).toBe(-16);
    expect(result.b.matchesPlayed).toBe(1);
    expect(result.b.tier.id).toBe('operator');
    expect(result.b.tier.name).toBe('Оператор');
    expect(result.a.delta + result.b.delta).toBe(0);
  });

  it('mirrors the result when B wins at equal ratings', () => {
    const result = calculateRatedMatch(match(player(1000, 0), player(1000, 0), 'B'));
    expect(result.outcome).toBe('B');
    expect(result.rated).toBe(true);
    expect(result.a.rating).toBe(984);
    expect(result.a.delta).toBe(-16);
    expect(result.a.matchesPlayed).toBe(1);
    expect(result.b.rating).toBe(1016);
    expect(result.b.delta).toBe(16);
    expect(result.b.matchesPlayed).toBe(1);
    expect(result.a.delta + result.b.delta).toBe(0);
  });

  it('computes expected scores with the 400-point logistic scale', () => {
    expect(expectedScore(1000, 1000)).toBe(0.5);
    expect(expectedScore(1000, 1200)).toBeCloseTo(0.2402530733520421, 12);
    expect(expectedScore(1200, 1000)).toBeCloseTo(0.7597469266479578, 12);
    expect(expectedScore(1200, 1000) + expectedScore(1000, 1200)).toBeCloseTo(1, 12);
  });

  it('gives a favourite a small gain and an underdog a large gain with established K', () => {
    const favouriteWins = calculateRatedMatch(match(player(1200, 10), player(1000, 10), 'A'));
    expect(favouriteWins.a.rating).toBe(1205);
    expect(favouriteWins.a.delta).toBe(5);
    expect(favouriteWins.b.rating).toBe(995);
    expect(favouriteWins.b.delta).toBe(-5);
    expect(favouriteWins.a.matchesPlayed).toBe(11);
    expect(favouriteWins.b.matchesPlayed).toBe(11);
    expect(favouriteWins.a.delta + favouriteWins.b.delta).toBe(0);

    const underdogWins = calculateRatedMatch(match(player(1200, 10), player(1000, 10), 'B'));
    expect(underdogWins.a.rating).toBe(1185);
    expect(underdogWins.a.delta).toBe(-15);
    expect(underdogWins.b.rating).toBe(1015);
    expect(underdogWins.b.delta).toBe(15);
    expect(underdogWins.a.delta + underdogWins.b.delta).toBe(0);
  });

  it('rounds fractional deltas symmetrically and keeps new ratings consistent', () => {
    const result = calculateRatedMatch(match(player(1000, 10), player(1200, 10), 'B'));
    expect(result.a.rating).toBe(995);
    expect(result.a.delta).toBe(-5);
    expect(result.b.rating).toBe(1205);
    expect(result.b.delta).toBe(5);
    expect(result.a.rating).toBe(1000 + result.a.delta);
    expect(result.b.rating).toBe(1200 + result.b.delta);
  });
});

describe('K factor by each player’s own rated match count', () => {
  it('uses K=32 for counts 0..9 and K=20 from the tenth match onward', () => {
    for (let played = 0; played < K_NEW_MATCHES; played += 1) {
      expect(kFactorForMatches(played)).toBe(K_NEW);
      const result = calculateRatedMatch(match(player(1000, played), player(1000, played), 'A'));
      expect(result.a.delta).toBe(16);
      expect(result.b.delta).toBe(-16);
      expect(result.a.matchesPlayed).toBe(played + 1);
      expect(result.b.matchesPlayed).toBe(played + 1);
    }
    for (const played of [10, 11, 25, 1000]) {
      expect(kFactorForMatches(played)).toBe(K_ESTABLISHED);
      const result = calculateRatedMatch(match(player(1000, played), player(1000, played), 'A'));
      expect(result.a.delta).toBe(10);
      expect(result.b.delta).toBe(-10);
      expect(result.a.matchesPlayed).toBe(played + 1);
      expect(result.b.matchesPlayed).toBe(played + 1);
    }
  });

  it('counts the match at index 9 with K=32 and the match at index 10 with K=20', () => {
    const ninth = calculateRatedMatch(match(player(1000, 9), player(1000, 0), 'A'));
    expect(ninth.a.delta).toBe(16);
    expect(ninth.a.matchesPlayed).toBe(10);
    const tenth = calculateRatedMatch(match(player(1000, 10), player(1000, 10), 'A'));
    expect(tenth.a.delta).toBe(10);
    expect(tenth.a.matchesPlayed).toBe(11);
    expect(tenth.b.delta).toBe(-10);
    expect(tenth.b.matchesPlayed).toBe(11);
  });

  it('uses each player’s own K and projects the pair onto a zero-sum transfer', () => {
    // Raw formulas at equal ratings: A (K=32) +16, B (K=20) -10.
    // Their raw sum is not zero, so the pair uses the mean K=(32+20)/2=26: ±13.
    const result = calculateRatedMatch(match(player(1000, 9), player(1000, 10), 'A'));
    expect(result.a.delta).toBe(13);
    expect(result.b.delta).toBe(-13);
    expect(result.a.rating).toBe(1013);
    expect(result.b.rating).toBe(987);
    expect(result.a.matchesPlayed).toBe(10);
    expect(result.b.matchesPlayed).toBe(11);
    expect(result.a.delta + result.b.delta).toBe(0);

    // A=1300 (K=32) beats B=900 (K=20): E_A=10/11, raw A=+2.909..., raw B=-1.818...
    // Mean-K projected transfer is 2.363... and rounds to 2 for both sides.
    const unequal = calculateRatedMatch(match(player(1300, 4), player(900, 25), 'A'));
    expect(unequal.a.delta).toBe(2);
    expect(unequal.b.delta).toBe(-2);
    expect(unequal.a.rating).toBe(1302);
    expect(unequal.b.rating).toBe(898);
    expect(unequal.a.tier.id).toBe('master');
    expect(unequal.b.tier.id).toBe('trainee');
    expect(unequal.a.matchesPlayed).toBe(5);
    expect(unequal.b.matchesPlayed).toBe(26);
  });
});

describe('draws, annulments and the rating floor', () => {
  it.each(['draw', 'annulled'] as const)(
    '%s leaves ratings, counters and tiers untouched with zero deltas',
    (outcome) => {
      const result = calculateRatedMatch(match(player(1200, 10), player(850, 9), outcome));
      expect(result.outcome).toBe(outcome);
      expect(result.rated).toBe(false);
      expect(result.a.rating).toBe(1200);
      expect(result.a.delta).toBe(0);
      expect(Object.is(result.a.delta, 0)).toBe(true);
      expect(result.a.matchesPlayed).toBe(10);
      expect(result.a.tier.id).toBe('veteran');
      expect(result.a.tier.name).toBe('Ветеран');
      expect(result.b.rating).toBe(850);
      expect(result.b.delta).toBe(0);
      expect(Object.is(result.b.delta, 0)).toBe(true);
      expect(result.b.matchesPlayed).toBe(9);
      expect(result.b.tier.id).toBe('trainee');
      expect(result.b.tier.name).toBe('Стажёр');
      expect(result.a.delta + result.b.delta).toBe(0);
    },
  );

  it('caps the transfer at the loser’s room above the floor and preserves zero sum', () => {
    const result = calculateRatedMatch(match(player(100, 10), player(108, 10), 'A'));
    expect(result.a.delta).toBe(8);
    expect(result.b.delta).toBe(-8);
    expect(result.a.rating).toBe(108);
    expect(result.b.rating).toBe(100);
    expect(result.a.matchesPlayed).toBe(11);
    expect(result.b.matchesPlayed).toBe(11);
    expect(result.rated).toBe(true);
    expect(result.a.delta + result.b.delta).toBe(0);
  });

  it('does not transfer rating when the loser is already at the floor, but still counts the match', () => {
    const result = calculateRatedMatch(match(player(100, 10), player(108, 10), 'B'));
    expect(result.a.rating).toBe(100);
    expect(result.a.delta).toBe(0);
    expect(result.b.rating).toBe(108);
    expect(result.b.delta).toBe(0);
    expect(result.a.matchesPlayed).toBe(11);
    expect(result.b.matchesPlayed).toBe(11);
    expect(result.rated).toBe(true);
    expect(result.a.delta + result.b.delta).toBe(0);
  });

  it('never lets a repeatedly losing player fall below the floor', () => {
    let a = player(RATING_START, 0);
    let b = player(RATING_START, 0);
    for (let index = 0; index < 200; index += 1) {
      const result = calculateRatedMatch(match(a, b, 'B'));
      expect(result.a.rating).toBeGreaterThanOrEqual(RATING_FLOOR);
      expect(result.a.delta + result.b.delta).toBe(0);
      expect(result.a.matchesPlayed).toBe(index + 1);
      expect(result.b.matchesPlayed).toBe(index + 1);
      expect(result.a.rating + result.b.rating).toBe(RATING_START * 2);
      a = player(result.a.rating, result.a.matchesPlayed);
      b = player(result.b.rating, result.b.matchesPlayed);
    }
    expect(a.rating).toBeLessThan(RATING_START);
    expect(b.rating).toBeGreaterThan(RATING_START);
  });

  it('keeps integer zero-sum deltas consistent across ratings, counts and outcomes', () => {
    const ratings = [100, 100.5, 899.99, 1000, 1234.5, 2450] as const;
    const counts = [0, 9, 10, 41] as const;
    for (const aRating of ratings) {
      for (const bRating of ratings) {
        for (const aMatches of counts) {
          for (const bMatches of counts) {
            for (const outcome of ['A', 'B'] as const) {
              const result = calculateRatedMatch(
                match(player(aRating, aMatches), player(bRating, bMatches), outcome),
              );
              expect(Number.isSafeInteger(result.a.delta)).toBe(true);
              expect(Number.isSafeInteger(result.b.delta)).toBe(true);
              expect(result.a.delta + result.b.delta).toBe(0);
              expect(result.a.rating).toBe(aRating + result.a.delta);
              expect(result.b.rating).toBe(bRating + result.b.delta);
              expect(result.a.rating).toBeGreaterThanOrEqual(RATING_FLOOR);
              expect(result.b.rating).toBeGreaterThanOrEqual(RATING_FLOOR);
              expect(result.a.matchesPlayed).toBe(aMatches + 1);
              expect(result.b.matchesPlayed).toBe(bMatches + 1);
              expect(result.rated).toBe(true);
              expect(result.a.tier.id).toBe(tierForRating(result.a.rating).id);
              expect(result.b.tier.id).toBe(tierForRating(result.b.rating).id);
            }
          }
        }
      }
    }
  });
});

describe('input validation', () => {
  it('rejects NaN, infinities, non-numbers and ratings below the supported floor', () => {
    const badRatings: readonly unknown[] = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      -1,
      RATING_FLOOR - 0.01,
      '1000',
      null,
      undefined,
    ];
    for (const side of ['a', 'b'] as const) {
      for (const bad of badRatings) {
        const input =
          side === 'a'
            ? rawMatch(rawPlayer(bad, 0), rawPlayer(1000, 0), 'A')
            : rawMatch(rawPlayer(1000, 0), rawPlayer(bad, 0), 'A');
        const error = errorFrom(() => calculateRatedMatch(asInput(input)));
        expect(error).toBeInstanceOf(RatingValidationError);
        expect(error.code).toBe('invalid-rating');
        expect(error.message).toContain(`${side}.rating`);
      }
    }
  });

  it('rejects negative, fractional, non-finite, unsafe and non-numeric match counters', () => {
    const badCounts: readonly unknown[] = [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '3',
      null,
      undefined,
      Number.MAX_SAFE_INTEGER + 1,
    ];
    for (const side of ['a', 'b'] as const) {
      for (const bad of badCounts) {
        const input =
          side === 'a'
            ? rawMatch(rawPlayer(1000, bad), rawPlayer(1000, 0), 'A')
            : rawMatch(rawPlayer(1000, 0), rawPlayer(1000, bad), 'A');
        const error = errorFrom(() => calculateRatedMatch(asInput(input)));
        expect(error).toBeInstanceOf(RatingValidationError);
        expect(error.code).toBe('invalid-matches');
        expect(error.message).toContain(`${side}.matchesPlayed`);
      }
    }
  });

  it('rejects unknown outcomes and malformed match records', () => {
    const badOutcomes: readonly unknown[] = ['C', 'a', 'drawish', '', null, undefined, 1, {}];
    for (const bad of badOutcomes) {
      const error = errorFrom(() =>
        calculateRatedMatch(asInput(rawMatch(rawPlayer(1000, 0), rawPlayer(1000, 0), bad))),
      );
      expect(error.code).toBe('invalid-outcome');
      expect(error.message).toContain('outcome');
    }
    const malformed: readonly unknown[] = [
      null,
      undefined,
      'match',
      [],
      42,
      {},
      { a: player(1000, 0), b: player(1000, 0) },
      { a: null, b: player(1000, 0), outcome: 'A' },
      { a: player(1000, 0), b: [], outcome: 'A' },
    ];
    for (const bad of malformed) {
      expect(() => calculateRatedMatch(asInput(bad))).toThrow(RatingValidationError);
    }
  });

  it('validates inputs of the public Elo helpers as well', () => {
    expect(errorFrom(() => kFactorForMatches(-1)).code).toBe('invalid-matches');
    expect(errorFrom(() => kFactorForMatches(1.5)).code).toBe('invalid-matches');
    expect(errorFrom(() => kFactorForMatches(Number.NaN)).code).toBe('invalid-matches');
    expect(errorFrom(() => expectedScore(Number.NaN, 1000)).code).toBe('invalid-rating');
    expect(errorFrom(() => expectedScore(1000, Number.POSITIVE_INFINITY)).code).toBe('invalid-rating');
    expect(errorFrom(() => expectedScore(RATING_FLOOR - 1, 1000)).code).toBe('invalid-rating');
  });
});

describe('rating tiers', () => {
  it('maps every boundary to a stable id and Russian name', () => {
    const cases: readonly (readonly [number, RatingTierId, string])[] = [
      [RATING_FLOOR, 'trainee', 'Стажёр'],
      [899.99, 'trainee', 'Стажёр'],
      [900, 'operator', 'Оператор'],
      [1099.99, 'operator', 'Оператор'],
      [1100, 'veteran', 'Ветеран'],
      [1299.99, 'veteran', 'Ветеран'],
      [1300, 'master', 'Мастер'],
      [1499.99, 'master', 'Мастер'],
      [1500, 'keeper', 'Хранитель'],
      [2500, 'keeper', 'Хранитель'],
    ];
    for (const [rating, id, name] of cases) {
      const tier = tierForRating(rating);
      expect(tier.id).toBe(id);
      expect(tier.name).toBe(name);
    }
  });

  it('exports the tier thresholds and ordered tier table', () => {
    expect(RATING_TIER_THRESHOLDS).toEqual({ operator: 900, veteran: 1100, master: 1300, keeper: 1500 });
    expect(RATING_TIERS.map((tier) => [tier.id, tier.name])).toEqual([
      ['trainee', 'Стажёр'],
      ['operator', 'Оператор'],
      ['veteran', 'Ветеран'],
      ['master', 'Мастер'],
      ['keeper', 'Хранитель'],
    ]);
    expect(RATING_TIERS.map((tier) => tier.minRating)).toEqual([null, 900, 1100, 1300, 1500]);
    expect(RATING_TIERS.map((tier) => tier.maxRating)).toEqual([900, 1100, 1300, 1500, null]);
    for (const tier of RATING_TIERS) expect(Object.isFrozen(tier)).toBe(true);
  });

  it('rejects non-finite and non-numeric ratings when resolving a tier', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '900', null]) {
      expect(() => tierForRating(bad as number)).toThrow(RatingValidationError);
    }
  });
});

describe('Playgama proposal verification', () => {
  const fairInput = match(player(1000, 0), player(1000, 0), 'A');
  const fairProposal: RatingProposal = {
    a: { delta: 16, newRating: 1016 },
    b: { delta: -16, newRating: 984 },
  };

  it('accepts an exact proposal, returns the computed result and does not mutate frozen input', () => {
    const frozenInput: RatingMatchInput = Object.freeze({
      a: Object.freeze(player(1000, 0)),
      b: Object.freeze(player(1000, 0)),
      outcome: 'A' as const,
    });
    const frozenProposal: RatingProposal = Object.freeze({
      a: Object.freeze({ delta: 16, newRating: 1016 }),
      b: Object.freeze({ delta: -16, newRating: 984 }),
    });
    const verdict = verifyRatedMatchProposal(frozenInput, frozenProposal);
    expect(verdict).toEqual({ ok: true, result: calculateRatedMatch(fairInput) });
    if (!verdict.ok) throw new Error('Expected proposal to be accepted');
    expect(verdict.result.a.rating).toBe(1016);
    expect(verdict.result.b.rating).toBe(984);

    const mixedInput = match(player(1000, 9), player(1000, 10), 'A');
    const mixedExpected = calculateRatedMatch(mixedInput);
    expect(
      verifyRatedMatchProposal(mixedInput, {
        a: { delta: 13, newRating: 1013 },
        b: { delta: -13, newRating: 987 },
      }),
    ).toEqual({ ok: true, result: mixedExpected });
  });

  it('accepts exact zero proposals for draws and annulments', () => {
    for (const outcome of ['draw', 'annulled'] as const) {
      const input = match(player(1200, 10), player(850, 3), outcome);
      const verdict = verifyRatedMatchProposal(input, {
        a: { delta: 0, newRating: 1200 },
        b: { delta: 0, newRating: 850 },
      });
      expect(verdict).toEqual({ ok: true, result: calculateRatedMatch(input) });
    }
  });

  it('rejects tampered deltas and proposed new ratings', () => {
    const tamperedDelta = rejectedErrors(fairInput, {
      ...fairProposal,
      a: { delta: 17, newRating: 1016 },
    });
    expect(tamperedDelta.some((message) => message.includes('a.delta'))).toBe(true);

    const wrongSign = rejectedErrors(fairInput, {
      ...fairProposal,
      b: { delta: 16, newRating: 984 },
    });
    expect(wrongSign.some((message) => message.includes('b.delta'))).toBe(true);

    const tamperedNewRating = rejectedErrors(fairInput, {
      ...fairProposal,
      a: { delta: 16, newRating: 1017 },
    });
    expect(tamperedNewRating.some((message) => message.includes('a.newRating'))).toBe(true);

    const tamperedBothForOpponent = rejectedErrors(fairInput, {
      ...fairProposal,
      b: { delta: -15, newRating: 985 },
    });
    expect(tamperedBothForOpponent.some((message) => message.includes('b.delta'))).toBe(true);
    expect(tamperedBothForOpponent.some((message) => message.includes('b.newRating'))).toBe(true);

    const nonzeroDraw = rejectedErrors(match(player(1200, 10), player(850, 3), 'draw'), {
      a: { delta: 1, newRating: 1201 },
      b: { delta: -1, newRating: 849 },
    });
    expect(nonzeroDraw.some((message) => message.includes('a.delta'))).toBe(true);
    expect(nonzeroDraw.some((message) => message.includes('b.newRating'))).toBe(true);
  });

  it('rejects proposals built from tampered starting ratings, counters or outcome', () => {
    const changedRating = rejectedErrors(match(player(1010, 0), player(1000, 0), 'A'), fairProposal);
    expect(changedRating.some((message) => message.includes('a.newRating'))).toBe(true);

    const changedCount = rejectedErrors(match(player(1000, 10), player(1000, 0), 'A'), fairProposal);
    expect(changedCount.some((message) => message.includes('a.delta'))).toBe(true);

    const changedOpponentCount = rejectedErrors(match(player(1000, 0), player(1000, 10), 'A'), fairProposal);
    expect(changedOpponentCount.some((message) => message.includes('b.delta'))).toBe(true);

    const swappedWinner = rejectedErrors(match(player(1000, 0), player(1000, 0), 'B'), fairProposal);
    expect(swappedWinner.some((message) => message.includes('a.delta'))).toBe(true);
    expect(swappedWinner.some((message) => message.includes('a.newRating'))).toBe(true);

    const drawWithDecisiveProposal = rejectedErrors(
      match(player(1000, 0), player(1000, 0), 'draw'),
      fairProposal,
    );
    expect(drawWithDecisiveProposal.length).toBeGreaterThan(0);
  });

  it('rejects malformed or non-finite proposals without throwing', () => {
    const malformed: readonly unknown[] = [
      null,
      undefined,
      'proposal',
      [],
      {},
      { a: null, b: fairProposal.b },
      { a: { delta: '16', newRating: 1016 }, b: fairProposal.b },
      { a: { delta: Number.NaN, newRating: 1016 }, b: fairProposal.b },
      { a: { delta: 16, newRating: Number.POSITIVE_INFINITY }, b: fairProposal.b },
      { a: { delta: 16, newRating: 1016 }, b: { delta: -16 } },
      { a: { delta: 16, newRating: 1016 } },
    ];
    for (const proposal of malformed) {
      const errors = rejectedErrors(fairInput, proposal);
      expect(errors.every((message) => typeof message === 'string' && message.length > 0)).toBe(true);
    }
  });

  it('rejects invalid starting inputs with a typed negative verdict', () => {
    const invalidInputs: readonly unknown[] = [
      rawMatch(rawPlayer(Number.NaN, 0), rawPlayer(1000, 0), 'A'),
      rawMatch(rawPlayer(1000, -1), rawPlayer(1000, 0), 'A'),
      rawMatch(rawPlayer(1000, 0), rawPlayer(1000, 1.5), 'A'),
      rawMatch(rawPlayer(1000, 0), rawPlayer(1000, 0), 'C'),
      null,
    ];
    for (const input of invalidInputs) {
      const errors = rejectedErrors(input, fairProposal);
      expect(errors.length).toBeGreaterThan(0);
    }
  });
});

describe('determinism, purity and leaderboard helpers', () => {
  it('is deterministic, makes fresh results and never mutates its input', () => {
    const input: RatingMatchInput = Object.freeze({
      a: Object.freeze(player(1234, 10)),
      b: Object.freeze(player(987, 3)),
      outcome: 'B' as const,
    });
    const snapshot = JSON.stringify(input);
    const first = calculateRatedMatch(input);
    const second = calculateRatedMatch(input);
    calculateRatedMatch(match(player(500, 0), player(1700, 30), 'A'));
    const third = calculateRatedMatch(input);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(second).not.toBe(first);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(first.a.delta + first.b.delta).toBe(0);
  });

  it('reconstructs Playgama Sum leaderboard ratings and validates scores', () => {
    expect(publicRatingFromScore(0)).toBe(1000);
    expect(publicRatingFromScore(25)).toBe(1025);
    expect(publicRatingFromScore(-84)).toBe(916);
    expect(publicRatingFromDeltas([])).toBe(1000);
    expect(publicRatingFromDeltas([16, -16, 5, -15, 13])).toBe(1003);

    let a = player(RATING_START, 0);
    let b = player(RATING_START, 0);
    const deltas: number[] = [];
    for (const outcome of ['A', 'B', 'A'] as const) {
      const result = calculateRatedMatch(match(a, b, outcome));
      deltas.push(result.a.delta);
      a = player(result.a.rating, result.a.matchesPlayed);
      b = player(result.b.rating, result.b.matchesPlayed);
    }
    expect(publicRatingFromDeltas(deltas)).toBe(a.rating);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => publicRatingFromScore(bad)).toThrow(RatingValidationError);
      expect(() => publicRatingFromDeltas([1, bad])).toThrow(RatingValidationError);
    }
    expect(() => publicRatingFromDeltas('not-an-array' as unknown as readonly number[])).toThrow(
      RatingValidationError,
    );
    expect(() => publicRatingFromDeltas([1, '2' as unknown as number])).toThrow(RatingValidationError);
    expect(() => publicRatingFromDeltas([Number.MAX_VALUE, Number.MAX_VALUE])).toThrow(RatingValidationError);
  });
});
