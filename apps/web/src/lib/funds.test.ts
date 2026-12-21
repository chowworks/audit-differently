import { describe, expect, it } from 'vitest'
import type { AwardFunds, EngagementSummary } from '@ad/types'
import { awardPace, budgetRows, fundsRows, lineSeries, stageTotals } from './funds'

/** Fictional awards only (#90). */
const today = new Date('2026-12-18T12:00:00Z')

const award = (over: Partial<EngagementSummary>): EngagementSummary =>
  ({
    id: 'e',
    name: 'Award',
    kind: 'grant',
    status: 'active',
    periodStart: '2026-07-01T00:00:00.000Z',
    periodEnd: '2027-06-30T00:00:00.000Z',
    requestedAmount: null,
    awardAmount: 12000,
    accountant: null,
    ...over,
  }) as EngagementSummary

const funds = (engagementId: string, budget: number, spent: number[]): AwardFunds => ({
  engagementId,
  budget,
  counted: ['2026-07', '2026-08', '2026-09'].slice(0, spent.length),
  spent,
})

const list = [
  award({ id: 'a', name: 'Coding Pathway' }),
  award({ id: 'b', name: 'Summer Youth Jobs' }),
  award({ id: 'c', name: 'Adult Reentry', status: 'awarded' }),
  // Ended: its leftover is gone, so it is not on the funds chart.
  award({ id: 'd', name: 'Out-of-School 2025', periodEnd: '2026-06-30T00:00:00.000Z' }),
  // No approved budget yet: no funds row.
  award({ id: 'e', name: 'Career Navigation', status: 'awarded' }),
  award({ id: 'f', name: 'Healthcare Bridge', status: 'proposed', requestedAmount: 50000 }),
  award({ id: 'g', name: 'Rural Skills', status: 'lost', requestedAmount: 7000 }),
]
const all = [
  funds('a', 12000, [1000, 1000, 1000]),
  funds('b', 6000, [2500, 2600, 1300]),
  funds('c', 1000, [950]),
  funds('d', 9000, [100]),
]

describe('the Funds and budgets page (#90)', () => {
  it('lists active and awarded awards with a budget, least left first, overspent below zero', () => {
    const rows = fundsRows(list, all, today)
    expect(rows.map((r) => [r.c.id, r.left])).toEqual([
      ['b', -400],
      ['c', 50],
      ['a', 9000],
    ])
    expect(rows[1].pct).toBeCloseTo(5)
  })

  it('adds up the award dollars by stage: requested for a proposal, awarded for the rest', () => {
    const s = stageTotals(list, today)
    expect(s.map((x) => [x.state, x.count, x.total])).toEqual([
      ['application', 1, 50000],
      ['awarded', 2, 24000],
      ['active', 2, 24000],
      ['expired', 1, 12000],
      ['lost', 1, 7000],
    ])
  })

  it('compares an expired award with its budget, never one in application or lost', () => {
    const ids = budgetRows(list, all, today).map((r) => r.c.id)
    expect(ids).toEqual(['a', 'b', 'c', 'd'])
  })

  it('draws every dated award, and every award added up by month first', () => {
    const rows = budgetRows(list, all, today)
    const { series, undated } = lineSeries(rows)
    expect(undated).toBe(0)
    expect(series.map((x) => x.id)).toEqual(['all', 'a', 'b', 'c', 'd'])
    expect(series[0]).toMatchObject({
      budget: 28000,
      start: '2026-07',
      end: '2027-06',
      counted: ['2026-07', '2026-08', '2026-09'],
      byMonth: [4550, 3600, 2300],
    })
  })

  it('leaves out an award with no dates, and draws one award alone', () => {
    const rows = fundsRows([award({ id: 'a' }), award({ id: 'b', periodStart: null })], all, today)
    const { series, undated } = lineSeries(rows)
    expect([series.map((x) => x.id), undated]).toEqual([['a'], 1])
  })

  it('places the even pace at the last counted month, as the burn rate does', () => {
    const [a] = fundsRows([award({ id: 'a' })], all, today)
    expect(awardPace(a)).toBe(0.25)
    expect(awardPace({ ...a, c: award({ id: 'a', periodStart: null }) })).toBe(0)
  })
})
