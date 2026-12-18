import type { PrismaService } from '../prisma/prisma.service'

/**
 * Who may keep an award's books (#89): the workspace's owners and bookkeepers who have signed in (an invitation's
 * placeholder is not a person yet), by email.
 */
export async function accountantsOf(
  db: Pick<PrismaService, 'membership'>,
  workspaceId: string
): Promise<{ id: string; email: string }[]> {
  const rows = await db.membership.findMany({
    where: {
      workspaceId,
      role: { in: ['owner', 'bookkeeper'] },
      NOT: { userId: { startsWith: 'pending-' } },
    },
    select: { user: { select: { id: true, email: true } } },
  })
  return rows
    .filter((m) => m.user.email)
    .map((m) => ({ id: m.user.id, email: m.user.email! }))
    .sort((a, b) => a.email.localeCompare(b.email))
}
