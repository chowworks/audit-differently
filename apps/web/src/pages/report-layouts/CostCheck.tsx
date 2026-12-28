import { createContext, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CHECK_DECISION_LABELS,
  DECISION_COMMENT_MAX,
  RULE_OUTCOME_DESCRIPTIONS,
  RULE_OUTCOME_LABELS,
  SPENDING_KIND_LABELS,
  type CheckDecision,
  type CostRule,
  type ExpenseDto,
  type ReportDetail,
  type RuleOutcome,
  costLabel,
  labelOutcome,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, Chip, ErrorNote, Field, Modal, inputClass, type Tone } from '@/components/ui'
import { money, shortDate } from '@/lib/format'

/**
 * A cost rule check (#116): what we found, why it matters, how to clear it and every rule behind it, then Keep it or
 * Fix it with a comment. It opens from the check's line on the month's grid; the decision stays on file.
 */

/** Opens a cost rule check's dialog. Absent where no page shows the dialog (the month end's grid): no button then. */
export const CostCheckOpen = createContext<((checkId: string) => void) | null>(null)

const money2 = (n: number) => money(n)

const limitWords = (l: NonNullable<CostRule['limit']>) =>
  l.unit.startsWith('%') ? `${l.amount}${l.unit}` : `${money2(l.amount)} ${l.unit}`

/** The heading that says why, worded for the strictest rule. */
const WHY: Record<Exclude<RuleOutcome, 'allowed'>, string> = {
  'not-allowed': 'Why it may not be allowed',
  'needs-approval': 'Why it needs approval',
  'needs-proof': 'Why it needs more proof',
}

/** What to attach, for the strictest rule. */
const ATTACH: Record<Exclude<RuleOutcome, 'allowed'>, string> = {
  'not-allowed':
    'Check whether the award allows it after all. If it doesn’t, the expense can’t be charged as it stands.',
  'needs-approval': 'Attach the funder’s written approval, given before the cost was charged.',
  'needs-proof':
    'Attach what shows each rule was met: the receipt or invoice, and the log, policy or record the rule names.',
}

const TONE: Record<RuleOutcome, Tone> = {
  'not-allowed': 'danger',
  'needs-approval': 'warn',
  'needs-proof': 'warn',
  allowed: 'ok',
}

