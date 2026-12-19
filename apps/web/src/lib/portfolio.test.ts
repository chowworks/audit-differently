import { describe, expect, it } from 'vitest'
import type { EngagementSummary } from '@ad/types'
import { applyList, filterPortfolio, onTile } from './portfolio'

const today = new Date('2026-12-16T12:00:00Z')
const kim = { id: 'u-kim', email: 'kim@example.org' }
const avery = { id: 'u-avery', email: 'avery@example.org' }

const award = (over: Partial<EngagementSummary>): EngagementSummary =>
  ({
    id: 'e',
    name: 'Award',
    kind: 'grant',
    funder: 'Demo Workforce Board',
    number: null,
    status: 'active',
    periodStart: '2026-07-01T00:00:00.000Z',
    periodEnd: '2027-06-30T00:00:00.000Z',
    requestedAmount: null,
    awardAmount: 1000,
    budgetLineCount: 3,
    accountant: null,
    reports: [],
    ...over,
  }) as EngagementSummary

const list = [
  award({ id: 'a', name: 'Summer Youth Jobs', number: 'WB-26-014', accountant: kim }),
  award({
    id: 'b',
    name: 'Coding Pathway',
    number: 'WB-26-021',
    accountant: avery,
    awardAmount: 96000,
  }),
  award({ id: 'c', name: 'Adult Reentry', number: 'CS-26-003', awardAmount: 60000 }),
  award({
    id: 'd',
    name: 'Tech Apprenticeship',
    status: 'awarded',
    budgetLineCount: 0,
    accountant: kim,
  }),
  award({
    id: 'e',
    name: 'Digital Skills Bridge',
    status: 'proposed',
    awardAmount: null,
    requestedAmount: 40000,
    periodStart: null,
    periodEnd: null,
  }),
  award({
    id: 'f',
    name: 'Green Jobs Corps',
    status: 'lost',
    awardAmount: null,
    periodStart: null,
    periodEnd: null,
  }),
  award({
    id: 'g',
    name: 'Spring Career Fair',
    periodStart: '2025-03-01T00:00:00.000Z',
    periodEnd: '2025-04-30T00:00:00.000Z',
  }),
]
const ids = (xs: EngagementSummary[]) => xs.map((x) => x.id)
const on = (key: Parameters<typeof onTile>[0], accountant = '') =>
  ids(list.filter((c) => onTile(key, c, { today, me: kim.email, accountant })))

describe('the Overview tiles', () => {
  it('count each award once by its state; past its end date is Expired', () => {
    expect(on('application')).toEqual(['e'])
    expect(on('active')).toEqual(['a', 'b', 'c'])
    expect(on('expired')).toEqual(['g'])
    expect(on('lost')).toEqual(['f'])
  })

  it('count awarded or active awards with no budget lines as budgets in process', () => {
    expect(on('budgets')).toEqual(['d'])
  })

  it("count the person's own and unassigned active awards as managed, or the chosen Accountant's", () => {
    expect(on('managed')).toEqual(['a', 'c'])
    expect(on('managed', avery.id)).toEqual(['b'])
    expect(on('managed', 'none')).toEqual(['c'])
  })
})

describe('the filters', () => {
  it('never counts a lost proposal as a report due, even with dates (#89 review)', () => {
    const ctx = { today, me: kim.email, accountant: '' }
    const dated = { status: 'proposed' as const, awardAmount: null }
    expect(onTile('due', award(dated), ctx)).toBe(true)
    expect(onTile('due', award({ ...dated, status: 'lost' }), ctx)).toBe(false)
  })

  it('narrow to one award or one Accountant, or the unassigned ones', () => {
    expect(ids(filterPortfolio(list, { award: 'b', accountant: '' }))).toEqual(['b'])
    expect(ids(filterPortfolio(list, { award: '', accountant: kim.id }))).toEqual(['a', 'd'])
    expect(ids(filterPortfolio(list, { award: '', accountant: 'none' }))).toEqual([
      'c',
      'e',
      'f',
      'g',
    ])
  })
})

describe('the award list', () => {
  it('sorts by amount, either way, with no amount last', () => {
    expect(
      ids(applyList(list, { sort: { key: 'amount', desc: true } }, today)).slice(0, 3)
    ).toEqual(['b', 'c', 'e'])
    expect(ids(applyList(list, { sort: { key: 'id', desc: false } }, today)).slice(0, 3)).toEqual([
      'c',
      'a',
      'b',
    ])
  })

  it('searches the ID, title, funder and Accountant, and filters a column by its values', () => {
    expect(ids(applyList(list, { search: 'avery' }, today))).toEqual(['b'])
    expect(ids(applyList(list, { search: 'wb-26' }, today))).toEqual(['b', 'a'])
    expect(ids(applyList(list, { filters: { state: ['Lost', 'Expired'] } }, today))).toEqual([
      'f',
      'g',
    ])
  })
})
