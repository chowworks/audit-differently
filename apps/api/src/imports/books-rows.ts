import { programKey, type BooksLineDto, type BooksSplitDto, type ProgramNames } from '@ad/types'
import type { AliasRow } from '../aliases/resolve'
import {
  booksTransactions,
  hasClassColumn,
  hasIdColumn,
  payrollRowClasses,
} from '../expenses/books'
import { allocationNote, planBooks } from '../expenses/books-plan'
import { csvLines, programIn, sheetLines } from '../payroll/payroll-details'

/**
 * Import transactions reads a books export the way Month End Close does (owner's decision, 2026-12-29): a QuickBooks
 * "Transaction List with Splits" with a class column goes through the same reader (`booksTransactions`) and plan
 * (`planBooks`), so a row of another program's class is not charged here, a pool held for sharing out is not charged
 * at all, and this program's share of a split bill or an allocation entry is saved as that share of the whole, as the
 * books allocate it. Any other file is imported as before.
 */

/** What the books say of one row of the file: by its row, as the import's table numbers it (from 1). */
export interface BooksRow {
  /** The books' line, for a row the books plan reads (a payroll row of another program has none). */
  line?: BooksLineDto
  /**
   * A payroll row the books charge to no program here, and why: another program's class, no class, or a pool held for
   * sharing out. Not charged here, as such an expense row is not.
   */
  payrollOff?: string
  /** This engagement's share of a shared cost: the whole, the split, and the words kept on the line. */
  share: { total: number; split: BooksSplitDto; note: string } | null
  /**
   * The line's key as Month End Close saves it (`Expense.booksKey`), less its month: only when the file has a
   * transaction ID column. Without one the books know a transaction by its date, type, number and payee, which two
   * purchases from one payee on one day can share, so the key names no single line.
   */
  key?: string
}

/**
 * Each row's class, by its row as the import's table numbers it, when the file is a books export with a class column:
 * whatever the workspace's program names say, so a row's fingerprint (`fingerprintsOf`) never depends on them, and a
 * payroll row's class counts as an expense row's does.
 */
export async function rowClassesOf(
  buffer: Buffer,
  fileName: string
): Promise<Map<number, string> | null> {
  try {
    const lines = (/\.xlsx$/i.test(fileName) ? await sheetLines(buffer) : csvLines(buffer)).filter(
      (l) => l.page === 1
    )
    if (!hasClassColumn(lines)) return null
    const out = new Map<number, string>()
    for (const t of booksTransactions(lines))
      for (const l of t.lines) if (l.page === 1) out.set(l.row, l.className)
    for (const r of payrollRowClasses(lines)) if (r.page === 1) out.set(r.row, r.className)
    return out
  } catch {
    return null
  }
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
  let payrollRows
  let ids = false
  try {
    // The first worksheet only, as the import's own table reads it (`xlsxGrid`): another sheet's rows are not imported,
    // so they must not join a transaction of this one.
    const lines = (/\.xlsx$/i.test(fileName) ? await sheetLines(buffer) : csvLines(buffer)).filter(
      (l) => l.page === 1
    )
    // A class column, even one left blank on every row: an unclassified row is then not this program's to charge.
    if (!hasClassColumn(lines)) return null
    transactions = booksTransactions(lines)
    ids = hasIdColumn(lines)
    payrollRows = payrollRowClasses(lines)
  } catch {
    return null
  }
  // This engagement's program, and whether a class is another's: a class naming no program of this one's is another's,
  // as the books plan reads an expense; no class, or a pool held for sharing out, says nothing and is read as before.
  const groups = programs.map((g, id) => ({ id, names: g.names }))
  // Every group that is this engagement's: the one linked to it, and any unlinked one named like it (as `known` reads it),
  // so the payroll reasons and the expense plan never disagree on which classes are its own.
  const own = new Set(
    programs.flatMap((g, i) =>
      g.engagementId === engagement.id ||
      (!g.engagementId && g.names.some((n) => programKey(n) === programKey(engagement.name)))
        ? [i]
        : []
    )
  )
  const another = (className: string) => {
    if (!className || /\ballocat/i.test(className)) return false
    const g = programIn(className, groups)
    return typeof g !== 'number' || !own.has(g)
  }
  const payrollOff = (className: string) =>
    !className.trim()
      ? 'No class in the books: they charge it to no program'
      : /\ballocat/i.test(className)
        ? `Held for sharing out ("${className}"): the books' allocation entry charges each program its share`
        : another(className)
          ? `Another program's class in the books ("${className}"): its payroll is that program's`
          : undefined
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
    // A row on a payroll account is payroll's to read, by its class like any other.
    const off = line.status === 'payroll-account' ? payrollOff(l.className) : undefined
    out.set(l.row, {
      line,
      share,
      ...(off ? { payrollOff: off } : {}),
      // Only a transaction the file gives its own ID: a blank ID cell falls back to date|type|number|payee, which two
      // purchases can share, so that row is only a possible duplicate.
      ...(ids && !line.transactionId.includes('|')
        ? { key: line.key.slice(line.key.indexOf(':')) }
        : {}),
    })
  })
  for (const r of payrollRows) {
    const off = r.page === 1 ? payrollOff(r.className) : undefined
    if (off) out.set(r.row, { share: null, payrollOff: off })
  }
  return out
}
