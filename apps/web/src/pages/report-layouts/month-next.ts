/*
 * What an engagement's month asks of the person looking at it, worked out from its own data: its rows by their proof,
 * how far it is on Proof, Approve, Sign, Submit, and the one next thing to do in their role. Pure, so tests read it.
 */
import type { ReportDetail, Role } from '@ad/types'
import { shortDate } from '@/lib/format'
import { monthTone } from '@/pages/workspace-reconcile'
import {
  checksOfExpense,
  expensesOf,
  missingOf,
  payFacts,
  payRowsOf,
  requiredPurposes,
} from './proof-rows'
import { funderOf, plural, unexplainedCheck } from './shared'

/** A row as the three counts sort it: proof missing first, then a check on it, else complete. */
export type RowState = 'missing' | 'attention' | 'complete'

export const rowState = (
  missing: Parameters<typeof monthTone>[0],
  checks: Parameters<typeof monthTone>[1]
): RowState =>
  missing.length ? 'missing' : monthTone([], checks) === 'green' ? 'complete' : 'attention'

export function monthCounts(r: ReportDetail) {
  const expenses = expensesOf(r).map((e) =>
    rowState(missingOf(requiredPurposes(e), e.documents), checksOfExpense(r, e))
  )
  const payroll = payRowsOf(r).map((row) => {
    const f = payFacts(r, row)
    return rowState(missingOf(f.needed, f.docs), f.checks)
  })
  const of = (list: RowState[], s: RowState) => list.filter((x) => x === s).length
  const all = [...expenses, ...payroll]
  return {
    all: all.length,
    missing: of(all, 'missing'),
    attention: of(all, 'attention'),
    complete: of(all, 'complete'),
    /** Which grid the missing proof is in, for the button that attaches it. */
    expensesMissing: of(expenses, 'missing'),
    payrollMissing: of(payroll, 'missing'),
  }
}
export type MonthCounts = ReturnType<typeof monthCounts>

/** 0 proof, 1 approve, 2 sign, 3 submit, 4 submitted. */
export function stageOf(r: ReportDetail): 0 | 1 | 2 | 3 | 4 {
  if (r.status === 'submitted') return 4
  if (r.status === 'closed') return r.signedCopy ? 3 : 2
  const empty = !r.expenses.length && !r.wexPayments.length
  return empty || r.checks.some((k) => k.severity === 'blocker') ? 0 : 1
}

export type NextDo =
  | 'show-missing'
  | 'show-attention'
  | 'show-checks'
  | 'receipts'
  | 'payroll'
  | 'import'
  | 'approve'
  | 'request-edits'
  | 'send-back'
  | 'explain'
  | 'sign'
  | 'submit'
  | 'reopen'
  | 'delete'

