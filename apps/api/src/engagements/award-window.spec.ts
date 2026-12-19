import { awardWindow, filingPeriod, shiftDays } from '@ad/types'
import { allowedDays, windowOf } from './award-window'

describe('the award window (#92)', () => {
  it("keeps the contract's own months, and widens only the dates a transaction may carry", () => {
    expect(shiftDays('2027-06-30', 90)).toBe('2027-09-28')
    expect(shiftDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(
      awardWindow({ periodStart: '2026-07-01T00:00:00.000Z', periodEnd: '2027-06-30' })
    ).toEqual({
      start: '2026-07-01',
      end: '2027-06-30',
      startPeriod: '2026-07',
      endPeriod: '2027-06',
      months: 12,
      graceBefore: 0,
      graceAfter: 0,
      allowedStart: '2026-07-01',
      allowedEnd: '2027-06-30',
    })
    expect(
      awardWindow({
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
        graceBefore: 30,
        graceAfter: 90,
      })
    ).toMatchObject({
      startPeriod: '2026-07',
      endPeriod: '2027-06',
      months: 12,
      allowedStart: '2026-06-01',
      allowedEnd: '2027-09-28',
    })
    expect(awardWindow({ periodStart: '2026-07-01', periodEnd: null })).toBeNull()
  })

  it('files a grace-dated transaction in the first or last month, and refuses one past the grace period', () => {
    const w = awardWindow({
      periodStart: '2026-07-01',
      periodEnd: '2027-06-30',
      graceBefore: 30,
      graceAfter: 90,
    })!
    expect(filingPeriod(w, '2026-06-01')).toBe('2026-07')
    expect(filingPeriod(w, '2026-10-15')).toBe('2026-10')
    expect(filingPeriod(w, '2027-09-28')).toBe('2027-06')
    expect(filingPeriod(w, '2026-05-31')).toBeNull()
    expect(filingPeriod(w, '2027-09-29')).toBeNull()
  })

  it('reads a row, and widens whichever date is set', () => {
    const row = {
      periodStart: new Date('2026-07-01T00:00:00Z'),
      periodEnd: null,
      graceBefore: 30,
      graceAfter: 90,
    }
    expect(windowOf(row)).toBeNull()
    expect(allowedDays(row)).toEqual({ start: '2026-06-01', end: null })
  })
})
