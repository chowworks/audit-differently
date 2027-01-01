import { createHash, randomUUID } from 'node:crypto'
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import {
  PAYROLL_BUDGET_KINDS,
  payrollPlace,
  REPORT_LINE_LABELS,
  WRITE_ROLES,
  type AwardBudgetDraft,
  type AwardBudgetSaveRow,
  type BudgetChange,
  type BudgetFileDto,
  type BudgetFileRow,
  type BudgetFileVersionDto,
  type BudgetUploadChange,
  type PayrollBudgetKind,
  type ReportLine,
} from '@ad/types'
import type { Prisma } from '@prisma/client'
import { ChecksService } from '../checks/checks.service'
import { AccessLogService, type LogEntry } from '../core/access-log.service'
import { allow, tenantWhere, workspaceRole, type Caller } from '../core/caller'
import { changesOf, type Fields } from '../core/changes'
import { aiBudget } from '../core/ai-budget'
import { PrismaService } from '../prisma/prisma.service'
import { backToDraft, BECAUSE } from '../reports/back-to-draft'
import { countsOnBudget, payrollCovers } from '../reports/report-lines'
import { lockPayrollMapping } from './payroll-mapping-lock'
import { DOCUMENT_STORAGE, type DocumentStorage } from '../storage/document-storage.interface'
import { budgetFile, readBudgetFile } from './budget-file'
import { EngagementsService } from './engagements.service'
import { aiReadBudget, PREFILL_MIME } from './read-award'
import { looksLike } from '../documents/documents.service'

/** A budget line in the access log: its name, form line and amount by value, the note (free text) by name alone. */
export const BUDGET_LINE_FIELDS: Fields = {
  name: { label: 'Name', show: 'text' },
  reportLine: { label: 'Rolls up to', show: 'text', labels: REPORT_LINE_LABELS },
  amount: { label: 'Amount', show: 'money' },
  narrative: { label: 'Note' },
  payroll: { label: 'Payroll from the match on this line', show: 'text' },
}

type Sent = BudgetChange['backToDraft']
type Values = { name: string; reportLine: ReportLine; amount: string; narrative: string | null }

const CONTENT_TYPES = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
} as const

/** Thrown inside the save's transaction when the budget, as it stands there, already matches the file. */
class NothingChanged extends Error {}

/** Whether Save would write anything. */
const changesIn = (plan: { create: unknown[]; update: unknown[]; remove: unknown[] }) =>
  plan.create.length + plan.update.length + plan.remove.length > 0

/**
 * Refuses a file with any problem, whole. The answer carries the check as it stands now (`check`: the lines, what Save
 * does with each, the lines it removes, every problem with its row), so the screen shows it in place of an older one:
 * the budget may have changed since the person checked the file.
 */
function refuseProblems(dto: BudgetFileDto) {
  const n = dto.problems.length
  if (n)
    throw new BadRequestException({
      message: `The file has ${n} ${n === 1 ? 'problem' : 'problems'}: correct the file and upload it again`,
      problems: dto.problems,
      check: dto,
    })
}

/** An uploaded file as the controller passes it. */
export interface BudgetUpload {
  buffer: Buffer
  originalname: string
}

/**
 * The first month of an engagement with participant payments, or null: participant pay counts on its line in that month
 * and in every later month's spending to date, so those are the months a move of participant pay changes.
 */
export async function firstParticipantPay(
  db: Pick<Prisma.TransactionClient, 'monthlyReport'>,
  engagementId: string
): Promise<string | null> {
  const m = await db.monthlyReport.findFirst({
    where: { engagementId, wexPayments: { some: {} } },
    orderBy: { period: 'asc' },
    select: { period: true },
  })
  return m?.period ?? null
}

/**
 * The months whose payroll match handled this kind: it wrote lines of it (staff pay and taxes, participant taxes, by
 * their key) or left it off for want of a line (`payrollLeftOff`). A move of the kind to another line, or to none, makes
 * that match out of date, so those months are matched again (owner's decision, 2026-11-29, #146). Participants' pay is
 * their payments, counted on whichever line holds it as each month is read: no match to redo. Null for none.
 */
