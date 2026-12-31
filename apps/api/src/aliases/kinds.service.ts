import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  outsideCostRules,
  SPENDING_KINDS,
  SPENDING_KIND_LABELS,
  WRITE_ROLES,
  aliasKey,
  kindFromName,
  type SpendingKind,
  type SpendingKindPreview,
  type SpendingKindsDto,
} from '@ad/types'
import { AccessLogService } from '../core/access-log.service'
import { allow, workspaceRole, type Caller } from '../core/caller'
import { howMany } from '../core/changes'
import { ChecksService } from '../checks/checks.service'
import { PrismaService } from '../prisma/prisma.service'
import { kindOf } from './resolve'

/** The most names a request may name, and the longest name, as the QuickBooks names list keeps them. */
const NAME_MAX = 200
/** The most accounts the list of unknown kinds shows: a chart of accounts is a few hundred at most. */
const UNKNOWN_MAX = 200

/** A month a change checks again, with its id for the re-check. */
type Touched = SpendingKindPreview['months'][number] & { id: string }

/** An account matches a name exactly as written, or by its own part ("6000 Ops:6990 Miscellaneous"). */
const matches = (account: string, key: string) =>
  aliasKey(account) === key ||
  (account.includes(':') && aliasKey(account.split(':').pop()!) === key)

/**
 * The kind of spending of each QuickBooks name (#116): read from the name where it says one, chosen by an owner or
 * bookkeeper where it does not, or where the name was read wrong. Kept on the QuickBooks names list ('spending'), the
 * same for every engagement. A change checks again every month with an expense on that account, closed and submitted
 * ones included, as a budget change does; the dialog shows those months first, from the same code that saves.
 */
