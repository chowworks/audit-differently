import { cents, monthsBetween, type AwardFunds } from '@ad/types'
import type { LineSeries } from '@/components/SpendingLine'
import { paceOf } from '@/lib/forecast'

/**
 * The burn rate's Every award view (#90): each award's spending against its approved budget, drawn as the burn rate
 * draws a budget line, and the awards to watch. Counted as the burn rate counts: closed and submitted months only.
 */

export interface AwardRow {
  f: AwardFunds
  spent: number
  /** Approved budget minus spent: negative when it is spent past its budget. */
  left: number
  /** How much of its period is behind it at its last counted month, 0 to 1: where an even pace would be. */
  pace: number
  /** Over its budget, else ahead of, behind or on an even pace. */
  watch: 'over' | 'ahead' | 'behind' | 'on'
  /** How far ahead of or behind an even pace, for the row's words. */
  paceAmount: number
}

/**
 * How much of an award's period is behind it at its last counted month, 0 to 1: where an even pace would be, as the
 * burn rate page places it (#97). 0 without dates.
 */
export function awardPace(f: AwardFunds): number {
  const start = f.periodStart?.slice(0, 7)
  const end = f.periodEnd?.slice(0, 7)
  if (!start || !end) return 0
  const total = Math.max(0, monthsBetween(start, end))
  const last = f.counted[f.counted.length - 1] ?? start
  return total ? Math.min(1, Math.max(0, monthsBetween(start, last) / total)) : 0
}

/** The awards with an approved budget, least left first. */
export function awardRows(funds: AwardFunds[]): AwardRow[] {
  return funds
    .filter((f) => f.budget > 0)
    .map((f) => {
      const spent = cents(f.spent.reduce((t, n) => t + n, 0))
      const pace = awardPace(f)
      const p = paceOf(spent, f.budget, pace)
      return {
        f,
        spent,
        left: cents(f.budget - spent),
        pace,
        // Over budget counts once, as over, though it is also ahead of pace.
        watch: spent > f.budget ? ('over' as const) : p.kind,
        paceAmount: p.amount,
      }
    })
    .sort((a, b) => a.left - b.left || a.f.name.localeCompare(b.f.name))
}

/** The Awards to watch tile: every award off an even pace, by the rule its row's words use. */
export function watchCounts(rows: AwardRow[]): {
  total: number
  over: number
  ahead: number
  behind: number
} {
  const n = (k: AwardRow['watch']) => rows.filter((r) => r.watch === k).length
  const over = n('over')
  const ahead = n('ahead')
  const behind = n('behind')
  return { total: over + ahead + behind, over, ahead, behind }
}

/**
 * The line chart, as the burn rate draws a budget line: every dated award as one series and, when there are several,
 * "Every award" first, their spending added up by month against their budgets added up, from the first award's start
 * to the last one's end. An award with no dates has no months to draw: it is counted in `undated` and left out.
 */
export function lineSeries(rows: AwardRow[]): { series: LineSeries[]; undated: number } {
  const dated = rows.filter((r) => r.f.periodStart && r.f.periodEnd)
  const each: LineSeries[] = dated.map(({ f }) => ({
    id: f.engagementId,
    name: f.name,
    budget: f.budget,
    start: f.periodStart!.slice(0, 7),
    end: f.periodEnd!.slice(0, 7),
    endDate: f.periodEnd!,
    counted: f.counted,
    byMonth: f.spent,
  }))
  if (each.length < 2) return { series: each, undated: rows.length - dated.length }
  const counted = [...new Set(each.flatMap((s) => s.counted))].sort()
  const endDate = dated.map((r) => r.f.periodEnd!).sort()[dated.length - 1]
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

/** The awards the Overview's Accountant filter picks (#90): '' every one, 'none' the unassigned ones, else one person's. */
export function byAccountant(funds: AwardFunds[], accountant: string): AwardFunds[] {
  if (!accountant) return funds
  return funds.filter((f) =>
    accountant === 'none' ? f.accountant == null : f.accountant?.id === accountant
  )
}

/** A burn rate address, every award ('') or one, keeping the Accountant filter. */
export function burnRateTo(award: string, accountant: string): string {
  const q = accountant ? `?${new URLSearchParams({ accountant })}` : ''
  return `${award ? `/engagements/${award}/forecast` : '/burn-rate'}${q}`
}
