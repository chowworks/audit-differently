import { useContext, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ALLOCATION_TYPE_LABELS,
  CROSS_CHECK_CODES,
  type CheckCode,
  type CheckDecision,
  type CheckDecisionDto,
  type CheckDto,
  type CheckRecordDocument,
  type CheckRecordExpense,
  type CheckRecordsDto,
  type DocumentDto,
  type ExpenseDto,
  type ReportDetail,
  sharePercent,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, Chip, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { DocumentLink } from '@/components/DocumentLink'
import { money, periodLabel, shortDate } from '@/lib/format'
import { CostCheckOpen, type Rechecked } from './CostCheck'
import {
  CheckFooter,
  ChecksRan,
  DecisionChoices,
  ExcludeStep,
  ExplanationField,
  FixPanel,
  WhatWasDecided,
  clock,
  excludeWords,
  explanationProblem,
  ranWords,
  waitsFor,
} from './decision-parts'

/**
 * A check that compares records with each other (#204): a receipt's amount and its ledger line, the same bill charged
 * twice, a bill's shares that don't add up to the whole. It works as the cost rule check does (#116): its chip beside
 * the expense's proofs opens this dialog, which says what we found and why it matters, names every record it compared
 * with a link to each, says how to clear it, then Keep it or Exclude it with an explanation, or Fix the data, which saves
 * nothing: its Check again says whether the check still applies. Keep it answers the same check on every month it shows
 * on; Exclude it takes this expense alone off the grant.
 */

/** What each is called on its chip and its dialog. */
const NAMES: Partial<Record<CheckCode, string>> = {
  'duplicate-item': 'Charged Twice',
  'receipt-amount': 'Receipt Amount',
  'shares-not-whole': 'Shares of a Bill',
}

/** What a cross-check updates by itself on, for its "Checked again" line. */
const CROSS_UPDATES = 'the expenses, receipts or shares it names'

/** Whether a check opens this dialog. */
export const isCrossCheck = (k: {
  code: CheckCode
  records?: CheckRecordsDto | null
  severity?: CheckDto['severity']
}) =>
  // One already explained when it came in (Import anyway's reason) is information, not a check to decide: it keeps
  // its message under "see checks".
  CROSS_CHECK_CODES.includes(k.code) && !!k.records && k.severity !== 'info'

/**
 * The month's cross-check decisions in force: the newest of each expense and check (a changed receipt or share raises
 * a new check, and the older decision stays on file), and none where the same check is open again.
 */
function decisionsInForce(r: ReportDetail): CheckDecisionDto[] {
  const key = (k: { expenseId?: string | null; code: CheckCode }) =>
    `${k.expenseId ?? ''}|${k.code}`
  const open = new Set(r.checks.filter(isCrossCheck).map(key))
  const newest = new Map<string, CheckDecisionDto>()
  for (const d of r.decisions ?? []) {
    if (!isCrossCheck(d) || open.has(key(d))) continue
    const was = newest.get(key(d))
    if (!was || d.at > was.at) newest.set(key(d), d)
  }
  return [...newest.values()]
}

/** One of the month's cross-checks, open or decided, in the order of its expense on the grid. */
interface CrossCheckItem {
  id: string
  code: CheckCode
  expenseId: string | null
  subject: string | null
  records: CheckRecordsDto
  decided: CheckDecisionDto | null
  order: number
}

/** The month's cross-checks the dialog steps through: open ones and decided ones, by the grid's order. */
export function crossChecksOf(r: ReportDetail): CrossCheckItem[] {
  const order = new Map(r.expenses.map((e, i) => [e.id, i]))
  const at = (id: string | null) => order.get(id ?? '') ?? Number.MAX_SAFE_INTEGER
  return [
    ...r.checks.filter(isCrossCheck).map((k) => ({
      id: k.id,
      code: k.code,
      expenseId: k.expenseId ?? null,
      subject: k.subject ?? null,
      records: k.records!,
      decided: null,
    })),
    ...decisionsInForce(r).map((d) => ({
      id: d.checkId,
      code: d.code,
      expenseId: d.expenseId,
      subject: null,
      records: d.records!,
      decided: d,
    })),
  ]
    .map((k) => ({ ...k, order: at(k.expenseId) }))
    .sort((a, b) => a.order - b.order)
}

/** What the open check's chip says, beside its name: "Charged Twice - Same File". */
function headWords(code: CheckCode, rec: CheckRecordsDto): string {
  if (code === 'duplicate-item')
    return rec.how === 'file' ? 'Same File' : 'Same Vendor, Amount and Date'
  if (code === 'receipt-amount') return 'Doesn’t Match'
  return (rec.shares ?? 0) > (rec.total ?? 0) ? 'Over 100%' : 'Under 100%'
}

const TITLE: Partial<Record<CheckCode, (rec: CheckRecordsDto) => string>> = {
  'receipt-amount': (rec) => {
    const d = rec.documents
    return d.length === 1
      ? `The receipt says ${money(d[0]!.amount ?? 0)}, the ledger ${money(d[0]!.ledger ?? 0)}`
      : `${d.length} receipts don’t match the ledger`
  },
  'duplicate-item': () => 'This bill is charged twice',
  'shares-not-whole': (rec) =>
    `The shares of this bill add up to ${sharePercent(rec.shares ?? 0, rec.total ?? 0)}`,
}

export function CrossCheckModal({
  r,
  checkId,
  onClose,
  onGo,
  onShow,
  onSaved,
  rechecked,
  onRechecked,
}: {
  r: ReportDetail
  checkId: string
  onClose: () => void
  /** Moves to another of the month's cross-checks. */
  onGo: (checkId: string) => void
  /** Shows one of this month's expenses on the page. */
  onShow: (expenseId: string) => void
  onSaved: (next: ReportDetail, notice?: string) => void
  /** What the last Check again found, and the page as it then stood with the check to show. */
  rechecked?: Rechecked | null
  onRechecked?: (next: ReportDetail, result: Rechecked, checkId: string | null) => void
}) {
  const api = useApi()
  const list = crossChecksOf(r)
  const at = list.findIndex((k) => k.id === checkId)
  const check = list[at]
  const decided = check?.decided ?? null
  // A decided check shows its decision; Change decision opens the choice again, with the explanation as it was.
  const [changing, setChanging] = useState(false)
  const choosing = !decided || changing
  // Fix the data stays chosen through its own Check again, which reopens the dialog on the check.
  const mine = !!check && rechecked?.expenseId === check.expenseId && rechecked?.code === check.code
  const [decision, setDecision] = useState<CheckDecision | null>(mine ? 'fix' : null)
  const [comment, setComment] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  const close = () => {
    if (!busy) onClose()
  }
  if (!check) {
    return (
      <Modal title="Check" onClose={onClose}>
        <p className="text-sm">This check no longer applies.</p>
        <div className="mt-4 flex justify-end">
          <Button kind="navy" onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    )
  }
  const rec = check.records
  const name = NAMES[check.code] ?? 'Check'
  const mineRec = rec.expenses.find((x) => x.id === check.expenseId) ?? rec.expenses[0]!
  const amount = money(check.code === 'shares-not-whole' ? (rec.total ?? 0) : mineRec.totalCost)
  const head = (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-3">
        {decided?.decision === 'exclude' && !changing ? (
          <Chip tone="muted" fill>
            ⊘ Excluded from the grant
          </Chip>
        ) : decided && !changing ? (
          <Chip tone="ok" fill>
            {`✓ ${name} Explained`}
          </Chip>
        ) : (
          <span
            className="aud-chip aud-chip-missing aud-chip-caution"
            data-testid="cross-head-chip"
          >
            {`⚠ ${name} - ${headWords(check.code, rec)}`}
          </span>
        )}
        <h3 className="text-lg font-extrabold">
          {decided?.decision === 'cleared'
            ? 'This check no longer applies'
            : (TITLE[check.code]?.(rec) ?? name)}
        </h3>
      </div>
      <p className="text-sm text-soft">
        <span className="aud-mono">{mineRec.itemNumber}</span> · {mineRec.vendor} ·{' '}
        {shortDate(mineRec.date)} · {check.code === 'shares-not-whole' ? 'bill ' : ''}
        <b className="text-ink">{amount}</b>
      </p>
    </div>
  )

  // Cleared: the check stopped applying by itself (Fix the data), just now through Check again or since. Its row keeps
  // the green chip, and so does the dialog.
  if (decided?.decision === 'cleared') {
    return (
      <Modal title={`${name} Check`} onClose={onClose}>
        {head}
        <p className="mt-3 text-sm text-ok" role="status" data-testid="cross-recheck-result">
          <b>
            ✓{' '}
            {mine && rechecked
              ? `Checked ${clock(rechecked.at)}: cleared.`
              : `Cleared ${ranWords(decided.at)}.`}
          </b>{' '}
          The records agree now; nothing to decide.
        </p>
        <div className="mt-4 flex justify-end">
          <Button kind="navy" onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    )
  }

  const otherMonths = new Set(rec.expenses.map((x) => x.reportId).filter((id) => id !== r.id))
  const locked = r.status !== 'draft'
  const waits = waitsFor(r, decided)
  const fixing = decision === 'fix'
  const problems = {
    decision: tried && !decision ? 'Choose Keep it, Fix the data or Exclude it.' : null,
    comment: explanationProblem(tried, comment),
  }
  // Runs the month's checks on the server and reloads the dialog and the grid with what they now say. A cleared check
  // keeps its row, so the dialog stays on it; one still open has a new row.
  const checkAgain = async () => {
    setChecking(true)
    setError(null)
    try {
      const next = await api.post<ReportDetail>(`/reports/${r.id}/recheck`)
      const now = next.checks
        .filter(isCrossCheck)
        .find((k) => k.code === check.code && k.expenseId === check.expenseId)
      onRechecked?.(
        next,
        {
          expenseId: check.expenseId ?? '',
          code: check.code,
          at: next.checksRanAt ?? new Date().toISOString(),
          stillKind: now ? name.toLowerCase() : null,
        },
        now?.id ?? check.id
      )
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setChecking(false)
    }
  }
  // A corrected receipt amount checks the month again: the same check if it still applies, or its cleared row.
  const corrected = (next: ReportDetail) => {
    const again = next.checks
      .filter(isCrossCheck)
      .find((k) => k.expenseId === check.expenseId && k.code === check.code)
    onSaved(next, again ? 'Amount saved.' : 'Amount saved; the check cleared.')
    onGo(again?.id ?? check.id)
  }
  const save = async () => {
    setTried(true)
    if (!decision || !comment.trim() || problems.comment) return
    setBusy(true)
    setError(null)
    try {
      // Its code and what it is about too: a check of the month meanwhile gives its open check a new id.
      const next = await api.post<ReportDetail>(`/reports/${r.id}/checks/${check.id}/decision`, {
        decision,
        comment,
        expenseId: check.expenseId ?? undefined,
        code: check.code,
        subject: check.subject,
      })
      onSaved(next)
      // A changed decision stays on its check (same row, same id), now showing the new decision.
      if (decided) {
        setChanging(false)
        setTried(false)
        return
      }
      // On to the next one still open, as the month's list now stands.
      const rest = crossChecksOf(next).filter((k) => !k.decided)
      const after = rest.find((k) => k.order > check.order) ?? rest[0]
      if (after) onGo(after.id)
      else onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const records = (
    <>
      {check.code === 'shares-not-whole' ? (
        <SharesTable r={r} check={check} busy={busy} onShow={onShow} onClose={close} />
      ) : (
        <ul className="aud-cross-recs">
          {rec.expenses.map((x) => (
            <li key={x.id}>
              <ExpenseRecord
                r={r}
                x={x}
                me={x.id === mineRec.id}
                busy={busy}
                onShow={onShow}
                onClose={close}
              />
            </li>
          ))}
          {rec.documents.map((d) => (
            <li key={d.id}>
              <DocumentRecord r={r} d={d} how={rec.how} onSaved={corrected} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
  const help = (
    <p className="aud-cost-help">
      Every record this check compared, with a link to each.
      {otherMonths.size > 0 &&
        ` Keep it here answers the same check on ${otherMonths.size === 1 ? 'the other month' : `the ${otherMonths.size} other months`} too.`}
    </p>
  )

  return (
    <Modal title={`${name} Check`} onClose={close} wide>
      <ErrorNote message={error} />
      {head}
      {decided && !changing && (
        <WhatWasDecided
          decided={decided}
          ranAt={r.checksRanAt}
          updates={CROSS_UPDATES}
          testPrefix="cross"
          onChange={() => {
            setChanging(true)
            setDecision(waits(decided.decision) ? null : decided.decision)
            setComment(decided.comment)
          }}
        />
      )}
      {choosing && (
        <div className="aud-cost-what" data-testid="cross-what">
          <b>What we found</b>
          <div>{found(check.code, rec)}</div>
          <b>Why it matters</b>
          <div>{why(check.code, rec, amount)}</div>
        </div>
      )}
      {choosing && <ChecksRan at={r.checksRanAt} updates={CROSS_UPDATES} testId="cross-checked" />}
      {/* Choosing, the records are open: step 1 is to look at them. Decided, they fold away under the decision. */}
      {choosing ? (
        <section className="aud-cost-rules" aria-label="The records compared">
          <h4 className="aud-cost-h">The records compared</h4>
          {help}
          {records}
        </section>
      ) : (
        <details className="aud-cost-rules">
          <summary className="aud-cost-h">The records compared</summary>
          {help}
          {records}
        </details>
      )}
      {choosing && (
        <>
          <h4 className="aud-cost-h">How to clear it</h4>
          <ol className="ml-5 list-decimal text-sm">
            {steps(check.code)}
            <ExcludeStep locked={locked} />
          </ol>
        </>
      )}
      {choosing && (
        <>
          <DecisionChoices
            decision={decision}
            onChoose={setDecision}
            waits={waits}
            problem={problems.decision}
            subs={{
              keep: waits('keep')
                ? 'Reopen the month first: it charges the expense to the grant again'
                : KEEP[check.code]!,
              fix: FIX[check.code]!,
              exclude: excludeWords(r, waits('exclude')),
            }}
          />
          {fixing ? (
            <FixPanel
              testPrefix="cross"
              checking={checking}
              onCheckAgain={() => void checkAgain()}
              still={
                mine && rechecked?.stillKind
                  ? `Checked ${clock(rechecked.at)}: still applies.`
                  : null
              }
              ways={ways(check.code, mineRec, rec, locked)}
            />
          ) : (
            <ExplanationField value={comment} onChange={setComment} error={problems.comment} />
          )}
        </>
      )}
      <CheckFooter
        name="Check"
        at={at}
        count={list.length}
        busy={busy}
        onGo={(n) => onGo(list[n]!.id)}
        saving={choosing && !fixing}
        onCancel={changing ? () => setChanging(false) : close}
        onSave={() => void save()}
        onClose={close}
      />
    </Modal>
  )
}

/** Keep it's one line: what keeping it says. */
const KEEP: Partial<Record<CheckCode, string>> = {
  'duplicate-item': 'They are two different bills. Say what shows it.',
  'receipt-amount': 'The amounts are right as they are. Say what shows it.',
  'shares-not-whole': 'The rest is paid by other money. Say who pays it.',
}

/** Fix the data's one line. */
const FIX: Partial<Record<CheckCode, string>> = {
  'duplicate-item':
    'Correct the share or remove the wrong copy. Saves no decision: the warning clears when the bill is charged once.',
  'receipt-amount':
    'Correct the receipt’s amount or the books. Saves no decision: the warning clears when they match.',
  'shares-not-whole':
    'Correct a share. Saves no decision: the warning clears when the shares make the whole bill.',
}

/** What the check found, in a sentence or two. */
function found(code: CheckCode, rec: CheckRecordsDto): string {
  if (code === 'receipt-amount') {
    const d = rec.documents
    if (d.length === 1) {
      const diff = (d[0]!.amount ?? 0) - (d[0]!.ledger ?? 0)
      return `The amount read from ${d[0]!.fileName} is ${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than the line in the books. The digits may be swapped, in the books or in the reading.`
    }
    return 'The amounts read from the receipts don’t match the ledger: each is listed below with the amount it was compared with.'
  }
  if (code === 'duplicate-item') {
    const n = rec.expenses.length
    return rec.how === 'file'
      ? `The same file is the proof on ${n === 2 ? 'two expenses' : `${n} expenses`}, and at least one of them charges the whole bill, so the bill is paid for more than once.`
      : `${n === 2 ? 'Two expenses have' : `${n} expenses have`} the same vendor, amount and date, and at least one of them charges the whole bill, so it may be paid for twice.`
  }
  const { total = 0, shares = 0 } = rec
  const engagements = new Set(rec.expenses.map((x) => x.engagementId)).size
  const on = engagements > 1 ? `${engagements} engagements each charge` : 'This engagement charges'
  return shares > total
    ? `${on} a share of the same ${money(total)} bill. Together they charge ${money(shares)}, ${money(shares - total)} more than the bill.`
    : `${on} a share of the same ${money(total)} bill. Together they charge ${money(shares)}, so ${money(total - shares)} is on no engagement here.`
}

/** Why it matters: what the funder's auditor can do about it. */
function why(code: CheckCode, rec: CheckRecordsDto, amount: string): string {
  if (code === 'duplicate-item')
    return `One bill can be paid for once. If every copy stays, the funder’s auditor can question the extra charges and the funder can ask for them back.`
  if (code === 'receipt-amount')
    return `The ledger has to show what the receipt shows. If they differ, the funder’s auditor can question the ${amount} and the funder can ask for it back.`
  const { total = 0, shares = 0 } = rec
  return shares > total
    ? `A bill can be charged once in all. Over 100%, the funder’s auditor can question the ${money(shares - total)} charged too much and the funder can ask for it back.`
    : 'The shares should match the allocation plan. If the rest isn’t paid by other money, a share is likely wrong, and the funder’s auditor can question it.'
}

/** How to clear it, before Exclude it, the last step of every check. */
function steps(code: CheckCode): ReactNode {
  if (code === 'receipt-amount')
    return (
      <>
        <li>
          <b>The amounts are right:</b> choose Keep it, and say what the receipt shows.
        </li>
        <li>
          <b>The reading or the books are wrong:</b> choose Fix the data, correct the receipt’s
          amount or the books, then Check again. The warning clears by itself once they match.
        </li>
      </>
    )
  if (code === 'duplicate-item')
    return (
      <>
        <li>
          <b>Two different bills:</b> attach this expense’s own invoice, then choose Keep it and say
          what shows they differ.
        </li>
        <li>
          <b>One bill split between the awards:</b> choose Fix the data, set each one’s share so
          together they make the bill, then Check again.
        </li>
      </>
    )
  return (
    <>
      <li>
        <b>The rest is paid by other money</b> (unrestricted funds, a program not kept here): choose
        Keep it, and say who pays it.
      </li>
      <li>
        <b>A share is wrong:</b> choose Fix the data, correct it on that engagement’s month so the
        shares match the allocation plan, then Check again.
      </li>
    </>
  )
}

/** Fix the data's ways to clear it, in the words of the expense form and the month's rows. */
function ways(
  code: CheckCode,
  me: CheckRecordExpense,
  rec: CheckRecordsDto,
  locked: boolean
): ReactNode {
  const reopen = locked ? ' (reopen the month first)' : ''
  const books = (
    <li>From your financial records? Correct it there, then import the month again{reopen}.</li>
  )
  if (code === 'receipt-amount')
    return (
      <>
        <li>The reading is wrong? Choose Correct the amount on the receipt above.</li>
        <li>The expense is wrong? Choose edit on its row and correct its total{reopen}.</li>
        {books}
      </>
    )
  if (code === 'duplicate-item') {
    const other = rec.expenses.find((x) => x.id !== me.id)
    return (
      <>
        <li>
          Shared between the awards? Choose edit on its row, set How much goes to this program to
          Shared, by usage, and enter the Amount charged to this program{reopen}.
        </li>
        <li>
          Charged here by mistake? Choose remove on its row
          {other ? `, or on expense ${other.itemNumber}’s month if that one is wrong` : ''}.
        </li>
        {books}
      </>
    )
  }
  return (
    <>
      <li>
        A share is wrong? On that engagement’s month, choose edit on its row and correct the Amount
        charged to this program.
      </li>
      {books}
    </>
  )
}

/** One expense compared: this month's shows on the page, another month's opens that month. */
function ExpenseRecord({
  r,
  x,
  me,
  busy,
  onShow,
  onClose,
}: {
  r: ReportDetail
  x: CheckRecordExpense
  me: boolean
  /** While a decision saves, the links wait: leaving mid-save would lose its answer. */
  busy: boolean
  onShow: (expenseId: string) => void
  onClose: () => void
}) {
  const here = x.reportId === r.id
  const body = (
    <span>
      <b>
        {x.itemNumber} · {x.vendor} · {money(x.totalCost)}
      </b>
      <span className="aud-table-sub">
        {x.engagementName} · {periodLabel(x.period)} · {ALLOCATION_TYPE_LABELS[x.allocationType]}
      </span>
    </span>
  )
  if (me)
    return (
      <div className="aud-cross-rec">
        {body}
        <span className="aud-cross-go text-soft">This one</span>
      </div>
    )
  return here ? (
    <button
      type="button"
      className="aud-cross-rec"
      disabled={busy}
      onClick={() => {
        onClose()
        onShow(x.id)
      }}
    >
      {body}
      <span className="aud-cross-go">Show ›</span>
    </button>
  ) : (
    <Link
      className="aud-cross-rec"
      to={`/reports/${x.reportId}#expense-${x.id}`}
      aria-disabled={busy || undefined}
      onClick={(e) => (busy ? e.preventDefault() : onClose())}
    >
      {body}
      <span className="aud-cross-go">Open ›</span>
    </Link>
  )
}

/** The month's own copy of a file, to open it in the viewer; none when it is filed elsewhere. */
function docOf(r: ReportDetail, id: string): DocumentDto | undefined {
  return (
    r.documents.find((d) => d.id === id) ??
    r.expenses.flatMap((e) => e.documents).find((d) => d.document.id === id)?.document
  )
}

/** One receipt or invoice compared, with the amount read from it, and where it can be, a correction of that amount. */
function DocumentRecord({
  r,
  d,
  how,
  onSaved,
}: {
  r: ReportDetail
  d: CheckRecordDocument
  how?: 'file' | 'same'
  onSaved: (next: ReportDetail) => void
}) {
  const api = useApi()
  const doc = docOf(r, d.id)
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState(d.amount != null ? d.amount.toFixed(2) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sub =
    how === 'file'
      ? 'The same file on both'
      : d.amount != null
        ? `Amount ${d.readBy === 'person' ? 'typed by a person' : d.readBy === 'ai' ? 'read by AI' : 'read from the file’s text'}: ${money(d.amount)}${d.ledger != null ? ` · ledger ${money(d.ledger)}` : ''}`
        : 'Not read'
  const correct = async () => {
    const typed = amount.replace(/[$,\s]/g, '')
    const n = Number(typed)
    if (!/^\d+(\.\d{1,2})?$/.test(typed)) {
      setError('Type the amount on the receipt, like 186.40.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      // The amount alone: its date and vendor stay as they are. From this month, so a receipt filed for the whole
      // workspace (Month End Close) is corrected here too.
      onSaved(await api.patch<ReportDetail>(`/receipts/${d.id}`, { amount: n, reportId: r.id }))
      setEditing(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="aud-cross-rec">
      <span>
        <b>{d.fileName}</b>
        <span className="aud-table-sub">{sub}</span>
        {editing && (
          <span className="mt-2 flex flex-wrap items-end gap-2">
            <Field label="Amount on the receipt" error={error}>
              <input
                className={inputClass}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Button kind="navy" size="sm" disabled={busy} onClick={() => void correct()}>
              Save amount
            </Button>
            <Button kind="ghost" size="sm" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </span>
        )}
      </span>
      <span className="flex flex-col items-end gap-1">
        {doc && (
          <DocumentLink doc={doc} className="aud-cross-go aud-cross-tap">
            View ›
          </DocumentLink>
        )}
        {r.can.edit && !editing && d.amount != null && (
          <Button kind="ghost" size="sm" onClick={() => setEditing(true)}>
            Correct the amount
          </Button>
        )}
      </span>
    </div>
  )
}

/** A bill's shares: each engagement's month, its share and its part of the bill, and together. */
function SharesTable({
  r,
  check,
  busy,
  onShow,
  onClose,
}: {
  r: ReportDetail
  check: CrossCheckItem
  busy: boolean
  onShow: (expenseId: string) => void
  onClose: () => void
}) {
  const { expenses, total = 0, shares = 0 } = check.records
  const pct = (n: number) => sharePercent(n, total)
  const allocation = expenses
    .filter((x) => x.reportId === r.id)
    .flatMap((x) => r.expenses.find((e) => e.id === x.id)?.documents ?? [])
    .find((d) => d.purpose === 'allocation')?.document
  return (
    <>
      <div className="mt-1 overflow-x-auto">
        <table className="aud-table">
          <thead>
            <tr>
              <th>Engagement · month</th>
              <th className="aud-num">Share</th>
              <th className="aud-num">Of the bill</th>
              <th>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((x) => {
              const me = x.id === check.expenseId
              return (
                <tr key={x.id}>
                  <td>
                    {x.engagementName} · {periodLabel(x.period)}
                    <span className="aud-table-sub">
                      {x.itemNumber}
                      {me ? ' · this one' : ''}
                    </span>
                  </td>
                  <td className="aud-num">{money(x.share ?? x.allocatedAmount)}</td>
                  <td className="aud-num">{pct(x.share ?? x.allocatedAmount)}</td>
                  <td className="aud-num">
                    {me ? null : x.reportId === r.id ? (
                      <Button
                        kind="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          onClose()
                          onShow(x.id)
                        }}
                      >
                        Show ›
                      </Button>
                    ) : (
                      <Link
                        className="aud-cross-go aud-cross-tap"
                        to={`/reports/${x.reportId}#expense-${x.id}`}
                        aria-disabled={busy || undefined}
                        onClick={(e) => (busy ? e.preventDefault() : onClose())}
                      >
                        Open ›
                      </Link>
                    )}
                  </td>
                </tr>
              )
            })}
            <tr className="font-extrabold">
              <td>Together</td>
              <td className="aud-num">{money(shares)}</td>
              <td className="aud-num">{pct(shares)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      {allocation && (
        <p className="mt-2 text-sm">
          <DocumentLink doc={allocation} className="font-bold">
            View the allocation plan ›
          </DocumentLink>{' '}
          <span className="text-soft">· {allocation.fileName}</span>
        </p>
      )}
    </>
  )
}

/**
 * An expense's cross-check chips, beside its proofs and its cost rule chip (#204): one for each kind of check on it,
 * yellow while open, green "… Explained" once kept or cleared, grey "Excluded from the grant" once excluded (unless its
 * cost rule chip already says so). Each opens the check's dialog. None where the page shows no dialog.
 */
export function CrossCheckChips({ r, e }: { r: ReportDetail; e: ExpenseDto }) {
  const openCheck = useContext(CostCheckOpen)
  if (!openCheck) return null
  const mine = (k: { code: CheckCode; expenseId?: string | null }) =>
    k.expenseId === e.id && CROSS_CHECK_CODES.includes(k.code)
  const open = r.checks.filter((k) => mine(k) && isCrossCheck(k))
  const done = decisionsInForce(r).filter(mine)
  const costExcluded = (r.decisions ?? []).some(
    (d) => d.code === 'cost-rule' && d.expenseId === e.id && d.decision === 'exclude'
  )
  const chips: ReactNode[] = []
  for (const code of CROSS_CHECK_CODES) {
    const name = NAMES[code]!
    const k: CheckDto | undefined = open.find((x) => x.code === code)
    const testId = `cross-${code}-${e.itemNumber}`
    if (k) {
      chips.push(
        <button
          key={code}
          type="button"
          className="aud-chip aud-chip-missing aud-chip-caution"
          onClick={() => openCheck(k.id)}
          data-testid={testId}
        >
          ⚠ {name}
        </button>
      )
      continue
    }
    const d = done.find((x) => x.code === code)
    if (!d) continue
    if (d.decision === 'exclude') {
      if (!costExcluded)
        chips.push(
          <button
            key={code}
            type="button"
            className="aud-chip aud-chip-muted"
            onClick={() => openCheck(d.checkId)}
            title={`Excluded from the grant${d.by ? ` by ${d.by}` : ''}`}
            data-testid={testId}
          >
            ⊘ Excluded from the grant
          </button>
        )
      continue
    }
    chips.push(
      <button
        key={code}
        type="button"
        className="aud-chip aud-chip-ok aud-chip-fill"
        onClick={() => openCheck(d.checkId)}
        data-testid={testId}
      >
        {`✓ ${name} Explained`}
      </button>
    )
  }
  return chips.length ? <>{chips}</> : null
}
