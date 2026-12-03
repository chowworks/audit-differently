import type {
  PayLineLinkInput,
  PayrollSlot,
  WorkspacePayrollSaveInput,
  WorkspacePayrollStartInput,
} from '@ad/types'
import { BodyReader } from '../core/body'

/**
 * The request bodies of the workspace payroll routes (Month End Close's payroll match and its reconciliation), with
 * the type of each field checked so a wrong one is a 400 naming every problem, never a TypeError and a 500 (#107).
 * Types only: the service still checks the values (a mode, a slot, a reason's length, the program names' rules).
 */

/** PATCH /workspaces/:id/payroll: "Bookkeepers see staff payroll". */
export function parseSeeStaffPayrollBody(body: unknown): boolean {
  const r = new BodyReader(body)
  const on = r.boolean('bookkeepersSeeStaffPayroll')
  r.done()
  return on!
}

/** PUT /workspaces/:id/program-names: the list as the owner left it (each program checked by cleanProgramNames). */
export function parseProgramNamesBody(body: unknown): unknown[] {
  const r = new BodyReader(body)
  const programs = r.any('programs')
  if (programs === undefined) r.problem('programs', 'programs is required')
  else if (!Array.isArray(programs)) r.problem('programs', 'programs must be a list')
  r.done()
  return programs as unknown[]
}

/** POST /workspaces/:id/payroll/:period/match: Replace all (with how many files) or Add files. */
export function parseStartBody(body: unknown): WorkspacePayrollStartInput {
  const r = new BodyReader(body)
  const mode = r.string('mode', { optional: true }) as WorkspacePayrollStartInput['mode']
  const expected = r.any('expected')
  if (expected !== undefined && typeof expected !== 'number')
    r.problem('expected', 'expected must be a number')
  r.done()
  return { mode, expected: expected as number | undefined }
}

/** POST /workspaces/:id/payroll/lines/:lineId/link: the payroll item a pay is linked to. */
export function parseLinkBody(body: unknown): PayLineLinkInput {
  const r = new BodyReader(body)
  const target = r.string('target') as PayLineLinkInput['target']
  const id = r.string('id')
  r.done()
  return { target, id }
}

/** POST /workspaces/:id/payroll/lines/:lineId/not-funded: why the pay is not grant-funded. */
export function parseNotFundedBody(body: unknown): string {
  const r = new BodyReader(body)
  const reason = r.string('reason')
  r.done()
  return reason
}

/** POST /workspace-payroll-match/:runId/files: each file's kind, a form field sent once per file (one is text). */
export function parseFileKindsBody(body: unknown): string[] {
  const r = new BodyReader(body)
  const kinds = r.any('kinds')
  const list = kinds === undefined ? [] : Array.isArray(kinds) ? kinds : [kinds]
  if (!list.every((k) => typeof k === 'string')) r.problem('kinds', 'kinds must be text')
  r.done()
  return list as string[]
}

/** POST /workspace-payroll-match/:runId/staff: someone a register pays, added to the staff list. */
export function parseAddStaffBody(body: unknown): {
  name: string
  role: string | null
  engagementIds: string[]
} {
  const r = new BodyReader(body)
  const name = r.string('name')
  const role = r.string('role', { optional: true, nullable: true }) ?? null
  const engagementIds = r.strings('engagementIds', { optional: true, nullable: true }) ?? []
  r.done()
  return { name, role, engagementIds }
}

/**
 * POST /workspace-payroll-match/:runId/participants: someone a pay stub names, added to an engagement. The same
 * fields as adding a participant on the engagement (parseParticipantBody), and the engagement, checked together so
 * one try names every problem.
 */
export function parseAddParticipantBody(body: unknown): {
  engagementId: string
  participantId: string
  displayName: string
  enrollmentStatus?: string
  tags?: string[] | null
} {
  const r = new BodyReader(body)
  const engagementId = r.string('engagementId')
  const participantId = r.string('participantId')
  const displayName = r.string('displayName')
  const enrollmentStatus =
    r.string('enrollmentStatus', { optional: true, nullable: true }) ?? undefined
  const tags = r.strings('tags', { optional: true, nullable: true })
  r.done()
  return { engagementId, participantId, displayName, enrollmentStatus, tags }
}

/** POST /workspace-payroll-match/:runId/save: the proofs chosen by hand, and why locked months reopen. */
export function parseSaveBody(body: unknown): WorkspacePayrollSaveInput {
  const r = new BodyReader(body)
  const reopenReason = r.string('reopenReason', { optional: true, nullable: true }) ?? undefined
  const given = r.any('links')
  const links: WorkspacePayrollSaveInput['links'] = []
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
  r.done()
  return { links, reopenReason }
}
