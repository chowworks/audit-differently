import { Injectable, NotFoundException } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import {
  DOCUMENT_KIND_LABELS,
  REPORT_LINE_LABELS,
  FIND_KINDS,
  FIND_MAX_LENGTH,
  FIND_MIN_LENGTH,
  FIND_PER_KIND,
  PAYROLL_DOCUMENT_KINDS,
  PAYROLL_PERSONAL_KINDS,
  type DocumentKind,
  type FindHit,
  type FindKind,
  type FindResult,
  type ReportLine,
} from '@ad/types'
import { AccessLogService } from '../core/access-log.service'
import { workspaceRole, type Caller } from '../core/caller'
import { howMany } from '../core/changes'
import { PrismaService } from '../prisma/prisma.service'
import { tagTypesOf } from '../workspaces/tags'

const money = (v: Prisma.Decimal | number) =>
  Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const day = (d: Date) => d.toISOString().slice(0, 10)

/** The words of a search: exact, any case, as every search here. */
export function wordsOf(typed: string): string[] {
  return typed.trim().slice(0, FIND_MAX_LENGTH).split(/\s+/).filter(Boolean)
}

/** A word that reads as an amount ("1200", "$1,200.50"), as a number; else null. */
export function amountOf(word: string): number | null {
  if (!/^\$?\d[\d,]*(\.\d{1,2})?$/.test(word)) return null
  const n = Number(word.replace(/[$,]/g, ''))
  return Number.isFinite(n) ? n : null
}

/** Postgres LIKE reads `%`, `_` and a backslash as patterns; a typed one is only itself. */
export const literal = (word: string) => word.replace(/[\\%_]/g, (c) => `\\${c}`)
const has = (field: string, word: string) => ({
  [field]: { contains: literal(word), mode: 'insensitive' as const },
})
/** Every word in one of these fields (or matched by `more`, for an amount, a tag or a kind). */
const everyWord = <W>(words: string[], fields: string[], more?: (w: string) => W[]) => ({
  AND: words.map((w) => ({ OR: [...fields.map((f) => has(f, w)), ...(more?.(w) ?? [])] })),
})

/**
 * Find anything's records (#258): the records of one workspace an owner or bookkeeper finds by exact words, each only
 * where that role may open it. An auditor, or someone not in the workspace, finds nothing (404): their final report
 * has its own search (Chow, 2026-12-29). Emailed documents still waiting to be filed are left out, as is the text
 * inside a document: names and what was read off a receipt only. A search that shows participants, staff or
 * documents writes one line in the access log, with the counts and never the words typed.
 */
