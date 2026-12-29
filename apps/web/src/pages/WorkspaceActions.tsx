import type { ReceiptsInboxDto, StaffListDto, WorkspacePayrollPeriodDto } from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import { periodLabel } from '@/lib/format'

/** One thing only an owner can do, waiting on them now. */
export interface OwnerAction {
  key: string
  icon: string
  /** What is waiting, in a few words: "2 emailed receipts to file". */
  title: string
  /** One line on why it matters. */
  line: string
  count: number
  action: string
  href: string
}

const thisMonth = () => new Date().toISOString().slice(0, 7)

/**
 * What waits on the workspace's owners: emailed documents to file, engagements with nobody tagged, and (when
 * bookkeepers don't see staff payroll) a finished month whose payroll files aren't in yet. Nothing when all is done.
 */
export function useOwnerActions(workspaceId: string, bookkeepersSeeStaffPayroll: boolean) {
  const { data: inbox } = useLoad<ReceiptsInboxDto>(`/workspaces/${workspaceId}/receipts-inbox`)
  const { data: staff } = useLoad<StaffListDto>(`/workspaces/${workspaceId}/staff`)
  const { data: periods } = useLoad<WorkspacePayrollPeriodDto[]>(
    bookkeepersSeeStaffPayroll ? null : `/workspaces/${workspaceId}/payroll`
  )
  const actions: OwnerAction[] = []
  const toFile = (inbox?.items ?? []).filter((r) => r.status === 'unmatched')
  if (toFile.length)
    actions.push({
      key: 'receipts',
      icon: '✉️',
      title: `${toFile.length} emailed ${toFile.length === 1 ? 'document' : 'documents'} to file`,
      line: "Sent to the workspace's address; say what each is and where it goes.",
      count: toFile.length,
      action: 'File them',
      href: `/workspaces/${workspaceId}/files`,
    })
  const failed = (inbox?.items ?? []).filter((r) => r.status === 'failed')
  if (failed.length)
    actions.push({
      key: 'receipts-failed',
      icon: '🔄',
      title: `${failed.length} emailed ${failed.length === 1 ? "document didn't" : "documents didn't"} go through`,
      line: "The email provider didn't answer. Run it again, or dismiss it if it's not needed.",
      count: failed.length,
      action: 'Run again or dismiss',
      href: `/workspaces/${workspaceId}/files`,
    })
  const tagged = new Set((staff?.staff ?? []).flatMap((s) => s.engagements.map((e) => e.id)))
  const untagged = (staff?.engagements ?? []).filter(
    (e) => (e.status === 'active' || e.status === 'awarded') && !tagged.has(e.id)
  )
  if (staff && untagged.length)
    actions.push({
      key: 'staffing',
      icon: '👥',
      title:
        untagged.length === 1
          ? `Tag staff for ${untagged[0]!.name}`
          : `Tag staff for ${untagged.length} engagements`,
      line: 'Their timecards and pay are filed to the engagements they are tagged to.',
      count: untagged.length,
      action: 'Tag staff',
      href: `/workspaces/${workspaceId}/people#staff`,
    })
  const missing = (periods ?? []).filter(
    (p) => p.period < thisMonth() && p.months > 0 && p.payLines === 0
  )
  if (missing.length) {
    const first = missing[missing.length - 1]!
    actions.push({
      key: 'month-end',
      icon: '🗓️',
      title:
        missing.length === 1
          ? `Provide ${periodLabel(first.period)} payroll`
          : `Provide payroll for ${missing.length} months`,
      line: "Bookkeepers don't see staff payroll here, so month end waits on your files.",
      count: missing.length,
      action: 'Process month end',
      href: `/workspaces/${workspaceId}/close?period=${first.period}`,
    })
  }
  return actions
}
