import type { Me, ReportSummary, Role } from '@ad/types'
import type { RecordItem } from './workflow'

/**
 * What an auditor sees (#186, decisions on #134): the final report and the records it cites, never the work before it.
 * Pure helpers over the person's memberships, so the screens and their tests read the same rule.
 */
export type Memberships = Me['memberships']

/** The person's role in this workspace, or null when they are not in it. */
export const roleIn = (memberships: Memberships, workspaceId: string | undefined): Role | null =>
  memberships.find((m) => m.workspaceId === workspaceId)?.role ?? null

/** Whether the person is an auditor of this workspace: its screens show only submitted work. */
export const auditsIn = (memberships: Memberships, workspaceId: string | undefined): boolean =>
  roleIn(memberships, workspaceId) === 'auditor'

/** Whether the person audits every workspace they are in: nothing for them to add or work on anywhere. */
export const auditorOnly = (memberships: Memberships): boolean =>
  memberships.length > 0 && memberships.every((m) => m.role === 'auditor')

/** A record an auditor is shown: one on file, or a documented absence (a waiver), never one still missing (#186). */
export const onFile = (r: Pick<RecordItem, 'done' | 'waived'>): boolean => r.done || !!r.waived

/** The latest month submitted to the funder, or null when none is yet: an auditor's cards and table name it (#186). */
export const lastSubmitted = (reports: ReportSummary[]): ReportSummary | null =>
  reports
    .filter((r) => r.status === 'submitted')
    .reduce<ReportSummary | null>((a, r) => (!a || r.period > a.period ? r : a), null)
