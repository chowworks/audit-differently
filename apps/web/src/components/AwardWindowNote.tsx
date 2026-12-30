import {
  SYSTEM_SETTINGS,
  awardWindow,
  graceWords,
  type AwardDates,
  type EngagementInput,
} from '@ad/types'
import { useSystemValues } from '@/hooks/useSystemValues'
import { periodLabel, shortDate } from '@/lib/format'
import { Field, inputClass } from '@/components/ui'

const months = (n: number) => `${n} month${n === 1 ? '' : 's'}`
const dayWords = (d: string) => shortDate(`${d}T00:00:00Z`)

/**
 * What the award's dates give (#92): its start and end months and how many months, and with a grace period the dates
 * a transaction may carry. Worked out from the form as it stands, so it changes as the dates do. Nothing until both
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
  // could throw, so nothing is shown until it is fixed. Against the highest the setting allows, not the setting in force:
  // a value saved before the setting was lowered is still the award's.
  const most = SYSTEM_SETTINGS['max-grace-days'].max
  if (graceError(dates.graceBefore, most) || graceError(dates.graceAfter, most)) return null
  const w = awardWindow(dates)
  if (!w || w.end < w.start) return null
  const grace = w.graceBefore > 0 || w.graceAfter > 0
  return (
    <p className={`text-sm text-soft ${className}`}>
      {periodLabel(w.startPeriod)} to {periodLabel(w.endPeriod)}: {months(w.months)}.
      {grace && (
        <>
          {' '}
          Expenses and proof dated {dayWords(w.allowedStart)} to {dayWords(w.allowedEnd)} count,
          filed in the first or last month. No months are added.
        </>
      )}
    </p>
  )
}

/** A grace-period field's value: whole days from 0 to `most` (the system setting), or why it isn't. */
export const graceError = (n: number | null | undefined, most: number) =>
  n == null || (Number.isInteger(n) && n >= 0 && n <= most)
    ? undefined
    : `Enter a whole number of days from 0 to ${most}`

/** The award's dates in one line for an engagement's facts: "Jan 1, 2026 to Dec 31, 2026 · 12 months · grace …". */
export function awardDatesWords(c: AwardDates): string | null {
  const w = awardWindow(c)
  if (!w) return null
  const base = `${shortDate(`${w.start}T00:00:00Z`)} to ${shortDate(`${w.end}T00:00:00Z`)} · ${months(w.months)}`
  if (!w.graceBefore && !w.graceAfter) return base
  const sides = [
    w.graceBefore ? `${graceWords(w.graceBefore)} before` : null,
    w.graceAfter ? `${graceWords(w.graceAfter)} after` : null,
  ].filter(Boolean)
  return `${base} · grace ${sides.join(', ')}`
}

type GraceKey = 'graceBefore' | 'graceAfter'

/**
 * The grace period's two fields, in days, and what the dates give, under the award's Starts and Ends (#92). Optional:
 * 0 means none. The same on the engagement's Details, the new engagement's contract step and the review of documents
 * read for it.
 */
export function GraceFields({
  form,
  set,
  errors = {},
  saved,
}: {
  form: AwardDates
  set: <K extends keyof EngagementInput>(k: K, v: EngagementInput[K]) => void
  errors?: Partial<Record<GraceKey, string>>
  /** The award's saved values: one above a limit lowered since is still allowed, so the form still saves. */
  saved?: Partial<Record<GraceKey, number>>
}) {
  const most = useSystemValues()['max-grace-days']
  const field = (k: GraceKey, label: string) => (
    <Field
      label={label}
      hint={`Optional, up to ${most} days. Only for matching expenses and proof.`}
      error={errors[k]}
    >
      <input
        type="number"
        min="0"
        max={Math.max(most, saved?.[k] ?? 0)}
        className={inputClass}
        value={form[k] ?? 0}
        onChange={(e) => set(k, e.target.value === '' ? 0 : Number(e.target.value))}
      />
    </Field>
  )
  return (
    <>
      {field('graceBefore', 'Grace days before the start')}
      {field('graceAfter', 'Grace days after the end')}
      <AwardWindowNote dates={form} className="sm:col-span-2" />
    </>
  )
}
