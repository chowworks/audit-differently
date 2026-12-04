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
  const out = new Map<string, number>()
  // A saved modification's every line names a budget line; only a draft's new line has none.
  for (const r of rows) if (r.budgetLineId) out.set(r.budgetLineId, Number(r._sum.delta ?? 0))
  return out
}

/** The current (revised) amount of a budget line: its approved amount plus the net of its saved modifications. */
export function currentAmount(approved: Prisma.Decimal | number, modifications: number): number {
  return Number(approved) + modifications
}

/**
 * Budget lines with `amount` replaced by the current (revised) amount: approved plus every saved modification (#93).
 * For the readers that compare spending with a line's budget (the month page and its funder form, Month End Close's
 * budget tracking), so they use the current budget as the checks do. Drafts count nowhere.
 */
export async function withCurrentAmounts<T extends { id: string; amount: Prisma.Decimal }>(
  db: Db,
  lines: T[]
): Promise<T[]> {
  if (lines.length === 0) return lines
  const rows = await db.budgetModificationLine.groupBy({
    by: ['budgetLineId'],
    where: { budgetLineId: { in: lines.map((l) => l.id) }, modification: { status: 'saved' } },
    _sum: { delta: true },
  })
  const deltas = new Map(rows.map((r) => [r.budgetLineId, r._sum.delta]))
  return lines.map((l) => {
    const d = deltas.get(l.id)
    return d ? { ...l, amount: l.amount.plus(d) } : l
  })
}
