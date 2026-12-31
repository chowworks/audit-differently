import {
  DOCUMENT_KIND_LABELS,
  outsideCostRules,
  PAYROLL_REPORT_LINES,
  type BooksBillSaved,
  type CheckCode,
  type CheckRecordDocument,
  type CheckRecordExpense,
  type CheckRecordsDto,
  type CheckSeverity,
  type DocumentKind,
  type DocumentPurpose,
  type HighlightField,
  type ReportLine,
  RULE_OUTCOME_LABELS,
  SPENDING_KIND_LABELS,
  type RuleOutcome,
  type SpendingKind,
  sharePercent,
} from '@ad/types'
import { monthName } from '../core/changes'
import { dateSpans } from '../payroll/highlights'
import { amountPattern } from '../payroll/statement-lines'

/**
 * The compliance rules, as pure functions over one month of a contract. No database, no I/O: the service
 * that saves an expense builds a RuleMonth and writes the findings as Check rows; the web app can run the
 * same function for instant feedback. Each rule is one entry in the product brief's table (section 8).
 */

export interface RuleExpense {
  id: string
  itemNumber: string
  /** YYYY-MM-DD */
  date: string
  vendor: string
  memo?: string | null
  totalCost: number
  allocatedAmount: number
  allocationType: 'direct' | 'payroll' | 'usage' | 'books'
  reportLine: ReportLine
  /** The engagement's budget line it is spent against; null: none chosen yet. */
  budgetLineId?: string | null
  /** Written by the payroll match from payroll details: a payroll line whatever its budget line. */
  fromPayroll?: boolean
  /** Written by the month's expenses from the books: a bill, proved by its invoice and payment whatever its line. */
  fromBooks?: boolean
  /**
   * A books line's bills that have no receipt and are not dropped (owner's decision, 2026-11-12): the line is shown
   * with its receipts so far, and these named, so an owner finds them or drops them.
   */
  billsWithoutReceipt?: { transactionId: string; vendor: string; amount: number }[]
  /**
   * A books line's bills with no payment found on the month's statements, not dropped (owner's decision, 2026-11-12):
   * they hold the month until an owner finds each one's statement line or drops the bill.
   */
  billsWithoutPayment?: { transactionId: string; vendor: string; amount: number }[]
  /** How many bills the books line has, dropped ones aside. */
  bills?: number
  /**
   * Written by the payroll match: one program's share of a person's pay run, or the employer's taxes on it. Their pay
   * stub shows the whole pay, never the share, so its amount is not asked for there.
   */
  shareOfRun?: boolean
  /**
   * A payroll line entered on the month whose kind of payroll the match counts there too (report-lines.ts): the same
   * pay counted twice, as its kind's words say ("participant pay").
   */
  countedTwice?: string | null
  /** Imported anyway as a possible duplicate of a Month End Close line: why it is a separate purchase. */
  duplicateReason?: string | null
  /** Purposes of the documents attached to this expense. */
  documents: DocumentPurpose[]
  /** Its payroll proofs with the words highlighted on each, for the mismatch rule; none on other lines. */
  proofs?: RuleProof[]
  /**
   * The cost rules it meets (#116), when the engagement has any: its kind of spending, and the strictest outcome of the
   * rules of that kind (null: none applies, or every one is Allowed). No kind: its QuickBooks name says none and no one
   * has chosen one yet.
   */
  cost?:
    | { kind: SpendingKind; strictest: RuleOutcome | null; rules: number }
    | { kind: null; account: string }
  /** Its receipts and invoices (#204): each file, and the amount read from it (null: not read). */
  files?: RuleFile[]
  /** A books line's kept bills, with the receipt each has: each receipt is compared with its own bill (#204). */
  billReceipts?: { transactionId: string; amount: number; documentId: string | null }[]
  /** The bill a shared cost is a share of (#204): which bill, its whole amount, and this expense's share of it. */
  bill?: RuleBill
  /**
   * A books line's transactions (#204): two lines of the same transaction are one bill spread over accounts, never
   * the same bill charged twice.
   */
  transactions?: string[]
}

/** A receipt or invoice on an expense (#204). */
export interface RuleFile {
  id: string
  sha256: string
  fileName: string
  amount: number | null
  readBy: string | null
}

/** The bill a shared cost is a share of (#204). The key is the same on every engagement's share of it. */
export interface RuleBill {
  key: string
  total: number
  share: number
}

/** An expense of another month or engagement of the workspace (#204), for charged twice and a bill's shares. */
export interface RuleOther {
  record: CheckRecordExpense
  /** Payroll is compared on its own engagement only: a person's pay split across programs is no duplicate. */
  payroll: boolean
  files: Pick<RuleFile, 'id' | 'sha256' | 'fileName'>[]
  bill?: RuleBill
  transactions?: string[]
  /** Why it was kept though it looked like a duplicate (Month End Close's Import anyway). */
  duplicateReason?: string | null
  /**
   * Excluded from the grant (#116): the organization pays for it. It charges nothing, so it is no copy of a bill
   * charged twice; its share of a bill still counts, since that part is paid (#204).
   */
  excluded?: boolean
}

