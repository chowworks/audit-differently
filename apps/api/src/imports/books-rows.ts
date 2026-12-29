import { programKey, type BooksLineDto, type BooksSplitDto, type ProgramNames } from '@ad/types'
import type { AliasRow } from '../aliases/resolve'
import { booksTransactions } from '../expenses/books'
import { allocationNote, planBooks } from '../expenses/books-plan'
import { csvLines, sheetLines } from '../payroll/payroll-details'

/**
 * Import transactions reads a books export the way Month End Close does (owner's decision, 2026-12-29): a QuickBooks
 * "Transaction List with Splits" with a class column goes through the same reader (`booksTransactions`) and plan
 * (`planBooks`), so a row of another program's class is not charged here, a pool held for sharing out is not charged
 * at all, and this program's share of a split bill or an allocation entry is saved as that share of the whole, as the
 * books allocate it. Any other file is imported as before.
 */

/** What the books say of one row of the file: by its row, as the import's table numbers it (from 1). */
export interface BooksRow {
  line: BooksLineDto
  /** This engagement's share of a shared cost: the whole, the split, and the words kept on the line. */
  share: { total: number; split: BooksSplitDto; note: string } | null
}

/** The file's rows as the books read them, or null when it is not a books export with a class column. */
export async function booksRowsOf(
  buffer: Buffer,
  fileName: string,
  engagement: { id: string; name: string },
  programs: ProgramNames[],
  aliases: AliasRow[]
): Promise<Map<number, BooksRow> | null> {
  // Only where the workspace's program names say which program this engagement is, as Month End Close needs them: a
  // class can then be told to be this program's or another's. Without them the file is imported as before.
  const known = programs.some(
    (g) =>
      g.engagementId === engagement.id ||
      (!g.engagementId && g.names.some((n) => programKey(n) === programKey(engagement.name)))
  )
  if (!known) return null
  let transactions
  try {
    const lines = /\.xlsx$/i.test(fileName) ? await sheetLines(buffer) : csvLines(buffer)
    transactions = booksTransactions(lines)
  } catch {
    return null
  }
  if (!transactions.some((t) => t.lines.some((l) => l.className.trim()))) return null
  const planned = planBooks({
    period: '0000-00',
    transactions,
    programs,
    // Its dates, months and budget lines are the import's to check, as for any file: here only its program counts.
    engagements: [
      {
        id: engagement.id,
        name: engagement.name,
        periodStart: null,
        periodEnd: null,
        budgetLines: [],
        months: [],
      },
    ],
    aliases,
    existing: [],
  })
  // `planBooks` gives one line per line of each transaction, in order: so the n-th is the n-th line read.
  const read = transactions.flatMap((t) => t.lines)
  const out = new Map<number, BooksRow>()
  planned.forEach((line, i) => {
    const l = read[i]!
    if (l.page !== 1) return
    const share =
      line.engagementId === engagement.id && line.allocation && line.split
        ? { total: line.allocation.total, split: line.split, note: allocationNote(line)! }
        : null
    out.set(l.row, { line, share })
  })
  return out
}
