import type { ReceiptInput } from '@ad/types'
import { BodyReader } from '../core/body'

/**
 * The request bodies of a month's receipt routes, with the type of each field checked so a wrong one is a 400 naming
 * every problem, never a TypeError and a 500 (#107). Types only: the service still checks the values (the kind, an
 * amount's range, the date's form, the vendor's length).
 */

/** POST /reports/:id/receipts: the form's fields beside the files ("true" when the person ticked AI). */
export function parseUploadBody(body: unknown): { kind?: string; ai: boolean } {
  const r = new BodyReader(body)
  const kind = r.string('kind', { optional: true }) ?? undefined
  const ai = r.string('ai', { optional: true }) === 'true'
  r.done()
  return { kind, ai }
}

/** PATCH /receipts/:id: the amount, date and vendor as the person typed them (null or left out clears one). */
export function parseReceiptBody(body: unknown): ReceiptInput {
  const r = new BodyReader(body)
  const allow = { optional: true, nullable: true }
  const amount = r.numberLike('amount', allow) ?? null
  // Left out, the date and vendor stay as they are: a correction of the amount alone sends only the amount.
  const date = r.string('date', allow)
  const vendor = r.string('vendor', allow)
  const reportId = r.string('reportId', { optional: true })
  r.done()
  // The amount is a number, or text the service turns into one ('' for none), as the form has always sent.
  return {
    amount: amount as number | null,
    ...(date !== undefined ? { date } : {}),
    ...(vendor !== undefined ? { vendor } : {}),
    ...(reportId ? { reportId } : {}),
  }
}

/** POST /receipts/:id/match: the expense the receipt proves. */
export function parseMatchBody(body: unknown): string {
  const r = new BodyReader(body)
  const expenseId = r.string('expenseId')
  r.done()
  return expenseId
}

/** POST /receipts/:id/dismiss: not for this grant (true), or brought back to match (false). */
export function parseDismissBody(body: unknown): boolean {
  const r = new BodyReader(body)
  const dismissed = r.boolean('dismissed')
  r.done()
  return dismissed!
}
