import { describe, it, expect } from 'vitest';
import {
  DeliveryDomainError,
  prepareAndValidateDelivery,
  toDbDismissalType,
  type RecordDeliveryInput,
} from './delivery-service';
import { T20_FORMAT } from '../../cricket/domain/FormatConfig';

const BASE_INPUT: RecordDeliveryInput = {
  matchId: '11111111-1111-4111-8111-111111111111',
  cycleId: '22222222-2222-4222-8222-222222222222',
  inningsId: '33333333-3333-4333-8333-333333333333',
  deliveryOrder: 1,
  overNumber: 1,
  deliveryNumber: 1,
  legalBallInOver: 1,
  batterId: '44444444-4444-4444-8444-444444444444',
  nonStrikerId: '55555555-5555-4555-8555-555555555555',
  bowlerId: '66666666-6666-4666-8666-666666666666',
  runsBatter: 0,
  extras: {},
  isLegal: true,
  isFreeHit: false,
  idempotencyKey: 'sim:c1:1',
};

describe('delivery-service pure validation & arithmetic', () => {
  it('calculates canonical totals for dot, boundary, wide, no-ball+4, bye, leg-bye, penalty', () => {
    expect(prepareAndValidateDelivery({ ...BASE_INPUT, runsBatter: 0 }, T20_FORMAT)).toMatchObject({
      totalRuns: 0, bowlerConcededRuns: 0, extrasTotal: 0, overCompleted: false,
    });

    expect(prepareAndValidateDelivery({ ...BASE_INPUT, runsBatter: 4 }, T20_FORMAT)).toMatchObject({
      totalRuns: 4, bowlerConcededRuns: 4, extrasTotal: 0,
    });

    expect(
      prepareAndValidateDelivery(
        { ...BASE_INPUT, isLegal: false, legalBallInOver: 0, extras: { wides: 1 } },
        T20_FORMAT
      )
    ).toMatchObject({ totalRuns: 1, bowlerConcededRuns: 1, extrasTotal: 1, overCompleted: false });

    expect(
      prepareAndValidateDelivery(
        { ...BASE_INPUT, isLegal: false, legalBallInOver: 0, runsBatter: 4, extras: { no_balls: 1 } },
        T20_FORMAT
      )
    ).toMatchObject({ totalRuns: 5, bowlerConcededRuns: 5, extrasTotal: 1 });

    expect(
      prepareAndValidateDelivery(
        { ...BASE_INPUT, isLegal: true, legalBallInOver: 6, extras: { leg_byes: 2 } },
        T20_FORMAT
      )
    ).toMatchObject({ totalRuns: 2, bowlerConcededRuns: 0, extrasTotal: 2, overCompleted: true });

    expect(
      prepareAndValidateDelivery(
        { ...BASE_INPUT, isLegal: false, legalBallInOver: 0, extras: { no_balls: 1, byes: 2 } },
        T20_FORMAT
      )
    ).toMatchObject({ totalRuns: 3, bowlerConcededRuns: 1, extrasTotal: 3 });

    expect(
      prepareAndValidateDelivery(
        { ...BASE_INPUT, isLegal: false, legalBallInOver: 0, extras: { penalty_runs: 5 } },
        T20_FORMAT
      )
    ).toMatchObject({ totalRuns: 5, bowlerConcededRuns: 0, extrasTotal: 5 });
  });

  it('allows run-out on wide and no-ball without crediting bowler', () => {
    const wideRunOut = prepareAndValidateDelivery(
      {
        ...BASE_INPUT,
        isLegal: false,
        legalBallInOver: 0,
        extras: { wides: 2 },
        wicket: { dismissedPlayerId: BASE_INPUT.nonStrikerId, dismissalType: 'run_out' },
      },
      T20_FORMAT
    );
    expect(wideRunOut.totalRuns).toBe(2);
    expect(wideRunOut.bowlerConcededRuns).toBe(2);
    expect(wideRunOut.bowlerCredited).toBe(false);

    const noBallRunOut = prepareAndValidateDelivery(
      {
        ...BASE_INPUT,
        isLegal: false,
        legalBallInOver: 0,
        extras: { no_balls: 1 },
        wicket: { dismissedPlayerId: BASE_INPUT.batterId, dismissalType: 'run_out' },
      },
      T20_FORMAT
    );
    expect(noBallRunOut.bowlerCredited).toBe(false);
  });

  it('rejects invalid extra combinations and illegal dismissals on free hit/no-ball', () => {
    expect(() =>
      prepareAndValidateDelivery({ ...BASE_INPUT, isLegal: false, extras: { wides: 1, no_balls: 1 } })
    ).toThrow(DeliveryDomainError);

    expect(() =>
      prepareAndValidateDelivery({ ...BASE_INPUT, isLegal: false, runsBatter: 1, extras: { wides: 1 } })
    ).toThrow(DeliveryDomainError);

    expect(() =>
      prepareAndValidateDelivery({
        ...BASE_INPUT,
        isFreeHit: true,
        wicket: { dismissedPlayerId: BASE_INPUT.batterId, dismissalType: 'caught' },
      })
    ).toThrow(/not valid on a free hit/);

    expect(() =>
      prepareAndValidateDelivery({
        ...BASE_INPUT,
        isLegal: false,
        legalBallInOver: 0,
        extras: { no_balls: 1 },
        wicket: { dismissedPlayerId: BASE_INPUT.batterId, dismissalType: 'bowled' },
      })
    ).toThrow(/Only run_out/);
  });

  it('rejects non-distinct players or blank idempotency key', () => {
    expect(() =>
      prepareAndValidateDelivery({ ...BASE_INPUT, nonStrikerId: BASE_INPUT.batterId })
    ).toThrow(/distinct players/);

    expect(() =>
      prepareAndValidateDelivery({ ...BASE_INPUT, idempotencyKey: '   ' })
    ).toThrow(/idempotencyKey/);
  });

  it('maps caught_fielder and caught_keeper to canonical DB dismissalType caught', () => {
    expect(toDbDismissalType('caught_fielder')).toBe('caught');
    expect(toDbDismissalType('caught_keeper')).toBe('caught');
    expect(toDbDismissalType('bowled')).toBe('bowled');
    expect(toDbDismissalType('run_out')).toBe('run_out');
  });
});
