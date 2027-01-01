import { describe, expect, it } from 'vitest'
import type { EngagementSummary, ReportSummary } from '@ad/types'
import {
  closingMonth,
  currentMonth,
  landing,
  levelsFor,
  otherOpenMonths,
  outOf,
  placeOf,
  remembers,
  waitingOn,
} from './places'
import { findable } from './find'
import { closingsOf } from '@/pages/closings'

const report = (id: string, period: string, on: Partial<ReportSummary> = {}) =>
  ({
    id,
    period,
    status: 'draft',
    dueDate: '2026-12-12T00:00:00.000Z',
    openBlockers: 0,
    openAttention: 0,
    expenseCount: 2,
    paymentCount: 0,
    ...on,
  }) as ReportSummary
const engagement = (id: string, reports: ReportSummary[], on: Partial<EngagementSummary> = {}) =>
  ({
    id,
    name: `Award ${id}`,
    workspaceId: 'w1',
    kind: 'grant',
    status: 'active',
    periodStart: '2026-10-01T00:00:00.000Z',
    periodEnd: '2027-09-30T00:00:00.000Z',
    reports,
    ...on,
  }) as EngagementSummary

const a = engagement('a', [
  report('a10', '2026-10', { status: 'submitted' }),
  report('a11', '2026-11'),
])
const b = engagement('b', [report('b11', '2026-11', { openBlockers: 3 })])
const both = [a, b]
const today = new Date('2026-12-05T12:00:00Z')
const as = (role: 'owner' | 'bookkeeper' | 'auditor', n = 1) =>
  ['w1', 'w2'].slice(0, n).map((workspaceId) => ({ workspaceId, role })) as never

describe('the place an address names', () => {
  it('finds a month and its workspace from the month alone', () => {
    expect(placeOf('/reports/b11', '', both)).toMatchObject({
      level: 2,
      workspaceId: 'w1',
      engagementId: 'b',
      period: '2026-11',
      tab: 'months',
    })
    expect(placeOf('/reports/b11/form', '', both).level).toBe(3)
  })
  it('counts an open match as a level inside Month End Close', () => {
    expect(placeOf('/workspaces/w1/close', '?period=2026-11', both).level).toBe(1)
    expect(placeOf('/workspaces/w1/close', '?period=2026-11&view=match', both).level).toBe(3)
  })
})

describe('an admin tool in the header', () => {
  it('names the tool under Admin tools, and Admin tools itself as a page', () => {
    expect(placeOf('/admin/rule-sets', '', [])).toMatchObject({
      other: 'Rule sets',
      section: 'Admin tools',
    })
    expect(placeOf('/admin/workspaces/w1', '', [])).toMatchObject({
      other: 'Manage workspaces',
      section: 'Admin tools',
    })
    expect(placeOf('/admin', '', [])).toMatchObject({ other: 'Admin tools', section: null })
    expect(placeOf('/rule-sets', '', [])).toMatchObject({ other: 'Rule sets', section: null })
  })
})

describe('the month being closed', () => {
  it('stays until every report is in or its due date has passed', () => {
    expect(closingMonth(both, today)).toBe('2026-11')
    expect(closingMonth(both, new Date('2026-12-13T12:00:00Z'))).toBe('2026-12')
    const done = engagement('a', [report('a11', '2026-11', { status: 'submitted' })])
    expect(closingMonth([done], today)).toBe('2026-12')
  })
  it('opens an engagement on its oldest month still open', () => {
    expect(currentMonth(a, today)).toBe('2026-11')
    expect(currentMonth(engagement('n', [], { periodStart: null }), today)).toBeNull()
  })
})

describe('where each role lands', () => {
  it('an owner on Home, a bookkeeper on the month with the most to fix, an auditor on reports', () => {
    expect(landing('w1', 'owner', both, today)).toBe('/workspaces/w1')
    expect(landing('w1', 'bookkeeper', both, today)).toBe('/reports/b11')
    expect(landing('w1', 'auditor', both, today)).toBe('/workspaces/w1')
    expect(landing('w1', 'auditor', [a], today)).toBe('/engagements/a/report')
  })
  it('a bookkeeper never on an award with every month submitted', () => {
    const done = engagement('0', [report('010', '2026-10', { status: 'submitted' })], {
      periodEnd: '2026-10-31T00:00:00.000Z',
    })
    const next = engagement('z', [])
    expect(landing('w1', 'bookkeeper', [done, next], today)).toBe(
      '/engagements/z/months?period=2026-10'
    )
    expect(landing('w1', 'bookkeeper', [done], today)).toBe('/workspaces/w1/engagements')
  })
})

