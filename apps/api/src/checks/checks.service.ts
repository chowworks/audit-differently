import { Injectable, Logger } from '@nestjs/common'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  awardWindow,
  costLabel,
  costRulesFor,
  DEFAULT_HIGHLIGHTS,
  effectiveRulesForEngagement,
  ruleSetsOf,
  PAYROLL_BUDGET_KINDS,
  PAYROLL_BUDGET_KIND_LABELS,
  PAYROLL_REPORT_LINES,
  lineKey,
  payrollPlace,
  CROSS_CHECK_CODES,
  CROSS_MONTH_CHECK_CODES,
  type BooksSplitDto,
  type BooksBillSaved,
  type CheckCostDto,
  type CheckRecordsDto,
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
import {
  booksBillsOf,
  runRules,
  type Finding,
  type RuleBill,
  type RuleExpense,
  type RuleFile,
  type RuleMonth,
  type RuleOther,
  type RuleProof,
} from './rules'
import { kindOf } from '../aliases/resolve'
import { currentAmount, savedDeltasByLine } from '../engagements/budget-current'

const isoDate = (d: Date) => d.toISOString().slice(0, 10)

/**
 * The cost rules an expense meets (#116), when its engagement has any: its kind of spending from its QuickBooks name
 * (a person's choice on the list, else what the name says), checked against the rules in force on its date. A typed
 * expense with no account is read by its budget line's name, and left alone when that says no kind either.
 */
export function costOf(
  e: { account: string | null; date: Date },
  engagement: { ruleSets: string[]; awardTerms: unknown },
  lineName: string | null,
  chosen: { name: string; spendingKind: string | null }[]
): RuleExpense['cost'] {
  const d = costDetailOf(e, engagement, lineName, chosen)
  if (d === undefined || d === null)
    return d === null ? { kind: null, account: e.account! } : undefined
  const raising = d.rules.filter((x) => x.outcome !== 'allowed')
  // Labelled by what its rules count as (costLabel): a shared rule set's "not allowed" is something to confirm.
  return { kind: d.kind, strictest: costLabel(d.rules), rules: raising.length }
}

/**
 * The same, whole: the kind, how it is known and every rule, for the check's dialog. Undefined: nothing to check
 * (no rules on the engagement, or a typed expense whose line says no kind); null: an account whose kind is not known.
 */
export function costDetailOf(
  e: { account: string | null; date: Date },
  engagement: { ruleSets: string[]; awardTerms: unknown },
  lineName: string | null,
  chosen: { name: string; spendingKind: string | null }[]
): CheckCostDto | null | undefined {
  const rules = effectiveRulesForEngagement(
    engagement.ruleSets,
    engagement.awardTerms as Parameters<typeof effectiveRulesForEngagement>[1],
    isoDate(e.date)
  )
  if (!rules.setRules.length && !rules.awardRules.length) return undefined
  const k = e.account ? kindOf(e.account, chosen) : lineName ? kindOf(lineName, []) : null
  if (!k) return e.account ? null : undefined
  const r = costRulesFor(k.kind, rules)
  return {
    kind: k.kind,
    kindBy: k.by,
    account: e.account,
    rules: r.rules,
    waived: r.waived,
    overridden: r.overridden,
  }
}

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
  private readonly logger = new Logger(ChecksService.name)
  constructor(private readonly prisma: PrismaService) {}

  refresh(reportId: string): Promise<Finding[]> {
    return refreshChecks(this.prisma, reportId)
  }

  /**
   * Checks many months again after a change already saved (#116: rule sets, a kind of spending). One month that fails
   * doesn't stop the rest: it keeps its old checks until its next change, and the person is told how many failed.
   */
  async refreshEach(reportIds: string[]): Promise<{ months: number; failed: number }> {
    let failed = 0
    for (const id of reportIds)
      try {
        await refreshChecks(this.prisma, id)
      } catch (err) {
        failed++
        this.logger.error(`Checking month ${id} again failed: ${(err as Error).message}`)
      }
    return { months: reportIds.length, failed }
  }

  /**
   * The other months these expenses' cross-checks name (#204), read before the expenses are deleted (their checks go
   * with them): those months are checked again afterwards, so no check there still names an expense that is gone.
   */
  async monthsNamedBy(expenseIds: string[]): Promise<string[]> {
    if (!expenseIds.length) return []
    const rows = await this.prisma.check.findMany({
      where: {
        expenseId: { in: expenseIds },
        source: 'rule',
        code: { in: [...CROSS_MONTH_CHECK_CODES] },
      },
      select: { monthlyReportId: true, records: true },
    })
    return [...new Set(rows.flatMap((k) => monthsNamed(k.records, k.monthlyReportId)))]
  }

  /** What the rules find in the month as it stands, without storing it: to compare with what a change leaves. */
  findings(reportId: string): Promise<Finding[]> {
    return findingsOf(this.prisma, reportId)
  }
}

