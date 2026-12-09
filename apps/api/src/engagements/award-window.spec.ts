import { awardWindow, shiftDays, shiftMonths } from '@ad/types'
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
      graceBefore: 0,
      graceBeforeUnit: 'months',
      graceAfter: 0,
      graceAfterUnit: 'months',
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
        graceBefore: 1,
        graceAfter: 3,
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

  it('counts a side in days when its unit is days (#92)', () => {
    expect(shiftDays('2027-06-30', 120)).toBe('2027-10-28')
    expect(shiftDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(
      awardWindow({
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
        graceBefore: 90,
        graceBeforeUnit: 'days',
        graceAfter: 120,
        graceAfterUnit: 'days',
      })
    ).toMatchObject({
      allowedStart: '2026-04-02',
      allowedEnd: '2027-10-28',
      allowedStartPeriod: '2026-04',
      allowedEndPeriod: '2027-10',
      allowedMonths: 19,
      graceBeforeUnit: 'days',
    })
  })

  it('reads a row, and extends whichever date is set', () => {
    const row = {
      periodStart: new Date('2026-07-01T00:00:00Z'),
      periodEnd: null,
      graceBefore: 2,
      graceBeforeUnit: 'months',
      graceAfter: 90,
      graceAfterUnit: 'days',
    }
    expect(windowOf(row)).toBeNull()
    expect(allowedDays(row)).toEqual({ start: '2026-05-01', end: null })
  })
})
