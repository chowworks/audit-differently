import { describe, expect, it } from 'vitest'
import type { ReportDetail } from '@ad/types'
import { nextOf, stageOf, type MonthCounts } from './month-next'

const can = { edit: true, submit: true, attachSigned: true, reopen: true, sendBack: true }
const month = (on: object = {}) =>
  ({
    status: 'draft',
    expenses: [{ id: 'x' }],
    wexPayments: [],
    checks: [],
    signedCopy: null,
    payrollMatched: true,
    engagement: { funder: 'Demo Board' },
    can,
    ...on,
  }) as unknown as ReportDetail
const n = (on: Partial<MonthCounts> = {}): MonthCounts => ({
  all: 1,
  missing: 0,
  attention: 0,
  complete: 1,
  expensesMissing: 0,
  payrollMissing: 0,
  ...on,
})
const blocked = month({ checks: [{ severity: 'blocker' }] })

describe('stageOf', () => {
  it('walks proof, approve, sign, submit, submitted', () => {
    expect(stageOf(month({ expenses: [] }))).toBe(0)
    expect(stageOf(blocked)).toBe(0)
    expect(stageOf(month())).toBe(1)
    expect(stageOf(month({ status: 'closed' }))).toBe(2)
    expect(stageOf(month({ status: 'closed', signedCopy: {} }))).toBe(3)
    expect(stageOf(month({ status: 'submitted' }))).toBe(4)
  })
})

describe('nextOf', () => {
  it('has the bookkeeper attach what is missing, and the owner look at it', () => {
    const missing = n({ missing: 2, expensesMissing: 2 })
    expect(nextOf(blocked, 'bookkeeper', missing, 0).button?.do).toBe('receipts')
    expect(nextOf(blocked, 'owner', missing, 0).button?.do).toBe('show-missing')
  })
  it('offers Approve to an owner alone', () => {
    expect(nextOf(month(), 'owner', n(), 0).button?.do).toBe('approve')
    const other = nextOf(month(), 'bookkeeper', n(), 0)
    expect([other.button, ...(other.links ?? [])].filter((x) => x?.do === 'approve')).toEqual([])
  })
  it('warns before approving a month whose payroll was never matched, and does not stop it', () => {
    const next = nextOf(month({ payrollMatched: false }), 'owner', n(), 0)
    expect(next.button?.do).toBe('payroll')
    expect(next.links?.[0]?.do).toBe('approve')
  })
})