@Injectable()
export class SpendingKindsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService,
    private readonly checks: ChecksService
  ) {}

  private keeper(caller: Caller, workspaceId: string) {
    if (!caller.workspaceIds.includes(workspaceId)) throw new NotFoundException()
    allow(
      workspaceRole(caller, workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper keeps the QuickBooks names'
    )
  }

  private chosen(workspaceId: string) {
    return this.prisma.lineAlias.findMany({
      where: { workspaceId, list: 'spending' },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, spendingKind: true, changedById: true, changedAt: true },
    })
  }

  /**
   * The workspace's expenses that name an account, with their month: what a kind is read for. Payroll and pay-line rows
   * are left out, as the month's checks leave them out (`outsideCostRules`), so no one is asked about an account the
   * cost rules never look at.
   */
  private async expenses(workspaceId: string) {
    const rows = await this.prisma.expense.findMany({
      where: { workspaceId, account: { not: null } },
      select: {
        account: true,
        reportLine: true,
        payrollKey: true,
        payrollKind: true,
        monthlyReport: {
          select: {
            id: true,
            period: true,
            status: true,
            engagement: { select: { id: true, name: true } },
          },
        },
      },
    })
    return rows.filter((e) => !outsideCostRules(e))
  }

  async list(caller: Caller, workspaceId: string): Promise<SpendingKindsDto> {
    this.keeper(caller, workspaceId)
    return this.dto(workspaceId)
  }

  private async dto(workspaceId: string): Promise<SpendingKindsDto> {
    const [chosen, expenses] = await Promise.all([
      this.chosen(workspaceId),
      this.expenses(workspaceId),
    ])
    const ids = [...new Set(chosen.map((c) => c.changedById))]
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, email: true },
        })
      : []
    const email = new Map(users.map((u) => [u.id, u.email]))
    const unknown = new Map<string, number>()
    for (const e of expenses)
      if (!kindOf(e.account!, chosen)) unknown.set(e.account!, (unknown.get(e.account!) ?? 0) + 1)
    return {
      chosen: chosen.map((c) => ({
        name: c.name,
        kind: c.spendingKind!,
        by: email.get(c.changedById) ?? null,
        at: c.changedAt.toISOString(),
      })),
      unknown: [...unknown]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, UNKNOWN_MAX)
        .map(([name, n]) => ({ name, expenses: n })),
    }
  }

  private clean(given: unknown): { name: string; kind: SpendingKind | null } {
    const g = (given ?? {}) as { name?: unknown; kind?: unknown }
    const name = typeof g.name === 'string' ? g.name.trim() : ''
    const problems: string[] = []
    if (!name || name.length > NAME_MAX)
      problems.push(`a QuickBooks name of 1 to ${NAME_MAX} characters`)
    // The list keys a name by its letters and numbers; one with none ("---") can't be kept.
    else if (!aliasKey(name)) problems.push('a QuickBooks name with letters or numbers')
    const kind = g.kind === null ? null : (g.kind as SpendingKind)
    if (kind !== null && !SPENDING_KINDS.includes(kind))
      problems.push('a kind of spending from the list')
    if (problems.length) throw new BadRequestException(`Choose ${problems.join(' and ')}.`)
    return { name, kind }
  }

  /** The months whose checks a change to `name` touches: every month with an expense on that account. */
  private async preview(
    workspaceId: string,
    name: string
  ): Promise<{ name: string; expenses: number; months: Touched[] }> {
    const key = aliasKey(name)
    const months = new Map<string, Touched>()
    let expenses = 0
    for (const e of await this.expenses(workspaceId)) {
      if (!matches(e.account!, key)) continue
      expenses++
      const m = e.monthlyReport
      const row = months.get(m.id) ?? {
        id: m.id,
        engagementId: m.engagement.id,
        engagement: m.engagement.name,
        period: m.period,
        status: m.status,
        expenses: 0,
      }
      row.expenses++
      months.set(m.id, row)
    }
    return {
      name,
      expenses,
      months: [...months.values()].sort(
        (a, b) => a.engagement.localeCompare(b.engagement) || a.period.localeCompare(b.period)
      ),
    }
  }

  async previewOf(
    caller: Caller,
    workspaceId: string,
    given: unknown
  ): Promise<SpendingKindPreview> {
    this.keeper(caller, workspaceId)
    const { name } = this.clean(given)
    const p = await this.preview(workspaceId, name)
    return {
      ...p,
      months: p.months.map((m) => ({
        engagementId: m.engagementId,
        engagement: m.engagement,
        period: m.period,
        status: m.status,
        expenses: m.expenses,
      })),
    }
  }

  /**
   * Saves the kind of a name, or clears a person's choice (null) so the name is read again. The entry and its line in
   * the access log go in one transaction; then every month the preview listed is checked again.
   */
  async choose(caller: Caller, workspaceId: string, given: unknown): Promise<SpendingKindsDto> {
    this.keeper(caller, workspaceId)
    const { name, kind } = this.clean(given)
    const key = aliasKey(name)
    if (kind === null && !kindFromName(name))
      throw new BadRequestException(
        `${name} says no kind of spending, so choose one: it can't go back to being read from the name.`
      )
    const kept = await this.prisma.lineAlias.findFirst({
      where: { workspaceId, list: 'spending', key },
      select: { spendingKind: true },
    })
    // Nothing to change (the same kind again, or read from the name with no choice on file): no write, line or re-check.
    if ((kept?.spendingKind ?? null) === kind) return this.dto(workspaceId)
    const affected = await this.preview(workspaceId, name)
    const label = kind ? SPENDING_KIND_LABELS[kind] : 'read from the name'
    await this.log.change(
      caller,
      async (tx) => {
        const same = await tx.lineAlias.findFirst({ where: { workspaceId, list: 'spending', key } })
        if (kind === null) {
          if (same) await tx.lineAlias.delete({ where: { id: same.id } })
        } else if (same)
          await tx.lineAlias.update({
            where: { id: same.id },
            data: { spendingKind: kind, name, changedById: caller.userId, changedAt: new Date() },
          })
        else
          await tx.lineAlias.create({
            data: {
              workspaceId,
              list: 'spending',
              name,
              key,
              spendingKind: kind,
              changedById: caller.userId,
            },
          })
        return { workspaceId }
      },
      {
        workspaceId,
        resource: 'workspace',
        subjectId: workspaceId,
        action: 'update',
        description: `Set the kind of spending of ${name} to ${label} on Map Financial Categories (${howMany(affected.months.length, 'month')} checked again)`,
        changes: [{ field: 'Kind of spending' }],
      }
    )
    const rechecked = await this.checks.refreshEach(affected.months.map((m) => m.id))
    return { ...(await this.dto(workspaceId)), rechecked }
  }
}