export interface NextStep {
  title: string
  note: string
  button?: { label: string; do: NextDo }
  links?: { label: string; do: NextDo; danger?: boolean }[]
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The next thing for this person: one button at most, the rest quiet links. */
export function nextOf(r: ReportDetail, role: Role | null, n: MonthCounts, over: number): NextStep {
  const owner = role === 'owner'
  const stage = stageOf(r)
  const blocking = r.checks.filter((k) => k.severity === 'blocker')
  const edits = r.can.requestEdits ? [{ label: 'Request edits', do: 'request-edits' as const }] : []
  const sendBack = r.can.sendBack
    ? [{ label: 'Send back the closing', do: 'send-back' as const }]
    : []

  if (stage === 0) {
    if (!r.expenses.length && !r.wexPayments.length)
      return {
        title: 'Nothing is recorded yet',
        note: "Import the month's transactions from your accounting file, or add each expense.",
        ...(r.can.edit && { button: { label: 'Import transactions', do: 'import' } }),
        ...(r.can.deleteMonth && {
          links: [{ label: 'Delete this month', do: 'delete', danger: true }],
        }),
      }
    if (owner) {
      const left = [
        n.missing && `${plural(n.missing, 'charge')} missing proof`,
        n.attention && `${plural(n.attention, 'thing')} to check`,
      ].filter(Boolean)
      return {
        title: left.length ? left.join(' and ') : `${plural(blocking.length, 'problem')} to fix`,
        note: 'You approve once nothing that blocks the closing is left.',
        button: {
          label: 'See what is left',
          do: n.missing ? 'show-missing' : n.attention ? 'show-attention' : 'show-checks',
        },
        links: edits,
      }
    }
    if (n.expensesMissing)
      return {
        title: `${plural(n.expensesMissing, 'expense')} ${n.expensesMissing === 1 ? 'is' : 'are'} missing proof`,
        note: 'Drop the receipts all at once, or use emailed ones.',
        ...(r.can.edit && { button: { label: 'Match receipts', do: 'receipts' } }),
      }
    if (n.payrollMissing)
      return {
        title: `${plural(n.payrollMissing, 'payroll row')} ${n.payrollMissing === 1 ? 'is' : 'are'} missing proof`,
        note: 'Match the timesheets, the register and the bank statement.',
        ...(r.can.edit && {
          button:
            r.can.seeStaffPayroll === false
              ? { label: 'Show them', do: 'show-missing' }
              : { label: 'Match payroll & timecards', do: 'payroll' },
        }),
      }
    return {
      title: `${plural(blocking.length, 'problem')} ${blocking.length === 1 ? 'blocks' : 'block'} the closing`,
      note: n.attention ? 'Open the row to fix it.' : 'It is on the whole month, listed below.',
      button: { label: 'Show', do: n.attention ? 'show-attention' : 'show-checks' },
    }
  }
  if (stage === 1) {
    if (!owner)
      return {
        title: 'With the owner to approve',
        note: n.attention
          ? `Nothing blocks it. ${capital(plural(n.attention, 'thing'))} can still be checked.`
          : 'Nothing is left for you until it is approved.',
        ...(n.attention && { button: { label: 'Show', do: 'show-attention' as const } }),
        links: edits,
      }
    if (r.payrollMatched === false)
      return {
        title: "Payroll isn't matched yet",
        note: 'Match it first, so this month has its payroll.',
        button: { label: 'Match payroll', do: 'payroll' },
        links: [{ label: 'Approve without it', do: 'approve' }, ...edits],
      }
    const look = [
      over && `${plural(over, 'budget line')} over`,
      n.attention && `${plural(n.attention, 'thing')} to check`,
    ].filter(Boolean)
    return {
      title: 'Ready for your approval',
      note: look.length
        ? `${look.join(' and ')}. You can still approve.`
        : 'Nothing blocks it. Look it over, then approve.',
      button: { label: 'Approve Month End', do: 'approve' },
      links: edits,
    }
  }
  if (stage === 2 || stage === 3) {
    // Which lines print with no explanation is said before the form is signed and before it is submitted (#115).
    const unexplained = r.can.attachSigned || r.can.submit ? unexplainedCheck(r) : undefined
    const explain = unexplained
      ? [{ label: 'Explain the budget lines', do: 'explain' as const }]
      : []
    const note = [
      r.closingNote && `Approved, noting: “${r.closingNote.trim()}”.`,
      unexplained?.message,
      stage === 2
        ? "The month is locked. Sign the funder's form, then attach the signed copy."
        : `The signed copy is on file. Submit it to ${funderOf(r)}.`,
    ]
      .filter(Boolean)
      .join(' ')
    if (stage === 2)
      return {
        title: owner ? 'Approved. Next: sign the report' : 'With the owner to sign',
        note,
        ...(r.can.attachSigned && {
          button: { label: owner ? 'Sign & Finalize' : 'Attach the signed copy', do: 'sign' },
        }),
        links: [
          ...explain,
          ...(r.can.submit ? [{ label: 'Submit without it', do: 'submit' as const }] : []),
          ...sendBack,
        ],
      }
    return {
      title: 'Signed. Next: submit it',
      note,
      ...(r.can.submit && { button: { label: 'Submit', do: 'submit' } }),
      links: [...explain, ...sendBack],
    }
  }
  const reopen = r.can.reopen ? [{ label: 'Reopen to correct', do: 'reopen' as const }] : []
  return {
    title: `Submitted ${shortDate(r.submittedAt)}`,
    note: r.signedCopy
      ? 'The month is locked. It can be reopened to correct it, with a reason.'
      : 'Its signed copy is not on file yet.',
    ...(!r.signedCopy &&
      r.can.attachSigned && { button: { label: 'Attach the signed copy', do: 'sign' } }),
    links: reopen,
  }
}
