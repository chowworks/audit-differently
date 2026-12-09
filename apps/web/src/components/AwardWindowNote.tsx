import { awardWindow, MAX_GRACE_MONTHS, type AwardDates } from '@ad/types'
import { periodLabel, shortDate } from '@/lib/format'
import { Field, inputClass } from '@/components/ui'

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

type GraceKey = 'graceMonthsBefore' | 'graceMonthsAfter'

/**
 * The grace period's two fields and what the dates give, under the award's Starts and Ends (#92). The same on the
 * engagement's Details, the new engagement's contract step and the review of documents read for it.
 */
export function GraceFields({
  form,
  set,
  errors = {},
}: {
  form: AwardDates
  set: (k: GraceKey, v: number) => void
  errors?: Partial<Record<GraceKey, string>>
}) {
  const field = (k: GraceKey, label: string) => (
    <Field
      label={label}
      hint="Optional. Activity in these months counts as the award's."
      error={errors[k]}
    >
      <input
        type="number"
        min="0"
        max={MAX_GRACE_MONTHS}
        className={inputClass}
        value={form[k] ?? 0}
        onChange={(e) => set(k, e.target.value === '' ? 0 : Number(e.target.value))}
      />
    </Field>
  )
  return (
    <>
      {field('graceMonthsBefore', 'Grace months before the start')}
      {field('graceMonthsAfter', 'Grace months after the end')}
      <AwardWindowNote dates={form} className="sm:col-span-2" />
    </>
  )
}
