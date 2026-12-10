import {
  awardWindow,
  graceWords,
  MAX_GRACE,
  type AwardDates,
  type EngagementInput,
  type GraceUnit,
} from '@ad/types'
import { periodLabel, shortDate } from '@/lib/format'
import { Field, inputClass } from '@/components/ui'

const months = (n: number) => `${n} month${n === 1 ? '' : 's'}`
const dayWords = (d: string) => shortDate(`${d}T00:00:00Z`)

/**
 * What the award's dates give (#92): its start and end months and how many months, and with a grace period the dates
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
  // A grace value out of range (typed past the field's max) is shown beside its field; working out dates from it
  // could throw, so nothing is shown until it is fixed.
  if (
    graceError(dates.graceBefore, dates.graceBeforeUnit) ||
    graceError(dates.graceAfter, dates.graceAfterUnit)
  )
    return null
  const w = awardWindow(dates)
  if (!w || w.end < w.start) return null
  const grace = w.graceBefore > 0 || w.graceAfter > 0
  return (
    <p className={`text-sm text-soft ${className}`}>
      {periodLabel(w.startPeriod)} to {periodLabel(w.endPeriod)}: {months(w.months)}.
      {grace && (
        <>
          {' '}
          With the grace period, activity counts from {dayWords(w.allowedStart)} to{' '}
          {dayWords(w.allowedEnd)}: {months(w.allowedMonths)}.
        </>
      )}
    </p>
  )
}

/** A grace-period field's value: a whole number from 0 to its unit's most, or why it isn't. */
export const graceError = (
  n: number | null | undefined,
  unit: GraceUnit | string | null | undefined
) => {
  const max = MAX_GRACE[unit === 'days' ? 'days' : 'months']
  return n == null || (Number.isInteger(n) && n >= 0 && n <= max)
    ? undefined
    : `Enter a whole number of ${unit === 'days' ? 'days' : 'months'} from 0 to ${max}`
}

/** The award's dates in one line for an engagement's facts: "Jan 1, 2026 to Dec 31, 2026 · 12 months · grace …". */
export function awardDatesWords(c: AwardDates): string | null {
  const w = awardWindow(c)
  if (!w) return null
  const base = `${shortDate(`${w.start}T00:00:00Z`)} to ${shortDate(`${w.end}T00:00:00Z`)} · ${months(w.months)}`
  if (!w.graceBefore && !w.graceAfter) return base
  const sides = [
    w.graceBefore ? `${graceWords(w.graceBefore, w.graceBeforeUnit)} before` : null,
    w.graceAfter ? `${graceWords(w.graceAfter, w.graceAfterUnit)} after` : null,
  ].filter(Boolean)
  return `${base} · grace ${sides.join(', ')}: ${dayWords(w.allowedStart)} to ${dayWords(w.allowedEnd)}`
}

type GraceKey = 'graceBefore' | 'graceAfter'

/**
 * The grace period's two fields, each a count with Days or Months beside it, and what the dates give, under the
 * award's Starts and Ends (#92). Optional: 0 means none. The same on the engagement's Details, the new engagement's
 * contract step and the review of documents read for it.
 */
export function GraceFields({
  form,
  set,
  errors = {},
}: {
  form: AwardDates
  set: <K extends keyof EngagementInput>(k: K, v: EngagementInput[K]) => void
  errors?: Partial<Record<GraceKey, string>>
}) {
  const field = (k: GraceKey, label: string) => {
    const uk = k === 'graceBefore' ? ('graceBeforeUnit' as const) : ('graceAfterUnit' as const)
    const unit: GraceUnit = form[uk] === 'days' ? 'days' : 'months'
    return (
      <Field label={label} hint="Optional. Leave at 0 for none." error={errors[k]}>
        <div className="flex gap-2">
          <input
            type="number"
            min="0"
            max={MAX_GRACE[unit]}
            aria-label={label}
            className={`${inputClass} w-28`}
            value={form[k] ?? 0}
            onChange={(e) => set(k, e.target.value === '' ? 0 : Number(e.target.value))}
          />
          <select
            aria-label={`${label}, in`}
            className={`${inputClass} w-32`}
            value={unit}
            onChange={(e) => set(uk, e.target.value as GraceUnit)}
          >
            <option value="days">Days</option>
            <option value="months">Months</option>
          </select>
        </div>
      </Field>
    )
  }
  return (
    <>
      {field('graceBefore', 'Grace period before the start')}
      {field('graceAfter', 'Grace period after the end')}
      <AwardWindowNote dates={form} className="sm:col-span-2" />
    </>
  )
}
