import { Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import type { MonitoredEngagement, SharedReport } from '@ad/types'
import type { Caller } from '../core/caller'
import { runAsMonitor } from '../core/tenant-context'
import { PrismaService } from '../prisma/prisma.service'
import { SharedRecords, type Shared } from './shared-records.service'

type Confirmed = MonitoredEngagement & { workspaceId: string }

/**
 * What a funder's monitor reads (#237): the engagements a workspace's owner confirmed for them, each through the page a
 * funder link shows, with every month submitted today. They are a member of no workspace, so no other route answers
 * them; here each request asks the database again whether the engagement is still confirmed.
 */
@Injectable()
export class MonitorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: SharedRecords
  ) {}

  /** The monitor's home: their engagements across the workspaces that invited them. Names and counts, no record. */
  async list(userId: string): Promise<MonitoredEngagement[]> {
    const rows = await this.confirmed(userId)
    return rows.map(({ id, name, number, funder, workspaceName, submittedMonths, lastMonth }) => ({
      id,
      name,
      number,
      funder,
      workspaceName,
      submittedMonths,
      lastMonth,
    }))
  }

  private confirmed(userId: string): Promise<Confirmed[]> {
    return this.prisma.$queryRaw<Confirmed[]>(
      Prisma.sql`SELECT * FROM "monitor_engagements"(${userId})`
    )
  }

  /** Runs `fn` as the monitor opening this engagement; a 404 unless an owner's confirmation stands now. */
  private async within<T>(
    userId: string,
    engagementId: string,
    fn: (s: Shared, caller: Caller) => Promise<T>
  ): Promise<T> {
    const found = (await this.confirmed(userId)).find((e) => e.id === engagementId)
    if (!found) throw new NotFoundException()
    const user = await this.prisma.user.findUnique({ where: { id: userId } })
    // Read as an auditor of that workspace would: submitted months, the records they cite, personal ones included.
    const caller: Caller = {
      userId,
      displayName: user?.displayName ?? user?.email ?? userId,
      email: user?.email ?? null,
      memberships: [
        { workspaceId: found.workspaceId, workspaceName: found.workspaceName, role: 'auditor' },
      ],
      workspaceIds: [found.workspaceId],
    }
    const shared: Shared = {
      key: `monitor:${userId}:${engagementId}`,
      workspaceId: found.workspaceId,
      engagementId,
      what: { months: 'all' },
      words: { shared: '', through: "as the funder's monitor" },
    }
    return runAsMonitor(userId, engagementId, () => fn(shared, caller))
  }

  async report(userId: string, engagementId: string): Promise<SharedReport> {
    return this.within(userId, engagementId, async (s, caller) => {
      const { report, items, lineLabels, funder } = await this.records.view(s, caller)
      return {
        recipientName: caller.displayName,
        workspaceName: report.engagement.workspaceName,
        engagement: {
          name: report.engagement.name,
          number: report.engagement.number,
          funder: report.engagement.funder,
        },
        from: items[items.length - 1]?.date ?? '',
        to: items[0]?.date ?? '',
        expiresAt: null,
        lineLabels,
        items,
        funder,
      }
    })
  }

  async file(userId: string, engagementId: string, documentId: string) {
    return this.within(userId, engagementId, (s, caller) =>
      this.records.file(s, caller, documentId)
    )
  }

  async proof(
    userId: string,
    engagementId: string,
    target: 'expense' | 'wex',
    id: string,
    documentId: string
  ) {
    return this.within(userId, engagementId, (s, caller) =>
      this.records.proof(s, caller, target, id, documentId)
    )
  }

  /** The zip. Each file is read later, and only while the engagement is still confirmed (one taken away stops it). */
  async export(userId: string, engagementId: string) {
    return this.within(userId, engagementId, (s, caller) =>
      this.records.export(s, caller, (read) => this.within(userId, engagementId, () => read()))
    )
  }
}
