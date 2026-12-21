import {
  AWARD_STATES,
  cents,
  monthsBetween,
  type AwardFunds,
  type AwardState,
  type EngagementSummary,
} from '@ad/types'
import { amountOf, stateOf } from '@/lib/portfolio'
import type { LineSeries } from '@/components/SpendingLine'

/**
 * The Funds and budgets page (#90, D-02): what each award has left, its spending to date against its budget and the
 * award dollars by stage. The page's charts and tables all count with these.
 */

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

/** An award's row: its approved budget and what it has spent; none when it has no approved budget. */
function rowOf(c: EngagementSummary, f: AwardFunds | undefined): FundsRow[] {
  if (!f || f.budget <= 0) return []
  const spent = cents(f.spent.reduce((t, n) => t + n, 0))
  const left = cents(f.budget - spent)
  return [{ c, budget: f.budget, spent, left, pct: (left / f.budget) * 100, funds: f }]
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
      const s = stateOf(c, today)
      return s === 'active' || s === 'awarded' ? rowOf(c, by.get(c.id)) : []
    })
    .sort((a, b) => a.left - b.left || a.c.name.localeCompare(b.c.name))
}

/**
 * The awards to compare with their budget: every one with an approved budget that was awarded, expired ones
 * included, since their months were spent; never one in application or lost.
 */
export function budgetRows(
  list: EngagementSummary[],
  funds: AwardFunds[],
  today: Date
): FundsRow[] {
  const by = new Map(funds.map((f) => [f.engagementId, f]))
  return list.flatMap((c) => {
    const s = stateOf(c, today)
    return s === 'application' || s === 'lost' ? [] : rowOf(c, by.get(c.id))
  })
}

/**
 * How much of an award's period is behind it at its last counted month, 0 to 1: where an even pace would be, as the
 * burn rate page places it (#97). 0 without dates.
 */
export function awardPace(r: FundsRow): number {
  const start = r.c.periodStart?.slice(0, 7)
  const end = r.c.periodEnd?.slice(0, 7)
  if (!start || !end) return 0
  const total = Math.max(0, monthsBetween(start, end))
  const last = r.funds.counted[r.funds.counted.length - 1] ?? start
  return total ? Math.min(1, Math.max(0, monthsBetween(start, last) / total)) : 0
}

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

/**
 * Actual vs budget (#90), drawn as the burn rate's line chart draws a budget line: every dated award as one series,
 * and, when there are several, "Every award" first, their spending added up by month against their budgets added up,
 * from the first award's start to the last one's end. An award with no dates has no months to draw: it is counted in
 * `undated` and left out.
 */
export function lineSeries(rows: FundsRow[]): { series: LineSeries[]; undated: number } {
  const dated = rows.filter((r) => r.c.periodStart && r.c.periodEnd)
  const each: LineSeries[] = dated.map((r) => ({
    id: r.c.id,
    name: r.c.name,
    budget: r.budget,
    start: r.c.periodStart!.slice(0, 7),
    end: r.c.periodEnd!.slice(0, 7),
    endDate: r.c.periodEnd!,
    counted: r.funds.counted,
    byMonth: r.funds.spent,
  }))
  if (each.length < 2) return { series: each, undated: rows.length - dated.length }
  const counted = [...new Set(each.flatMap((s) => s.counted))].sort()
  const endDate = dated.map((r) => r.c.periodEnd!).sort()[dated.length - 1]
  const all: LineSeries = {
    id: 'all',
    name: 'Every award',
    budget: cents(each.reduce((t, s) => t + s.budget, 0)),
    start: each.map((s) => s.start).sort()[0],
    end: endDate.slice(0, 7),
    endDate,
    counted,
    byMonth: counted.map((m) =>
      cents(each.reduce((t, s) => t + (s.byMonth[s.counted.indexOf(m)] ?? 0), 0))
    ),
  }
  return { series: [all, ...each], undated: rows.length - dated.length }
}
