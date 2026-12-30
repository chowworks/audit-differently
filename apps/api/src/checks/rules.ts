import {
  DOCUMENT_KIND_LABELS,
  outsideCostRules,
  PAYROLL_REPORT_LINES,
  type BooksBillSaved,
  type CheckCode,
  type CheckSeverity,
  type DocumentKind,
  type DocumentPurpose,
  type HighlightField,
  type ReportLine,
  RULE_OUTCOME_LABELS,
  SPENDING_KIND_LABELS,
  type RuleOutcome,
  type SpendingKind,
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
  /**
   * The budget lines with no confirmed explanation, when this is the engagement's latest closed month and not submitted
   * yet (#115): a warning, never a blocker.
   */
  unexplained?: string[]
  /** Expenses from earlier months of the same contract, for duplicate detection. */
  earlierExpenses?: Pick<RuleExpense, 'id' | 'vendor' | 'totalCost' | 'date' | 'duplicateReason'>[]
}

export interface Finding {
  code: CheckCode
  severity: CheckSeverity
  expenseId?: string
  wexPaymentId?: string
  participantId?: string
  message: string
  /** What it is about, kept on the check: a cost rule check's kind of spending (#116). */
  subject?: string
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

  // Duplicates: same vendor, amount and date, in this month or an earlier one.
  const key = (x: Pick<RuleExpense, 'vendor' | 'totalCost' | 'date'>) =>
    `${x.vendor.trim().toLowerCase()}|${x.totalCost.toFixed(2)}|${x.date}`
  // A pair one of which was kept with its reason (2026-12-30) is explained: shown, not asked about. A reason explains
  // one pair only: the line that carries it, or, when that line came first, the next one alike, never a third copy.
  type Seen = Pick<RuleExpense, 'id' | 'duplicateReason'> & { spent?: boolean }
  const seen = new Map<string, Seen>()
  /** Lines whose reason a finding already shows, on their own row or on their twin's. */
  const explained = new Set<string>()
  for (const x of month.earlierExpenses ?? []) seen.set(key(x), { ...x })
  for (const e of month.expenses) {
    const k = key(e)
    const other = seen.get(k)
    if (other && other.id !== e.id) {
      const lent = !e.duplicateReason && !!other.duplicateReason && !other.spent
      if (lent) {
        other.spent = true
        explained.add(other.id)
      }
      const why = e.duplicateReason || (lent ? other.duplicateReason : null)
      findings.push({
        code: 'duplicate-item',
        severity: why ? 'info' : 'attention',
        expenseId: e.id,
        message: why
          ? `${e.itemNumber}: same vendor, amount and date as another expense (${e.vendor}, ${money(e.totalCost)}, ${e.date}), kept as a separate purchase: ${why}`
          : `${e.itemNumber}: same vendor, amount and date as another expense (${e.vendor}, ${money(e.totalCost)}, ${e.date}).`,
      })
    } else seen.set(k, { ...e })
  }
  // A line kept with a reason whose twin is spelled another way (the rule that flagged it ignores the payee): its reason
  // is shown beside the line of the same day and amount, so no reader of the month misses it.
  for (const f of findings)
    if (f.code === 'duplicate-item' && f.expenseId) explained.add(f.expenseId)
  const all = [...(month.earlierExpenses ?? []), ...month.expenses]
  for (const e of month.expenses) {
    if (!e.duplicateReason || explained.has(e.id)) continue
    const twin = all.find(
      (x) => x.id !== e.id && x.date === e.date && Math.abs(x.totalCost - e.totalCost) < 0.015
    )
    if (twin)
      findings.push({
        code: 'duplicate-item',
        severity: 'info',
        expenseId: e.id,
        message: `${e.itemNumber}: same amount and date as another expense (${twin.vendor}, ${money(twin.totalCost)}, ${e.date}), kept as a separate purchase: ${e.duplicateReason}`,
      })
  }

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
