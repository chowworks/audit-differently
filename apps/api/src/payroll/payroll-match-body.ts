import type { PayrollMatchSaveInput, PayrollSlot } from '@ad/types'
import { BodyReader } from '../core/body'

/**
 * The request bodies of the bookkeeper's "Match payroll & timecards" wizard (one engagement's month), with the type of
 * each field checked so a wrong one is a 400 naming every problem at once (#107). Types only: the service still checks
 * the values (each file's kind, that an item is this month's, that a proof fits its slot).
 */

/** POST /reports/:id/payroll-match: start a match; `replace` when "Replace them" is ticked. */
export function parseMatchStartBody(body: unknown): boolean {
  const r = new BodyReader(body)
  const replace = r.boolean('replace', { optional: true })
  r.done()
  return replace === true
}

/** POST /payroll-match/:runId/files: each file's kind, a form field sent once per file (one is text). */
export function parseMatchKindsBody(body: unknown): string[] {
  const r = new BodyReader(body)
  const kinds = r.any('kinds')
  const list = kinds === undefined ? [] : Array.isArray(kinds) ? kinds : [kinds]
  if (!list.every((k) => typeof k === 'string')) r.problem('kinds', 'kinds must be text')
  r.done()
  return list as string[]
}

/** POST /payroll-match/:runId/save: the proofs chosen by hand, each a payroll item, a slot and a file of the zip. */
export function parseMatchSaveBody(body: unknown): PayrollMatchSaveInput {
  const r = new BodyReader(body)
  const links = readMatchLinks(r)
  r.done()
  return { links }
}

/**
 * The `links` of a Save, read the same for both payroll match screens: the workspace match's Save sends these too
 * (parseSaveBody), with its reopen reason beside them.
 */
export function readMatchLinks(r: BodyReader): PayrollMatchSaveInput['links'] {
  const given = r.any('links')
  const links: PayrollMatchSaveInput['links'] = []
  if (given !== undefined && given !== null && !Array.isArray(given))
    r.problem('links', 'links must be a list')
  else if (Array.isArray(given))
    given.forEach((item: unknown, i) => {
      const at = `links[${i}]`
      if (typeof item !== 'object' || item === null || Array.isArray(item)) {
        r.problem(at, `${at} must be an object`)
        return
      }
      const link = item as Record<string, unknown>
      let ok = true
      for (const k of ['target', 'id', 'slot', 'fileId'] as const)
        if (typeof link[k] !== 'string') {
          r.problem(`${at}.${k}`, `${at}.${k} must be text`)
          ok = false
        }
      if (ok)
        links.push({
          target: link.target as 'expense' | 'wex',
          id: link.id as string,
          slot: link.slot as PayrollSlot,
          fileId: link.fileId as string,
        })
    })
  return links
}
