import { awardWindow, MAX_GRACE_MONTHS, type AwardDates } from '@ad/types'
import { periodLabel, shortDate } from '@/lib/format'

const months = (n: number) => `${n} month${n === 1 ? '' : 's'}`

/**
 * What the award's dates give (#92): its start and end months and how many months, and with a grace period the months
 * activity is allowed in. Worked out from the form as it stands, so it changes as the dates do. Nothing until both
 * dates are set and the end is on or after the start.
 */
export function AwardWindowNote({
  dates,
  className = '',
}: {
  dates: AwardDates
  className?: string
}) {
  const w = awardWindow(dates)
  if (!w || w.end < w.start) return null
  const grace = w.graceMonthsBefore > 0 || w.graceMonthsAfter > 0
  return (
    <p className={`text-sm text-soft ${className}`}>
      {periodLabel(w.startPeriod)} to {periodLabel(w.endPeriod)}: {months(w.months)}.
      {grace && (
        <>
          {' '}
          With the grace period, activity counts from {periodLabel(w.allowedStartPeriod)} to{' '}
          {periodLabel(w.allowedEndPeriod)}: {months(w.allowedMonths)}.
        </>
      )}
    </p>
  )
}

/** A grace-period months field's value: a whole number from 0 to MAX_GRACE_MONTHS, or why it isn't. */
export const graceError = (n: number | null | undefined) =>
  n == null || (Number.isInteger(n) && n >= 0 && n <= MAX_GRACE_MONTHS)
    ? undefined
    : `Enter a whole number of months from 0 to ${MAX_GRACE_MONTHS}`

/** The award's dates in one line for an engagement's facts: "Jan 1, 2026 to Dec 31, 2026 · 12 months · grace …". */
export function awardDatesWords(c: AwardDates): string | null {
  const w = awardWindow(c)
  if (!w) return null
  const base = `${shortDate(`${w.start}T00:00:00Z`)} to ${shortDate(`${w.end}T00:00:00Z`)} · ${months(w.months)}`
  if (!w.graceMonthsBefore && !w.graceMonthsAfter) return base
  return `${base} · with grace, ${periodLabel(w.allowedStartPeriod)} to ${periodLabel(w.allowedEndPeriod)}`
}
