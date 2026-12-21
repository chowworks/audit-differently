import { describe, expect, it } from 'vitest'
import type { AwardFunds, EngagementSummary } from '@ad/types'
import { fundsRows, lowRows, monthsOf, periodMonths, shareOf, stageTotals } from './funds'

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

  it('keeps under 10% left: nearly spent and overspent awards, lowest share first', () => {
    expect(lowRows(fundsRows(list, all, today)).map((r) => r.c.id)).toEqual(['b', 'c'])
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

  it('spreads each budget evenly over its months and adds up what the counted months spent', () => {
    expect(periodMonths('2026-11-15', '2027-02-01')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ])
    const rows = fundsRows(list, all, today).filter((r) => r.c.id !== 'c')
    const { months, undated } = monthsOf(rows)
    expect(undated).toBe(0)
    expect(months).toHaveLength(12)
    // 12,000 and 6,000 over twelve months each: 1,500 a month.
    expect(months[0]).toEqual({ period: '2026-07', share: 1500, spent: 3500 })
    expect(months[2]).toEqual({ period: '2026-09', share: 1500, spent: 2300 })
    // After the last counted month, nothing is known yet.
    expect(months[3].spent).toBeNull()
  })

  it('spreads a budget to the cent, so its months add up to it exactly', () => {
    const three = ['2026-07', '2026-08', '2026-09']
    expect(three.map((p) => shareOf(1000, three, p))).toEqual([333.34, 333.33, 333.33])
    expect(three.reduce((t, p) => t + Math.round(shareOf(1000, three, p) * 100), 0)).toBe(100000)
    expect(shareOf(1000, three, '2026-10')).toBe(0)
  })

  it('shows no spending for a month no award counted, even before a counted one', () => {
    // Only September is closed: July and August are drafts, not months that spent nothing.
    const sept: AwardFunds = {
      engagementId: 'a',
      budget: 12000,
      counted: ['2026-09'],
      spent: [900],
    }
    const { months } = monthsOf(fundsRows([award({ id: 'a' })], [sept], today))
    expect(months.slice(0, 3).map((m) => m.spent)).toEqual([null, null, 900])
  })

  it('leaves out an award with no dates, and says how many', () => {
    const rows = fundsRows([award({ id: 'a', periodStart: null })], all, today)
    expect(monthsOf(rows)).toEqual({ months: [], undated: 1 })
  })
})