/** A payroll proof as linked: what it is for, what kind of file, and the words highlighted on it for its item. */
export interface RuleProof {
  purpose: DocumentPurpose
  kind: string
  words: string[]
  /** A bank line matched as the debit of the pay run that paid the item (owner's decision, 2026-10-19). */
  payRun?: boolean
}

/** A participant's pay for work experience: what proves it, and the words its proofs show. */
export interface RuleWex {
  id: string
  /** Who and when, as the check says it: "Jordan Sample, 09/07/2026 to 09/20/2026". */
  label: string
  grossAmount: number
  /** YYYY-MM-DD */
  start: string
  end: string
  proofs: RuleProof[]
}

export interface RuleMonth {
  /** YYYY-MM */
  period: string
  /** YYYY-MM-DD: the first day an expense may carry, the contract's start less its grace days (#92). */
  contractStart: string
  /** YYYY-MM-DD: the last day, the contract's end plus its grace days. */
  contractEnd: string
  /** The engagement has a grace period, so the dates above are the award's extended by it. */
  grace?: boolean
  /**
   * YYYY-MM-DD: the contract's own dates, with a grace period. An expense dated in the grace period is filed in the
   * first or last month on purpose (#92), so it is not flagged as far from that month.
   */
  awardStart?: string
  awardEnd?: string
  /** Day of the following month the report is due. */
  dueDay: number
  /** Approved budget per report line. Lines absent here have no budget. */
  budget: Partial<Record<ReportLine, number>>
  /** Cumulative billed on earlier reports, per line. */
  previouslyBilled: Partial<Record<ReportLine, number>>
  /** The engagement's budget lines: the current budget (approved + saved modifications), and spent against each on earlier reports. */
  budgetLines?: {
    id: string
    name: string
    /** The current (revised) amount: approved plus the net of every saved modification (#93). */
    amount: number
    previouslyBilled: number
    /** Spent on it this month besides the month's lines: the participants' pay, on the line that holds it. */
    alsoNow?: number
  }[]
  expenses: RuleExpense[]
  /** The month's work-experience payments. */
  wexPayments?: RuleWex[]
  /** What the platform highlights on each kind of payroll proof (HighlightSetting): the mismatch rule checks those. */
  highlights?: Partial<Record<string, HighlightField[]>>
  /** ISO date-time of submission, when submitted. */
  submittedAt?: string | null
  /**
   * The kinds of payroll this month has whose budget line is unclear (Map Payroll Budget Line Items: two lines it could
   * be, or none fits), with the lines it could be.
   */
  payrollUnclear?: { label: string; choices: string[]; engagement: string; workspace: string }[]
  /**
   * The kinds of payroll the month paid that count on no budget line because they are set to Not linked to a Budget
   * Line Item (#144), with the amount when it is known (participants' payments).
   */
  payrollNotLinked?: {
    label: string
    line: string
    amount: number | null
    engagement: string
    workspace: string
  }[]
  /**
   * Whether the month's payroll match is out of date: a mapping change since moved payroll the match handled (#146).
   * Its lines are written again only by matching the month again.
   */
  payrollRematch?: boolean
  /** An earlier month (yyyy-mm) waiting to be matched again: its payroll counts toward this month's totals to date. */
  payrollRematchEarlier?: string | null
  /** Where this month is (#204): the records a cross-check names say it of this month's expenses. */
  here?: { engagementId: string; engagementName: string; reportId: string }
  /** The workspace's expenses on its other months and engagements (#204), for charged twice and a bill's shares. */
  others?: RuleOther[]
  /**
   * The budget lines with no confirmed explanation, when this is the engagement's latest closed month and not submitted
   * yet (#115): a warning, never a blocker.
   */
  unexplained?: string[]
}

export interface Finding {
  code: CheckCode
  severity: CheckSeverity
  expenseId?: string
  wexPaymentId?: string
  participantId?: string
  message: string
  /**
   * What it is about, kept on the check: a cost rule check's kind of spending (#116); a cross-check's bill or file
   * (#204), the same on every month it shows on, so one decision answers them all.
   */
  subject?: string
  /** The records a cross-check compared (#204), for its dialog. */
  records?: CheckRecordsDto
}

const kindWords = (kind: string) => DOCUMENT_KIND_LABELS[kind as DocumentKind] ?? 'proof'

/**
 * Where a highlighted proof does not show what it proves: the amount (on evidence of payment or a timesheet) or the
 * pay period (a participant's proofs). Only proofs the matcher highlighted are read, and only for what the platform
 * highlights on that kind of proof, so a field nobody asked for is never reported missing. A register for a
 * participant is a company summary that rarely names their pay: its amount is not asked for. A bank line passes when
 * it shows the item's amount, or when it was matched as the one debit of the pay run that paid the item (owner's
 * decision, 2026-10-19): that line shows the run's total, never the item's. A pay stub on a share of a run shows the
 * person's whole pay, never the share: its amount is not asked for either.
 */