export function CostCheckModal({
  r,
  checkId,
  onClose,
  onGo,
  onSaved,
}: {
  r: ReportDetail
  checkId: string
  onClose: () => void
  /** Moves to another of the month's cost rule checks. */
  onGo: (checkId: string) => void
  onSaved: (next: ReportDetail) => void
}) {
  const api = useApi()
  const list = r.checks.filter((k) => k.code === 'cost-rule')
  const at = list.findIndex((k) => k.id === checkId)
  const check = list[at]
  const e: ExpenseDto | undefined = r.expenses.find((x) => x.id === check?.expenseId)
  const [decision, setDecision] = useState<CheckDecision | null>(null)
  const [comment, setComment] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!check || !e || !check.cost) {
    return (
      <Modal title="Cost rule check" onClose={onClose}>
        <p className="text-sm">This check was decided or no longer applies.</p>
        <div className="mt-4 flex justify-end">
          <Button kind="navy" onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    )
  }
  const c = check.cost
  const raising = c.rules.filter((x) => x.outcome !== 'allowed')
  // The label its rules count as (costLabel): a shared rule set's "not allowed" is a case to confirm, not the verdict.
  const strictest = costLabel(c.rules) ?? 'needs-proof'
  // Leads with a rule that is itself the label's outcome; a "not allowed" case only when nothing else is.
  const lead =
    c.rules.find((x) => x.outcome === strictest) ??
    c.rules.find((x) => labelOutcome(x) === strictest) ??
    raising[0]
  // The "not allowed" rules that only name a case to confirm (labelOutcome): a shared rule's, a limit's, travel abroad.
  const cases = c.rules.filter(
    (x) => x.outcome === 'not-allowed' && labelOutcome(x) !== 'not-allowed'
  )
  // A closed or submitted month's expenses can't be changed until it is reopened, so Fix it waits for that.
  const locked = r.status !== 'draft'
  // While a decision saves, the dialog stays put: closing or moving on would land somewhere the person didn't pick.
  const close = () => {
    if (!busy) onClose()
  }
  const limited = raising.filter((x) => x.limit)
  const kindWords = SPENDING_KIND_LABELS[c.kind].toLowerCase()

  const problems = {
    decision: tried && !decision ? 'Choose Keep it or Fix it.' : null,
    comment:
      tried && !comment.trim()
        ? 'Write a comment: it is kept with the decision.'
        : comment.length > DECISION_COMMENT_MAX
          ? `Keep it to ${DECISION_COMMENT_MAX} characters.`
          : null,
  }
  const save = async () => {
    setTried(true)
    if (!decision || !comment.trim() || comment.length > DECISION_COMMENT_MAX) return
    setBusy(true)
    setError(null)
    try {
      // The expense too: a check of the month meanwhile gives its open check a new id.
      const next = await api.post<ReportDetail>(`/reports/${r.id}/checks/${check.id}/decision`, {
        decision,
        comment,
        expenseId: e.id,
        code: check.code,
        subject: check.subject ?? null,
      })
      onSaved(next)
      // On to the next one still open, as the month's list now stands.
      const rest = next.checks.filter((k) => k.code === 'cost-rule')
      const after = rest[Math.min(at, rest.length - 1)]
      // The page opens each check afresh (keyed by its id), so nothing typed here carries over.
      if (after) onGo(after.id)
      else onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Cost rule check" onClose={close} wide>
      <ErrorNote message={error} />
      <div className="grid gap-1">
        <div>
          <Chip tone={TONE[strictest]} fill>
            {RULE_OUTCOME_LABELS[strictest]}
          </Chip>
        </div>
        <h3 className="text-lg font-extrabold">
          {raising.length === 1
            ? `A cost rule for ${kindWords} applies`
            : `${raising.length} cost rules for ${kindWords} apply`}
        </h3>
        <p className="text-sm text-soft">
          <span className="ad-mono">{e.itemNumber}</span> · {e.vendor} · {shortDate(e.date)}
          {e.budgetLineName ? ` · ${e.budgetLineName}` : ''} ·{' '}
          <b className="text-ink">{money2(e.allocatedAmount)}</b>
        </p>
        {c.account && (
          <p className="text-sm text-soft">
            Not {kindWords}?{' '}
            <Link
              className="font-bold"
              to={`/workspaces/${r.engagement.workspace.id}#financial-categories`}
              onClick={close}
            >
              Change what {c.account} is
            </Link>
            {c.kindBy === 'name' ? ' (read from the name)' : ''}
          </p>
        )}
      </div>

      <h4 className="ad-cost-h">What we found</h4>
      <p className="text-sm">
        {money2(e.allocatedAmount)} of {kindWords}. {lead?.plain}
        {cases.length > 0 &&
          ` Also confirm it isn’t ${cases.length === 1 ? 'the case' : `one of the ${cases.length} cases`} the rules below don’t allow.`}
        {limited.map((x) => (
          <span key={x.id}>
            {' '}
            {x.from === 'award' ? 'The award' : x.citation} sets a limit of{' '}
            <b>{limitWords(x.limit!)}</b>.
          </span>
        ))}
      </p>
      <h4 className="ad-cost-h">{WHY[strictest]}</h4>
      <p className="text-sm">
        {RULE_OUTCOME_DESCRIPTIONS[strictest]}
        {limited.length > 0 &&
          ' We record the amount, not the days, miles or hours, so we can’t check the limit ourselves.'}
      </p>
      <h4 className="ad-cost-h">How to clear it</h4>
      <ol className="ml-5 list-decimal text-sm">
        <li>Read each rule below.</li>
        <li>{ATTACH[strictest]} Use the Proof column’s chips on the month.</li>
        <li>
          <b>The rules were met:</b> choose Keep it, and say in the comment what shows it.
        </li>
        <li>
          <b>They weren’t:</b>{' '}
          {locked
            ? 'reopen the month to change the expense (its amount or budget line), then choose Fix it and say what you changed.'
            : 'change the expense (its amount or budget line), then choose Fix it and say what you changed.'}
        </li>
      </ol>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-bold">
          {c.rules.length === 1
            ? 'The rule behind this'
            : `The ${c.rules.length} rules behind this`}
        </summary>
        <ul className="mt-2 grid gap-2">
          {c.rules.map((x) => (
            <li key={x.id}>
              <Chip tone={TONE[x.outcome]}>{RULE_OUTCOME_LABELS[x.outcome]}</Chip>{' '}
              <b>{x.from === 'award' ? 'The award' : x.citation}</b>
              {x.from === 'award' ? ` (${x.citation})` : ` · ${x.from}`}: {x.plain}
            </li>
          ))}
          {/* The regulation the award replaces: shown beside the award's term, never counted. */}
          {(c.overridden ?? []).map((x) => (
            <li key={x.id} className="text-soft">
              <Chip tone="muted">Replaced by the award</Chip> <b>{x.citation}</b> · {x.from}:{' '}
              <s>{x.plain}</s>
              {x.overriddenBy ? ` (${x.overriddenBy})` : ''}
            </li>
          ))}
        </ul>
      </details>
      {c.waived.length > 0 && (
        <p className="mt-2 text-sm font-bold text-ok">
          ✓ Allowed by the award: {c.waived.map((w) => w.plain).join(' ')}
        </p>
      )}

      {r.can.decide && (
        <>
          <fieldset className="mt-4 border-t border-line pt-3">
            <legend className="sr-only">What will you do?</legend>
            <p className="text-sm font-bold">What will you do?</p>
            <div className="mt-2 grid gap-2">
              {(
                [
                  ['keep', 'Keep it', 'The proof shows it meets the rules'],
                  [
                    'fix',
                    'Fix it',
                    locked
                      ? 'Reopen the month to change the expense'
                      : 'I changed the amount or the budget line',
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
            {r.can.decide ? 'Cancel' : 'Close'}
          </Button>
          {r.can.decide && (
            <Button kind="navy" onClick={() => void save()} disabled={busy}>
              Save decision
            </Button>
          )}
        </span>
      </div>
    </Modal>
  )
}

/**
 * The green note on an expense's row when its award allows what a regulation would ask (a waived approval): never a
 * warning, and shown whether or not the expense has a check.
 */
export function RowAwardAllowed({ r, e }: { r: ReportDetail; e: ExpenseDto }) {
  const mine = (r.awardAllowed ?? []).find((a) => a.expenseId === e.id)
  if (!mine) return null
  return (
    <p className="rl-c-rowchecks text-sm font-bold text-ok">
      ✓ Allowed by the award: {mine.notes.join(' ')}
    </p>
  )
}

/** The decided cost rule checks on an expense's row: what was decided, by whom and when, and the comment. */
export function RowDecisions({ r, e }: { r: ReportDetail; e: ExpenseDto }) {
  const mine = (r.decisions ?? []).filter((d) => d.expenseId === e.id)
  if (!mine.length) return null
  return (
    <ul className="rl-c-rowchecks">
      {mine.map((d) => (
        <li key={d.checkId} className="text-ok">
          <span>
            <b>
              ✓ {CHECK_DECISION_LABELS[d.decision]}
              {d.by ? ` · ${d.by}` : ''}, {shortDate(d.at)}
            </b>
            <span className="ad-table-sub">“{d.comment}”</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
