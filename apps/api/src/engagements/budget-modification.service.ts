import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import {
  REPORT_LINES,
  WRITE_ROLES,
  type BudgetChange,
  type BudgetModificationDto,
  type BudgetModificationInput,
  type BudgetModificationRead,
  type ReportLine,
} from '@ad/types'
import type { Prisma } from '@prisma/client'
import { AccessLogService } from '../core/access-log.service'
import { allow, tenantWhere, workspaceRole, type Caller } from '../core/caller'
import { aiBudget } from '../core/ai-budget'
import { PrismaService } from '../prisma/prisma.service'
import { looksLike } from '../documents/documents.service'
import { backToDraft, BECAUSE } from '../reports/back-to-draft'
import { withCurrentAmounts } from './budget-current'
import { BudgetService, type BudgetUpload } from './budget.service'
import { EngagementsService } from './engagements.service'
import { aiReadModification, PREFILL_MIME } from './read-award'

type Engagement = { id: string; name: string; workspaceId: string }

/** The documents a budget modification keeps as the funder's proof of the change (#93). */
const PROOF_KINDS: readonly string[] = ['contract-modification', 'budget-approval']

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

  /**
   * Reads a contract modification with AI (#93), only when the person said yes for this one file: the file and the
   * engagement's budget line names, report lines and current amounts are sent, nothing else. Saves nothing; the
   * dialog fills in its form for the person to check, and the file is attached only when they save. Answers an
   * empty read when there is nothing to read, so the person enters the changes by hand.
   */
  async readFromDocument(
    caller: Caller,
    engagementId: string,
    file: BudgetUpload,
    withAi: boolean
  ): Promise<BudgetModificationRead> {
    const c = await this.writable(caller, engagementId)
    const empty: BudgetModificationRead = {
      effectiveDate: null,
      description: null,
      changes: [],
      newLines: [],
      unplaceable: [],
      otherChanges: [],
    }
    const contentType = this.budget.contentTypeOf(file.originalname)
    if (!withAi || !PREFILL_MIME.includes(contentType) || !looksLike(file.buffer, contentType))
      return empty
    const lines = await withCurrentAmounts(
      this.prisma,
      await this.prisma.budgetLine.findMany({
        where: { engagementId: c.id },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true, reportLine: true, amount: true },
      })
    )
    const read = await aiReadModification(
      file.buffer,
      contentType,
      lines.map((l) => ({
        id: l.id,
        name: l.name,
        reportLine: l.reportLine as ReportLine,
        current: Number(l.amount),
      })),
      aiBudget(this.prisma, c.workspaceId)
    )
    await this.log.log(caller, {
      workspaceId: c.workspaceId,
      resource: 'engagement',
      subjectId: c.id,
      action: 'read',
      description: `Read a contract modification with AI to fill in a budget modification of ${c.name}`,
    })
    return read ?? empty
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
        await this.createNewLines(tx, c, mod.id)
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

  /**
   * Writes a draft's lines: the deltas on existing budget lines, and each new line by its name and monthly report
   * line. A draft creates no budget line, so it counts nowhere and discarding it leaves nothing behind; saving
   * creates them (`createNewLines`). Every problem is answered at once.
   */
  private async writeLines(
    tx: Prisma.TransactionClient,
    c: Engagement,
    modificationId: string,
    input: BudgetModificationInput
  ): Promise<void> {
    const lines = await tx.budgetLine.findMany({
      where: { engagementId: c.id },
      select: { id: true, name: true },
    })
    const ids = new Set(lines.map((l) => l.id))
    const names = new Set(lines.map((l) => l.name.trim().toLowerCase()))
    const problems: string[] = []
    const seen = new Set<string>()
    for (const l of input.lines) {
      if (!ids.has(l.budgetLineId)) problems.push('a line to change is not on this budget')
      else if (seen.has(l.budgetLineId)) problems.push('a line is changed twice')
      seen.add(l.budgetLineId)
      if (l.delta === 0) problems.push('a change of $0 changes nothing')
    }
    const newNames = new Set<string>()
    for (const n of input.newLines ?? []) {
      const name = n.name.trim()
      const key = name.toLowerCase()
      if (!name) problems.push('a new line has no name')
      else if (names.has(key)) problems.push(`the budget already has a line named “${name}”`)
      else if (newNames.has(key)) problems.push(`“${name}” is added twice`)
      newNames.add(key)
      if (!(REPORT_LINES as readonly string[]).includes(n.reportLine))
        problems.push('a new line has no monthly report line')
      if (n.delta === 0) problems.push('a new line of $0 adds nothing')
    }
    if (problems.length)
      throw new BadRequestException(`Check the lines: ${[...new Set(problems)].join('; ')}.`)
    await tx.budgetModificationLine.createMany({
      data: [
        ...input.lines.map((l) => ({
          modificationId,
          budgetLineId: l.budgetLineId,
          delta: l.delta.toFixed(2),
        })),
        ...(input.newLines ?? []).map((n) => ({
          modificationId,
          newName: n.name.trim(),
          newReportLine: n.reportLine,
          delta: n.delta.toFixed(2),
        })),
      ],
    })
  }

  /**
   * On save: each new line of the draft becomes a budget line at approved $0 (the modification's delta is its whole
   * current amount), placed after the others, and the modification line points at it. Refused if a line of the same
   * name was added to the budget since the draft was written (a line's name is its key).
   */
  private async createNewLines(
    tx: Prisma.TransactionClient,
    c: Engagement,
    modificationId: string
  ): Promise<void> {
    const adds = await tx.budgetModificationLine.findMany({
      where: { modificationId, budgetLineId: null },
      orderBy: { id: 'asc' },
    })
    if (adds.length === 0) return
    const lines = await tx.budgetLine.findMany({
      where: { engagementId: c.id },
      select: { name: true, sortOrder: true },
    })
    const names = new Set(lines.map((l) => l.name.trim().toLowerCase()))
    const taken = adds.filter((a) => names.has((a.newName ?? '').trim().toLowerCase()))
    if (taken.length)
      throw new BadRequestException(
        `The budget already has a line named ${taken.map((a) => `“${a.newName}”`).join(', ')}: change that line instead.`
      )
    let order = lines.reduce((m, l) => Math.max(m, l.sortOrder), -1) + 1
    for (const a of adds) {
      const created = await tx.budgetLine.create({
        data: {
          engagementId: c.id,
          name: a.newName!,
          reportLine: a.newReportLine!,
          amount: '0',
          sortOrder: order++,
        },
      })
      await tx.budgetModificationLine.update({
        where: { id: a.id },
        data: { budgetLineId: created.id, newName: null, newReportLine: null },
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

  /**
   * Confirms a document is of this engagement and is the funder's proof of the change: a contract modification or a
   * funder budget approval. On a draft and again on save.
   */
  private async ownDocument(caller: Caller, engagementId: string, documentId: string) {
    const doc = await this.prisma.document.findFirst({
      where: { id: documentId, engagementId, ...tenantWhere(caller) },
      select: { kind: true },
    })
    if (!doc || !PROOF_KINDS.includes(doc.kind))
      throw new BadRequestException(
        'Attach the contract modification or the funder’s budget approval document'
      )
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
    lines: {
      budgetLineId: string | null
      newName: string | null
      newReportLine: string | null
      delta: Prisma.Decimal
      budgetLine: { name: string } | null
    }[]
  }): BudgetModificationDto {
    const lines = m.lines.map((l) => ({
      budgetLineId: l.budgetLineId,
      lineName: l.budgetLine?.name ?? l.newName ?? '',
      newReportLine: l.budgetLineId ? null : (l.newReportLine as ReportLine),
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
