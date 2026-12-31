import { INITIAL_SYSTEM_VALUES, type SystemValues } from '@ad/types'
import { BodyReader } from '../core/body'

/** Who a link is for and until when, whatever it holds. */
export interface SharedLinkPerson {
  recipientName: string
  recipientEmail: string
  confirmPersonal: boolean
  /** When the link stops working: the owner's day, or the system setting's days from now. */
  until: Date
  /** The calendar day the owner picked in their own time zone ('YYYY-MM-DD'), when sent with an offset. */
  untilDay?: string
}

export interface SharedLinkInput extends SharedLinkPerson {
  from: string
  to: string
  items: string[]
}

export interface FunderLinkInput extends SharedLinkPerson {
  /** 'YYYY-MM', oldest first. */
  months: string[]
}

const SHAPE = /^\d{4}-\d{2}-\d{2}$/
/** A real calendar day, written YYYY-MM-DD (not 2026-13-01 or 2026-02-30). */
const DATE = {
  test: (d: string) => {
    if (!SHAPE.test(d)) return false
    const t = new Date(`${d}T00:00:00Z`)
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d
  },
}
// The domain's parts exclude '.', so the match never backtracks (the workspace invitation uses the same pattern).
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/
export const MAX_SHARED_ITEMS = 1000

export const MAX_SHARED_MONTHS = 120

/** Who the link is for and the owner's confirm tick; each problem noted on its own field. */
function personOf(r: BodyReader): Omit<SharedLinkPerson, 'until'> {
  const recipientName = (r.string('recipientName', { optional: true }) ?? '').trim()
  const recipientEmail = (r.string('recipientEmail', { optional: true }) ?? '').trim().toLowerCase()
  if (!recipientName)
    r.problem('recipientName', 'Enter the name of the person you are sharing with')
  else if (recipientName.length > 200) r.problem('recipientName', 'Keep the name to 200 characters')
  if (recipientEmail.length > 320 || !EMAIL.test(recipientEmail))
    r.problem('recipientEmail', 'Enter their email address: the code to open the link goes there')
  return {
    recipientName,
    recipientEmail,
    confirmPersonal: r.boolean('confirmPersonal', { optional: true }) ?? false,
  }
}

/** The calendar day in a timestamp with a local offset ('2027-01-06T23:59:59-05:00' -> '2027-01-06'). */
export function dayOfUntil(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined
  const raw = (body as { until?: unknown }).until
  if (typeof raw !== 'string') return undefined
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})T.*[+-]\d{2}:\d{2}$/)
  return m && DATE.test(m[1]) ? m[1] : undefined
}

/** The link's end: the owner's day, or the system setting's days from now. */
const untilOf = (r: BodyReader, now: number, limits: LinkDays): Date =>
  r.has('until') ? endOf(r, now, limits) : new Date(now + limits['shared-link-days'] * DAY)

/** A new link: who it is for, the date range and the transactions chosen. Every problem in one 400. */
export function parseSharedLinkBody(
  body: unknown,
  now = Date.now(),
  limits: LinkDays = INITIAL_SYSTEM_VALUES
): SharedLinkInput {
  const r = new BodyReader(body)
  const from = r.string('from', { optional: true }) ?? ''
  const to = r.string('to', { optional: true }) ?? ''
  const items = r.strings('items', { optional: true }) ?? []
  const person = personOf(r)
  if (!DATE.test(from)) r.problem('from', 'Choose the first date')
  if (!DATE.test(to)) r.problem('to', 'Choose the last date')
  if (DATE.test(from) && DATE.test(to) && from > to)
    r.problem('to', 'The last date is before the first')
  if (items.length === 0) r.problem('items', 'Choose at least one transaction')
  else if (items.length > MAX_SHARED_ITEMS)
    r.problem('items', `Share at most ${MAX_SHARED_ITEMS} transactions in one link`)
  else if (
    new Set(items).size !== items.length ||
    items.some((k) => !/^(expense|wex):[\w-]{1,64}$/.test(k))
  )
    r.problem('items', 'The transactions chosen are not ones this report lists')
  const until = untilOf(r, now, limits)
  r.done()
  const untilDay = dayOfUntil(body)
  return { ...person, until, ...(untilDay ? { untilDay } : {}), from, to, items }
}

/** A new funder link (#237): who it is for and the months it covers. Every problem in one 400. */
export function parseFunderLinkBody(
  body: unknown,
  now = Date.now(),
  limits: LinkDays = INITIAL_SYSTEM_VALUES
): FunderLinkInput {
  const r = new BodyReader(body)
  const months = r.strings('months', { optional: true }) ?? []
  const person = personOf(r)
  if (months.length === 0) r.problem('months', 'Choose at least one month')
  else if (months.length > MAX_SHARED_MONTHS)
    r.problem('months', `Share at most ${MAX_SHARED_MONTHS} months in one link`)
  else if (
    new Set(months).size !== months.length ||
    months.some((m) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(m))
  )
    r.problem('months', 'The months chosen are not ones this report lists')
  const until = untilOf(r, now, limits)
  r.done()
  const untilDay = dayOfUntil(body)
  return { ...person, until, ...(untilDay ? { untilDay } : {}), months: [...months].sort() }
}

/** The code the person typed: six digits. */
export function parseCodeBody(body: unknown): string {
  const r = new BodyReader(body)
  const code = (r.string('code', { optional: true }) ?? '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(code)) r.problem('code', 'Enter the 6-digit code from the email')
  r.done()
  return code
}

const DAY = 86_400_000

/** How long a new link lasts and how far ahead one may end: the system settings (Admin tools → System settings). */
export type LinkDays = Pick<SystemValues, 'shared-link-days' | 'shared-link-max-days'>

/**
 * The moment a link stops working, as the owner chose it (the end of the day they picked, in their own time zone):
 * after now and at most the system setting's days ahead. A problem is noted on `until`.
 */
function endOf(r: BodyReader, now: number, limits: LinkDays): Date {
  const most = limits['shared-link-max-days']
  const raw = r.string('until', { optional: true })
  const until = raw ? new Date(raw) : null
  if (!until || Number.isNaN(until.getTime()))
    r.problem('until', 'Choose the day the link stops working')
  else if (until.getTime() <= now) r.problem('until', 'Choose a day after today')
  // A day's grace on the limit, for the end of the chosen day in any time zone.
  else if (until.getTime() > now + (most + 1) * DAY)
    r.problem('until', `Choose a day at most ${most} days from today`)
  return until ?? new Date(now)
}

/** The new end of a link the owner extends (`endOf`). */
export function parseExtendBody(
  body: unknown,
  now = Date.now(),
  limits: LinkDays = INITIAL_SYSTEM_VALUES
): Date {
  const r = new BodyReader(body ?? {})
  const until = endOf(r, now, limits)
  r.done()
  return until
}
