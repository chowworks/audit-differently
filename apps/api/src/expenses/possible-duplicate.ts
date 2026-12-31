import { DUPLICATE_REASON_MAX, type SavedLineDto } from '@ad/types'

/**
 * One rule for a possible duplicate, in Import transactions and Month End Close alike (owner's decision, 2026-12-30): a
 * new expense line with the same day and amount (to a cent, as the books round a share) as a line already saved, whatever
 * the payee, since the books and a typed line seldom spell a payee the same way. Each screen compares with what the
 * other saved: Import with the lines Month End Close saved from the books, Month End Close with the lines typed or
 * imported. A possible duplicate is left out until a person keeps it with a reason, which goes on the line it writes.
 * Pure.
 */

/** The same amount, a cent either way. */
export const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.015

/** The first saved line with the same day and amount, or null. */
export function possibleDuplicate<S extends Pick<SavedLineDto, 'date' | 'amount'>>(
  row: { date: string; amount: number },
  saved: S[]
): S | null {
  return saved.find((x) => x.date === row.date && sameAmount(x.amount, row.amount)) ?? null
}

/** A person's reason for keeping one: trimmed, at most `DUPLICATE_REASON_MAX` characters; blank is no reason. */
export function cleanReason(given: unknown): string | null {
  return typeof given === 'string' && given.trim()
    ? given.trim().slice(0, DUPLICATE_REASON_MAX)
    : null
}
