import { Injectable } from '@nestjs/common'
import type { AdminHistoryEntry } from '@ad/types'
import { SystemSettingsService } from '../core/system-settings.service'
import { ExpenseMatchingService } from '../expenses/expense-matching.service'
import { receiptsEmail } from '../inbound/config'
import { PayrollReadingService } from '../payroll/payroll-reading.service'
import { PrismaService } from '../prisma/prisma.service'
import { AdminUsersService } from './admin-users.service'

/** How many entries the page shows, newest first. */
export const ADMIN_HISTORY_LIMIT = 300

/**
 * Admin tools → Admin change history (Chow, 2026-12-29): every change a platform admin made, in one list. It reads the
 * history each tool already keeps (admin roles, File Matching's configuration, system settings, released documents
 * addresses) and AdminAction for what has none of its own (an email run again, a source marked reviewed). Admin-specific only: what an admin
 * changes inside a workspace stays in that workspace's own access log. Read under the admin's mark (AdminGuard).
 */
@Injectable()
export class AdminHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: AdminUsersService,
    private readonly reading: PayrollReadingService,
    private readonly matching: ExpenseMatchingService,
    private readonly settings: SystemSettingsService
  ) {}

  async list(): Promise<AdminHistoryEntry[]> {
    const [roles, reading, expenses, settings, released, actions] = await Promise.all([
      // Each source reads as many as the page shows, so none is cut short before the combined list is.
      this.users.changes(),
      this.reading.history(ADMIN_HISTORY_LIMIT),
      this.matching.history(ADMIN_HISTORY_LIMIT),
      this.settings.history(ADMIN_HISTORY_LIMIT),
      this.prisma.receiptsAddress.findMany({
        // Only an admin's release: the demo reseed frees its own address with no person behind it.
        where: { releasedAt: { not: null }, releasedById: { not: null } },
        orderBy: { releasedAt: 'desc' },
        take: ADMIN_HISTORY_LIMIT,
      }),
      this.prisma.adminAction.findMany({ orderBy: { at: 'desc' }, take: ADMIN_HISTORY_LIMIT }),
    ])
    const role = (r: string | null) => (r === 'admin' ? 'admin' : 'not an admin')
    const all: AdminHistoryEntry[] = [
      ...roles.map((c) => ({
        at: c.at,
        byEmail: c.actorEmail,
        area: 'admins' as const,
        subject: c.targetEmail ?? 'Someone',
        changes: [`${role(c.oldRole)} → ${role(c.newRole)}`],
        ...(c.outcome === 'failed' ? { failed: true } : {}),
      })),
      ...[...reading, ...expenses].map((c) => ({
        at: c.changedAt,
        byEmail: c.changedByEmail,
        area: 'matching' as const,
        subject:
          c.part === 'reading'
            ? 'Payroll reading'
            : c.part === 'expenses'
              ? 'Expense matching'
              : 'Proof highlighting',
        changes: c.changes,
      })),
      ...settings,
      ...released.map((r) => ({
        at: r.releasedAt!.toISOString(),
        byEmail: r.releasedByEmail,
        area: 'email' as const,
        subject: receiptsEmail(r.address) ?? r.address,
        changes: ['Released: it can be chosen again'],
      })),
      ...actions.map((a) => ({
        at: a.at.toISOString(),
        byEmail: a.actorEmail,
        area: a.kind === 'source-reviewed' ? ('rules' as const) : ('email' as const),
        subject: a.subject,
        changes: [a.detail],
      })),
    ]
    return all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, ADMIN_HISTORY_LIMIT)
  }
}
