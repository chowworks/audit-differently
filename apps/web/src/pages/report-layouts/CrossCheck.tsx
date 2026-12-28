import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ALLOCATION_TYPE_LABELS,
  CROSS_CHECK_CODES,
  DECISION_COMMENT_MAX,
  type CheckDecision,
  type CheckDto,
  type CheckRecordDocument,
  type CheckRecordExpense,
  type DocumentDto,
  type ReportDetail,
  sharePercent,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, Chip, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { DocumentLink } from '@/components/DocumentLink'
import { money, periodLabel, shortDate } from '@/lib/format'

/**
 * A check that compares records with each other (#204): a receipt's amount and its ledger line, the same bill charged
 * twice, a bill's shares that don't add up to the whole. It names every record it compared, with a link to each, says
 * how to clear it, then Keep it or Fix it with a comment. A check about other months' expenses shows on each of them,
 * and one decision answers them all.
 */

/** Whether a check opens this dialog. */
export const isCrossCheck = (k: CheckDto) => CROSS_CHECK_CODES.includes(k.code) && !!k.records

const TITLE: Record<string, (k: CheckDto) => string> = {
  'receipt-amount': (k) => {
    const d = k.records!.documents
    return d.length === 1
      ? `The receipt says ${money(d[0]!.amount ?? 0)}, the ledger ${money(d[0]!.ledger ?? 0)}`
      : `${d.length} receipts don’t match the ledger`
  },
  'duplicate-item': () => 'This bill is charged twice',
  'shares-not-whole': (k) =>
    `The shares of this bill add up to ${sharePercent(k.records!.shares ?? 0, k.records!.total ?? 0)}`,
}

