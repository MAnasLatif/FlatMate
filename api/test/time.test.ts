import { describe, expect, it } from 'vitest';

import {
  addMonths,
  midnightIn,
  windowClosesAt,
  nextSettlementDate,
  periodContaining,
  previousSettlementDate,
  settlementDate,
  todayIn,
} from '../src/lib/time.ts';

describe('apartment time', () => {
  it('moves days 29 to 31 to the last day of shorter months', () => {
    expect(settlementDate('2026-02-10', 31)).toBe('2026-02-28');
    expect(settlementDate('2028-02-10', 30)).toBe('2028-02-29');
    expect(settlementDate('2026-04-10', 31)).toBe('2026-04-30');
    expect(settlementDate('2026-05-10', 31)).toBe('2026-05-31');
  });

  it('finds the settlement dates around a day', () => {
    expect(previousSettlementDate('2026-12-02', 1)).toBe('2026-12-01');
    expect(previousSettlementDate('2026-12-01', 1)).toBe('2026-12-01');
    expect(nextSettlementDate('2026-12-01', 1)).toBe('2027-01-01');
    expect(previousSettlementDate('2026-03-10', 31)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-01');
  });

  it('gives the period that contains today', () => {
    expect(periodContaining('2026-12-02', 1)).toEqual({
      startsOn: '2026-12-01',
      endsOn: '2026-12-31',
    });
    expect(periodContaining('2026-02-15', 31)).toEqual({
      startsOn: '2026-01-31',
      endsOn: '2026-02-27',
    });
  });

  it('reads today in the apartment’s zone', () => {
    const instant = new Date('2026-12-31T20:30:00Z');
    expect(todayIn('Asia/Karachi', instant)).toBe('2027-01-01');
    expect(todayIn('America/New_York', instant)).toBe('2026-12-31');
  });
});

describe('windowClosesAt', () => {
  it('closes at the next local midnight', () => {
    // 10:00 in Karachi (UTC+5) on 1 March, 7 days: midnight starting 9 March there.
    expect(windowClosesAt(new Date('2026-03-01T05:00:00Z'), 7, 'Asia/Karachi')).toBe(
      '2026-03-08T19:00:00.000Z',
    );
    // Exactly midnight stays.
    expect(windowClosesAt(new Date('2026-03-01T19:00:00Z'), 1, 'Asia/Karachi')).toBe(
      '2026-03-02T19:00:00.000Z',
    );
    // Across a daylight-saving change in London.
    expect(midnightIn('2026-03-30', 'Europe/London').toISOString()).toBe(
      '2026-03-29T23:00:00.000Z',
    );
    expect(midnightIn('2026-03-29', 'Europe/London').toISOString()).toBe(
      '2026-03-29T00:00:00.000Z',
    );
  });
});
