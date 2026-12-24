import { Injectable } from '@nestjs/common'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  awardWindow,
  DEFAULT_HIGHLIGHTS,
  PAYROLL_BUDGET_KINDS,
  PAYROLL_BUDGET_KIND_LABELS,
  lineKey,
  payrollPlace,
  type DocumentPurpose,
  type HighlightField,
  type PayrollBudgetKind,
  type ReportLine,
} from '@ad/types'
import { PrismaService } from '../prisma/prisma.service'
import {
  countedTwice,
  countsOnBudget,
  participantPaySpend,
  PAYROLL_KIND_OF_COVER,
  payrollCovers,
  payrollRowKind,
} from '../reports/report-lines'
import { booksBillsOf, runRules, type Finding, type RuleMonth, type RuleProof } from './rules'
import { currentAmount, savedDeltasByLine } from '../engagements/budget-current'

const isoDate = (d: Date) => d.toISOString().slice(0, 10)

/** The dates a month's expenses may carry: the award's, extended by its grace period (#92). */
function allowedDates(
  e: {
    periodStart: Date | null
    periodEnd: Date | null
    graceBefore: number
    graceAfter: number
  },
  fallback: Date
): Pick<RuleMonth, 'contractStart' | 'contractEnd' | 'grace' | 'awardStart' | 'awardEnd'> {
  const w = awardWindow({
    periodStart: isoDate(e.periodStart ?? fallback),
    periodEnd: isoDate(e.periodEnd ?? fallback),
    graceBefore: e.graceBefore,
    graceAfter: e.graceAfter,
  })!
  return {
    contractStart: w.allowedStart,
    contractEnd: w.allowedEnd,
    grace: w.graceBefore > 0 || w.graceAfter > 0,
    awardStart: w.start,
    awardEnd: w.end,
  }
}

/** A proof link as the rules read it: its purpose, its file's kind and the words highlighted on it. */
const proofOf = (d: {
  purpose: string
  marks: unknown
  payRun?: boolean
  document: { kind: string }
}): RuleProof => ({
  purpose: d.purpose as DocumentPurpose,
  kind: d.document.kind,
  payRun: d.payRun === true,
  words: (Array.isArray(d.marks) ? (d.marks as { text?: unknown }[]) : [])
    .map((m) => m.text)
    .filter((t): t is string => typeof t === 'string'),
})

/** What the platform highlights on each kind of payroll proof: the newest setting per kind, else the defaults. */
export async function highlightsNow(
  prisma: PrismaClient
): Promise<Record<string, HighlightField[]>> {
  const rows = await prisma.highlightSetting.findMany({ orderBy: { changedAt: 'desc' } })
  const out: Record<string, HighlightField[]> = { ...DEFAULT_HIGHLIGHTS }
  for (const kind of Object.keys(DEFAULT_HIGHLIGHTS))
    out[kind] = (rows.find((r) => r.kind === kind)?.fields as HighlightField[]) ?? out[kind]!
  return out
}

/** Runs the rules over a month and stores the findings as Check rows (source 'rule'). */
@Injectable()
export class ChecksService {
  constructor(private readonly prisma: PrismaService) {}

  refresh(reportId: string): Promise<Finding[]> {
    return refreshChecks(this.prisma, reportId)
  }

  /** What the rules find in the month as it stands, without storing it: to compare with what a change leaves. */
  findings(reportId: string): Promise<Finding[]> {
    return findingsOf(this.prisma, reportId)
  }
}

/** The same, on any client: the seed uses it as the owner. */
export async function refreshChecks(prisma: PrismaClient, reportId: string): Promise<Finding[]> {
  const findings = await findingsOf(prisma, reportId)
  await prisma.$transaction([
    prisma.check.deleteMany({ where: { monthlyReportId: reportId, source: 'rule' } }),
    prisma.check.createMany({
      data: findings.map((f) => ({
        monthlyReportId: reportId,
        expenseId: f.expenseId ?? null,
        wexPaymentId: f.wexPaymentId ?? null,
        participantId: f.participantId ?? null,
        code: f.code,
        severity: f.severity,
        source: 'rule',
        message: f.message,
      })),
    }),
  ])
  return findings
}

type PayrollReport = {
  engagementId: string
  engagement: {
    name: string
    workspaceId: string
    workspace: { name: string }
    budgetLines: { name: string; reportLine: string }[]
  }
  expenses: { payrollKey: string | null; payrollKind: string | null }[]
  wexPayments: { grossAmount?: unknown }[]
  payrollMatchedAt?: Date | null
}

