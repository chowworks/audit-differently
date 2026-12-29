import { describe, expect, it } from 'vitest'
import type { ForecastTransaction } from '@ad/types'
import {
  percentText,
  chipMoney,
  forecastCsv,
  matchesTransaction,
  monthTicks,
  niceTop,
  paceOf,
  projectedSteps,
  safeFileName,
  shortMonth,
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
  payroll: false,
  ...over,
})

describe('forecast helpers', () => {
  it('names a month short', () => {
    expect(shortMonth('2026-11')).toBe('Nov 2026')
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
    expect(head).toBe('"Item","Date","Month","Payee","Description","Budget line",Charged,"Files"')
    expect(row).toBe(
      '"2001","2026-07-04","2026-07","Maple Street Supply","Work gloves, ""large""","Supplies",1250.00,"1"'
    )
  })

  it('keeps a cell a spreadsheet would run as a formula as text, and a refund as a number', () => {
    const csv = forecastCsv(
      [t({ vendor: '=HYPERLINK("x")', description: '@SUM(A1)', amount: -40 })],
      new Map()
    )
    const row = csv.split('\n')[1]
    expect(row).toContain(`"'=HYPERLINK(""x"")"`)
    expect(row).toContain(`"'@SUM(A1)"`)
    expect(row).toContain(',-40.00,')
  })

  it('makes a file name a file system takes from a budget line name', () => {
    expect(safeFileName('Supplies / materials: Q1')).toBe('Supplies - materials- Q1')
    expect(safeFileName('   ')).toBe('transactions')
  })

  it('rounds a chart axis up to four even steps', () => {
    expect(niceTop(103680)).toBe(150000)
    expect(niceTop(259200)).toBe(300000)
    expect(niceTop(0)).toBe(1)
  })

  it('says how far a line is ahead of or behind an even pace', () => {
    expect(paceOf(45000, 96000, 5 / 12)).toEqual({ kind: 'ahead', amount: 5000 })
    expect(paceOf(22000, 72000, 5 / 12)).toEqual({ kind: 'behind', amount: 8000 })
    // Exact, no band (#233): $500 short of an even pace is behind, and only to the cent is on pace.
    expect(paceOf(12000, 30000, 5 / 12)).toEqual({ kind: 'behind', amount: 500 })
    expect(paceOf(12500, 30000, 5 / 12)).toEqual({ kind: 'on', amount: 0 })
    // A spend plan says where it should be instead.
    expect(paceOf(12000, 30000, 5 / 12, 12000)).toEqual({ kind: 'on', amount: 0 })
    expect(paceOf(10000, 30000, 5 / 12, 12000)).toEqual({ kind: 'behind', amount: 2000 })
  })
})

describe('the line chart month labels', () => {
  it('labels each point with the month it closes, and the start with none', () => {
    // A July–June award: July's point (k = 1) is under no label, August's (k = 2) under "Aug", the end under "Jun".
    const t = monthTicks('2026-07', 12, 8)
    expect(t[0]).toEqual({ k: 2, label: 'Aug' })
    expect(t[t.length - 1]).toEqual({ k: 12, label: 'Jun' })
    expect(t.some((x) => x.k === 0)).toBe(false)
  })

  it('keeps a three-year award to a few labels, each with its year', () => {
    const t = monthTicks('2026-07', 36, 8)
    expect(t.length).toBeLessThanOrEqual(8)
    expect(t[t.length - 1]).toEqual({ k: 36, label: "Jun '29" })
  })
})

describe('amounts on a chip', () => {
  it('keeps whole dollars up to $100,000 and shortens bigger ones so the chip stays on one line', () => {
    expect(chipMoney(0.4)).toBe('$0.40')
    expect(chipMoney(5520.4)).toBe('$5,520')
    expect(chipMoney(59913.8)).toBe('$59,914')
    expect(chipMoney(99999)).toBe('$99,999')
    expect(chipMoney(123456)).toBe('$123.5K')
    expect(chipMoney(1234567)).toBe('$1.2M')
    expect(chipMoney(12000000)).toBe('$12M')
  })
})

describe('percentText', () => {
  it('rounds to a whole percent, but never up to 100% or down to 0% when it is not', () => {
    expect(percentText(1637500, 1641944)).toBe('99.7%')
    expect(percentText(4444, 1641944)).toBe('0.3%')
    expect(percentText(1, 10_000_000)).toBe('0.1%')
    expect(percentText(500, 1000)).toBe('50%')
    expect(percentText(1000, 1000)).toBe('100%')
    expect(percentText(1100, 1000)).toBe('110%')
    expect(percentText(0, 1000)).toBe('0%')
  })
})

describe('projectedSteps', () => {
  it("adds each open month's own expected amount in its month, then the usual month", () => {
    // Two lines at $100 a month: $300 and $0 charged in the first open month, $0 and $500 in the next.
    const open = new Map([
      [3, 400],
      [4, 600],
    ])
    expect(projectedSteps(400, 2, 5, 200, open)).toEqual([
      [2, 400],
      [3, 800],
      [4, 1400],
      [5, 1600],
    ])
  })
})
