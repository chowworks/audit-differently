import { describe, expect, it } from 'vitest'
import type { AwardFunds } from '@ad/types'
import {
  awardPace,
  awardRows,
  awardTotals,
  burnRateTo,
  byAccountant,
  lineSeries,
  watchCounts,
} from './funds'

/** Fictional awards only (#90). Each has up to three counted months of a twelve-month period. */
const award = (
  id: string,
  budget: number,
  spent: number[],
  over: Partial<AwardFunds> = {}
): AwardFunds => ({
  engagementId: id,
  name: `Award ${id}`,
  number: null,
  periodStart: '2026-07-01T00:00:00.000Z',
  periodEnd: '2027-06-30T00:00:00.000Z',
  accountant: null,
  budget,
  counted: ['2026-07', '2026-08', '2026-09'].slice(0, spent.length),
  spent,
  ...over,
})

const all = [
  // On pace: $3,000 of $12,000 at 3 of 12 months.
  award('on', 12000, [1000, 1000, 1000]),
  // Over budget, and so also ahead of pace: counted once, as over.
  award('over', 6000, [2500, 2600, 1300]),
  // Ahead: $5,000 of $12,000, $2,000 past an even pace.
  award('ahead', 12000, [2000, 2000, 1000]),
  // Behind: $1,000 of $12,000.
  award('behind', 12000, [300, 300, 400]),
  // No approved budget: not shown.
  award('none', 0, []),
]

describe('the burn rate, every award (#90)', () => {
  it('lists the awards with a budget, least left first', () => {
    expect(awardRows(all).map((r) => [r.f.engagementId, r.left])).toEqual([
      ['over', -400],
      ['ahead', 7000],
      ['on', 9000],
      ['behind', 11000],
    ])
  })

  it('counts an open month as spent, and never against an even pace', () => {
    const f = award('open', 12000, [1000, 1000, 1000], { open: ['2026-10'], openSpent: [600] })
    expect(awardRows([f])[0]).toMatchObject({ spent: 3600, open: 600, left: 8400, watch: 'on' })
    expect(lineSeries(awardRows([f])).series[0]).toMatchObject({
      counted: ['2026-07', '2026-08', '2026-09', '2026-10'],
      byMonth: [1000, 1000, 1000, 600],
    })
  })

  it('places the even pace at the last counted month, as the burn rate does', () => {
    expect(awardPace(all[0])).toBe(0.25)
    expect(awardPace(award('x', 100, [], { periodStart: null }))).toBe(0)
  })

  it('counts every award off an even pace, an overspent one on its own tile, as the rows say', () => {
    const rows = awardRows(all)
    expect(Object.fromEntries(rows.map((r) => [r.f.engagementId, r.watch]))).toEqual({
      over: 'over',
      ahead: 'ahead',
      on: 'on',
      behind: 'behind',
    })
    expect(watchCounts(rows)).toEqual({ total: 2, ahead: 1, behind: 1 })
  })

  it('adds up what is left and what is over apart, never one against the other', () => {
    // $5,000 left on one award and $5,000 over on another once showed $0.00 left.
    const t = awardTotals(
      awardRows([award('a', 10000, [5000]), award('b', 10000, [15000]), award('c', 1000, [1200])])
    )
    expect([t.spent, t.budget, t.remaining, t.over]).toEqual([21200, 21000, 5000, 5200])
    expect(t.overRows.map((r) => r.f.engagementId)).toEqual(['b', 'c'])
  })

  it('draws every dated award, and every award added up by month first', () => {
    const { series, undated } = lineSeries(awardRows(all))
    expect(undated).toBe(0)
    expect(series.map((x) => x.id)).toEqual(['all', 'over', 'ahead', 'on', 'behind'])
    expect(series[0]).toMatchObject({
      budget: 42000,
      start: '2026-07',
      end: '2027-06',
      counted: ['2026-07', '2026-08', '2026-09'],
      byMonth: [5800, 5900, 3700],
    })
  })

  it('leaves out an award with no dates, and draws one award alone', () => {
    const rows = awardRows([award('a', 100, [10]), award('b', 100, [10], { periodEnd: null })])
    const { series, undated } = lineSeries(rows)
    expect([series.map((x) => x.id), undated]).toEqual([['a'], 1])
  })
})

describe("the Overview's filters on the burn rate", () => {
  const sam = { id: 'u-sam', email: 'sam@example.org' }
  const list = [award('a', 100, [], { accountant: sam }), award('b', 100, [])]

  it("keeps every award, one Accountant's, or the unassigned ones", () => {
    const ids = (a: string) => byAccountant(list, a).map((f) => f.engagementId)
    expect([ids(''), ids('u-sam'), ids('none')]).toEqual([['a', 'b'], ['a'], ['b']])
  })

  it('opens every award or one, keeping the Accountant', () => {
    expect([
      burnRateTo('', ''),
      burnRateTo('a', ''),
      burnRateTo('', 'u-sam'),
      burnRateTo('a', 'none'),
    ]).toEqual([
      '/burn-rate',
      '/engagements/a/budget',
      '/burn-rate?accountant=u-sam',
      '/engagements/a/budget?accountant=none',
    ])
  })
})