// A staff line Save wrote from payroll details says its kind in its key (`staff:<id>:<run end>:pay|taxes`,
// `participants:<run end>:taxes`); a books' payroll row says it in payrollKind.
const keyKind = (key: string | null): PayrollBudgetKind | null =>
  !key
    ? null
    : key.startsWith('participants:')
      ? 'participant-taxes'
      : key.startsWith('staff:')
        ? key.endsWith(':taxes')
          ? 'staff-taxes'
          : 'staff-pay'
        : null

/** The workspace's and the engagement's own payroll entries, as `payrollPlace` reads them. */
async function payrollEntriesOf(prisma: PrismaClient, report: PayrollReport) {
  const rows = await prisma.lineAlias.findMany({
    where: {
      workspaceId: report.engagement.workspaceId,
      list: 'payroll',
      OR: [{ engagementId: null }, { engagementId: report.engagementId }],
    },
    select: { name: true, engagementId: true, budgetLineName: true, unallowable: true },
  })
  return rows.map((r) => ({
    kind: r.name as PayrollBudgetKind,
    engagementId: r.engagementId,
    budgetLineName: r.unallowable ? null : r.budgetLineName,
  }))
}

/** Whether the engagement has staff: a matched month of it pays them even when the match wrote no line. */
const hasStaff = async (prisma: PrismaClient, report: PayrollReport) =>
  (await prisma.staffAssignment.count({ where: { engagementId: report.engagementId } })) > 0

/**
 * The kinds of payroll a month has (staff lines or books' payroll rows, participants' payments) whose budget line is
 * unclear on its engagement (payroll budget line items, #138): they count on no line until someone chooses.
 */
export async function payrollUnclearOf(
  prisma: PrismaClient,
  report: PayrollReport
): Promise<{ label: string; choices: string[]; engagement: string; workspace: string }[]> {
  const has = (k: PayrollBudgetKind) =>
    (k === 'participant-pay' && report.wexPayments.length > 0) ||
    report.expenses.some((e) => e.payrollKind === k || keyKind(e.payrollKey) === k)
  const kinds = PAYROLL_BUDGET_KINDS.filter(has)
  // A matched month has the payroll it pays even when none was written: the match writes no line of a kind while that
  // kind's line is unclear, and that must still block the month (review, 2026-11-28). Staff pay and taxes when the
  // engagement has staff; participant taxes when it paid participants.
  if (report.payrollMatchedAt) {
    const add = (k: PayrollBudgetKind) => !kinds.includes(k) && kinds.push(k)
    if (report.wexPayments.length) add('participant-taxes')
    if (
      !(['staff-pay', 'staff-taxes'] as const).every((k) => kinds.includes(k)) &&
      (await hasStaff(prisma, report))
    ) {
      add('staff-pay')
      add('staff-taxes')
    }
    kinds.sort((x, y) => PAYROLL_BUDGET_KINDS.indexOf(x) - PAYROLL_BUDGET_KINDS.indexOf(y))
  }
  if (!kinds.length) return []
  const entries = await payrollEntriesOf(prisma, report)
  return kinds.flatMap((k) => {
    const p = payrollPlace(k, report.engagementId, entries, report.engagement.budgetLines)
    return p.by === 'unclear'
      ? [
          {
            label: PAYROLL_BUDGET_KIND_LABELS[k],
            choices: p.choices.map((l) => l.name),
            engagement: report.engagement.name,
            workspace: report.engagement.workspace.name,
          },
        ]
      : []
  })
}

/**
 * The kinds of payroll a month paid that count on no budget line because the engagement's own row on Map Payroll Budget
 * Line Items says Not linked to a Budget Line Item, though it has a line the workspace lists for that pay (#144): a warning, never a blocker, since some
 * funders don't budget that pay. Only pay that truly counts nowhere: participants' payments (amount known), and pay a
 * matched month made that the match wrote no line for (staff pay and taxes when the engagement has staff, participant
 * taxes when it paid participants). A month with a books' row of a staff kind or participant taxes, or a line the match
 * wrote earlier, is left alone: that row counts on its own line (review of #149).
 */
export async function payrollNotLinkedOf(
  prisma: PrismaClient,
  report: PayrollReport
): Promise<
  { label: string; line: string; amount: number | null; engagement: string; workspace: string }[]