export function CrossCheckModal({
  r,
  checkId,
  onClose,
  onGo,
  onShow,
  onSaved,
}: {
  r: ReportDetail
  checkId: string
  onClose: () => void
  /** Moves to another of the month's cross-checks. */
  onGo: (checkId: string) => void
  /** Shows one of this month's expenses on the page. */
  onShow: (expenseId: string) => void
  onSaved: (next: ReportDetail, notice?: string) => void
}) {
  const api = useApi()
  const list = r.checks.filter(isCrossCheck)
  const at = list.findIndex((k) => k.id === checkId)
  const check = list[at]
  const [decision, setDecision] = useState<CheckDecision | null>(null)
  const [comment, setComment] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!check?.records) {
    return (
      <Modal title="Check" onClose={onClose}>
        <p className="text-sm">This check was decided or no longer applies.</p>
        <div className="mt-4 flex justify-end">
          <Button kind="navy" onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    )
  }
  const rec = check.records
  const mine = rec.expenses.find((x) => x.id === check.expenseId) ?? rec.expenses[0]!
  const otherMonths = new Set(rec.expenses.map((x) => x.reportId).filter((id) => id !== r.id))
  // A closed or submitted month's expenses can't be changed until it is reopened, so Fix it waits for that.
  const locked = r.status !== 'draft'
  const close = () => {
    if (!busy) onClose()
  }
  const problems = {
    decision: tried && !decision ? 'Choose Keep it or Fix it.' : null,
    comment:
      tried && !comment.trim()
        ? 'Write a comment: it is kept with the decision.'
        : comment.length > DECISION_COMMENT_MAX
          ? `Keep it to ${DECISION_COMMENT_MAX} characters.`
          : null,
  }
  // A corrected amount checks the month again, which gives every check a new id: find this one again by its expense,
  // or close when the correction cleared it.
  const corrected = (next: ReportDetail) => {
    const again = next.checks
      .filter(isCrossCheck)
      .find((k) => k.expenseId === check.expenseId && k.code === check.code)
    if (again) {
      onSaved(next, 'Amount saved.')
      onGo(again.id)
    } else {
      onSaved(next, 'Amount saved; the check cleared.')
      onClose()
    }
  }
  const save = async () => {
    setTried(true)
    if (!decision || !comment.trim() || comment.length > DECISION_COMMENT_MAX) return
    setBusy(true)
    setError(null)
    try {
      const next = await api.post<ReportDetail>(`/reports/${r.id}/checks/${check.id}/decision`, {
        decision,
        comment,
        expenseId: check.expenseId ?? undefined,
      })
      onSaved(next)
      const rest = next.checks.filter(isCrossCheck)
      const after = rest[Math.min(at, rest.length - 1)]
      if (after) onGo(after.id)
      else onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Check" onClose={close} wide>
      <ErrorNote message={error} />
      <div className="grid gap-1">
        <div>
          <Chip tone="warn" fill className="rl-c-chip-caution">
            Needs attention
          </Chip>
        </div>
        <h3 className="text-lg font-extrabold">{TITLE[check.code]?.(check) ?? check.message}</h3>
        <p className="text-sm text-soft">
          <span className="ad-mono">{mine.itemNumber}</span> · {mine.vendor} ·{' '}
          {shortDate(mine.date)} · {check.code === 'shares-not-whole' ? 'bill ' : ''}
          <b className="text-ink">
            {money(check.code === 'shares-not-whole' ? (rec.total ?? 0) : mine.totalCost)}
          </b>
        </p>
      </div>

      <h4 className="ad-cost-h">What we found</h4>
      <p className="text-sm">{found(check)}</p>

      <h4 className="ad-cost-h">Records compared</h4>
      {check.code === 'shares-not-whole' ? (
        <SharesTable r={r} check={check} busy={busy} onShow={onShow} onClose={close} />
      ) : (
        <ul className="ad-cross-recs">
          {rec.expenses.map((x) => (
            <li key={x.id}>
              <ExpenseRecord
                r={r}
                x={x}
                me={x.id === mine.id}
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

      <h4 className="ad-cost-h">How to clear it</h4>
      <ol className="ml-5 list-decimal text-sm">{steps(check, locked)}</ol>
      {otherMonths.size > 0 && (
        <p className="mt-2 text-sm text-soft">
          This check also shows on{' '}
          {otherMonths.size === 1 ? 'the other month' : `the ${otherMonths.size} other months`}{' '}
          above. Deciding it here decides it there too.
        </p>
      )}

      {r.can.edit && (
        <>
          <fieldset className="mt-4 border-t border-line pt-3">
            <legend className="sr-only">What will you do?</legend>
            <p className="text-sm font-bold">What will you do?</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(
                [
                  ['keep', 'Keep it', 'The records are right as they are'],
                  [
                    'fix',
                    'Fix it',
                    locked
                      ? 'Reopen the month to change the expense'
                      : 'I changed the amount or the share',
                  ],
                ] as const
              ).map(([v, label, sub]) => (
                <label key={v} className={`ad-cost-opt ${decision === v ? 'is-on' : ''}`}>
                  <input
                    type="radio"
                    name="decision"
                    checked={decision === v}
                    disabled={v === 'fix' && locked}
                    onChange={() => setDecision(v)}
                  />
                  <span>
                    <b>{label}</b>
                    <span className="ad-table-sub">{sub}</span>
                  </span>
                </label>
              ))}
            </div>
            {problems.decision && (
              <small className="ad-field-error" role="alert">
                {problems.decision}
              </small>
            )}
          </fieldset>
          <Field label="Comment" required error={problems.comment} className="mt-3">
            <textarea
              className={inputClass}
              rows={3}
              value={comment}
              maxLength={DECISION_COMMENT_MAX + 100}
              onChange={(ev) => setComment(ev.target.value)}
            />
          </Field>
        </>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-soft">
          Check {at + 1} of {list.length} this month
          {list.length > 1 && (
            <>
              {' · '}
              <Button
                kind="ghost"
                size="sm"
                disabled={busy || at === 0}
                onClick={() => onGo(list[at - 1]!.id)}
              >
                ‹ Previous
              </Button>
              <Button
                kind="ghost"
                size="sm"
                disabled={busy || at === list.length - 1}
                onClick={() => onGo(list[at + 1]!.id)}
              >
                Next ›
              </Button>
            </>
          )}
        </span>
        <span className="flex gap-2">
          <Button kind="ghost" onClick={close} disabled={busy}>
            {r.can.edit ? 'Cancel' : 'Close'}
          </Button>
          {r.can.edit && (
            <Button kind="navy" onClick={() => void save()} disabled={busy}>
              Save decision
            </Button>
          )}
        </span>
      </div>
    </Modal>
  )
}

/** What the check found, in a sentence or two. */
function found(k: CheckDto): string {
  const rec = k.records!
  if (k.code === 'receipt-amount') {
    const d = rec.documents
    if (d.length === 1) {
      const diff = (d[0]!.amount ?? 0) - (d[0]!.ledger ?? 0)
      return `The amount read from the receipt is ${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than the line in the books. The digits may be swapped, in the books or in the reading.`
    }
    return 'The amounts read from the receipts don’t match the ledger: each is listed below with the amount it was compared with.'
  }
  if (k.code === 'duplicate-item') {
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

/** How to clear it. */
function steps(k: CheckDto, locked: boolean) {
  const first = locked ? 'reopen the month, ' : ''
  if (k.code === 'receipt-amount')
    return (
      <>
        <li>Open the receipt and look at its total.</li>
        <li>
          <b>The reading is wrong:</b> correct the receipt’s amount above; the check clears by
          itself.
        </li>
        <li>
          <b>The books are wrong:</b> correct them and import again, or Keep it and say why.
        </li>
      </>
    )
  if (k.code === 'duplicate-item')
    return (
      <>
        <li>
          <b>Two different bills:</b> attach this expense’s own invoice, then Keep it.
        </li>
        <li>
          <b>One bill split between them:</b> {first}set each one’s share so together they make the
          bill, then choose Fix it.
        </li>
        <li>
          <b>One bill, one award:</b> {first}remove it from the wrong engagement, then choose Fix
          it.
        </li>
      </>
    )
  return (
    <>
      <li>Compare the shares with the allocation plan.</li>
      <li>
        <b>The rest is paid by other money</b> (unrestricted funds, a program not kept here): Keep
        it, and say who pays it.
      </li>
      <li>
        <b>A share is wrong:</b> correct it on that engagement’s month, so the shares match the
        plan, then choose Fix it.
      </li>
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
      <span className="ad-table-sub">
        {x.engagementName} · {periodLabel(x.period)} · {ALLOCATION_TYPE_LABELS[x.allocationType]}
      </span>
    </span>
  )
  if (me)
    return (
      <div className="ad-cross-rec">
        {body}
        <span className="ad-cross-go text-soft">This one</span>
      </div>
    )
  return here ? (
    <button
      type="button"
      className="ad-cross-rec"
      disabled={busy}
      onClick={() => {
        onClose()
        onShow(x.id)
      }}
    >
      {body}
      <span className="ad-cross-go">Show ›</span>
    </button>
  ) : (
    <Link
      className="ad-cross-rec"
      to={`/reports/${x.reportId}#expense-${x.id}`}
      aria-disabled={busy || undefined}
      onClick={(e) => (busy ? e.preventDefault() : onClose())}
    >
      {body}
      <span className="ad-cross-go">Open ›</span>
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
  const receipt = r.matching.receipts.find((x) => x.document.id === d.id)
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
      // Its date and vendor stay as they are: the same call sets all three.
      onSaved(
        await api.patch<ReportDetail>(`/receipts/${d.id}`, {
          amount: n,
          date: receipt?.date ?? null,
          vendor: receipt?.vendor ?? null,
        })
      )
      setEditing(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ad-cross-rec">
      <span>
        <b>{d.fileName}</b>
        <span className="ad-table-sub">{sub}</span>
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
          <DocumentLink doc={doc} className="ad-cross-go ad-cross-tap">
            View ›
          </DocumentLink>
        )}
        {receipt && r.can.edit && !editing && d.amount != null && (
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
  check: CheckDto
  busy: boolean
  onShow: (expenseId: string) => void
  onClose: () => void
}) {
  const { expenses, total = 0, shares = 0 } = check.records!
  const pct = (n: number) => sharePercent(n, total)
  const allocation = expenses
    .filter((x) => x.reportId === r.id)
    .flatMap((x) => r.expenses.find((e) => e.id === x.id)?.documents ?? [])
    .find((d) => d.purpose === 'allocation')?.document
  return (
    <>
      <div className="mt-1 overflow-x-auto">
        <table className="ad-table">
          <thead>
            <tr>
              <th>Engagement · month</th>
              <th className="ad-num">Share</th>
              <th className="ad-num">Of the bill</th>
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
                    <span className="ad-table-sub">
                      {x.itemNumber}
                      {me ? ' · this one' : ''}
                    </span>
                  </td>
                  <td className="ad-num">{money(x.share ?? x.allocatedAmount)}</td>
                  <td className="ad-num">{pct(x.share ?? x.allocatedAmount)}</td>
                  <td className="ad-num">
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
                        className="ad-cross-go ad-cross-tap"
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
              <td className="ad-num">{money(shares)}</td>
              <td className="ad-num">{pct(shares)}</td>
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
