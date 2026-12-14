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

/** A round top for a chart's axis: four even steps (25,000s, 37,500s…) that reach past `v`. */
export function niceTop(v: number): number {
  if (v <= 0) return 1
  const raw = v / 4
  const m = 10 ** Math.floor(Math.log10(raw))
  const f = raw / m
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * m
  return Math.ceil(v / step) * step
}

/**
 * Where a line stands against an even pace: `share` of the award period is behind us, so an even pace has spent that
 * share of the approved amount. Within 3% of the amount is on pace.
 */
export function paceOf(
  spent: number,
  budget: number,
  share: number
): { kind: 'ahead' | 'behind' | 'on'; amount: number } {
  const diff = spent - budget * share
  if (Math.abs(diff) < budget * 0.03) return { kind: 'on', amount: 0 }
  return { kind: diff > 0 ? 'ahead' : 'behind', amount: Math.abs(diff) }
}