> {
  // A line the match wrote, or a books' row of the kind, still counts on its own line: that pay is on the budget.
  const written = (k: PayrollBudgetKind) =>
    report.expenses.some((e) => keyKind(e.payrollKey) === k || e.payrollKind === k)
  const paid = report.wexPayments.length > 0
  // Participants' payments cover their pay whatever line holds it, so a books' row of it is hidden then, never counted (#146).
  const kinds: PayrollBudgetKind[] = paid ? ['participant-pay'] : []
  if (report.payrollMatchedAt) {
    if (paid && !written('participant-taxes')) kinds.push('participant-taxes')
    const staff = (['staff-pay', 'staff-taxes'] as const).filter((k) => !written(k))
    if (staff.length && (await hasStaff(prisma, report))) kinds.push(...staff)
  }
  if (!kinds.length) return []
  const entries = await payrollEntriesOf(prisma, report)
  const total = report.wexPayments.reduce((t, w) => t + Number(w.grossAmount ?? 0), 0)
  return PAYROLL_BUDGET_KINDS.filter((k) => kinds.includes(k)).flatMap((k) => {
    const p = payrollPlace(k, report.engagementId, entries, report.engagement.budgetLines)
    // Only when the engagement has a line the workspace lists for this pay: a likely mistake (an own row that hides a
    // line added later). A program that never budgets the pay is not told every month (owner's decision, 2026-11-29).
    const listed = new Set(
      entries
        .filter((e) => e.kind === k && e.engagementId === null && e.budgetLineName)
        .map((e) => lineKey(e.budgetLineName!))
    )
    const line = report.engagement.budgetLines.find((l) => listed.has(lineKey(l.name)))
    return p.by === 'own' && !p.line && line
      ? [
          {
            label: PAYROLL_BUDGET_KIND_LABELS[k],
            line: line.name,
            amount: k === 'participant-pay' ? total : null,
            engagement: report.engagement.name,
            workspace: report.engagement.workspace.name,
          },
        ]
      : []
  })
}

/** A month waiting to be matched again (`payrollRematchOf`), as a query: for Save, and for the months after it. */
export const REMATCH_PENDING = {
  payrollRematchNeeded: true,
} satisfies Prisma.MonthlyReportWhereInput

/**
 * The first earlier month of the engagement waiting to be matched again: its payroll counts toward this month's totals
 * to date, so this month waits for it (review of #152).
 */
export async function earlierRematchOf(
  prisma: PrismaClient,
  report: { engagementId: string; period: string }
): Promise<string | null> {
  const m = await prisma.monthlyReport.findFirst({
    where: { engagementId: report.engagementId, period: { lt: report.period }, ...REMATCH_PENDING },
    orderBy: { period: 'asc' },
    select: { period: true },
  })
  return m?.period ?? null
}

/**
 * Whether the month's payroll match is out of date (#146): a mapping change moved a kind of payroll the match handled
 * (`BudgetService.applyRollup` sets `payrollRematchNeeded`), and only matching the month again with payroll details
 * clears it. Kept on the month, never worked out from its lines (review of #152).
 */
export function payrollRematchOf(report: { payrollRematchNeeded?: boolean }): boolean {
  return report.payrollRematchNeeded === true
}

/**
 * The budget lines of a closed month with no confirmed explanation (#115), when it is the engagement's latest closed or
 * submitted month: the burn rate page writes the explanations for that month alone. Empty for any other month.
 */
async function unexplainedOf(
  prisma: PrismaClient,
  report: {
    id: string
    engagementId: string
    period: string
    status: string
    engagement: { budgetLines: { id: string; name: string; sortOrder: number }[] }
  }
): Promise<string[]> {
  if (report.status !== 'closed' || !report.engagement.budgetLines.length) return []
  const later = await prisma.monthlyReport.count({
    where: {
      engagementId: report.engagementId,
      period: { gt: report.period },
      status: { in: ['closed', 'submitted'] },
    },
  })
  if (later) return []
  const done = await prisma.budgetLineExplanation.findMany({
    where: { monthlyReportId: report.id, confirmedAt: { not: null } },
    select: { budgetLineId: true },
  })
  const explained = new Set(done.map((x) => x.budgetLineId))
  return [...report.engagement.budgetLines]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter((l) => !explained.has(l.id))
    .map((l) => l.name)
}

