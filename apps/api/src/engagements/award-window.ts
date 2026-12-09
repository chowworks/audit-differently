import { awardWindow, type AwardWindow } from '@ad/types'

/** An engagement row's award dates, as Prisma reads them. */
export interface AwardRow {
  periodStart: Date | null
  periodEnd: Date | null
  graceBefore: number
  graceBeforeUnit: string
  graceAfter: number
  graceAfterUnit: string
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)

/** The award's window (#92), or null until both dates are set. */
export const windowOf = (e: AwardRow): AwardWindow | null =>
  awardWindow({
    periodStart: day(e.periodStart),
    periodEnd: day(e.periodEnd),
    graceBefore: e.graceBefore,
    graceBeforeUnit: e.graceBeforeUnit,
    graceAfter: e.graceAfter,
    graceAfterUnit: e.graceAfterUnit,
  })

/** The first and last day activity is allowed on (YYYY-MM-DD): each date set, extended by its side's grace period. */
export function allowedDays(e: AwardRow): { start: string | null; end: string | null } {
  const start = day(e.periodStart)
  const end = day(e.periodEnd)
  // A date alone is extended as if the other were the same day: awardWindow needs both.
  const w = (a: string, b: string) =>
    windowOf({ ...e, periodStart: new Date(a), periodEnd: new Date(b) })!
  return {
    start: start ? w(start, start).allowedStart : null,
    end: end ? w(end, end).allowedEnd : null,
  }
}
