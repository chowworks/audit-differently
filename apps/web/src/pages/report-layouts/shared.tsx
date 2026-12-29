/*
 * The month view's parts: its actions, and the panel that says who sent the month back or asked for edits, and why.
 */
import type { DocumentPurpose, ExpenseDto, ReportDetail, WexPaymentDto } from '@ad/types'
import './report-layouts.css'

/** The page's actions: the same calls and modals as today. */
export interface MonthActions {
  addExpense: () => void
  addPayroll: () => void
  editExpense: (e: ExpenseDto) => void
  importTransactions: () => void
  attach: (e: ExpenseDto, purpose: DocumentPurpose) => void
  approve: () => void
  sendBack: () => void
  requestEdits: () => void
  reopen: () => void
  attachSigned: () => void
  submit: () => void
  /** Opens the burn rate page, where the budget lines are explained (#115). */
  explain: () => void
  deleteExpense: (e: ExpenseDto) => void
  attachPayment: (w: WexPaymentDto, purpose: DocumentPurpose) => void
  /** A participant's pay: change it (who, pay period, hours, gross, tags), or remove it from the month. */
  editPayment: (w: WexPaymentDto) => void
  deletePayment: (w: WexPaymentDto) => void
  /** A staff payroll line's evidence of payment: find its line on the bank statement, for this line alone. */
  findBankLine: (e: ExpenseDto) => void
  /** Runs the month's checks again as the rules now stand, changing nothing. */
  recheck: () => void
  /** A month with nothing in it: an owner deletes it, after a yes. */
  deleteMonth: () => void
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export const funderOf = (r: ReportDetail) => r.engagement.funder ?? 'the funder'

/** A date and time as the person reads it, in their own time zone: Oct 16, 2026, 3:05 PM. */
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

/** A date and time in a sentence: Oct 16, 2026 at 1:35 AM. */
const atTime = (iso: string) => dateTime(iso).replace(/, (\d+:\d\d)/, ' at $1')

/** The reasons a change writes by itself (the budget or an eligibility file changed), read after "because". */
const AUTOMATIC =
  /^(?:sent back because )?((?:the approved budget|a participant's eligibility file) changed.*)$/i

/** The end of a status sentence: "because the approved budget changed on …." or ': "the person's words".' */
function becauseOf(reason: string) {
  const words = reason.trim().replace(/[.\s]+$/, '')
  const auto = AUTOMATIC.exec(words)?.[1]
  return auto ? ` because ${auto[0]!.toLowerCase()}${auto.slice(1)}.` : `: \u201c${words}\u201d.`
}

/**
 * What happened to a month that is a draft again: reopened to correct, edits requested, or its closing sent back. One
 * calm card: an emoji and a heading, one sentence with who, when and why, and what to do next. Red only while something
 * blocks the month.
 */
export function StatusPanel({ r }: { r: ReportDetail }) {
  const reopening = r.reopenings[0]
  const blocked = r.checks.some((k) => k.severity === 'blocker')
  let tone: 'calm' | 'danger' = 'calm'
  let icon: string
  let heading: string
  let sentence: string
  let next: string | null
  // The person's own words (edits requested, sent back by hand), quoted on their own under who and when.
  let quote: string | null = null
  const editsNewer = !!r.editsRequestedAt && (!r.sentBackAt || r.editsRequestedAt > r.sentBackAt)
  if (r.status === 'draft' && r.editsRequestedAt && r.editsRequestComment && editsNewer) {
    icon = '\u270f\ufe0f'
    heading = 'Edits requested'
    sentence = `${r.editsRequestedBy ?? 'Someone'} asked for edits on ${atTime(r.editsRequestedAt)}`
    quote = r.editsRequestComment.trim()
    next = 'Make the edits. Ask the approver to review.'
  } else if (r.status === 'draft' && r.sentBackReason) {
    const auto = AUTOMATIC.test(r.sentBackReason.trim())
    icon = auto ? '\u21a9\ufe0f' : '\u270f\ufe0f'
    heading = auto ? 'Closing sent back' : 'Edits requested'
    const who = r.sentBackBy ?? 'Someone'
    const when = r.sentBackAt ? ` on ${atTime(r.sentBackAt)}` : ''
    sentence = auto
      ? `${who} sent the approved closing back${when}${becauseOf(r.sentBackReason)}`
      : `${who} asked for edits${when} and sent the approved closing back`
    if (!auto) quote = r.sentBackReason.trim()
    next = auto
      ? 'Correct the month, then an owner approves its month-end closing again.'
      : 'Make the edits. Ask the approver to review.'
  } else if (r.status === 'draft' && reopening) {
    icon = '\u21a9\ufe0f'
    heading = 'Reopened to correct'
    sentence = `${reopening.reopenedBy} reopened it on ${atTime(reopening.reopenedAt)}${becauseOf(reopening.reason)}`
    next =
      'Correct the month. Once an owner approves its closing again, attach the corrected signed copy and submit it.'
  } else return null
  if (blocked) tone = 'danger'
  return (
    <section className={`rl-status rl-status-${tone}`} aria-label="Status of the month">
      <h2 className="rl-status-head">
        <span className="rl-status-icon" aria-hidden="true">
          {icon}
        </span>
        {heading}
      </h2>
      <p className={quote ? 'rl-status-meta' : 'rl-status-text'}>{sentence}</p>
      {quote && <blockquote className="rl-status-quote">{quote}</blockquote>}
      {next && (
        <p className="rl-status-next">
          <b>What to do next:</b> {next}
        </p>
      )}
    </section>
  )
}

/** Brings an expense row into view once the layout has shown the ledger (the check's "show" link). */
export function scrollToExpense(id: string | null) {
  if (id)
    document
      .getElementById(`expense-${id}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

/**
 * The open "not explained yet" check of a closed month (#115): the budget lines whose explanation is not confirmed, so
 * they will not print in Section III. Asked before the form is signed and before it is sent.
 */
export function unexplainedCheck(r: ReportDetail) {
  return r.status === 'closed' ? r.checks.find((c) => c.code === 'line-not-explained') : undefined
}