export function matchHandled(kind: PayrollBudgetKind): Prisma.MonthlyReportWhereInput | null {
  const keyed: Prisma.ExpenseWhereInput | null =
    kind === 'staff-pay'
      ? {
          AND: [
            { payrollKey: { startsWith: 'staff:' } },
            { NOT: { payrollKey: { endsWith: ':taxes' } } },
          ],
        }
      : kind === 'staff-taxes'
        ? { payrollKey: { startsWith: 'staff:', endsWith: ':taxes' } }
        : kind === 'participant-taxes'
          ? { payrollKey: { startsWith: 'participants:' } }
          : null
  return keyed ? { OR: [{ payrollLeftOff: { has: kind } }, { expenses: { some: keyed } }] } : null
}

/**
 * The first month whose numbers a move of this kind of payroll to `lineId` changes, or null (#147). A draft month's
 * books' payroll row of the kind that still counts on the budget and moves to the line changes that month's spending
 * and every later month's spending to date, so each locked month after it changes too. Participant pay also counts on
 * its line as each month is read, from the first month with participant payments. A move to no line moves no row.
 * The rollup's preview and its Save both ask this, so the dialog lists exactly the months Save puts back to draft.
 */
export async function firstChangedMonth(
  db: Pick<Prisma.TransactionClient, 'monthlyReport' | 'expense'>,
  engagementId: string,
  kind: PayrollBudgetKind,
  lineId: string | null
): Promise<string | null> {
  const participant =
    kind === 'participant-pay' ? await firstParticipantPay(db, engagementId) : null
  // A month whose match handled the kind is matched again after the move, so its numbers change (#146).
  const handled = matchHandled(kind)
  const matched = handled
    ? await db.monthlyReport.findFirst({
        where: { engagementId, ...handled },
        orderBy: { period: 'asc' },
        select: { period: true },
      })
    : null
  if (!lineId) return [participant, matched?.period].filter((p) => p).sort()[0] ?? null
  const rows = await db.expense.findMany({
    where: {
      engagementId,
      payrollKind: kind,
      monthlyReport: { status: 'draft' },
      OR: [{ budgetLineId: null }, { budgetLineId: { not: lineId } }],
    },
    select: {
      monthlyReportId: true,
      payrollKind: true,
      excludedFromGrant: true,
      monthlyReport: { select: { period: true } },
    },
  })
  // A row the match already covers on its month is hidden from the budget wherever it sits: moving it changes nothing.
  // Participant pay's rows are counted as moving whatever the cover (its months with payments are already reopened).
  let counting = rows
  if (rows.length && kind !== 'participant-pay') {
    const keyed = await db.expense.findMany({
      where: {
        monthlyReportId: { in: [...new Set(rows.map((r) => r.monthlyReportId))] },
        payrollKey: { not: null },
      },
      select: { monthlyReportId: true, payrollKey: true },
    })
    const covers = payrollCovers(keyed, new Map())
    counting = rows.filter((r) => countsOnBudget(r, covers.get(r.monthlyReportId)))
  }
  const periods = [
    ...(participant ? [participant] : []),
    ...(matched ? [matched.period] : []),
    ...counting.map((r) => r.monthlyReport.period),
  ].sort()
  return periods[0] ?? null
}

/**
 * The approved budget of an engagement (step 4): its budget lines as the contract names them, each with the funder form
 * line it rolls up to, its approved amount and a note. Every expense is spent against one of them. The budget comes
 * from an Excel file only (GitHub issue #98; owner's decisions, 2026-11-27): owners and bookkeepers download the
 * template with the current lines, upload it filled in, and the file replaces the whole budget. Each file saved is kept
 * as the budget history, to download again; the auditor sees neither the files nor the upload (owner's rule,
 * 2026-11-27). The month checks compare spending with these lines, so every change runs them again.
 */
