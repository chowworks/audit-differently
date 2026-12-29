import { addMonths, cents, type ForecastTransaction } from '@ad/types'
import { money } from '@/lib/format'

/** 'YYYY-MM' as "Nov 2026". */
export const shortMonth = (period: string) => {
  const [y, m] = period.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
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
  // A cell a spreadsheet would run as a formula (=, +, -, @, tab, return) starts with ' so it stays text.
  const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`
  const rows = [
    ['Item', 'Date', 'Month', 'Payee', 'Description', 'Budget line', 'Charged', 'Files'],
    ...list.map((t) => [
      t.itemNumber ?? '',
      t.date,
      t.period,
      t.vendor,
      t.description,
      t.budgetLineId ? (lineNames.get(t.budgetLineId) ?? '') : '',
      // A number, never guarded: a refund's minus sign is its value.
      t.amount.toFixed(2),
      String(t.files),
    ]),
  ]
  return rows.map((r) => r.map((v, i) => (i === 6 ? v : cell(v))).join(',')).join('\n')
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
 * Where a line stands against where it should be by now: `share` of the award period is behind us, so an even pace has
 * spent that share of the approved amount; a spend plan (#233) says it instead with `planned`, its plan to date. On pace
 * only to the cent (owner's decision, 2026-12-29: no band).
 */
export function paceOf(
  spent: number,
  budget: number,
  share: number,
  planned?: number | null
): { kind: 'ahead' | 'behind' | 'on'; amount: number } {
  const diff = cents(spent - (planned ?? budget * share))
  if (diff === 0) return { kind: 'on', amount: 0 }
  return { kind: diff > 0 ? 'ahead' : 'behind', amount: Math.abs(diff) }
}

/**
 * The month labels along the line chart's bottom: a point at k is the end of the award's k-th month, so it is labelled
 * with that month (k = 1 is the first month), and the start (k = 0) has none. At most `max` labels, a step of 1, 2, 3, 6
 * or 12 months between them; over a year each label carries its year ("Jul '27").
 */
export function monthTicks(
  start: string,
  months: number,
  max: number
): { k: number; label: string }[] {
  const step = [1, 2, 3, 6, 12].find((s) => months / s <= max) ?? 12
  const out: { k: number; label: string }[] = []
  for (let k = step; k <= months; k += step) {
    const m = shortMonth(addMonths(start, k - 1))
    out.push({ k, label: months > 12 ? m.replace(/ \d\d(\d\d)$/, " '$1") : m.split(' ')[0] })
  }
  return out
}

/** A file name from a budget line's name: no slash, colon or other character a file system refuses. */
export const safeFileName = (name: string) =>
  name
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim() || 'transactions'

const COMPACT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
})

/**
 * An amount on a chip, short enough to stay on one line: whole dollars ("$59,914"), shortened from $100,000
 * ("$123.5K", "$1.2M"), and cents only under a dollar. The exact amount is always printed beside the chip.
 */
export function chipMoney(n: number): string {
  const a = Math.abs(n)
  if (a < 1) return money(n)
  if (a < 100_000) return money(Math.round(n)).replace(/\.00$/, '')
  return COMPACT.format(n)
}

/**
 * `part` as a percent of `whole`, whole numbers, but never rounded up to 100% while part is short of whole or down to
 * 0% while there is some: there it keeps one decimal ($1,637,500 of $1,641,944 is "99.7%", not "100%").
 */
export function percentText(part: number, whole: number): string {
  if (whole <= 0) return '0%'
  const r = (part / whole) * 100
  const n = Math.round(r)
  if (n >= 100 && part < whole) return `${Math.min(99.9, Math.floor(r * 10) / 10)}%`
  if (n <= 0 && part > 0) return `${Math.max(0.1, Math.ceil(r * 10) / 10)}%`
  return `${n}%`
}

/**
 * The projected line's points, [months from the start, total]: from `spent` at month `from`, each month to `to` adds the
 * burn rate, or what an open month is expected to come to when that is more (`open`, by months from the start).
 */
export function projectedSteps(
  spent: number,
  from: number,
  to: number,
  rate: number | ((k: number) => number),
  open: Map<number, number>
): [number, number][] {
  const steps: [number, number][] = [[from, spent]]
  let at = spent
  for (let k = from + 1; k <= to; k++) {
    at += Math.max(typeof rate === 'number' ? rate : rate(k), open.get(k) ?? 0)
    steps.push([k, at])
  }
  return steps
}
