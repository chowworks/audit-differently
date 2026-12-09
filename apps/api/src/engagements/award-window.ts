import { awardWindow, shiftMonths, type AwardWindow } from '@ad/types'

/** An engagement row's award dates, as Prisma reads them. */
export interface AwardRow {
  periodStart: Date | null
  periodEnd: Date | null
  graceMonthsBefore: number
  graceMonthsAfter: number
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)

/** The award's window (#92), or null until both dates are set. */
export const windowOf = (e: AwardRow): AwardWindow | null =>
  awardWindow({
    periodStart: day(e.periodStart),
    periodEnd: day(e.periodEnd),
    graceMonthsBefore: e.graceMonthsBefore,
    graceMonthsAfter: e.graceMonthsAfter,
  })

/** The first and last day activity is allowed on (YYYY-MM-DD): each date set, extended by its grace months. */
export function allowedDays(e: AwardRow): { start: string | null; end: string | null } {
  const start = day(e.periodStart)
  const end = day(e.periodEnd)
  return {
    start: start && e.graceMonthsBefore ? shiftMonths(start, -e.graceMonthsBefore) : start,
    end: end && e.graceMonthsAfter ? shiftMonths(end, e.graceMonthsAfter) : end,
  }
}