function mismatches(
  item: {
    amount: number
    start?: string
    end?: string
    participant: boolean
    shareOfRun?: boolean
  },
  proofs: RuleProof[],
  highlights: Partial<Record<string, HighlightField[]>>
): string[] {
  const out: string[] = []
  const amount = new RegExp(amountPattern(item.amount).source)
  for (const p of proofs) {
    if (!p.words.length) continue
    const fields = highlights[p.kind] ?? []
    const words = p.words.join(' ')
    const asksAmount =
      fields.includes('amount') &&
      (p.purpose === 'payment' || (p.purpose === 'timesheet' && item.participant))
    const runDebit = p.kind === 'bank-statement' && p.payRun === true
    const wholePay = p.kind === 'paystub' && item.shareOfRun === true
    if (asksAmount && !amount.test(words) && !runDebit && !wholePay)
      out.push(`${money(item.amount)} was not found on its ${kindWords(p.kind)}`)
    if (item.participant && item.start && fields.includes('payPeriod')) {
      const dates = new Set(dateSpans(words).map((d) => d.iso))
      if (!dates.has(item.start) || !dates.has(item.end!))
        out.push(`the pay period was not found on its ${kindWords(p.kind)}`)
    }
  }
  return out
}

const INDIRECT_WORDS = /\b(g\s*&\s*a|general\s*(&|and)\s*administrative|indirect|overhead)\b/i

/** Days before the report month an expense may be dated and still count as an accrual of that month. */
const ACCRUAL_WINDOW_DAYS = 60

const money = (n: number) => `$${n.toFixed(2)}`

function monthBounds(period: string): { start: string; end: string; dueBase: Date } {
  const [y, m] = period.split('-').map(Number)
  const start = new Date(Date.UTC(y, m - 1, 1))
  const end = new Date(Date.UTC(y, m, 0))
  return { start: isoDate(start), end: isoDate(end), dueBase: new Date(Date.UTC(y, m, 1)) }
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return isoDate(d)
}

/** The report's due date: `dueDay` of the month after `period`, end of day UTC. */
export function dueDate(period: string, dueDay: number): Date {
  const { dueBase } = monthBounds(period)
  return new Date(Date.UTC(dueBase.getUTCFullYear(), dueBase.getUTCMonth(), dueDay, 23, 59, 59))
}

/** A books line's bills as the rules read them (Expense.booksBills): those still wanting a receipt, of how many. */
export function booksBillsOf(
  saved: unknown
): Pick<RuleExpense, 'bills' | 'billsWithoutReceipt' | 'billsWithoutPayment'> {
  if (!Array.isArray(saved)) return {}
  const kept = (saved as BooksBillSaved[]).filter((b) => !b.dropped)
  const named = (b: BooksBillSaved) => ({
    transactionId: b.transactionId,
    vendor: b.vendor,
    amount: b.amount,
  })
  return {
    bills: kept.length,
    billsWithoutReceipt: kept.filter((b) => !b.documentId).map(named),
    // A line saved before payments were kept says nothing of them.
    billsWithoutPayment: kept.filter((b) => b.payment === null).map(named),
  }
}

/**
 * What a month's payroll-line-unclear finding says (owner's wording, 2026-11-28): the problem, then the path to the card
 * that fixes it. The month page and Month End Close link the path (`PAYROLL_CARD_PATH`).
 */
export function payrollUnclearMessage(u: {
  label: string
  choices: string[]
  engagement: string
  workspace: string
}): string {
  const q = u.choices.map((c) => `"${c}"`)
  const maps =
    q.length === 0
      ? 'maps to no budget line'
      : q.length === 2
        ? `maps to both ${q[0]} and ${q[1]}`
        : `maps to ${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}`
  return (
    `Workspace configuration issue: ${u.label} ${maps} on ${u.engagement}. Fix it in ` +
    `Workspace Settings > Configuration Data > Map Payroll Budget Line Items: ` +
    `press Choose beside ${u.engagement} and pick one.`
  )
}

/**
 * What a month's payroll-not-linked warning says (#144): what was paid and why it counts nowhere, then the path to the
 * card, which the month page links as it does the unclear check's.
 */
/** In the owner's words (2026-11-28): the category, its setting, what it leaves out, and where to change it. */
export function payrollNotLinkedMessage(u: {
  label: string
  line: string
  amount: number | null
}): string {
  const charge = u.amount !== null ? `the ${money(u.amount)} charge` : 'the charge'
  return (
    `Payroll Category: "${u.label}" is set in the workspace configuration as "Not linked" to a Budget Line ` +
    `Item. That leaves ${charge} for this month excluded from the budget. Change this in ` +
    `"Map Payroll Budget Line Items" workspace setting.`
  )
}

