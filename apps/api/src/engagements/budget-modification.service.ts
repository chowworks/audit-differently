import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  REPORT_LINES,
  WRITE_ROLES,
  type BudgetChange,
  type BudgetModificationDto,
  type BudgetModificationInput,
} from '@ad/types'
import type { Prisma } from '@prisma/client'
import { AccessLogService } from '../core/access-log.service'
import { allow, tenantWhere, workspaceRole, type Caller } from '../core/caller'
import { PrismaService } from '../prisma/prisma.service'
import { backToDraft, BECAUSE } from '../reports/back-to-draft'
import { BudgetService } from './budget.service'
import { EngagementsService } from './engagements.service'

type Engagement = { id: string; name: string; workspaceId: string }

const iso = (d: Date) => d.toISOString()
const day = (d: Date) => d.toISOString().slice(0, 10)

/**
 * Budget modifications (GitHub issue #93): funder-approved changes to an engagement's approved budget. The
 * approved budget (BudgetLine.amount) is never overwritten; the current budget is approved plus the deltas of
 * every SAVED modification (budget-current.ts). A modification starts as a draft (counts nowhere) and is saved
 * only with the funder's approval document attached; a saved modification is append-only (a further change is a
 * new modification). Owners and bookkeepers only. Saving a modification changes the current budget, so it
 * re-checks every month and reopens the closed or submitted ones, like any budget change.
 */
