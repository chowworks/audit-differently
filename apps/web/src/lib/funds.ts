import {
  AWARD_STATES,
  addMonths,
  cents,
  type AwardFunds,
  type AwardState,
  type EngagementSummary,
} from '@ad/types'
import { amountOf, stateOf } from '@/lib/portfolio'

/**
 * The Funds and budgets page (#90, D-02): what each award has left, its spending against its budget by month, the
 * award dollars by stage, and the awards nearly spent. The page's charts and tables all count with these.
 */

/** An award shows in "Under 10% left" while less than this share of its approved budget is left. */
export const LOW_PERCENT = 10

export interface FundsRow {
  c: EngagementSummary
  budget: number
  spent: number
  /** Approved budget minus spent: negative when it is spent past its budget. */
  left: number
  /** `left` as a share of the approved budget, 0 to 100 (below 0 when over). */
  pct: number
  funds: AwardFunds
}

/**
 * The awards with money to spend: active and awarded ones with an approved budget, least left first. Available is the
 * approved budget minus spent until committed amounts are kept (#90); an expired award's leftover is gone, so it is
 * not here.
 */
export function fundsRows(list: EngagementSummary[], funds: AwardFunds[], today: Date): FundsRow[] {
  const by = new Map(funds.map((f) => [f.engagementId, f]))
  return list
    .flatMap((c) => {
      const f = by.get(c.id)
      const s = stateOf(c, today)
      if (!f || f.budget <= 0 || (s !== 'active' && s !== 'awarded')) return []
      const spent = cents(f.spent.reduce((t, n) => t + n, 0))
      const left = cents(f.budget - spent)
      return [{ c, budget: f.budget, spent, left, pct: (left / f.budget) * 100, funds: f }]
    })
    .sort((a, b) => a.left - b.left || a.c.name.localeCompare(b.c.name))
}

/** Under 10% left (#90): overspent awards too, with a negative amount; awards with no budget are never in `rows`. */
export const lowRows = (rows: FundsRow[]) =>
  rows.filter((r) => r.pct < LOW_PERCENT).sort((a, b) => a.pct - b.pct)

/**
 * The award dollars by stage (#90): what a proposal asked for (in application, or lost), what every other award was
 * awarded; each falls back on the other when it is all there is.
 */
export function stageTotals(
  list: EngagementSummary[],
  today: Date
): { state: AwardState; count: number; total: number }[] {
  return AWARD_STATES.map((state) => {
    const group = list.filter((c) => stateOf(c, today) === state)
    return {
      state,
      count: group.length,
      total: cents(
        group.reduce(
          (t, c) =>
            t +
            ((state === 'application' || state === 'lost'
              ? (c.requestedAmount ?? c.awardAmount)
              : amountOf(c)) ?? 0),
          0
        )
      ),
    }
  })
}

/** Every month of a period, 'YYYY-MM', from the start date's month to the end date's. */
export function periodMonths(start: string, end: string): string[] {
  const out: string[] = []
  const last = end.slice(0, 7)
  for (let m = start.slice(0, 7); m <= last; m = addMonths(m, 1)) out.push(m)
  return out
}

export interface FundsMonth {
  period: string
  /** The month's share of the budgets: each award's approved budget spread evenly over its months. */
  share: number
  /** What the counted months spent; null after the last counted month. */
  spent: number | null
}

/**
 * An award's share of its budget in one of its months: the budget spread evenly to the cent, the cents left over going
 * to its first months, so its shares add up to the budget exactly ($1,000 over three months: $333.34, $333.33, $333.33).
 */
export function shareOf(budget: number, months: string[], period: string): number {
  const j = months.indexOf(period)
  if (j < 0) return 0
  const total = Math.round(budget * 100)
  const base = Math.trunc(total / months.length)
  const left = total - base * months.length
  return (base + (j < Math.abs(left) ? Math.sign(left) : 0)) / 100
}

/**
 * Actual vs budget by month (#90) for the awards given, from the first award's start to the last one's end. There are
 * no monthly budgets (Chow, 2026-11-24), so a month's budget is its even share. An award with no dates has no months
 * to spread over: it is counted in `undated` and left out.
 */
export function monthsOf(rows: FundsRow[]): { months: FundsMonth[]; undated: number } {
  const dated = rows.filter((r) => r.c.periodStart && r.c.periodEnd)
  if (!dated.length) return { months: [], undated: rows.length }
  const spans = dated.map((r) => ({ r, months: periodMonths(r.c.periodStart!, r.c.periodEnd!) }))
  const first = spans.map((s) => s.months[0]).sort()[0]
  const end = spans
    .map((s) => s.months[s.months.length - 1])
    .sort()
    .reverse()[0]
  const last = dated
    .flatMap((r) => r.funds.counted)
    .sort()
    .reverse()[0]
  return {
    undated: rows.length - dated.length,
    months: periodMonths(first, end).map((period) => ({
      period,
      share: cents(spans.reduce((t, s) => t + shareOf(s.r.budget, s.months, period), 0)),
      // Only a month some award counted (closed or submitted): a draft before it is not spending of $0.
      spent:
        last && period <= last && dated.some((r) => r.funds.counted.includes(period))
          ? cents(
              dated.reduce((t, r) => {
                const i = r.funds.counted.indexOf(period)
                return t + (i < 0 ? 0 : r.funds.spent[i])
              }, 0)
            )
          : null,
    })),
  }
}