/** What a month's payroll-rematch finding says (owner's wording, 2026-11-29, #146). */
export const PAYROLL_REMATCH_MESSAGE =
  "Re-match needed: the budget line items for this month's payroll changed after the match. Use Re-match with same files on Month End Close."

/** What a later month's payroll-rematch finding says while an earlier month waits to be matched again (review of #152). */
export function payrollRematchEarlierMessage(period: string): string {
  return `Re-match needed first: ${monthName(period)} must be matched again before this month can be closed, since its payroll counts toward this month's totals.`
}

export function runRules(month: RuleMonth): Finding[] {
  const findings: Finding[] = []
  const bounds = monthBounds(month.period)
  const earliest = addDays(bounds.start, -ACCRUAL_WINDOW_DAYS)
  const indirectBudget = month.budget.indirect ?? 0

  for (const e of month.expenses) {
    const has = (p: DocumentPurpose) => e.documents.includes(p)
    const label = `${e.itemNumber} (${e.vendor}, ${money(e.allocatedAmount)})`

    const payrollLine = (PAYROLL_REPORT_LINES.has(e.reportLine) && !e.fromBooks) || e.fromPayroll
    if (payrollLine) {
      if (!has('timesheet'))
        findings.push({
          code: 'missing-timesheet',
          severity: 'blocker',
          expenseId: e.id,
          message: `${label}: no timesheet attached.`,
        })
      if (!has('register'))
        findings.push({
          code: 'missing-register',
          severity: 'blocker',
          expenseId: e.id,
          message: `${label}: no payroll register attached.`,
        })
    } else if (!has('invoice')) {
      findings.push({
        code: 'missing-invoice',
        severity: 'blocker',
        expenseId: e.id,
        message: `${label}: no invoice, receipt or purchase order attached.`,
      })
    } else if (e.billsWithoutReceipt?.length) {
      const missing = e.billsWithoutReceipt
      const of = e.bills ?? missing.length
      findings.push({
        code: 'bills-without-receipt',
        severity: 'attention',
        expenseId: e.id,
        message: `${label}: ${of - missing.length} of ${of} bills have a receipt. No receipt for ${missing
          .map((b) => `${b.transactionId} (${b.vendor || 'no vendor'}, ${money(b.amount)})`)
          .join(', ')}: find it, or drop the bill on the month's expenses.`,
      })
    }

    if (!has('payment'))
      findings.push({
        code: 'missing-proof-of-payment',
        severity: 'blocker',
        expenseId: e.id,
        message: `${label}: no bank or card statement, cancelled check or EFT confirmation attached.`,
      })
    else if (e.billsWithoutPayment?.length) {
      const missing = e.billsWithoutPayment
      const of = e.bills ?? missing.length
      findings.push({
        code: 'bills-without-payment',
        severity: 'blocker',
        expenseId: e.id,
        message: `${label}: ${of - missing.length} of ${of} bills have a payment found. No payment for ${missing
          .map((b) => `${b.transactionId} (${b.vendor || 'no vendor'}, ${money(b.amount)})`)
          .join(', ')}: find its statement line, or drop the bill on the month's expenses.`,
      })
    }

    if (payrollLine && e.proofs)
      for (const what of mismatches(
        { amount: e.totalCost, participant: false, shareOfRun: e.shareOfRun },
        e.proofs,
        month.highlights ?? {}
      ))
        findings.push({
          code: 'proof-mismatch',
          severity: 'attention',
          expenseId: e.id,
          message: `${label}: ${what}. Check the proof is this payment's.`,
        })

    if (e.allocationType !== 'direct' && !has('allocation'))
      findings.push({
        code: 'missing-allocation',
        severity: 'blocker',
        expenseId: e.id,
        message: `${label}: allocated ${e.allocationType === 'payroll' ? 'by payroll hours' : e.allocationType === 'books' ? 'as the books share it' : 'by usage'} but no calculation attached.`,
      })

    if (e.allocatedAmount > e.totalCost + 0.005)
      findings.push({
        code: 'allocation-exceeds-total',
        severity: 'blocker',
        expenseId: e.id,
        message: `${label}: allocated amount is more than the expense total of ${money(e.totalCost)}.`,
      })

    if (e.date < month.contractStart || e.date > month.contractEnd)
      findings.push({
        code: 'date-outside-contract',
        severity: 'blocker',
        expenseId: e.id,
        message: `${label}: dated ${e.date}, outside ${
          month.grace ? "the award's dates with its grace period," : 'the contract period'
        } ${month.contractStart} to ${month.contractEnd}.`,
      })
    else if (
      (e.date < earliest || e.date > bounds.end) &&
      // Only on the month it is filed in: the contract's first (before the start) or last (after the end).
      !(
        month.awardStart &&
        e.date < month.awardStart &&
        month.period === month.awardStart.slice(0, 7)
      ) &&
      !(month.awardEnd && e.date > month.awardEnd && month.period === month.awardEnd.slice(0, 7))
    )
      findings.push({
        code: 'date-far-from-period',
        severity: 'attention',
        expenseId: e.id,
        message: `${label}: dated ${e.date}, more than ${ACCRUAL_WINDOW_DAYS} days before ${month.period} or after it.`,
      })

    if (
      e.reportLine !== 'indirect' &&
      indirectBudget === 0 &&
      INDIRECT_WORDS.test(`${e.vendor} ${e.memo ?? ''}`)
    )
      findings.push({
        code: 'indirect-as-direct',
        severity: 'attention',
        expenseId: e.id,
        message: `${label}: looks like an indirect or overhead cost on a direct line while the contract's Indirect line is zero. Confirm against the contract's indirect terms.`,
      })
  }

  // A participant's pay needs the same three proofs as a staff payroll line, and they must show its pay.
  for (const w of month.wexPayments ?? []) {
    const has = (p: DocumentPurpose) => w.proofs.some((d) => d.purpose === p)
    const label = `${w.label} (${money(w.grossAmount)})`
    if (!has('timesheet'))
      findings.push({
        code: 'missing-timesheet',
        severity: 'blocker',
        wexPaymentId: w.id,
        message: `${label}: no timesheet attached.`,
      })
    if (!has('register'))
      findings.push({
        code: 'missing-register',
        severity: 'blocker',
        wexPaymentId: w.id,
        message: `${label}: no payroll register attached.`,
      })
    if (!has('payment'))
      findings.push({
        code: 'missing-proof-of-payment',
        severity: 'blocker',
        wexPaymentId: w.id,
        message: `${label}: no pay stub or deposit advice attached.`,
      })
    for (const what of mismatches(
      { amount: w.grossAmount, start: w.start, end: w.end, participant: true },
      w.proofs,
      month.highlights ?? {}
    ))
      findings.push({
        code: 'proof-mismatch',
        severity: 'attention',
        wexPaymentId: w.id,
        message: `${label}: ${what}. Check the proof is this payment's.`,
      })
  }

  // A payroll line typed or imported whose pay the payroll match counts too: matching the month again keeps it for
  // payroll reconciliation only (owner's decision, 2026-10-20).
  for (const e of month.expenses)
    if (e.countedTwice)
      findings.push({
        code: 'payroll-counted-twice',
        severity: 'attention',
        expenseId: e.id,
        message: `${e.itemNumber} (${e.vendor}, ${money(e.allocatedAmount)}): the payroll match already counts this ${e.countedTwice} on the month, so it is counted twice. Match the month's payroll again to keep this line for reconciliation only.`,
      })

  // Every expense is spent against one of the engagement's budget lines: the auditor compares each line with the
  // approved budget, so an expense on no line blocks the month.
  for (const e of month.expenses)
    if (!e.budgetLineId)
      findings.push({
        code: 'no-budget-line',
        severity: 'blocker',
        expenseId: e.id,
        message: `${e.itemNumber} (${e.vendor}, ${money(e.allocatedAmount)}): choose the budget line it is spent against.`,
      })

  // The cost rules (#116): one check per expense at its strictest rule, every rule but Allowed raising one (owner's
  // decision, 2026-12-24), and a warning, never a blocker. The month's dialog lists the rules and what to check.
  for (const e of month.expenses) {
    const c = e.cost
    // Payroll is no kind of spending: its proof is the payroll match's.
    if (!c || outsideCostRules(e)) continue
    const label = `${e.itemNumber} (${e.vendor}, ${money(e.allocatedAmount)})`
    if (c.kind === null)
      findings.push({
        code: 'spending-kind-unknown',
        severity: 'attention',
        expenseId: e.id,
        message: `${label}: we don't know what kind of spending ${c.account} is, so the cost rules can't be checked. Choose it under Map Financial Categories.`,
      })
    else if (c.strictest)
      findings.push({
        code: 'cost-rule',
        severity: 'attention',
        expenseId: e.id,
        subject: c.kind,
        message: `${label}: ${RULE_OUTCOME_LABELS[c.strictest]}. ${c.rules === 1 ? 'A cost rule' : `${c.rules} cost rules`} for ${SPENDING_KIND_LABELS[c.kind].toLowerCase()} apply.`,
      })
  }

  // A kind of payroll whose line is unclear counts on no line until someone chooses (owner's decision, 2026-11-27), so
  // the month can't be closed or submitted meanwhile.
  for (const u of month.payrollUnclear ?? [])
    findings.push({
      code: 'payroll-line-unclear',
      severity: 'blocker',
      message: payrollUnclearMessage(u),
    })

  // Payroll set to Not linked to a Budget Line Item counts on no line: said every month it happens, never blocking,
  // since some funders don't budget that pay (#144).
  for (const u of month.payrollNotLinked ?? [])
    findings.push({
      code: 'payroll-not-linked',
      severity: 'attention',
      message: payrollNotLinkedMessage(u),
    })

  // A mapping change since the match moved payroll it handled: its lines are written again only by matching again, so
  // the month can't be closed or submitted meanwhile (#146).
  if (month.payrollRematch)
    findings.push({
      code: 'payroll-rematch',
      severity: 'blocker',
      message: PAYROLL_REMATCH_MESSAGE,
    })
  else if (month.payrollRematchEarlier)
    findings.push({
      code: 'payroll-rematch',
      severity: 'blocker',
      message: payrollRematchEarlierMessage(month.payrollRematchEarlier),
    })

  // Budget overrun per budget line, against the current budget (approved plus any saved modifications).
  for (const line of month.budgetLines ?? []) {
    const now =
      month.expenses
        .filter((e) => e.budgetLineId === line.id)
        .reduce((t, e) => t + e.allocatedAmount, 0) + (line.alsoNow ?? 0)
    if (!now) continue
    const cumulative = line.previouslyBilled + now
    if (cumulative > line.amount + 0.005)
      findings.push({
        code: 'budget-overrun',
        severity: 'attention',
        message: `${line.name}: spent ${money(cumulative)} to date, over the budget ${money(line.amount)} by ${money(cumulative - line.amount)}.`,
      })
  }

  findings.push(...crossChecks(month))

  if (month.submittedAt) {
    const due = dueDate(month.period, month.dueDay)
    if (new Date(month.submittedAt) > due)
      findings.push({
        code: 'late-submission',
        severity: 'info',
        message: `Submitted ${month.submittedAt.slice(0, 10)}, after the due date of ${isoDate(due)}.`,
      })
  }

  if (month.unexplained?.length)
    findings.push({
      code: 'line-not-explained',
      severity: 'attention',
      message: `Not explained yet on the burn rate page: ${month.unexplained.join(', ')}. Only confirmed explanations print in Section III of the form.`,
    })

  return findings
}