/** The same, on any client: the seed uses it as the owner. */
/**
 * Whether a decided check already answers this finding (#116): the same expense and code, and the same subject (a cost
 * rule check's kind of spending). One decided before subjects were kept answers any.
 */
export function answeredBy(
  decided: { expenseId: string | null; code: string; subject: string | null }[],
  f: Finding
): boolean {
  return decided.some(
    (d) =>
      d.expenseId === (f.expenseId ?? null) &&
      d.code === f.code &&
      (d.subject === null || d.subject === (f.subject ?? null))
  )
}

const spreadLog = new Logger('Checks')

/** The other months a cross-check names (#204): its expenses' months, this one aside. */
const monthsNamed = (records: unknown, reportId: string): string[] =>
  ((records as CheckRecordsDto | null)?.expenses ?? [])
    .map((x) => x.reportId)
    .filter((id) => id && id !== reportId)

/**
 * Checks a month again and stores its findings. A check about another month's expenses (charged twice, a bill's shares,
 * #204) shows on that month too, so the months it names now, or named before, are checked again after it: once, not
 * on from there (`spread` false), each on its own, and one that fails keeps its old checks and is logged.
 */
export async function refreshChecks(
  prisma: PrismaClient,
  reportId: string,
  spread = true
): Promise<Finding[]> {
  const findings = await findingsOf(prisma, reportId)
  const before = spread
    ? await prisma.check.findMany({
        where: {
          monthlyReportId: reportId,
          source: 'rule',
          code: { in: [...CROSS_MONTH_CHECK_CODES] },
        },
        select: { records: true },
      })
    : []
  await prisma.$transaction(async (tx) => {
    // One at a time with a decision on the same month (lockMonthChecks): a decision saved meanwhile is read here, so
    // its check is never raised again beside it.
    await lockMonthChecks(tx, reportId)
    // A decided check stays as decided, on file even once it no longer applies (#116); only open checks are replaced.
    // Its decision answers the same question only while the expense is the same kind of spending: an expense since
    // re-chosen as another kind is asked again. One decided before kinds were kept (no subject) answers any.
    // A cleared check (below) is no decision: it answers nothing, and goes once its warning is back.
    const decided = await tx.check.findMany({
      where: { monthlyReportId: reportId, source: 'rule', status: { notIn: ['open', 'cleared'] } },
      select: { expenseId: true, code: true, subject: true },
    })
    // A check about other months' expenses decided on one of them answers it here too (#204): the same bill or file.
    const twins = findings.filter((f) => f.subject && CROSS_MONTH_CHECK_CODES.includes(f.code))
    const workspaceId = twins.length
      ? (
          await tx.monthlyReport.findUniqueOrThrow({
            where: { id: reportId },
            select: { workspaceId: true },
          })
        ).workspaceId
      : null
    const decidedTwins = workspaceId
      ? await tx.check.findMany({
          where: {
            workspaceId,
            source: 'rule',
            // Kept as it is: a Fix it says something changed on its own month, so it answers only there.
            status: 'waived',
            code: { in: [...CROSS_MONTH_CHECK_CODES] },
            subject: { in: twins.map((f) => f.subject!) },
          },
          select: {
            code: true,
            subject: true,
            resolution: true,
            resolvedById: true,
            resolvedAt: true,
          },
          orderBy: { resolvedAt: 'desc' },
        })
      : []
    // Kept on another month and not yet here: saved here as kept too, with that explanation, who and when, so its row
    // shows the green chip and the dialog what was decided (the newest decision when several months kept it).
    const keptElsewhere = (f: Finding) =>
      CROSS_MONTH_CHECK_CODES.includes(f.code)
        ? decidedTwins.find((d) => d.code === f.code && d.subject === f.subject)
        : undefined
    // A cost rule warning that no longer applies, with nothing else raised about the expense's kind of spending (Fix
    // the data, #116), is kept as cleared, so its row shows it was dealt with: the green Cost Rule Explained chip.
    const costed = new Set(
      findings
        .filter((f) => f.code === 'cost-rule' || f.code === 'spending-kind-unknown')
        .map((f) => f.expenseId)
    )
    await tx.check.updateMany({
      where: {
        monthlyReportId: reportId,
        source: 'rule',
        status: 'open',
        code: 'cost-rule',
        expenseId: { not: null, notIn: [...costed].filter((x): x is string => !!x) },
      },
      data: { status: 'cleared', resolvedAt: new Date(), resolution: 'No cost rules apply now.' },
    })
    // A cross-check that no longer applies (#204), its records fixed here or on another month, is kept as cleared the
    // same way: the green chip. Not on an excluded expense, which leaves the month's checks, nor a note (no records).
    const crossKey = (k: { expenseId?: string | null; code: string }) => `${k.expenseId}|${k.code}`
    const crossFound = new Set(
      findings.filter((f) => f.records && CROSS_CHECK_CODES.includes(f.code)).map(crossKey)
    )
    const crossOpen = await tx.check.findMany({
      where: {
        monthlyReportId: reportId,
        source: 'rule',
        status: 'open',
        code: { in: [...CROSS_CHECK_CODES] },
        expenseId: { not: null },
      },
      select: {
        id: true,
        expenseId: true,
        code: true,
        records: true,
        expense: { select: { excludedFromGrant: true } },
      },
    })
    const crossGone = crossOpen
      .filter((k) => k.records && !k.expense?.excludedFromGrant && !crossFound.has(crossKey(k)))
      .map((k) => k.id)
    if (crossGone.length)
      await tx.check.updateMany({
        where: { id: { in: crossGone } },
        data: {
          status: 'cleared',
          resolvedAt: new Date(),
          resolution: 'This check no longer applies.',
        },
      })
    await tx.check.deleteMany({
      where: {
        monthlyReportId: reportId,
        source: 'rule',
        OR: [
          { status: 'open' },
          // A cleared check goes once its warning is back.
          {
            status: 'cleared',
            code: 'cost-rule',
            expenseId: { in: [...costed].filter((x): x is string => !!x) },
          },
          ...[...crossFound].map((key) => {
            const [expenseId, code] = key.split('|')
            return { status: 'cleared', expenseId, code }
          }),
        ],
      },
    })
    await tx.check.createMany({
      data: findings
        .filter((f) => !answeredBy(decided, f))
        .map((f) => ({
          ...((d) =>
            d
              ? {
                  status: 'waived',
                  resolution: d.resolution,
                  resolvedById: d.resolvedById,
                  resolvedAt: d.resolvedAt,
                }
              : {})(keptElsewhere(f)),
          monthlyReportId: reportId,
          expenseId: f.expenseId ?? null,
          wexPaymentId: f.wexPaymentId ?? null,
          participantId: f.participantId ?? null,
          code: f.code,
          severity: f.severity,
          source: 'rule',
          message: f.message,
          subject: f.subject ?? null,
          records: f.records ? (f.records as unknown as Prisma.InputJsonValue) : undefined,
        })),
    })
    // When they ran, for the Cost Rule Check dialog. In SQL, so the month's updatedAt (the payroll plan's fingerprint)
    // stays as it was.
    await tx.$executeRaw`UPDATE "MonthlyReport" SET "checksRanAt" = now() WHERE "id" = ${reportId}`
  })
  if (spread) {
    const named = new Set([
      ...findings.flatMap((f) => monthsNamed(f.records, reportId)),
      ...before.flatMap((k) => monthsNamed(k.records, reportId)),
    ])
    for (const id of named)
      try {
        await refreshChecks(prisma, id, false)
      } catch (err) {
        spreadLog.error(
          `Checking month ${id} again after ${reportId} failed: ${(err as Error).message}`
        )
      }
  }
  return findings
}

