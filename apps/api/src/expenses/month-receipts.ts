import type { Prisma } from '@prisma/client'
import { RECEIPT_KINDS } from '@ad/types'

/**
 * The receipts the books' bills are matched to (owner's decision, 2026-11-12): the month's financial receipts and
 * invoices, the workspace's own (the zip's "Receipts" folder) and those filed to an engagement's month (emailed, or
 * uploaded there), but not one dismissed or already the proof of a line that is not from the books. File
 * Management's Receipts folder, and its download, list the same.
 */
export const monthReceiptsWhere = (
  workspaceId: string,
  period: string
): Prisma.DocumentWhereInput => ({
  workspaceId,
  period,
  sensitivity: 'financial',
  kind: { in: [...RECEIPT_KINDS] },
  receiptDismissed: false,
  NOT: { expenses: { some: { purpose: 'invoice', expense: { booksKey: null } } } },
})

/**
 * Where a month's receipts filed elsewhere because of a grace period are (#92): a receipt dated in an engagement's grace
 * period before its start, or after its end, is filed on the contract's first or last month, so the month of its date
 * also finds it, there, by that date. `months`: each such engagement and the month it files those receipts on.
 */
export const graceReceiptsWhere = (
  workspaceId: string,
  period: string,
  months: { engagementId: string; period: string }[]
): Prisma.DocumentWhereInput | null => {
  if (!months.length) return null
  const [y, m] = period.split('-').map(Number)
  const from = new Date(Date.UTC(y, m - 1, 1))
  const to = new Date(Date.UTC(y, m, 1))
  return {
    ...monthReceiptsWhere(workspaceId, period),
    period: undefined,
    OR: months.map((g) => ({ engagementId: g.engagementId, period: g.period })),
    receiptDate: { gte: from, lt: to },
  }
}
