import { describe, expect, it } from 'vitest'
import type { ReportSummary } from '@ad/types'
import { auditorOnly, auditsIn, lastSubmitted, onFile, roleIn, type Memberships } from './auditor'

/** The rule the auditor's screens read (#186): fictional workspaces only. */
const seat = (workspaceId: string, role: Memberships[number]['role']) => ({
  workspaceId,
  workspaceName: `Workspace ${workspaceId}`,
  role,
})

describe('what an auditor sees', () => {
  it("reads the person's role in each workspace", () => {
    const m = [seat('ws-a', 'auditor'), seat('ws-b', 'owner')]
    expect(roleIn(m, 'ws-a')).toBe('auditor')
    expect(roleIn(m, 'ws-b')).toBe('owner')
    expect(roleIn(m, 'ws-c')).toBeNull()
    expect(roleIn(m, undefined)).toBeNull()
  })

  it('hides the working screens only in the workspaces the person audits', () => {
    const m = [seat('ws-a', 'auditor'), seat('ws-b', 'bookkeeper')]
    expect(auditsIn(m, 'ws-a')).toBe(true)
    expect(auditsIn(m, 'ws-b')).toBe(false)
    // A workspace they are not in is not theirs to audit either: the API answers not found there.
    expect(auditsIn(m, 'ws-c')).toBe(false)
  })

  it('takes away adding an engagement only from someone who audits every workspace they are in', () => {
    expect(auditorOnly([seat('ws-a', 'auditor'), seat('ws-b', 'auditor')])).toBe(true)
    expect(auditorOnly([seat('ws-a', 'auditor'), seat('ws-b', 'owner')])).toBe(false)
    expect(auditorOnly([seat('ws-a', 'bookkeeper')])).toBe(false)
    // No workspace yet: the app shows its own "not in a workspace" page, not an auditor's.
    expect(auditorOnly([])).toBe(false)
  })

  it('shows a record on file or documented as never issued, never one still missing', () => {
    expect(onFile({ done: true })).toBe(true)
    expect(onFile({ done: false, waived: true })).toBe(true)
    expect(onFile({ done: false })).toBe(false)
  })

  it('names the latest submitted month, whatever order the months come in', () => {
    const month = (period: string, status: ReportSummary['status']) =>
      ({
        period,
        status,
        submittedAt: status === 'submitted' ? `${period}-28` : null,
      }) as ReportSummary
    expect(
      lastSubmitted([month('2026-08', 'submitted'), month('2026-07', 'submitted')])?.period
    ).toBe('2026-08')
    expect(lastSubmitted([month('2026-07', 'submitted'), month('2026-09', 'draft')])?.period).toBe(
      '2026-07'
    )
    expect(lastSubmitted([month('2026-09', 'closed')])).toBeNull()
    expect(lastSubmitted([])).toBeNull()
  })
})
