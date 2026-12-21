import { describe, expect, it } from 'vitest'
import type { AwardFunds } from '@ad/types'
import { awardPace, awardRows, lineSeries, watchCounts } from './funds'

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

  it('places the even pace at the last counted month, as the burn rate does', () => {
    expect(awardPace(all[0])).toBe(0.25)
    expect(awardPace(award('x', 100, [], { periodStart: null }))).toBe(0)
  })

  it('counts every award off an even pace, an overspent one once, as the rows say', () => {
    const rows = awardRows(all)
    expect(Object.fromEntries(rows.map((r) => [r.f.engagementId, r.watch]))).toEqual({
      over: 'over',
      ahead: 'ahead',
      on: 'on',
      behind: 'behind',
    })
    expect(watchCounts(rows)).toEqual({ total: 3, over: 1, ahead: 1, behind: 1 })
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
