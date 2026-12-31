import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  RULE_SET_IDS,
  RULE_SETS,
  WRITE_ROLES,
  type WorkspaceRuleSetsDto,
  type WorkspaceRuleSetsPreview,
} from '@ad/types'
import { AccessLogService } from '../core/access-log.service'
import { allow, workspaceRole, type Caller } from '../core/caller'
import { howMany } from '../core/changes'
import { PrismaService } from '../prisma/prisma.service'
import { ChecksService } from './checks.service'

/** A rule set as the engagement's own log lines name it ("1. Federal cost principles"). */
const RULE_SET_LABELS: Record<string, string> = Object.fromEntries(
  RULE_SETS.map((s) => [s.id, `${s.number}. ${s.name}`])
)

/**
 * The rule sets every engagement of a workspace follows (#116; owner's decision, 2026-12-24), on Configuration Data. An
 * engagement may keep its own list instead (`Engagement.ownRuleSets`), which a change here never reaches. Owners change
 * them; bookkeepers read them; an auditor and a platform admin never see this working screen. A change checks again
 * every month of the engagements that follow the list, closed and submitted ones included, as an engagement's own
 * change does; no month is sent back, since the cost checks only need attention.
 */
@Injectable()
export class WorkspaceRuleSetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService,
    private readonly checks: ChecksService
  ) {}

  private reader(caller: Caller, workspaceId: string) {
    if (!caller.workspaceIds.includes(workspaceId)) throw new NotFoundException()
    allow(
      workspaceRole(caller, workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper sees the rule sets of every engagement'
    )
  }

  private keeper(caller: Caller, workspaceId: string) {
    this.reader(caller, workspaceId)
    allow(
      workspaceRole(caller, workspaceId, ['owner']),
      'Only an owner changes the rule sets for every engagement'
    )
  }

  /** The ids given, in the catalogue's order; anything not on it is refused. */
  private clean(given: unknown): string[] {
    const list = (given as { ruleSets?: unknown } | null)?.ruleSets
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string'))
      throw new BadRequestException('Choose rule sets from the list')
    if (list.some((x) => !RULE_SET_IDS.includes(x)))
      throw new BadRequestException('Choose rule sets from the list')
    return RULE_SET_IDS.filter((id) => list.includes(id))
  }

  private async load(workspaceId: string) {
    const [w, engagements] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: { ruleSets: true },
      }),
      this.prisma.engagement.findMany({
        where: { workspaceId },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          ownRuleSets: true,
          ruleSets: true,
          monthlyReports: { select: { id: true } },
        },
      }),
    ])
    return { w, engagements }
  }

  async list(caller: Caller, workspaceId: string): Promise<WorkspaceRuleSetsDto> {
    this.reader(caller, workspaceId)
    const { w, engagements } = await this.load(workspaceId)
    return {
      ruleSets: w.ruleSets,
      canEdit: workspaceRole(caller, workspaceId, ['owner']),
      engagements: engagements.map((e) => ({
        id: e.id,
        name: e.name,
        own: e.ownRuleSets,
        ruleSets: e.ownRuleSets ? e.ruleSets : w.ruleSets,
      })),
    }
  }

  /** What saving reaches: the engagements that follow the list, with their months, and those with their own. */
  private reach(engagements: Awaited<ReturnType<WorkspaceRuleSetsService['load']>>['engagements']) {
    const follow = engagements.filter((e) => !e.ownRuleSets)
    return {
      follow,
      preview: {
        engagements: follow.map((e) => ({
          id: e.id,
          name: e.name,
          months: e.monthlyReports.length,
        })),
        own: engagements.filter((e) => e.ownRuleSets).map((e) => ({ id: e.id, name: e.name })),
      } satisfies WorkspaceRuleSetsPreview,
    }
  }

  async previewOf(
    caller: Caller,
    workspaceId: string,
    given: unknown
  ): Promise<WorkspaceRuleSetsPreview> {
    this.keeper(caller, workspaceId)
    this.clean(given)
    return this.reach((await this.load(workspaceId)).engagements).preview
  }

  /**
   * Saves the workspace's rule sets. The change and its line in the access log go in one transaction; then every month
   * of the engagements the preview listed is checked again. Unchanged, nothing is written.
   */
  async save(caller: Caller, workspaceId: string, given: unknown): Promise<WorkspaceRuleSetsDto> {
    this.keeper(caller, workspaceId)
    const ruleSets = this.clean(given)
    const { w, engagements } = await this.load(workspaceId)
    if (JSON.stringify(ruleSets) === JSON.stringify(w.ruleSets))
      return this.list(caller, workspaceId)
    const { follow } = this.reach(engagements)
    const months = follow.flatMap((e) => e.monthlyReports.map((r) => r.id))
    const names = (ids: string[]) => ids.map((id) => RULE_SET_LABELS[id] ?? id).join(', ') || 'none'
    await this.log.change(
      caller,
      (tx) => tx.workspace.update({ where: { id: workspaceId }, data: { ruleSets } }),
      {
        workspaceId,
        resource: 'workspace',
        subjectId: workspaceId,
        action: 'update',
        description: `Changed the rule sets for every engagement on Configuration Data (${howMany(follow.length, 'engagement')}, ${howMany(months.length, 'month')} checked again)`,
        changes: [{ field: 'Rule sets', before: names(w.ruleSets), after: names(ruleSets) }],
      }
    )
    const rechecked = await this.checks.refreshEach(months)
    return { ...(await this.list(caller, workspaceId)), rechecked }
  }
}