@Injectable()
export class BudgetModificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engagements: EngagementsService,
    private readonly budget: BudgetService,
    private readonly log: AccessLogService
  ) {}

  /** Every modification of an engagement, saved and draft, newest first. Owners and bookkeepers. */
  async list(caller: Caller, engagementId: string): Promise<BudgetModificationDto[]> {
    const c = await this.writable(caller, engagementId)
    const mods = await this.prisma.budgetModification.findMany({
      where: { engagementId: c.id },
      orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        document: { select: { id: true, fileName: true } },
        lines: { include: { budgetLine: { select: { name: true } } } },
      },
    })
    return mods.map((m) => this.dto(m))
  }

  /** Starts a budget modification as a draft. Counts nowhere until it is saved with the funder's document. */
  async create(
    caller: Caller,
    engagementId: string,
    input: BudgetModificationInput
  ): Promise<BudgetModificationDto> {
    const c = await this.writable(caller, engagementId)
    if (input.documentId) await this.ownDocument(caller, c.id, input.documentId)
    const id = await this.log.change(
      caller,
      async (tx) => {
        const m = await tx.budgetModification.create({
          data: {
            engagementId: c.id,
            effectiveDate: new Date(input.effectiveDate),
            description: input.description,
            documentId: input.documentId ?? null,
            status: 'draft',
            createdById: caller.userId,
            createdByEmail: caller.email ?? caller.displayName,
          },
        })
        await this.writeLines(tx, c, m.id, input)
        return m.id
      },
      {
        workspaceId: c.workspaceId,
        resource: 'engagement',
        subjectId: c.id,
        action: 'create',
        description: `Started a budget modification for ${c.name}, effective ${input.effectiveDate}`,
      }
    )
    return this.load(caller, id)
  }

  /** Replaces a draft modification's fields and lines. Only a draft is editable (a saved one is append-only). */
  async update(
    caller: Caller,
    modificationId: string,
    input: BudgetModificationInput
  ): Promise<BudgetModificationDto> {
    const { c, mod } = await this.draft(caller, modificationId)
    if (input.documentId) await this.ownDocument(caller, c.id, input.documentId)
    await this.log.change(
      caller,
      async (tx) => {
        await tx.budgetModification.update({
          where: { id: mod.id },
          data: {
            effectiveDate: new Date(input.effectiveDate),
            description: input.description,
            documentId: input.documentId ?? null,
          },
        })
        await tx.budgetModificationLine.deleteMany({ where: { modificationId: mod.id } })
        await this.writeLines(tx, c, mod.id, input)
        return mod.id
      },
      {
        workspaceId: c.workspaceId,
        resource: 'engagement',
        subjectId: c.id,
        action: 'update',
        description: `Changed a draft budget modification of ${c.name}`,
      }
    )
    return this.load(caller, mod.id)
  }

  /**
   * Saves a draft modification: it needs the funder's approval document attached, an effective date, a
   * description and at least one line. Once saved it is append-only. Saving changes the current budget, so every
   * month is re-checked and the closed or submitted ones go back to draft (the screen warns first).
   */
  async save(caller: Caller, modificationId: string, documentId?: string): Promise<BudgetChange> {
    const { c, mod } = await this.draft(caller, modificationId)
    const docId = documentId ?? mod.documentId
    const problems: string[] = []
    if (!docId) problems.push('attach the funder’s approval document')
    if (!mod.description.trim()) problems.push('add a description')
    if (mod.lines.length === 0) problems.push('add at least one line')
    if (problems.length)
      throw new BadRequestException(`To save this modification: ${problems.join(', ')}`)
    if (docId) await this.ownDocument(caller, c.id, docId)

    const backed = await this.log.change(
      caller,
      async (tx) => {
        await tx.budgetModification.update({
          where: { id: mod.id },
          data: { status: 'saved', savedAt: new Date(), documentId: docId },
        })
        const locked = await tx.monthlyReport.findMany({
          where: { engagementId: c.id, status: { in: ['closed', 'submitted'] } },
          select: { id: true },
          orderBy: { period: 'asc' },
        })
        const sent: BudgetChange['backToDraft'] = []
        for (const r of locked) {
          const { entry, ...month } = await backToDraft(tx, caller, r.id, c, BECAUSE.budget)
          await this.log.also(tx, caller, entry)
          sent.push(month)
        }
        return sent
      },
      {
        workspaceId: c.workspaceId,
        resource: 'engagement',
        subjectId: c.id,
        action: 'update',
        description: `Saved a budget modification of ${c.name}, effective ${day(mod.effectiveDate)}`,
      },
      { timeout: 30_000 }
    )
    // Every month's checks compare spending with the current budget, which this modification changed.
    await this.budget.recheck(c.id)
    return { ...(await this.engagements.detail(caller, c.id)), backToDraft: backed }
  }

  /** Discards a draft modification. A saved one cannot be deleted (append-only); a further change is a new one. */
  async remove(caller: Caller, modificationId: string): Promise<void> {
    const { c, mod } = await this.draft(caller, modificationId)
    await this.log.change(
      caller,
      async (tx) => {
        await tx.budgetModification.delete({ where: { id: mod.id } })
        return mod.id
      },
      {
        workspaceId: c.workspaceId,
        resource: 'engagement',
        subjectId: c.id,
        action: 'delete',
        description: `Discarded a draft budget modification of ${c.name}`,
      }
    )
  }

  /** Writes a modification's lines: the deltas on existing budget lines, and any new line (created at $0). */
  private async writeLines(
    tx: Prisma.TransactionClient,
    c: Engagement,
    modificationId: string,
    input: BudgetModificationInput
  ): Promise<void> {
    const lines = await tx.budgetLine.findMany({
      where: { engagementId: c.id },
      select: { id: true, sortOrder: true },
    })
    const ids = new Set(lines.map((l) => l.id))
    for (const l of input.lines)
      if (!ids.has(l.budgetLineId))
        throw new BadRequestException('A line to change is not on this budget')
    let order = lines.reduce((m, l) => Math.max(m, l.sortOrder), -1) + 1
    const rows: { budgetLineId: string; delta: number }[] = input.lines.map((l) => ({
      budgetLineId: l.budgetLineId,
      delta: l.delta,
    }))
    for (const n of input.newLines ?? []) {
      if (!(REPORT_LINES as readonly string[]).includes(n.reportLine))
        throw new BadRequestException('A new line has no monthly report line')
      if (!n.name.trim()) throw new BadRequestException('A new line has no name')
      const created = await tx.budgetLine.create({
        data: {
          engagementId: c.id,
          name: n.name.trim(),
          reportLine: n.reportLine,
          amount: '0',
          sortOrder: order++,
        },
      })
      rows.push({ budgetLineId: created.id, delta: n.delta })
    }
    const seen = new Set<string>()
    for (const r of rows) {
      if (seen.has(r.budgetLineId))
        throw new BadRequestException('A line is changed twice in one modification')
      seen.add(r.budgetLineId)
      await tx.budgetModificationLine.create({
        data: { modificationId, budgetLineId: r.budgetLineId, delta: r.delta.toFixed(2) },
      })
    }
  }

  /** The engagement, if the caller may change its budget; a 404 for another workspace, 403 for an auditor. */
  private async writable(caller: Caller, engagementId: string): Promise<Engagement> {
    const c = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
      select: { id: true, name: true, workspaceId: true },
    })
    if (!c || c.workspaceId == null) throw new NotFoundException()
    allow(
      workspaceRole(caller, c.workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper changes the budget'
    )
    return { id: c.id, name: c.name, workspaceId: c.workspaceId }
  }

  /** A draft modification the caller may change, with its engagement and lines. */
  private async draft(caller: Caller, modificationId: string) {
    const mod = await this.prisma.budgetModification.findFirst({
      where: { id: modificationId, ...tenantWhere(caller) },
      include: { lines: true },
    })
    if (!mod) throw new NotFoundException()
    const c = await this.writable(caller, mod.engagementId)
    if (mod.status !== 'draft')
      throw new BadRequestException('A saved modification cannot be changed; add another one')
    return { c, mod }
  }

  /** Confirms a document is of this engagement and is a funder budget approval: on a draft and again on save. */
  private async ownDocument(caller: Caller, engagementId: string, documentId: string) {
    const doc = await this.prisma.document.findFirst({
      where: { id: documentId, engagementId, ...tenantWhere(caller) },
      select: { kind: true },
    })
    if (!doc || doc.kind !== 'budget-approval')
      throw new BadRequestException('Attach the funder’s budget approval document')
  }

  /** Loads one modification as a DTO. */
  private async load(caller: Caller, id: string): Promise<BudgetModificationDto> {
    const m = await this.prisma.budgetModification.findFirst({
      where: { id, ...tenantWhere(caller) },
      include: {
        document: { select: { id: true, fileName: true } },
        lines: { include: { budgetLine: { select: { name: true } } } },
      },
    })
    if (!m) throw new NotFoundException()
    return this.dto(m)
  }

  private dto(m: {
    id: string
    effectiveDate: Date
    description: string
    status: string
    savedAt: Date | null
    createdByEmail: string
    document: { id: string; fileName: string } | null
    lines: { budgetLineId: string; delta: Prisma.Decimal; budgetLine: { name: string } }[]
  }): BudgetModificationDto {
    const lines = m.lines.map((l) => ({
      budgetLineId: l.budgetLineId,
      lineName: l.budgetLine.name,
      delta: Number(l.delta),
    }))
    return {
      id: m.id,
      effectiveDate: day(m.effectiveDate),
      description: m.description,
      status: m.status as BudgetModificationDto['status'],
      savedAt: m.savedAt ? iso(m.savedAt) : null,
      createdByEmail: m.createdByEmail,
      document: m.document,
      lines,
      total: lines.reduce((s, l) => s + l.delta, 0),
    }
  }
}
