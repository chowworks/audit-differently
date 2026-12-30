import type { BooksBillInput, BooksDuplicateInput, BooksPaymentInput } from '@ad/types'
import { BodyReader } from '../core/body'

/*
 * The bodies of the month's expenses and File Management routes, with the type of each field checked. The service
 * asks for a missing field in plain words ("Name the bill by its transaction", "Choose the folder it goes to"), so a
 * missing field is let through here and that message is kept; a field of the wrong type is named here, with every
 * other one, in one 400.
 */

const OPTIONAL = { optional: true } as const

/** The body of a move (File Management's or the emailed documents inbox's Move to…): `{ to }`. */
export function parseMoveBody(body: unknown): { to?: string } {
  const r = new BodyReader(body)
  const to = r.string('to', OPTIONAL) ?? undefined
  r.done()
  return { to }
}

/** The body of a File Management rename: `{ name }`. */
export function parseRenameBody(body: unknown): { name?: string } {
  const r = new BodyReader(body)
  const name = r.string('name', OPTIONAL) ?? undefined
  r.done()
  return { name }
}

/** The form fields of a receipts upload: one bill's `transactionId`, or none for the month's bills. */
export function parseReceiptsBody(body: unknown): { transactionId?: string } {
  const r = new BodyReader(body)
  // A form field repeated arrives as a list, which is not one bill.
  const transactionId = r.string('transactionId', OPTIONAL) ?? undefined
  r.done()
  return { transactionId }
}

/** The body of PUT workspaces/:id/expenses/bills. The service asks for a missing period or bill in words. */
export function parseBillBody(body: unknown): BooksBillInput {
  const r = new BodyReader(body)
  const out: Partial<BooksBillInput> = {
    period: r.string('period', OPTIONAL) ?? undefined,
    transactionId: r.string('transactionId', OPTIONAL) ?? undefined,
  }
  // The service reads a missing or null documentId as no receipt, and a missing or null dropped as false.
  if (r.has('documentId'))
    out.documentId = r.string('documentId', { optional: true, nullable: true })
  const dropped = r.has('dropped') ? r.boolean('dropped', { nullable: true }) : undefined
  if (dropped != null) out.dropped = dropped
  r.done()
  return out as BooksBillInput
}

/**
 * The body of PUT workspaces/:id/expenses/payments: `payment` is a statement line, or null to match it again. The
 * service asks for a missing period or bill in words.
 */
export function parsePaymentBody(body: unknown): BooksPaymentInput {
  const r = new BodyReader(body)
  const out: Partial<BooksPaymentInput> = {
    period: r.string('period', OPTIONAL) ?? undefined,
    transactionId: r.string('transactionId', OPTIONAL) ?? undefined,
  }
  const payment = r.any('payment')
  if (payment === undefined || payment === null) out.payment = null
  else if (typeof payment !== 'object' || Array.isArray(payment))
    r.problem('payment', 'payment must be an object')
  else {
    // The service checks the values: a whole page number, a line of at most 2000 characters, one of the bill's lines.
    const line = payment as Record<string, unknown>
    if (typeof line.documentId !== 'string')
      r.problem('payment.documentId', 'payment.documentId must be text')
    if (typeof line.page !== 'number' || !Number.isFinite(line.page))
      r.problem('payment.page', 'payment.page must be a number')
    if (typeof line.text !== 'string') r.problem('payment.text', 'payment.text must be text')
    out.payment = line as BooksPaymentInput['payment']
  }
  r.done()
  return out as BooksPaymentInput
}

/** The body of PUT workspaces/:id/expenses/duplicates: `reason` keeps a possible duplicate, null leaves it out again. */
export function parseDuplicateBody(body: unknown): Partial<BooksDuplicateInput> {
  const r = new BodyReader(body)
  const out = {
    period: r.string('period', OPTIONAL) ?? undefined,
    transactionId: r.string('transactionId', OPTIONAL) ?? undefined,
    reason: r.string('reason', { optional: true, nullable: true }) ?? null,
  }
  r.done()
  return out
}
