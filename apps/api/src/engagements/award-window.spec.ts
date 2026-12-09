import { awardWindow, shiftMonths } from '@ad/types'
import { allowedDays, windowOf } from './award-window'

describe('the award window (#92)', () => {
  it('moves a day by whole months, keeping a month end the month end', () => {
    expect(shiftMonths('2026-07-15', -2)).toBe('2026-05-15')
    expect(shiftMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(shiftMonths('2026-06-30', 2)).toBe('2026-08-31')
    expect(shiftMonths('2026-02-28', 12)).toBe('2027-02-28')
    expect(shiftMonths('2026-07-01', -7)).toBe('2025-12-01')
  })

  it('derives the periods and months, before and after the grace period', () => {
    expect(awardWindow({ periodStart: '2026-07-01', periodEnd: '2027-06-30' })).toEqual({
      start: '2026-07-01',
      end: '2027-06-30',
      startPeriod: '2026-07',
      endPeriod: '2027-06',
      months: 12,
      graceMonthsBefore: 0,
      graceMonthsAfter: 0,
      allowedStart: '2026-07-01',
      allowedEnd: '2027-06-30',
      allowedStartPeriod: '2026-07',
      allowedEndPeriod: '2027-06',
      allowedMonths: 12,
    })
    expect(
      awardWindow({
        periodStart: '2026-07-01T00:00:00.000Z',
        periodEnd: '2027-06-30T00:00:00.000Z',
        graceMonthsBefore: 1,
        graceMonthsAfter: 3,
      })
    ).toMatchObject({
      months: 12,
      allowedStart: '2026-06-01',
      allowedEnd: '2027-09-30',
      allowedStartPeriod: '2026-06',
      allowedEndPeriod: '2027-09',
      allowedMonths: 16,
    })
    expect(awardWindow({ periodStart: '2026-07-01', periodEnd: null })).toBeNull()
  })

  it('reads a row, and extends whichever date is set', () => {
    const row = {
      periodStart: new Date('2026-07-01T00:00:00Z'),
      periodEnd: null,
      graceMonthsBefore: 2,
      graceMonthsAfter: 2,
    }
    expect(windowOf(row)).toBeNull()
    expect(allowedDays(row)).toEqual({ start: '2026-05-01', end: null })
  })
})