async function findingsOf(prisma: PrismaClient, reportId: string): Promise<Finding[]> {
  {
    const report = await prisma.monthlyReport.findUniqueOrThrow({
      where: { id: reportId },
      include: {
        engagement: { include: { budgetLines: true, workspace: { select: { name: true } } } },
        expenses: { include: { documents: { include: { document: { select: { kind: true } } } } } },
        wexPayments: {
          include: {
            participant: { select: { displayName: true } },
            documents: { include: { document: { select: { kind: true } } } },
          },
        },
      },
    })
    const earlier = await prisma.expense.findMany({
      where: {
        engagementId: report.engagementId,
        monthlyReport: { period: { lt: report.period } },
      },
      select: {
        id: true,
        vendor: true,
        totalCost: true,
        date: true,
        reportLine: true,
        budgetLineId: true,
        allocatedAmount: true,
        monthlyReportId: true,
        payrollKey: true,
        payrollKind: true,
        account: true,
        memo: true,
      },
    })
    const wexByMonth = await prisma.wexPayment.groupBy({
      by: ['monthlyReportId'],
      where: {
        monthlyReport: { engagementId: report.engagementId, period: { lt: report.period } },
      },
      _sum: { grossAmount: true },
      _count: { _all: true },
    })
    // A books' payroll transaction stops counting once the match covers its kind of payroll on its month: it is then
    // kept for reconciliation, neither spent on the budget nor checked as a line of its own.
    const covers = payrollCovers(
      [...earlier, ...report.expenses.map((e) => ({ ...e, monthlyReportId: report.id }))],
      new Map([
        ...wexByMonth.map((g) => [g.monthlyReportId, g._count._all] as const),
        [report.id, report.wexPayments.length] as const,
      ])
    )
    const counted = earlier.filter((e) => countsOnBudget(e, covers.get(e.monthlyReportId)))
    const wexBefore = wexByMonth.reduce((t, g) => t + Number(g._sum.grossAmount ?? 0), 0)
    // Every budget check compares against the current (revised) budget: approved + saved modifications (#93).
    const deltas = await savedDeltasByLine(prisma, report.engagementId)
    const budget: Partial<Record<ReportLine, number>> = {}
    for (const b of report.engagement.budgetLines)
      budget[b.reportLine as ReportLine] =
        (budget[b.reportLine as ReportLine] ?? 0) + currentAmount(b.amount, deltas.get(b.id) ?? 0)
    const previouslyBilled: Partial<Record<ReportLine, number>> = {}
    for (const e of counted)
      previouslyBilled[e.reportLine as ReportLine] =
        (previouslyBilled[e.reportLine as ReportLine] ?? 0) + Number(e.allocatedAmount)
    const month: RuleMonth = {
      period: report.period,
      // A month exists only once the contract period is set (engagements.service), so these are present. Its grace
      // period extends them (#92).
      ...allowedDates(report.engagement, report.dueDate),
      dueDay: report.engagement.reportDueDay,
      budget,
      previouslyBilled,
      budgetLines: report.engagement.budgetLines.map((b) => ({
        id: b.id,
        name: b.name,
        amount: currentAmount(b.amount, deltas.get(b.id) ?? 0),
        previouslyBilled: [...counted, ...participantPaySpend([b], wexBefore)]
          .filter((e) => e.budgetLineId === b.id)
          .reduce((t, e) => t + Number(e.allocatedAmount), 0),
        // The participants' pay this month, when this line holds it.
        alsoNow: participantPaySpend(
          [b],
          report.wexPayments.reduce((t, w) => t + Number(w.grossAmount), 0)
        )[0]?.allocatedAmount,
      })),
      submittedAt: report.submittedAt?.toISOString() ?? null,
      expenses: report.expenses
        .filter((e) => countsOnBudget(e, covers.get(report.id)))
        .map((e) => ({
          id: e.id,
          itemNumber: e.itemNumber,
          date: isoDate(e.date),
          vendor: e.vendor,
          memo: e.memo,
          totalCost: Number(e.totalCost),
          allocatedAmount: Number(e.allocatedAmount),
          allocationType: e.allocationType as 'direct' | 'payroll' | 'usage',
          reportLine: e.reportLine as ReportLine,
          budgetLineId: e.budgetLineId,
          // The match's own line, or a books' payroll transaction that still counts: proved as payroll.
          fromPayroll: !!e.payrollKey || !!e.payrollKind,
          fromBooks: !!e.booksKey,
          ...booksBillsOf(e.booksBills),
          shareOfRun: !!e.payrollKey,
          countedTwice: countedTwice(e, covers.get(report.id))
            ? PAYROLL_BUDGET_KIND_LABELS[
                PAYROLL_KIND_OF_COVER[payrollRowKind(e)] as PayrollBudgetKind
              ].toLowerCase()
            : null,
          documents: e.documents.map((d) => d.purpose as DocumentPurpose),
          proofs: e.documents.map(proofOf),
        })),
      wexPayments: report.wexPayments.map((w) => ({
        id: w.id,
        label: `${w.participant.displayName}, ${isoDate(w.payPeriodStart)} to ${isoDate(w.payPeriodEnd)}`,
        grossAmount: Number(w.grossAmount),
        start: isoDate(w.payPeriodStart),
        end: isoDate(w.payPeriodEnd),
        proofs: w.documents.map(proofOf),
      })),
      highlights: await highlightsNow(prisma),
      payrollUnclear: await payrollUnclearOf(prisma, report),
      payrollNotLinked: await payrollNotLinkedOf(prisma, report),
      payrollRematch: payrollRematchOf(report),
      payrollRematchEarlier: await earlierRematchOf(prisma, report),
      unexplained: await unexplainedOf(prisma, report),
      earlierExpenses: earlier.map((e) => ({
        id: e.id,
        vendor: e.vendor,
        totalCost: Number(e.totalCost),
        date: isoDate(e.date),
      })),
    }
    return runRules(month)
  }
}
