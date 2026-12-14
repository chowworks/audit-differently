import type { ForecastTransaction } from '@ad/types'

/** 'YYYY-MM' as "Nov 2026". */
export const shortMonth = (period: string) => {
  const [y, m] = period.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** How many months from one 'YYYY-MM' month to another. */
export const spanMonths = (a: string, b: string) => {
  const [ya, ma] = a.split('-').map(Number)
  const [yb, mb] = b.split('-').map(Number)
  return (yb - ya) * 12 + (mb - ma)
}

/** A transaction a search finds: by its item, payee or description, or by its amount as typed ($ and commas ignored). */
export function matchesTransaction(t: ForecastTransaction, q: string): boolean {
  const s = q.trim().toLowerCase().replace(/[$,]/g, '')
  if (!s) return true
  return [t.itemNumber ?? '', t.vendor, t.description, t.amount.toFixed(2), String(t.amount)].some(
    (x) => x.toLowerCase().includes(s)
  )
}

/** The transactions shown, as a CSV file: one row each, the budget line named. */
export function forecastCsv(list: ForecastTransaction[], lineNames: Map<string, string>): string {
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`
  const rows = [
    ['Item', 'Date', 'Month', 'Payee', 'Description', 'Budget line', 'Charged', 'Files'],
    ...list.map((t) => [
      t.itemNumber ?? '',
      t.date,
      t.period,
      t.vendor,
      t.description,
      t.budgetLineId ? (lineNames.get(t.budgetLineId) ?? '') : '',
      t.amount.toFixed(2),
      String(t.files),
    ]),
  ]
  return rows.map((r) => r.map(cell).join(',')).join('\n')
}
