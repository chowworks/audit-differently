import { awardWindow, shiftDays, type AwardWindow } from '@ad/types'

/** An engagement row's award dates, as Prisma reads them. */
export interface AwardRow {
  periodStart: Date | null
  periodEnd: Date | null
  graceBefore: number
  graceAfter: number
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)

/** The award's window (#92), or null until both dates are set. */
export const windowOf = (e: AwardRow): AwardWindow | null =>
  awardWindow({
    periodStart: day(e.periodStart),
    periodEnd: day(e.periodEnd),
    graceBefore: e.graceBefore,
    graceAfter: e.graceAfter,
  })

/** The first and last day activity is allowed on (YYYY-MM-DD): each date set, extended by its side's grace period. */
export function allowedDays(e: AwardRow): { start: string | null; end: string | null } {
  const start = day(e.periodStart)
  const end = day(e.periodEnd)
  return {
    start: start ? shiftDays(start, -e.graceBefore) : null,
    end: end ? shiftDays(end, e.graceAfter) : null,
  }
}
