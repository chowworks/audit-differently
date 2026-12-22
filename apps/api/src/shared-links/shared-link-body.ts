import { SHARED_LINK_EXTEND_DAYS } from '@ad/types'
import { BodyReader } from '../core/body'

export interface SharedLinkInput {
  recipientName: string
  recipientEmail: string
  from: string
  to: string
  items: string[]
  confirmPersonal: boolean
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const MAX_SHARED_ITEMS = 1000

/** A new link: who it is for, the date range and the transactions chosen. Every problem in one 400. */
export function parseSharedLinkBody(body: unknown): SharedLinkInput {
  const r = new BodyReader(body)
  const recipientName = (r.string('recipientName', { optional: true }) ?? '').trim()
  const recipientEmail = (r.string('recipientEmail', { optional: true }) ?? '').trim().toLowerCase()
  const from = r.string('from', { optional: true }) ?? ''
  const to = r.string('to', { optional: true }) ?? ''
  const items = r.strings('items', { optional: true }) ?? []
  const confirmPersonal = r.boolean('confirmPersonal', { optional: true }) ?? false
  if (!recipientName)
    r.problem('recipientName', 'Enter the name of the person you are sharing with')
  else if (recipientName.length > 200) r.problem('recipientName', 'Keep the name to 200 characters')
  if (!EMAIL.test(recipientEmail) || recipientEmail.length > 320)
    r.problem('recipientEmail', 'Enter their email address: the code to open the link goes there')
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
  r.done()
  return { recipientName, recipientEmail, from, to, items, confirmPersonal }
}

/** The code the person typed: six digits. */
export function parseCodeBody(body: unknown): string {
  const r = new BodyReader(body)
  const code = (r.string('code', { optional: true }) ?? '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(code)) r.problem('code', 'Enter the 6-digit code from the email')
  r.done()
  return code
}

/** How many days to extend a link by: one of SHARED_LINK_EXTEND_DAYS (7 when not given). */
export function parseExtendBody(body: unknown): number {
  const r = new BodyReader(body ?? {})
  const raw = r.numberLike('days', { optional: true })
  const days = raw === undefined || raw === null ? 7 : Number(raw)
  if (!(SHARED_LINK_EXTEND_DAYS as readonly number[]).includes(days))
    r.problem('days', `Choose ${SHARED_LINK_EXTEND_DAYS.join(', ')} days`)
  r.done()
  return days
}