@Injectable()
export class FindService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly log: AccessLogService
  ) {}

  async find(caller: Caller, workspaceId: string, typed: string): Promise<FindResult> {
    const owner = workspaceRole(caller, workspaceId, ['owner'])
    if (!owner && !workspaceRole(caller, workspaceId, ['bookkeeper'])) throw new NotFoundException()
    const total = Object.fromEntries(FIND_KINDS.map((k) => [k, 0])) as Record<FindKind, number>
    const words = wordsOf(typed)
    if (words.join(' ').length < FIND_MIN_LENGTH) return { hits: [], total }

    const workspace = await this.prisma.workspace.findFirst({
      where: { id: workspaceId },
      select: { tagTypes: true, bookkeepersSeeStaffPayroll: true },
    })
    if (!workspace) throw new NotFoundException()
    const inWorkspace = { workspaceId }
    const take = FIND_PER_KIND

    // Tags are kept by key: a word finds the keys whose type or value says it.
    const tags = tagTypesOf(workspace).flatMap((t) =>
      t.values.map((v) => ({
        key: `${t.key}:${v.key}`,
        words: `${t.label} ${v.label}`.toLowerCase(),
      }))
    )
    const tagged = (w: string) => {
      const keys = tags.filter((t) => t.words.includes(w.toLowerCase())).map((t) => t.key)
      return keys.length ? [{ tags: { hasSome: keys } }] : []
    }
    const amount = (fields: string[]) => (w: string) => {
      const n = amountOf(w)
      return n === null ? [] : fields.map((f) => ({ [f]: n }))
    }
    const reportLines = (w: string) => {
      const found = (Object.keys(REPORT_LINE_LABELS) as ReportLine[]).filter((l) =>
        REPORT_LINE_LABELS[l].toLowerCase().includes(w.toLowerCase())
      )
      return found.length ? [{ reportLine: { in: found } }] : []
    }
    const kinds = (w: string) => {
      const found = (Object.keys(DOCUMENT_KIND_LABELS) as DocumentKind[]).filter((k) =>
        DOCUMENT_KIND_LABELS[k].toLowerCase().includes(w.toLowerCase())
      )
      return found.length ? [{ kind: { in: found } }] : []
    }

    // Emailed documents still in the inbox are not found here; filed ones are ordinary documents.
    const inbox = await this.prisma.inboundReceipt.findMany({
      where: { workspaceId, status: { not: 'filed' } },
      select: { documentIds: true },
    })
    const waiting = inbox.flatMap((i) => i.documentIds)
    // A bookkeeper finds the documents of an engagement that a bookkeeper opens: no eligibility record or enrollment
    // form (personalRolesFor), and no payroll file when an owner turned "Bookkeepers see and process payroll" off.
    const documentWhere: Prisma.DocumentWhereInput = {
      ...inWorkspace,
      ...(waiting.length ? { id: { notIn: waiting } } : {}),
      ...(owner
        ? {}
        : {
            engagementId: { not: null },
            OR: [{ sensitivity: 'financial' }, { kind: { in: [...PAYROLL_PERSONAL_KINDS] } }],
            ...(workspace.bookkeepersSeeStaffPayroll
              ? {}
              : { kind: { notIn: [...PAYROLL_DOCUMENT_KINDS] } }),
          }),
      ...everyWord(words, ['fileName', 'receiptVendor'], (w) => [
        ...amount(['receiptAmount'])(w),
        ...kinds(w),
      ]),
    } as Prisma.DocumentWhereInput

    const expenseWhere = {
      ...inWorkspace,
      ...everyWord(words, ['vendor', 'memo', 'account', 'itemNumber'], (w) => [
        ...amount(['totalCost', 'allocatedAmount'])(w),
        ...tagged(w),
      ]),
    } as Prisma.ExpenseWhereInput
    const participantWhere = {
      ...inWorkspace,
      ...everyWord(words, ['displayName', 'participantId']),
    } as Prisma.ParticipantWhereInput
    const staffWhere = {
      ...inWorkspace,
      ...everyWord(words, ['name']),
    } as Prisma.StaffMemberWhereInput
    const lineWhere = {
      ...inWorkspace,
      // The report line as the Budget screen names it ("Staff Fringe Benefits"), not its key.
      ...everyWord(words, ['name', 'narrative'], (w) => [
        ...amount(['amount'])(w),
        ...reportLines(w),
      ]),
    } as Prisma.BudgetLineWhereInput
    const findingWhere = {
      ...inWorkspace,
      ...everyWord(words, ['message']),
    } as Prisma.CheckWhereInput

    const engagement = { select: { id: true, name: true } }
    const [expenses, participants, staff, documents, lines, findings, counts] = await Promise.all([
      this.prisma.expense.findMany({
        where: expenseWhere,
        orderBy: { date: 'desc' },
        take,
        include: { engagement, monthlyReport: { select: { id: true, period: true } } },
      }),
      this.prisma.participant.findMany({
        where: participantWhere,
        orderBy: { displayName: 'asc' },
        take,
        include: { engagement },
      }),
      // The staff list is an owner's (and an auditor's) to read, never a bookkeeper's.
      owner
        ? this.prisma.staffMember.findMany({ where: staffWhere, orderBy: { name: 'asc' }, take })
        : Promise.resolve([]),
      this.prisma.document.findMany({
        where: documentWhere,
        orderBy: { uploadedAt: 'desc' },
        take,
        include: {
          engagement,
          // The participants whose files hold it: one of another engagement can hold a document too.
          participants: {
            select: { participant: { select: { engagement } } },
            orderBy: { participantId: 'asc' },
          },
        },
      }),
      this.prisma.budgetLine.findMany({
        where: lineWhere,
        orderBy: [{ engagement: { name: 'asc' } }, { sortOrder: 'asc' }],
        take,
        include: { engagement },
      }),
      this.prisma.check.findMany({
        where: findingWhere,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take,
        include: {
          monthlyReport: {
            select: { id: true, period: true, engagement },
          },
        },
      }),
      Promise.all([
        this.prisma.expense.count({ where: expenseWhere }),
        this.prisma.participant.count({ where: participantWhere }),
        owner ? this.prisma.staffMember.count({ where: staffWhere }) : Promise.resolve(0),
        this.prisma.document.count({ where: documentWhere }),
        this.prisma.budgetLine.count({ where: lineWhere }),
        this.prisma.check.count({ where: findingWhere }),
      ]),
    ])
    ;[
      total.transaction,
      total.participant,
      total.staff,
      total.document,
      total['budget-line'],
      total.finding,
    ] = counts

    // A month's document opens on its month's page, which is where it is shown.
    const months = await this.prisma.monthlyReport.findMany({
      where: {
        ...inWorkspace,
        OR: documents
          .filter((d) => d.engagementId && d.period)
          .map((d) => ({ engagementId: d.engagementId!, period: d.period! })),
      },
      select: { id: true, engagementId: true, period: true },
    })
    const monthOf = new Map(months.map((m) => [`${m.engagementId}:${m.period}`, m.id]))
    const of = (e: { id: string; name: string } | null) => ({
      engagementId: e?.id ?? null,
      engagementName: e?.name ?? null,
    })
    const none = { reportId: null, period: null }
    const hits: FindHit[] = [
      ...expenses.map((x) => ({
        kind: 'transaction' as const,
        id: x.id,
        title: x.vendor,
        detail: [money(x.allocatedAmount), day(x.date), x.memo].filter(Boolean).join(' · '),
        ...of(x.engagement),
        reportId: x.monthlyReport.id,
        period: x.monthlyReport.period,
      })),
      ...participants.map((p) => ({
        kind: 'participant' as const,
        id: p.id,
        title: p.displayName,
        detail: `Participant ${p.participantId}`,
        ...of(p.engagement),
        ...none,
      })),
      ...staff.map((s) => ({
        kind: 'staff' as const,
        id: s.id,
        title: s.name,
        detail: s.role ? `Staff · ${s.role}` : 'Staff',
        ...of(null),
        ...none,
      })),
      ...documents.map((d) => ({
        kind: 'document' as const,
        id: d.id,
        title: d.fileName,
        detail: [
          DOCUMENT_KIND_LABELS[d.kind as DocumentKind] ?? d.kind,
          d.receiptVendor,
          d.receiptAmount === null ? null : money(d.receiptAmount),
        ]
          .filter(Boolean)
          .join(' · '),
        // Where it can be seen: a participant's file (on that participant's engagement, its own one first), its
        // month's page, else the engagement's Files.
        ...of(
          d.participants.length
            ? (
                d.participants.find((p) => p.participant.engagement.id === d.engagementId) ??
                d.participants[0]!
              ).participant.engagement
            : d.engagement
        ),
        participantFile: d.participants.length > 0,
        reportId:
          (d.engagementId && d.period && monthOf.get(`${d.engagementId}:${d.period}`)) || null,
        period: d.period,
      })),
      ...lines.map((l) => ({
        kind: 'budget-line' as const,
        id: l.id,
        title: l.name,
        detail: [`Budget line · ${money(l.amount)}`, l.narrative].filter(Boolean).join(' · '),
        ...of(l.engagement),
        ...none,
      })),
      ...findings.map((f) => ({
        kind: 'finding' as const,
        id: f.id,
        title: f.message,
        detail: `${f.severity === 'blocker' ? 'Blocker' : 'Finding'} · ${f.status}`,
        ...of(f.monthlyReport.engagement),
        reportId: f.monthlyReport.id,
        period: f.monthlyReport.period,
      })),
    ]

    const shown = [
      participants.length && howMany(participants.length, 'participant'),
      staff.length && howMany(staff.length, 'person on the staff list', 'people on the staff list'),
      documents.length && howMany(documents.length, 'document'),
    ].filter(Boolean)
    if (shown.length)
      await this.log.log(caller, {
        workspaceId,
        resource: 'workspace',
        subjectId: workspaceId,
        action: 'list',
        description: `Searched with Find anything (${shown.join(', ')} shown)`,
      })
    return { hits, total }
  }
}