describe('the other open months on Home', () => {
  it('keeps a month reopened after its engagement was closed', () => {
    const ended = engagement('e', [report('e09', '2026-09')], { status: 'closed' })
    expect(otherOpenMonths([ended], '2026-11', today)).toEqual(['2026-09'])
    const sent = engagement('s', [report('s09', '2026-09', { status: 'submitted' })], {
      status: 'closed',
    })
    expect(otherOpenMonths([sent], '2026-11', today)).toEqual([])
  })
})

describe('zooming out', () => {
  it('goes a level at a time, and skips a screen with one thing to choose', () => {
    const month = placeOf('/reports/a11', '', both)
    expect(outOf(month, as('owner'))).toBe('/workspaces/w1')
    expect(outOf(month, as('bookkeeper'))).toBe('/workspaces/w1/engagements')
    const home = placeOf('/workspaces/w1', '', both)
    expect(outOf(home, as('owner'))).toBeNull()
    expect(outOf(home, as('owner', 2))).toBe('/workspaces')
    // An auditor's one report still has its list to go back to, as its menu's "See all" does.
    expect(levelsFor(as('auditor'), 'w1')).toEqual([1, 2])
    // A match is over Month End Close, and has no month of one engagement to go back to.
    const match = placeOf('/workspaces/w1/close', '?period=2026-11&view=match', both)
    expect(outOf(match, as('owner'))).toBe('/workspaces/w1/close?period=2026-11')
  })
})

describe("zooming out of a monitor's pages (#237)", () => {
  const list = placeOf('/monitor', '', both)
  const one = placeOf('/monitor/e1', '', both)
  it('goes from an engagement to the list, and from the list home', () => {
    expect(outOf(one, as('owner'))).toBe('/monitor')
    expect(outOf(list, as('owner'))).toBe('/overview')
  })
  it('never remembers them as where the person was, which sent Zoom out back and forth', () => {
    expect([remembers(list), remembers(one)]).toEqual([false, false])
    expect(remembers(placeOf('/workspaces/w1', '', both))).toBe(true)
    expect(remembers(placeOf('/workspaces', '', both))).toBe(true)
  })
})

describe('what waits on a person', () => {
  it("counts the viewer's own actions only", () => {
    expect(waitingOn(a, 'owner')).toBe(1)
    expect(waitingOn(a, 'bookkeeper')).toBe(0)
    expect(waitingOn(b, 'owner')).toBe(0)
    expect(waitingOn(b, 'bookkeeper')).toBe(3)
    expect(waitingOn(b, 'auditor')).toBe(0)
  })
  it('counts a month that holds only payments to participants', () => {
    const only = (paymentCount: number) =>
      engagement('p', [report('p11', '2026-11', { expenseCount: 0, paymentCount })])
    expect(waitingOn(only(2), 'owner')).toBe(1)
    expect(waitingOn(only(0), 'owner')).toBe(0)
  })
})

describe('the closings of a month', () => {
  it('sorts each by what it needs, and calls payroll matched only when every month is', () => {
    const months = (matched: boolean[]) =>
      new Map(['a11', 'b11'].map((id, i) => [id, { payrollMatched: matched[i] }])) as never
    const s = closingsOf(both, '2026-11', months([false, true]), today)
    expect(s.unmatched.map((x) => x.c.id)).toEqual(['a'])
    expect(s.toApprove).toEqual([])
    expect(s.working.map((x) => x.c.id)).toEqual(['b'])
    expect(s.matched).toBe(false)
    expect(closingsOf(both, '2026-11', months([true, true]), today).matched).toBe(true)
    expect(closingsOf(both, '2026-11', null, today).toApprove.map((x) => x.c.id)).toEqual(['a'])
  })
})

describe('Find anything', () => {
  const titles = (role: 'owner' | 'bookkeeper') =>
    findable({ id: 'w1', name: 'Harbor' }, role, both, [], 0, today).map((f) => f.title)
  it('offers a person only the pages of their role', () => {
    expect(titles('owner')).toContain('Workspace Settings')
    expect(titles('bookkeeper')).toContain('Emailed documents')
    expect(titles('bookkeeper')).toContain('Budgets')
    for (const t of ['Workspace Settings', 'People', 'Month End Close · November 2026'])
      expect(titles('bookkeeper')).not.toContain(t)
  })
})
