import type { StatementLinkInput, StatementMark } from '@ad/types'
import { BodyReader } from '../core/body'

/**
 * The request bodies of a month's payroll proof routes (the bookkeeper's, per engagement), with the type of each field
 * checked so a wrong one is a 400 naming every problem at once (#107). Types only: the service still checks the
 * values (each file's kind, that the files are this month's, the box's page and size in cleanMark).
 */

/** POST /reports/:id/payroll-documents: each file's kind, a form field sent once per file (one is text). */
export function parsePayrollKindsBody(body: unknown): string[] {
  const r = new BodyReader(body)
  const kinds = r.any('kinds')
  const list = kinds === undefined ? [] : Array.isArray(kinds) ? kinds : [kinds]
  if (!list.every((k) => typeof k === 'string')) r.problem('kinds', 'kinds must be text')
  r.done()
  return list as string[]
}

/** POST /reports/:id/payroll-documents/replace: the month's payroll files to replace. */
export function parseReplaceBody(body: unknown): string[] {
  const r = new BodyReader(body)
  const ids = r.strings('documentIds')
  r.done()
  return ids ?? []
}

/**
 * PUT /payroll/:target/:id/statement: the bank statement and the box around the item's line on it. Every field of
 * the box is checked here so one try names every problem; cleanMark still checks its values (a page from 1, a box
 * with some width and height).
 */
export function parseStatementLinkBody(body: unknown): StatementLinkInput {
  const r = new BodyReader(body)
  const documentId = r.string('documentId')
  const mark = r.any('mark')
  if (mark === undefined) r.problem('mark', 'mark is required')
  else if (typeof mark !== 'object' || mark === null || Array.isArray(mark))
    r.problem('mark', 'mark must be an object')
  else {
    const box = mark as Record<string, unknown>
    for (const k of ['page', 'x', 'y', 'width', 'height'] as const)
      if (typeof box[k] !== 'number' || !Number.isFinite(box[k]))
        r.problem(`mark.${k}`, `mark.${k} must be a number`)
    if (box.text != null && typeof box.text !== 'string')
      r.problem('mark.text', 'mark.text must be text')
  }
  r.done()
  return { documentId, mark: mark as StatementMark }
}