/** Whether an expense is payroll (#204): its proof is the payroll's, and its pay may be split across programs. */
const isPayroll = (e: RuleExpense) =>
  (PAYROLL_REPORT_LINES.has(e.reportLine) && !e.fromBooks) || e.fromPayroll === true

const near = (a: number, b: number) => Math.abs(a - b) < 0.005
const where = (r: CheckRecordExpense, here?: RuleMonth['here']) =>
  here && r.reportId === here.reportId
    ? 'this month'
    : `${r.engagementName}, ${monthName(r.period)}`

/**
 * The records checked against each other (#204): a receipt's amount and its ledger line, the same bill charged twice
 * across engagements and months, and a shared bill whose shares don't add up to the whole. Each names the records it
 * compared; a check about other months' expenses shows on those months too.
 */
export function crossChecks(month: RuleMonth): Finding[] {
  const out: Finding[] = []
  const here = month.here ?? { engagementId: '', engagementName: '', reportId: '' }
  const record = (e: RuleExpense): CheckRecordExpense => ({
    id: e.id,
    itemNumber: e.itemNumber,
    vendor: e.vendor,
    date: e.date,
    totalCost: e.totalCost,
    allocatedAmount: e.allocatedAmount,
    allocationType: e.allocationType,
    engagementId: here.engagementId,
    engagementName: here.engagementName,
    reportId: here.reportId,
    period: month.period,
    ...(e.bill ? { share: e.bill.share } : {}),
  })
  const doc = (f: RuleFile, ledger: number): CheckRecordDocument => ({
    id: f.id,
    fileName: f.fileName,
    amount: f.amount,
    readBy: f.readBy,
    ledger,
  })

  // A receipt's amount and its ledger line. Payroll is compared with its own proofs (proof-mismatch).
  for (const e of month.expenses) {
    if (isPayroll(e)) continue
    const files = e.files ?? []
    const read = files.filter((f) => f.amount !== null)
    if (!read.length) continue
    const off: CheckRecordDocument[] = []
    if (e.billReceipts?.length) {
      // A books line: each bill's receipt against that bill.
      for (const b of e.billReceipts) {
        const f = read.find((x) => x.id === b.documentId)
        if (f && !near(f.amount!, b.amount)) off.push(doc(f, b.amount))
      }
    } else if (!e.fromBooks || !e.billReceipts) {
      // Any other line, and a books line saved before its bills were kept (no bills to compare one by one): its total.
      const sum = read.reduce((t, f) => t + f.amount!, 0)
      // One receipt that shows the total, or several that add up to it, agree.
      if (!read.some((f) => near(f.amount!, e.totalCost)) && !near(sum, e.totalCost))
        off.push(...read.map((f) => doc(f, e.totalCost)))
    }
    if (!off.length) continue
    const says =
      off.length === 1
        ? `the receipt says ${money(off[0]!.amount!)}, the ledger ${money(off[0]!.ledger!)}`
        : e.billReceipts?.length
          ? `${off.length} receipts don't match their bills (${off
              .map((d) => `${d.fileName}: ${money(d.amount!)}, the bill ${money(d.ledger!)}`)
              .join('; ')})`
          : `the receipts say ${off.map((d) => money(d.amount!)).join(' and ')}, the ledger ${money(e.totalCost)}`
    out.push({
      code: 'receipt-amount',
      severity: 'attention',
      expenseId: e.id,
      message: `${e.itemNumber}: ${says}. Check which is right.`,
      // Each receipt with what it was compared with: a changed amount on either side asks again.
      subject: `receipt:${off
        .map((d) => `${d.id}=${d.amount!.toFixed(2)}/${d.ledger!.toFixed(2)}`)
        .sort()
        .join(',')}`,
      records: { expenses: [record(e)], documents: off },
    })
  }

  // The same bill charged twice: the same receipt or invoice, or the same vendor, amount and date. A bill shared out
  // in parts is no duplicate (its shares are checked below), so only when one of the two charges the whole of it; nor
  // are two lines of one books transaction (one bill spread over accounts). The expenses that are the same bill make
  // one group, worked out the same way on every month it touches, and the check is about that group: one decision
  // answers it on each month, and a copy added later, or one taken away, asks again.
  const others = month.others ?? []
  const sameKey = (x: { vendor: string; totalCost: number; date: string }) =>
    `${x.vendor.trim().toLowerCase()}|${x.totalCost.toFixed(2)}|${x.date}`
  type Node = {
    record: CheckRecordExpense
    files: Pick<RuleFile, 'id' | 'sha256' | 'fileName'>[]
    payroll: boolean
    transactions: string[]
    duplicateReason?: string | null
  }
  const pool: Node[] = [
    ...month.expenses.map((e) => ({
      record: record(e),
      files: e.files ?? [],
      payroll: isPayroll(e),
      transactions: e.transactions ?? [],
      duplicateReason: e.duplicateReason,
    })),
    // An excluded copy charges nothing: no second charge of the bill.
    ...others.filter((o) => !o.excluded).map((o) => ({ ...o, transactions: o.transactions ?? [] })),
  ]
  // Only expenses in one bucket (a file, or a vendor, amount and date) can be the same bill.
  const buckets = new Map<string, number[]>()
  pool.forEach((n, i) => {
    const keys = new Set([
      `same:${sameKey(n.record)}`,
      ...(n.payroll ? [] : n.files.map((f) => `file:${f.sha256}`)),
    ])
    for (const k of keys) buckets.set(k, [...(buckets.get(k) ?? []), i])
  })
  const bucketsOf = new Map<number, string[]>()
  for (const [k, ids] of buckets)
    for (const i of ids) bucketsOf.set(i, [...(bucketsOf.get(i) ?? []), k])
  const same = (a: Node, b: Node) =>
    a.record.id !== b.record.id &&
    // A person's pay split across programs is no duplicate: payroll is compared on its own engagement only.
    !(a.record.engagementId !== b.record.engagementId && (a.payroll || b.payroll)) &&
    (a.record.allocationType === 'direct' || b.record.allocationType === 'direct') &&
    !a.transactions.some((t) => b.transactions.includes(t))
  /** The expenses that are the same bill as this one, and by which bucket. */
  const linksOf = (i: number) =>
    (bucketsOf.get(i) ?? []).flatMap((k) =>
      buckets
        .get(k)!
        .filter((j) => same(pool[i]!, pool[j]!))
        .map((j) => ({ j, k }))
    )
  for (let i = 0; i < month.expenses.length; i++) {
    const links = linksOf(i)
    if (!links.length) continue
    // The whole group: the same bill through any of its copies.
    const group = new Set([i])
    for (let todo = [i]; todo.length;) {
      const n = todo.pop()!
      for (const { j } of linksOf(n))
        if (!group.has(j)) {
          group.add(j)
          todo.push(j)
        }
    }
    const rest = [...group]
      .filter((j) => j !== i)
      .map((j) => pool[j]!.record)
      .sort((a, b) => a.period.localeCompare(b.period) || a.itemNumber.localeCompare(b.itemNumber))
    const e = month.expenses[i]!
    // The file it shares, picked the same way each time: by its fingerprint.
    const sha = links
      .filter((l) => l.k.startsWith('file:'))
      .map((l) => l.k.slice(5))
      .sort()[0]
    const file = sha ? (e.files ?? []).find((f) => f.sha256 === sha) : undefined
    const named = rest.map((r) => `${r.itemNumber} (${where(r, month.here)})`).join(', ')
    // Kept as a separate purchase with its reason (Import anyway): shown, not asked about. A reason explains one pair
    // only, from either side of it, never a third copy.
    const twin = group.size === 2 ? pool[[...group].find((j) => j !== i)!] : undefined
    const why = e.duplicateReason || twin?.duplicateReason || null
    out.push({
      code: 'duplicate-item',
      severity: why ? 'info' : 'attention',
      expenseId: e.id,
      message: why
        ? `${e.itemNumber}: the same ${file ? `file, ${file.fileName},` : 'vendor, amount and date'} as ${named}, kept as a separate purchase: ${why}`
        : file
          ? `${e.itemNumber}: charged twice. The same file, ${file.fileName}, is the proof on ${named}.`
          : `${e.itemNumber}: charged twice. The same vendor, amount and date as ${named} (${e.vendor}, ${money(e.totalCost)}, ${e.date}).`,
      // The group and what makes it one bill (each one's total and charge, and the files they share), the same on each
      // of its expenses' checks: a changed amount, or another shared invoice, asks again.
      subject: dupSubject([...group].map((j) => pool[j]!)),
      records: {
        expenses: [record(e), ...rest],
        documents: file
          ? [{ id: file.id, fileName: file.fileName, amount: null, readBy: null }]
          : [],
        how: file ? 'file' : 'same',
      },
    })
  }

  // A line kept with a reason whose twin is spelled another way (Month End Close flagged it by day and amount, whatever
  // the payee): its reason is shown beside it, so no reader of the month misses it.
  const shown = new Set(out.filter((f) => f.code === 'duplicate-item').map((f) => f.expenseId))
  month.expenses.forEach((e, i) => {
    if (!e.duplicateReason || shown.has(e.id)) return
    const twin = pool.find(
      (n, j) =>
        j !== i &&
        !n.payroll &&
        n.record.engagementId === here.engagementId &&
        n.record.date === e.date &&
        near(n.record.totalCost, e.totalCost)
    )
    if (twin)
      out.push({
        code: 'duplicate-item',
        severity: 'info',
        expenseId: e.id,
        message: `${e.itemNumber}: same amount and date as ${twin.record.itemNumber} (${where(twin.record, month.here)}; ${twin.record.vendor}, ${money(twin.record.totalCost)}, ${e.date}), kept as a separate purchase: ${e.duplicateReason}`,
        records: { expenses: [record(e), twin.record], documents: [], how: 'same' },
      })
  })

  // A shared bill's shares, across every engagement and month that charges a part of it: they add up to the whole.
  const parts = new Map<string, { record: CheckRecordExpense; bill: RuleBill }[]>()
  for (const x of [
    ...month.expenses
      .filter((e) => e.bill && e.allocationType !== 'direct' && !isPayroll(e))
      .map((e) => ({ record: record(e), bill: e.bill! })),
    ...others
      .filter((o) => o.bill && o.record.allocationType !== 'direct' && !o.payroll)
      .map((o) => ({ record: { ...o.record, share: o.bill!.share }, bill: o.bill! })),
  ])
    parts.set(x.bill.key, [...(parts.get(x.bill.key) ?? []), x])
  for (const e of month.expenses) {
    if (!e.bill || e.allocationType === 'direct' || isPayroll(e)) continue
    const all = parts.get(e.bill.key) ?? []
    const total = e.bill.total
    const shares = all.reduce((t, x) => t + x.bill.share, 0)
    if (near(shares, total)) continue
    const engagements = new Set(all.map((x) => x.record.engagementId)).size
    out.push({
      code: 'shares-not-whole',
      severity: 'attention',
      expenseId: e.id,
      message: `${e.itemNumber}: the shares of this ${money(total)} bill add up to ${sharePercent(shares, total)} (${money(shares)})${
        engagements > 1 ? `, on ${engagements} engagements` : ''
      }. ${shares > total ? `${money(shares - total)} more than the bill is charged.` : `${money(total - shares)} is on no engagement here.`}`,
      // The bill, its total and each share: a share changed later, or another expense in place of one, asks again.
      subject: `bill:${e.bill.key}|${total.toFixed(2)}|${all
        .map((x) => `${x.record.id}=${x.bill.share.toFixed(2)}`)
        .sort()
        .join(',')}`,
      records: { expenses: all.map((x) => x.record), documents: [], total, shares },
    })
  }
  return out
}

/** A charged twice check's subject (#204): its expenses, each one's total and charge, and the files two of them share. */
function dupSubject(
  group: { record: CheckRecordExpense; files: { sha256: string }[]; payroll: boolean }[]
) {
  const nodes = [...group].sort((a, b) => (a.record.id < b.record.id ? -1 : 1))
  const seen = new Map<string, number>()
  for (const n of nodes)
    if (!n.payroll)
      for (const sha of new Set(n.files.map((f) => f.sha256)))
        seen.set(sha, (seen.get(sha) ?? 0) + 1)
  const shared = [...seen]
    .filter(([, c]) => c > 1)
    .map(([sha]) => sha)
    .sort()
  const ids = nodes.map((n) => n.record.id).join(',')
  const amounts = nodes
    .map((n) => `${n.record.totalCost.toFixed(2)}/${n.record.allocatedAmount.toFixed(2)}`)
    .join(',')
  return `dup:${ids}|${amounts}${shared.length ? `|${shared.join(',')}` : ''}`
}
