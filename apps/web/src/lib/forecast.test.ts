import { describe, expect, it } from 'vitest'
import type { ForecastTransaction } from '@ad/types'
import { forecastCsv, matchesTransaction, shortMonth, spanMonths } from './forecast'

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
})
