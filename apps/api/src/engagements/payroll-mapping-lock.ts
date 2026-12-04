import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * One change of where payroll goes at a time per workspace (review of #152): a payroll category's save, a budget
 * upload, and the workspace payroll match's Save, which plans its lines from where payroll goes, all take this lock.
 */
export const lockPayrollMapping = (tx: Prisma.TransactionClient, workspaceId: string) =>
  tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtext(${`payroll-mapping:${workspaceId}`}))`

/** Which line holds which kind of payroll on the workspace's engagements, as one value to compare before and after. */
export async function payrollTicksOf(
  db: Pick<PrismaClient | Prisma.TransactionClient, 'budgetLine'>,
  workspaceId: string
): Promise<string> {
  const lines = await db.budgetLine.findMany({
    where: { engagement: { workspaceId } },
    select: { id: true, payroll: true },
    orderBy: { id: 'asc' },
  })
  return JSON.stringify(lines.map((l) => [l.id, [...l.payroll].sort()]))
}