@Injectable()
export class BudgetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engagements: EngagementsService,
    private readonly checks: ChecksService,
    private readonly log: AccessLogService,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage
  ) {}

  /** The template: a header row and the engagement's current lines, to fill in or edit. */
  async template(caller: Caller, engagementId: string): Promise<{ name: string; bytes: Buffer }> {
    const c = await this.writable(caller, engagementId)
    const lines = await this.prisma.budgetLine.findMany({
      where: { engagementId },
      orderBy: { sortOrder: 'asc' },
    })
    return { name: `${c.name} - budget.xlsx`, bytes: await budgetFile(lines) }
  }

  /** An uploaded budget file, read and checked against the budget: what Save would do, and every problem. */
  async readFile(caller: Caller, engagementId: string, file: BudgetUpload): Promise<BudgetFileDto> {
    const c = await this.writable(caller, engagementId)
    return (await this.check(this.prisma, c.id, await this.read(file))).dto
  }

  /**
   * Saves an uploaded budget file: it replaces the whole budget, all or nothing (owner's decisions, 2026-11-27). The
   * file is read and checked again, and refused whole with every problem if it has any. A line of the same name is
   * changed in place, never removed and added again (CLAUDE.md, "A budget line's name is its key"); a new name is
   * added; a line the file leaves out is removed, and one with spending refuses the file. A line's payroll from the
   * match is left as it is (#132 moves it off the budget line). The file is kept as the budget history. A change puts
   * every closed and submitted month back to draft, as any budget change does; a file that changes nothing writes
   * nothing.
   */
  async upload(
    caller: Caller,
    engagementId: string,
    file: BudgetUpload,
    // An emailed award's budget (#156): saved only while the engagement has none, checked inside the lock, so a
    // budget someone saved meanwhile is never replaced.
    onlyIfEmpty = false
  ): Promise<BudgetUploadChange> {
    const c = await this.writable(caller, engagementId)
    const read = await this.read(file)
    const first = await this.check(this.prisma, c.id, read)
    if (onlyIfEmpty && first.existing.length) return this.unchanged(caller, c.id)
    refuseProblems(first.dto)
    if (!changesIn(first)) return this.unchanged(caller, c.id)

    const ext = /\.csv$/i.test(file.originalname) ? 'csv' : 'xlsx'
    const storageKey = `${c.workspaceId}/${c.id}/general/${randomUUID()}.${ext}`
    await this.storage.upload(storageKey, file.buffer, CONTENT_TYPES[ext])
    let backed: Sent = []
    let counts = { added: 0, changed: 0, removed: 0 }
    try {
      await this.log.change(
        caller,
        async (tx) => {
          // One upload of this engagement at a time, each checked against the budget as the one before it left it:
          // two at once would each plan against the same old budget and leave a mix of both files.
          await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtext(${`budget-upload:${c.id}`}))`
          await lockPayrollMapping(tx, c.workspaceId)
          const plan = await this.check(tx, c.id, read)
          if (onlyIfEmpty && plan.existing.length) throw new NothingChanged()
          refuseProblems(plan.dto)
          if (!changesIn(plan)) throw new NothingChanged()
          counts = {
            added: plan.create.length,
            changed: plan.update.length,
            removed: plan.remove.length,
          }
          const lines: LogEntry[] = []
          const entry = (
            action: LogEntry['action'],
            description: string,
            changes: LogEntry['changes']
          ) =>
            lines.push({
              workspaceId: c.workspaceId,
              resource: 'engagement',
              subjectId: c.id,
              action,
              description,
              changes,
            })
          for (const r of plan.remove) {
            await tx.budgetLine.delete({ where: { id: r.id } })
            entry(
              'delete',
              `Removed ${r.name} from the approved budget of ${c.name}`,
              changesOf(r, null, BUDGET_LINE_FIELDS)
            )
          }
          for (const { had, values } of plan.update) {
            await tx.budgetLine.update({ where: { id: had.id }, data: values })
            entry(
              'update',
              `Changed ${had.name} on the approved budget of ${c.name}`,
              changesOf(had, values, BUDGET_LINE_FIELDS)
            )
          }
          for (const [i, values] of plan.create.entries()) {
            await tx.budgetLine.create({
              data: { engagementId: c.id, sortOrder: plan.existing.length + i, ...values },
            })
            entry(
              'create',
              `Added ${values.name} to the approved budget of ${c.name}`,
              changesOf(null, values, BUDGET_LINE_FIELDS)
            )
          }
          await tx.budgetFile.create({
            data: {
              engagementId: c.id,
              fileName: file.originalname.slice(0, 255) || `budget.${ext}`,
              contentType: CONTENT_TYPES[ext],
              size: file.buffer.length,
              sha256: createHash('sha256').update(file.buffer).digest('hex'),
              storageKey,
              lineCount: plan.dto.rows.length,
              // After the lock, not now(): a transaction's now() is when it began, so an upload that waited for the
              // one before it would sort first, and the history's Current would be the wrong file.
              uploadedAt: new Date(),
              uploadedById: caller.userId,
              uploadedByEmail: caller.email ?? caller.displayName,
            },
          })
          backed = await this.backToDraft(tx, caller, c)
          // Each kind of payroll onto the line Map Payroll Budget Line Items says (#142): a new line takes its payroll
          // from the list, and one the file removed gives its payroll up.
          await this.applyRollup(tx, caller, c, false)
          await this.log.alsoMany(tx, caller, lines)
          return { workspaceId: c.workspaceId }
        },
        // Built after the writes, with what the plan inside the lock did.
        () => ({
          workspaceId: c.workspaceId,
          resource: 'engagement',
          subjectId: c.id,
          action: 'update',
          description:
            `Uploaded a budget file to ${c.name}, replacing its approved budget: ` +
            `${counts.added} added, ${counts.changed} changed, ${counts.removed} removed`,
        }),
        { timeout: 30_000 }
      )
    } catch (e) {
      // Nothing was saved: the stored file goes too.
      await this.storage.delete(storageKey).catch(() => undefined)
      if (e instanceof NothingChanged) return this.unchanged(caller, c.id)
      throw e
    }
    return { ...(await this.done(caller, c.id, backed)), ...counts }
  }

  /**
   * Reads the approved budget from an uploaded award/proposal/contract document with Claude (#113, A-05), to draft
   * the budget lines. Nothing is stored and no budget is written: the document is read in memory and the draft
   * returned for the person to review, edit and save through `saveDraft`. Only with `withAi` (the person opted in)
   * and a readable type; otherwise an empty draft. The document reader logs its own read line under the workspace.
   */
  async draftFromDocument(
    caller: Caller,
    engagementId: string,
    file: BudgetUpload,
    withAi: boolean
  ): Promise<AwardBudgetDraft> {
    const c = await this.writable(caller, engagementId)
    const empty: AwardBudgetDraft = { lines: [], unplaceable: [] }
    const contentType = this.contentTypeOf(file.originalname)
    const typeOk = PREFILL_MIME.includes(contentType) && looksLike(file.buffer, contentType)
    if (!withAi || !typeOk) return empty
    const draft = await aiReadBudget(
      file.buffer,
      contentType,
      0,
      aiBudget(this.prisma, c.workspaceId)
    )
    await this.log.log(caller, {
      workspaceId: c.workspaceId,
      resource: 'engagement',
      subjectId: c.id,
      action: 'read',
      description: `Read a document with AI to draft the approved budget of ${c.name}`,
    })
    return draft ?? empty
  }

  /**
   * Saves a budget drafted from a document (#113, A-05): the lines the person reviewed and approved become the
   * approved budget, through the same replace-the-whole-budget path as an uploaded file (name is the key, lines
   * with spending are protected, closed and submitted months go back to draft). The approved lines are written to
   * a budget file so the budget keeps a downloadable history entry like any other.
   */
  async saveDraft(
    caller: Caller,
    engagementId: string,
    rows: AwardBudgetSaveRow[],
    onlyIfEmpty = false
  ): Promise<BudgetUploadChange> {
    if (!rows.length) throw new BadRequestException('There are no budget lines to save')
    const bytes = await budgetFile(
      rows.map((r) => ({
        name: r.name,
        reportLine: r.reportLine,
        amount: r.amount,
        narrative: r.narrative,
      }))
    )
    return this.upload(
      caller,
      engagementId,
      {
        buffer: bytes,
        originalname: 'Budget drafted from documents.xlsx',
      },
      onlyIfEmpty
    )
  }

  /** The content type a document reader expects, from the uploaded file's name (the modification reader's too). */
  contentTypeOf(fileName: string): string {
    const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase()
    if (ext === 'pdf') return 'application/pdf'
    if (ext === 'png') return 'image/png'
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
    if (ext === 'docx')
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    return 'application/octet-stream'
  }

  /** An uploaded file as read: kept in memory, never stored until Save. */
  private read(file: BudgetUpload) {
    return readBudgetFile(file.buffer, file.originalname)
  }

  /** A file that matches the budget: nothing is written, and no month goes back to draft. */
  private async unchanged(caller: Caller, engagementId: string): Promise<BudgetUploadChange> {
    return {
      ...(await this.engagements.detail(caller, engagementId)),
      backToDraft: [],
      added: 0,
      changed: 0,
      removed: 0,
    }
  }

  /** The budget history: every budget file saved, newest first; the newest is the current budget's. */
  async history(caller: Caller, engagementId: string): Promise<BudgetFileVersionDto[]> {
    const c = await this.writable(caller, engagementId)
    const files = await this.prisma.budgetFile.findMany({
      where: { engagementId: c.id },
      orderBy: { uploadedAt: 'desc' },
    })
    return files.map((f, i) => ({
      id: f.id,
      fileName: f.fileName,
      uploadedAt: f.uploadedAt.toISOString(),
      uploadedByEmail: f.uploadedByEmail,
      lineCount: f.lineCount,
      current: i === 0,
    }))
  }

  /** A budget file of the history, as it was uploaded, to view or download. Logged. */
  async historyFile(
    caller: Caller,
    engagementId: string,
    fileId: string
  ): Promise<{ name: string; contentType: string; bytes: Buffer }> {
    const c = await this.writable(caller, engagementId)
    const f = await this.prisma.budgetFile.findFirst({
      where: { id: fileId, engagementId: c.id, ...tenantWhere(caller) },
    })
    if (!f) throw new NotFoundException()
    const bytes = await this.storage.read(f.storageKey)
    await this.log.log(caller, {
      workspaceId: c.workspaceId,
      resource: 'engagement',
      subjectId: c.id,
      action: 'read',
      description: `Opened the budget file ${f.fileName} of ${c.name}, uploaded ${f.uploadedAt.toISOString().slice(0, 10)}`,
    })
    return { name: f.fileName, contentType: f.contentType, bytes }
  }

  /**
   * An uploaded file read and checked against the engagement's budget: each line with what Save does with it, the
   * lines Save removes, every problem in the file's order, and the writes Save makes.
   */
  private async check(
    db: Pick<Prisma.TransactionClient, 'budgetLine'>,
    engagementId: string,
    read: Awaited<ReturnType<typeof readBudgetFile>>
  ) {
    const existing = await db.budgetLine.findMany({
      where: { engagementId },
      // modificationLines: a line a budget modification touched is kept, like a line with spending (#93).
      // explanations: a line explained on a closed or submitted month is kept, so its form keeps printing it (#115).
      include: {
        _count: {
          select: {
            expenses: true,
            modificationLines: true,
            explanations: { where: { monthlyReport: { status: { in: ['closed', 'submitted'] } } } },
          },
        },
      },
      orderBy: { sortOrder: 'asc' },
    })
    const byName = new Map(existing.map((e) => [e.name.toLowerCase(), e]))
    const problems = [...read.problems]
    const rows: BudgetFileRow[] = []
    const create: Values[] = []
    const update: { had: (typeof existing)[number]; values: Values }[] = []
    for (const r of read.rows) {
      const values: Values = {
        name: r.name,
        reportLine: r.reportLine,
        amount: r.amount.toFixed(2),
        narrative: r.narrative,
      }
      const had = byName.get(r.name.toLowerCase())
      if (!had) {
        create.push(values)
        rows.push({ ...r, action: 'new' })
      } else if (had._count.expenses > 0 && had.reportLine !== r.reportLine)
        problems.push({
          row: r.row,
          reason: `${had.name} has spending, so it keeps the monthly report line ${REPORT_LINE_LABELS[had.reportLine as ReportLine]}`,
        })
      else {
        const changed = changesOf(had, values, BUDGET_LINE_FIELDS).length > 0
        if (changed) update.push({ had, values })
        rows.push({ ...r, action: changed ? 'change' : 'same' })
      }
    }
    const left = existing.filter((e) => !read.names.has(e.name.toLowerCase()))
    for (const e of left.filter((l) => l._count.expenses > 0))
      problems.push({ row: null, reason: `${e.name} has spending, so it must stay in the file` })
    // A line a budget modification touched must stay too, or removing it would lose the modification (#93).
    for (const e of left.filter((l) => l._count.expenses === 0 && l._count.modificationLines > 0))
      problems.push({
        row: null,
        reason: `${e.name} has budget modifications, so it must stay in the file`,
      })
    // A line explained on a closed or submitted month stays: its explanation prints on that month's form (#115).
    for (const e of left.filter(
      (l) =>
        l._count.expenses === 0 && l._count.modificationLines === 0 && l._count.explanations > 0
    ))
      problems.push({
        row: null,
        reason: `${e.name} is explained on a closed or submitted month's form, so it must stay in the file`,
      })
    const remove = left.filter(
      (l) =>
        l._count.expenses === 0 && l._count.modificationLines === 0 && l._count.explanations === 0
    )
    problems.sort((a, b) => (a.row ?? Infinity) - (b.row ?? Infinity))
    return {
      dto: { rows, removed: remove.map((e) => e.name), problems },
      create,
      update,
      remove,
      existing,
    }
  }

  /**
   * Every kind of payroll onto the line the payroll rollup says (#138), on `tx`: each line's ticks follow the list, and
   * the books' payroll rows of a kind that moved follow its new line, on draft months only (a locked month keeps its
   * rows, and the match's lines keep theirs). With `sendBack` (the rollup's own save; a budget change has reopened every
   * month already), only the months whose numbers change go back to draft (owner's decision, 2026-11-27): the locked
   * months from the first whose numbers the move changes (`firstChangedMonth`, #147).
   */
  async applyRollup(
    tx: Prisma.TransactionClient,
    caller: Caller,
    c: { id: string; name: string; workspaceId: string },
    sendBack: boolean
  ): Promise<{ changed: boolean; rows: { moved: number; stayed: number }; backed: Sent }> {
    const { list, lines } = await this.rollupOf(tx, c)
    const want = new Map(lines.map((l) => [l.id, [] as PayrollBudgetKind[]]))
    const arrived: { lineId: string; kind: PayrollBudgetKind }[] = []
    for (const kind of PAYROLL_BUDGET_KINDS) {
      const holder = payrollPlace(kind, c.id, list, lines).line
      if (!holder) continue
      want.get(holder.id)!.push(kind)
      if (!holder.payroll.includes(kind)) arrived.push({ lineId: holder.id, kind })
    }
    // The first month whose numbers change, worked out before anything is written (#147).
    let from: string | null = null
    const moved: PayrollBudgetKind[] = []
    for (const kind of PAYROLL_BUDGET_KINDS) {
      const before = lines.find((l) => l.payroll.includes(kind))?.id ?? null
      const after = [...want].find(([, kinds]) => kinds.includes(kind))?.[0] ?? null
      if (before !== after) moved.push(kind)
      if (before === after || !sendBack) continue
      const first = await firstChangedMonth(tx, c.id, kind, after)
      if (first && (!from || first < from)) from = first
    }
    const differs = lines.filter(
      (l) =>
        want.get(l.id)!.join() !== PAYROLL_BUDGET_KINDS.filter((k) => l.payroll.includes(k)).join()
    )
    const rows = { moved: 0, stayed: 0 }
    if (!differs.length) return { changed: false, rows, backed: [] }
    for (const l of differs)
      await tx.budgetLine.update({ where: { id: l.id }, data: { payroll: want.get(l.id)! } })
    const backed = sendBack && from ? await this.backToDraft(tx, caller, c, from) : []
    // The match of each month that handled a kind that moved is out of date: the month shows as not matched, and can't
    // be closed until it is matched again (owner's decision, 2026-11-29, #146). A locked month the match handled was
    // reopened just above, so it is a draft here too (review of #152).
    const handled = moved.flatMap((k) => matchHandled(k) ?? [])
    if (handled.length)
      await tx.monthlyReport.updateMany({
        where: {
          engagementId: c.id,
          status: 'draft',
          OR: handled,
        },
        data: { payrollMatchedAt: null, payrollRematchNeeded: true },
      })
    for (const a of arrived) {
      const r = await this.moveBooksPayroll(tx, c.id, a.lineId, [a.kind])
      rows.moved += r.moved
      rows.stayed += r.stayed
    }
    return { changed: true, rows, backed }
  }

  /** The payroll entries of an engagement (the workspace's and its own) and its lines, on `tx`. */
  private async rollupOf(tx: Prisma.TransactionClient, c: { id: string; workspaceId: string }) {
    const [entries, lines] = await Promise.all([
      tx.lineAlias.findMany({
        where: {
          workspaceId: c.workspaceId,
          list: 'payroll',
          OR: [{ engagementId: null }, { engagementId: c.id }],
        },
        select: { name: true, engagementId: true, budgetLineName: true, unallowable: true },
      }),
      tx.budgetLine.findMany({
        where: { engagementId: c.id },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, name: true, reportLine: true, payroll: true },
      }),
    ])
    const list = entries.flatMap((e) =>
      (PAYROLL_BUDGET_KINDS as readonly string[]).includes(e.name)
        ? [
            {
              kind: e.name as PayrollBudgetKind,
              engagementId: e.engagementId,
              budgetLineName: e.unallowable ? null : e.budgetLineName,
            },
          ]
        : []
    )
    return { list, lines }
  }

  /**
   * The books' payroll rows (imported, kept for payroll reconciliation) of the kinds a line now takes follow it, so the
   * old line shows no spending that is no longer its own and a re-import finds them where they belong. Runs after the
   * change put every closed and submitted month back to draft, so a month still locked (a closing approved meanwhile)
   * keeps its rows, which are counted for the log line.
   */
  private async moveBooksPayroll(
    tx: Prisma.TransactionClient,
    engagementId: string,
    lineId: string,
    kinds: PayrollBudgetKind[]
  ) {
    if (!kinds.length) return { moved: 0, stayed: 0 }
    const where = {
      engagementId,
      payrollKind: { in: kinds },
      OR: [{ budgetLineId: null }, { budgetLineId: { not: lineId } }],
    }
    const { count: moved } = await tx.expense.updateMany({
      where: { ...where, monthlyReport: { status: 'draft' } },
      data: { budgetLineId: lineId },
    })
    const stayed = await tx.expense.count({ where })
    return { moved, stayed }
  }

  /** The engagement, if the caller may change its budget: another workspace's is a 404, an auditor's a 403. */
  private async writable(caller: Caller, engagementId: string) {
    const c = await this.prisma.engagement.findFirst({
      where: { id: engagementId, ...tenantWhere(caller) },
      include: { workspace: true },
    })
    if (!c) throw new NotFoundException()
    allow(
      workspaceRole(caller, c.workspaceId, WRITE_ROLES),
      'Only an owner or bookkeeper changes the budget'
    )
    return c
  }

  /**
   * Every closed or submitted month was closed against the budget as it stood, so a budget change puts each one back
   * to draft in the change's own transaction (the owner's decisions, 2026-10-16): a closed month sent back, a
   * submitted one reopened with its history kept, one line per month in the person's name. Drafts are untouched.
   */
  private async backToDraft(
    tx: Prisma.TransactionClient,
    caller: Caller,
    c: { id: string; name: string; workspaceId: string },
    /** Only this month and later (the payroll rollup's own save). */
    from?: string
  ): Promise<Sent> {
    const locked = await tx.monthlyReport.findMany({
      where: {
        engagementId: c.id,
        status: { in: ['closed', 'submitted'] },
        ...(from ? { period: { gte: from } } : {}),
      },
      select: { id: true },
      orderBy: { period: 'asc' },
    })
    const sent: Sent = []
    for (const m of locked) {
      const { entry, ...month } = await backToDraft(tx, caller, m.id, c, BECAUSE.budget)
      await this.log.also(tx, caller, entry)
      sent.push(month)
    }
    return sent
  }

  /**
   * Every month's checks compare spending with the budget, so a change re-checks every month. Answers with the page's
   * data and the months it put back to draft.
   */
  private async done(caller: Caller, engagementId: string, sent: Sent): Promise<BudgetChange> {
    await this.recheck(engagementId)
    return { ...(await this.engagements.detail(caller, engagementId)), backToDraft: sent }
  }

  /** Every month of the engagement checked again (a budget change, or the payroll rollup's). */
  async recheck(engagementId: string) {
    const reports = await this.prisma.monthlyReport.findMany({
      where: { engagementId },
      select: { id: true },
    })
    for (const r of reports) await this.checks.refresh(r.id)
  }
}
