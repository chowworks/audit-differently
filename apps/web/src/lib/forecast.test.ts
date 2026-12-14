import { describe, expect, it } from 'vitest'
import type { ForecastTransaction } from '@ad/types'
import {
  forecastCsv,
  matchesTransaction,
  niceTop,
  paceOf,
  shortMonth,
  spanMonths,
} from './forecast'

const t = (over: Partial<ForecastTransaction> = {}): ForecastTransaction => ({
  key: 'x-1',
  kind: 'expense',
  reportId: 'r-1',
  period: '2026-07',
  itemNumber: '2001',
  date: '2026-07-04',
  vendor: 'Maple Street Supply',
  description: 'Work gloves, "large"',
  budgetLineId: 'b-1',
  amount: 1250,
  files: 1,
  ...over,
})

describe('forecast helpers', () => {
  it('names a month short and counts months across a year', () => {
    expect(shortMonth('2026-11')).toBe('Nov 2026')
    expect(spanMonths('2026-07', '2027-06')).toBe(11)
  })

  it('finds a transaction by item, payee, words or amount as typed', () => {
    expect(matchesTransaction(t(), '2001')).toBe(true)
    expect(matchesTransaction(t(), 'maple')).toBe(true)
    expect(matchesTransaction(t(), '$1,250')).toBe(true)
    expect(matchesTransaction(t(), '1250.00')).toBe(true)
    expect(matchesTransaction(t(), 'office')).toBe(false)
    expect(matchesTransaction(t(), '  ')).toBe(true)
  })

  it('exports the shown rows as CSV, quotes escaped, the budget line named', () => {
    const csv = forecastCsv([t()], new Map([['b-1', 'Supplies']]))
    const [head, row] = csv.split('\n')
    expect(head).toBe('"Item","Date","Month","Payee","Description","Budget line","Charged","Files"')
    expect(row).toBe(
      '"2001","2026-07-04","2026-07","Maple Street Supply","Work gloves, ""large""","Supplies","1250.00","1"'
    )
  })

  it('rounds a chart axis up to four even steps', () => {
    expect(niceTop(103680)).toBe(150000)
    expect(niceTop(259200)).toBe(300000)
    expect(niceTop(0)).toBe(1)
  })

  it('says how far a line is ahead of or behind an even pace', () => {
    expect(paceOf(45000, 96000, 5 / 12)).toEqual({ kind: 'ahead', amount: 5000 })
    expect(paceOf(22000, 72000, 5 / 12)).toEqual({ kind: 'behind', amount: 8000 })
    expect(paceOf(12000, 30000, 5 / 12)).toEqual({ kind: 'on', amount: 0 })
  })
})