/**
 * Holds a month's checks for the rest of the transaction (#116): checking the month again and deciding one of its
 * checks take turns, so neither works from what the other is changing.
 */
export const lockMonthChecks = (tx: Prisma.TransactionClient, reportId: string) =>
  tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtext(${`month-checks:${reportId}`}))`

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

/** What the cross-checks read of an attached file (#204): its kind for the rules, and a receipt's amount. */
const DOC_FIELDS = {
  id: true,
  kind: true,
  sha256: true,
  fileName: true,
  receiptAmount: true,
  receiptReadBy: true,
} as const

/** An expense's receipts and invoices (#204), with the amount read from each. */
function filesOf(
  links: {
    purpose: string
    document: {
      id: string
      sha256: string
      fileName: string
      receiptAmount: unknown
      receiptReadBy: string | null
    }
  }[]
): RuleFile[] {
  return links
    .filter((l) => l.purpose === 'invoice')
    .map((l) => ({
      id: l.document.id,
      sha256: l.document.sha256,
      fileName: l.document.fileName,
      amount: l.document.receiptAmount == null ? null : Number(l.document.receiptAmount),
      readBy: l.document.receiptReadBy,
    }))
}

/** A books line's kept bills and the receipt each has (#204). */
function billReceiptsOf(saved: unknown): RuleExpense['billReceipts'] {
  if (!Array.isArray(saved)) return undefined
  return (saved as BooksBillSaved[])
    .filter((b) => !b.dropped)
    .map((b) => ({ transactionId: b.transactionId, amount: b.amount, documentId: b.documentId }))
}

/** A books line's transactions (#204): its kept bills'. */
function transactionsOf(saved: unknown): string[] {
  return (billReceiptsOf(saved) ?? []).map((b) => b.transactionId)
}

/**
 * The bill a shared cost is a share of (#204). A books line's is the transaction its split came from, with its total:
 * a transaction split by class is one bill however many accounts it touches (each line's total is the whole
 * transaction), and a journal entry's pool is one bill per account (each its own total). Its share is what it bills
 * plus the parts of bills dropped for want of proof (dropped on purpose, not a wrong split). Any other's bill is its
 * vendor, total and date.
 */
export function billOf(e: {
  allocationType: string
  vendor: string
  totalCost: unknown
  allocatedAmount: unknown
  date: Date
  booksSplit?: unknown
}): RuleBill | undefined {
  if (e.allocationType === 'direct') return undefined
  const split = e.booksSplit as BooksSplitDto | null | undefined
  if (split?.transactionId)
    return {
      key: `tx:${split.transactionId}|${split.how === 'entry' ? `${split.account}|` : ''}${split.total.toFixed(2)}`,
      total: split.total,
      share: Number(e.allocatedAmount) + (split.less ?? []).reduce((t, l) => t + l.off, 0),
    }
  const total = Number(e.totalCost)
  return {
    key: `same:${e.vendor.trim().toLowerCase()}|${total.toFixed(2)}|${isoDate(e.date)}`,
    total,
    share: Number(e.allocatedAmount),
  }
}

/**
 * The workspace's expenses on other months and engagements (#204), for charged twice and a bill's shares: every
 * engagement's, since the same bill may be charged to two awards. Read as the caller, so only what they may see.
 * Excluded ones are marked: no copy of a bill charged twice, but their share of a bill counts.
 */
async function othersOf(
  prisma: PrismaClient,
  report: { id: string; engagementId: string; engagement: { workspaceId: string } }
): Promise<RuleOther[]> {
  const rows = await prisma.expense.findMany({
    // This month's own excluded expenses too (#116): the month's rules leave them out, but their share of a bill counts.
    where: {
      workspaceId: report.engagement.workspaceId,
      OR: [
        { NOT: { monthlyReportId: report.id } },
        { monthlyReportId: report.id, excludedFromGrant: true },
      ],
    },
    select: {
      id: true,
      itemNumber: true,
      vendor: true,
      date: true,
      totalCost: true,
      allocatedAmount: true,
      allocationType: true,
      engagementId: true,
      monthlyReportId: true,
      reportLine: true,
      payrollKey: true,
      payrollKind: true,
      booksKey: true,
      booksSplit: true,
      booksBills: true,
      duplicateReason: true,
      excludedFromGrant: true,
      engagement: { select: { name: true } },
      monthlyReport: { select: { period: true } },
      documents: {
        where: { purpose: 'invoice' },
        select: { document: { select: { id: true, sha256: true, fileName: true } } },
      },
    },
  })
  return rows.map((x) => ({
    record: {
      id: x.id,
      itemNumber: x.itemNumber,
      vendor: x.vendor,
      date: isoDate(x.date),
      totalCost: Number(x.totalCost),
      allocatedAmount: Number(x.allocatedAmount),
      allocationType: x.allocationType as RuleOther['record']['allocationType'],
      engagementId: x.engagementId,
      engagementName: x.engagement.name,
      reportId: x.monthlyReportId,
      period: x.monthlyReport.period,
    },
    payroll:
      (PAYROLL_REPORT_LINES.has(x.reportLine as ReportLine) && !x.booksKey) ||
      !!x.payrollKey ||
      !!x.payrollKind,
    files: x.documents.map((d) => d.document),
    bill: billOf(x),
    transactions: transactionsOf(x.booksBills),
    duplicateReason: x.duplicateReason,
    excluded: x.excludedFromGrant,
  }))
}

/**
 * The budget lines of a closed month with no confirmed explanation (#115). Each closed month is explained for itself on
 * the burn rate page (its Explain button opens that month), so a later month closing never strands it. Empty for a
 * draft or a submitted month.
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
        engagement: {
          include: { budgetLines: true, workspace: { select: { name: true, ruleSets: true } } },
        },
        expenses: { include: { documents: { include: { document: { select: DOC_FIELDS } } } } },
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
        duplicateReason: true,
        monthlyReportId: true,
        payrollKey: true,
        payrollKind: true,
        excludedFromGrant: true,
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
    // The kinds of spending people chose for QuickBooks names that say none (#116).
    const chosen = await prisma.lineAlias.findMany({
      where: { workspaceId: report.engagement.workspaceId, list: 'spending' },
      select: { name: true, spendingKind: true },
    })
    const lineNames = new Map(report.engagement.budgetLines.map((b) => [b.id, b.name]))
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
          duplicateReason: e.duplicateReason,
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
          files: filesOf(e.documents),
          billReceipts: billReceiptsOf(e.booksBills),
          bill: billOf(e),
          transactions: transactionsOf(e.booksBills),
          cost: costOf(
            e,
            // The rule sets it follows (#116): its own list, or its workspace's.
            {
              ruleSets: ruleSetsOf(report.engagement, report.engagement.workspace),
              awardTerms: report.engagement.awardTerms,
            },
            e.budgetLineId ? (lineNames.get(e.budgetLineId) ?? null) : null,
            chosen
          ),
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
      here: {
        engagementId: report.engagementId,
        engagementName: report.engagement.name,
        reportId: report.id,
      },
      others: await othersOf(prisma, report),
      unexplained: await unexplainedOf(prisma, report),
    }
    return runRules(month)
  }
}
