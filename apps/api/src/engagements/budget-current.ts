import type { Prisma, PrismaClient } from '@prisma/client'

/** A Prisma client or a transaction client; the budget helpers work with either. */
type Db = PrismaClient | Prisma.TransactionClient

/**
 * The net of every SAVED budget modification per budget line, for one engagement (#93). Draft modifications
 * count nowhere, so only `status = 'saved'` is summed. A line with no saved modification is absent from the map
 * (its net is 0). Row-level security scopes the query to the caller's workspace; the engagement scopes it to
 * this engagement.
 */
export async function savedDeltasByLine(
  db: Db,
  engagementId: string
): Promise<Map<string, number>> {
  const rows = await db.budgetModificationLine.groupBy({
    by: ['budgetLineId'],
    where: { modification: { engagementId, status: 'saved' } },
    _sum: { delta: true },
  })
  return new Map(rows.map((r) => [r.budgetLineId, Number(r._sum.delta ?? 0)]))
}

/** The current (revised) amount of a budget line: its approved amount plus the net of its saved modifications. */
export function currentAmount(approved: Prisma.Decimal | number, modifications: number): number {
  return Number(approved) + modifications
}
