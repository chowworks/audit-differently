import { createContext, useContext, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CHECK_DECISION_LABELS,
  DECISION_COMMENT_MAX,
  RULE_OUTCOME_LABELS,
  SPENDING_KIND_LABELS,
  type CheckCostDto,
  type CheckDecision,
  type CheckDecisionDto,
  type CostRule,
  type ExpenseDto,
  type ReportDetail,
  type RuleOutcome,
  costLabel,
  labelOutcome,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, Chip, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { money, shortDate } from '@/lib/format'

/**
 * A cost rule check (#116): what we found and why it matters, every rule behind it grouped by what to do about it, how
 * to clear it, then Keep it or Exclude it with a reason, or Fix the data, which saves nothing: its Check again runs the
 * month's checks on the server and says whether the rule still applies. It opens from the expense's chip on the month's
 * grid (yellow while open, green once decided or cleared, grey once excluded); a decision stays on file, and Change
 * decision replaces it.
 */

/** Opens a cost rule check's dialog. Absent where no page shows the dialog (the month end's grid): no chip then. */
export const CostCheckOpen = createContext<((checkId: string) => void) | null>(null)

const money2 = (n: number) => money(n)

const limitWords = (l: NonNullable<CostRule['limit']>) =>
  l.unit.startsWith('%') ? `${l.amount}${l.unit}` : `${money2(l.amount)} ${l.unit}`

/** The rules by what to do about them, strictest first: each group's heading and its one line. */
const GROUPS: { outcome: RuleOutcome; title: string; sub: string }[] = [
  {
    outcome: 'not-allowed',
    title: 'Confirm it isn’t one of these',
    sub: 'These rules name costs that can’t be charged. Check this expense isn’t one of them, and say how you know in your explanation.',
  },
  {
    outcome: 'needs-approval',
    title: 'Get the funder’s approval',
    sub: 'These need the funder’s written OK from before the money was spent. Attach that approval.',
  },
  {
    outcome: 'needs-proof',
    title: 'Attach proof for these',
    sub: 'A receipt isn’t enough for these. Attach the record each one asks for.',
  },
  {
    outcome: 'allowed',
    title: 'These allow it',
    sub: 'These rules allow this expense. Nothing to attach for them.',
  },
]

/** "2 name cases that aren’t allowed": how many rules of an outcome, for the What line. */
const COUNTED: Record<RuleOutcome, (n: number) => string> = {
  'not-allowed': (n) =>
    n === 1 ? '1 names a case that isn’t allowed' : `${n} name cases that aren’t allowed`,
  'needs-approval': (n) =>
    n === 1 ? '1 needs the funder’s approval' : `${n} need the funder’s approval`,
  'needs-proof': (n) => (n === 1 ? '1 asks for more proof' : `${n} ask for more proof`),
  allowed: (n) => (n === 1 ? '1 allows it' : `${n} allow it`),
}

/** What happens without it, for the strictest rule (the Why line's end). */
const AT_STAKE: Record<Exclude<RuleOutcome, 'allowed'>, (amount: string) => string> = {
  'not-allowed': (a) =>
    `If it is one of those cases, it can’t be charged: the funder’s auditor can question the ${a} and the funder can ask for it back.`,
  'needs-approval': (a) =>
    `Without that approval on file, the funder’s auditor can question the ${a} and the funder can ask for it back.`,
  'needs-proof': (a) =>
    `Without that proof on file, the funder’s auditor can question the ${a} and the funder can ask for it back.`,
}

/** "a, b and c" */
const listed = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`

/** A rule set's short name: its code ("2 CFR 200") and its name, or the award's own terms. */
function setOf(from: string) {
  if (from === 'award') return { code: null, name: 'The award’s own terms' }
  const at = from.indexOf(': ')
  const [code, name] = at > 0 ? [from.slice(0, at), from.slice(at + 2)] : [null, from]
  return { code, name: name.charAt(0).toUpperCase() + name.slice(1) }
}

/** When the month's checks last ran, in words: "today at 2:17 PM", "yesterday at 9:05 AM" or "Dec 3 at 4:40 PM". */
export function ranWords(at: string, now = new Date()): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(now) - day(d)) / 86_400_000)
  if (days === 0) return `today at ${time}`
  if (days === 1) return `yesterday at ${time}`
  const date = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
  return `${date} at ${time}`
}

/** The month checks itself again after every change (#116): said where people wonder whether their change counted. */
function ChecksRan({ at }: { at: string | null | undefined }) {
  if (!at) return null
  return (
    <p className="aud-cost-checked" data-testid="cost-checked">
      <span aria-hidden="true">↻</span>
      <span>
        <b>Checked again {ranWords(at)}.</b> This check updates by itself when the expense, Map
        Financial Categories or the rule sets change.
      </span>
    </p>
  )
}

/** What Check again found for an expense (#116): kept by the page, since the check it reran may come back with a new id. */
export interface Rechecked {
  expenseId: string
  at: string
  /** The kind of spending it still is, or null: the rule no longer applies. */
  stillKind: string | null
}

const clock = (at: string) =>
  new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/** What the open check's chip says the rules ask (#116), beside "Cost Rule - ". */
const HEAD_WORDS: Record<Exclude<RuleOutcome, 'allowed'>, string> = {
  'needs-proof': 'Requires Proof',
  'needs-approval': 'Requires Approval',
  'not-allowed': 'Not Allowed',
}

export function CostCheckModal({
  r,
  checkId,
  onClose,
  onGo,
  onSaved,
  rechecked,
  onRechecked,
}: {
  r: ReportDetail
  checkId: string
  onClose: () => void
  /** Moves to another of the month's cost rule checks. */
  onGo: (checkId: string) => void
  onSaved: (next: ReportDetail) => void
  /** What the last Check again found, and the page as it then stood with the check to show (its new id, if any). */
  rechecked?: Rechecked | null
  onRechecked?: (next: ReportDetail, result: Rechecked, checkId: string | null) => void
}) {
  const api = useApi()
  const list = costChecksOf(r)
  const at = list.findIndex((k) => k.id === checkId)
  const check = list[at]
  const e: ExpenseDto | undefined = r.expenses.find((x) => x.id === check?.expenseId)
  const decided = check?.decided
  // A decided check shows its decision; Change decision opens the choice again, with the comment as it was.
  const [changing, setChanging] = useState(false)
  const choosing = !decided || changing
  // Fix the data stays chosen through its own Check again, which reopens the dialog on the check's new id.
  const mine = !!e && rechecked?.expenseId === e.id
  const [decision, setDecision] = useState<CheckDecision | null>(mine ? 'fix' : null)
  const [comment, setComment] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)

  // Cleared: the check stopped applying by itself (Fix the data), just now through Check again or since. Its row keeps
  // the green chip, and so does the dialog.
  const justCleared = rechecked && !rechecked.stillKind ? rechecked : null
  const clearedAt = justCleared?.at ?? (decided?.decision === 'cleared' ? decided.at : null)
  const was = r.expenses.find((x) => x.id === (justCleared?.expenseId ?? check?.expenseId))
  if (clearedAt && was) {
    return (
      <Modal title="Cost Rule Check" onClose={onClose}>
        <div className="flex flex-wrap items-center gap-3">
          <Chip tone="ok" fill>
            ✓ Cost Rule Explained
          </Chip>
          <h3 className="text-lg font-extrabold">No cost rules apply now</h3>
        </div>
        <p className="text-sm text-soft">
          {was.itemNumber} · {was.vendor} · {shortDate(was.date)} · {money2(was.allocatedAmount)}
        </p>
        <p className="mt-3 text-sm text-ok" role="status" data-testid="cost-recheck-result">
          <b>
            ✓{' '}
            {justCleared
              ? `Checked ${clock(clearedAt)}: cleared.`
              : `Cleared ${ranWords(clearedAt)}.`}
          </b>{' '}
          No cost rules apply to it now; nothing to decide.
        </p>
        <div className="mt-4 flex justify-end">
          <Button kind="navy" onClick={onClose}>
            Close
          </Button>
        </div>
      </Modal>
    )
  }
  if (!check || !e || !check.cost) {
    return (
      <Modal title="Cost Rule Check" onClose={onClose}>
        <p className="text-sm">This check no longer applies.</p>
        {decided && (
          <p className="mt-2 text-sm text-ok">
            <b>
              ✓ {CHECK_DECISION_LABELS[decided.decision]}
              {decided.by ? ` · ${decided.by}` : ''} · {shortDate(decided.at)}
            </b>
            <span className="aud-table-sub">{decided.comment}</span>
          </p>
        )}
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
  // A closed or submitted month's expenses can't be changed until it is reopened, so Exclude it waits for
  // that, and so does any change away from Exclude it (it charges the expense to the grant again).
  const locked = r.status !== 'draft'
  const wasExcluded = decided?.decision === 'exclude'
  // Fix the data saves nothing, so it never waits.
  const waits = (v: CheckDecision) => v !== 'fix' && locked && (v !== 'keep' || wasExcluded)
  const fixing = decision === 'fix'
  // Runs the month's checks on the server and reloads the dialog and the grid with what they now say.
  const checkAgain = async () => {
    setChecking(true)
    setError(null)
    try {
      const next = await api.post<ReportDetail>(`/reports/${r.id}/recheck`)
      const now = next.checks.find((k) => k.code === 'cost-rule' && k.expenseId === e.id && k.cost)
      onRechecked?.(
        next,
        {
          expenseId: e.id,
          at: next.checksRanAt ?? new Date().toISOString(),
          stillKind: now?.cost ? SPENDING_KIND_LABELS[now.cost.kind].toLowerCase() : null,
        },
        now?.id ?? null
      )
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setChecking(false)
    }
  }
  const excluded = e.excludedFromGrant
  // While a decision saves, the dialog stays put: closing or moving on would land somewhere the person didn't pick.
  const close = () => {
    if (!busy) onClose()
  }
  const limited = raising.filter((x) => x.limit)
  const kindWords = SPENDING_KIND_LABELS[c.kind].toLowerCase()

  const problems = {
    decision: tried && !decision ? 'Choose Keep it, Fix the data or Exclude it.' : null,
    comment:
      tried && !comment.trim()
        ? 'Write an explanation: it is kept with the decision.'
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
      })
      onSaved(next)
      // A changed decision stays on its check (same row, same id), now showing the new decision.
      if (decided) {
        setChanging(false)
        setTried(false)
        return
      }
      // On to the next one still open, as the month's list now stands.
      const rest = costChecksOf(next).filter((k) => !k.decided)
      const after = rest.find((k) => k.order > check.order) ?? rest[0]
      // The page opens each check afresh (keyed by its id), so nothing typed here carries over.
      if (after) onGo(after.id)
      else onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const rulesHeading =
    c.rules.length === 1 ? 'The rule that applies' : `The ${c.rules.length} rules that apply`
  // One row a rule: its citation and the rule set it comes from, then what it says.
  const ruleRow = (x: CostRule, replaced = false) => {
    const set = setOf(x.from)
    return (
      <li key={x.id} className={`aud-cost-rule${replaced ? ' is-replaced' : ''}`}>
        <span>
          <b>{x.citation}</b>
          <span className="aud-cost-rule-set">
            {x.from === 'award' ? 'The award' : (set.code ?? set.name)}
          </span>
        </span>
        <span>
          {replaced ? <s>{x.plain}</s> : x.plain}
          {replaced && x.overriddenBy ? ` (${x.overriddenBy})` : ''}
        </span>
      </li>
    )
  }
  const rulesBody = (
    <>
      <p className="aud-cost-help">
        These are the rules set up for this engagement that apply to this expense. Some may allow
        it, some may not, and some ask for more records.{' '}
        {choosing
          ? 'Review the rules and the expense, then choose Keep it or Exclude it with your reason, or Fix the data so the rule no longer applies.'
          : 'What was decided, and why, is above.'}
      </p>
      {GROUPS.map((g) => {
        const rules = c.rules.filter((x) => x.outcome === g.outcome)
        if (!rules.length) return null
        return (
          <section key={g.outcome} className={`aud-cost-group is-${g.outcome}`}>
            <div className="aud-cost-group-head">
              <b>
                {RULE_OUTCOME_LABELS[g.outcome]} · {rules.length} · {g.title}
              </b>
              <p>{g.sub}</p>
            </div>
            <ul>{rules.map((x) => ruleRow(x))}</ul>
          </section>
        )
      })}
      {/* The regulation the award replaces: shown beside the award's term, never counted. */}
      {(c.overridden ?? []).length > 0 && (
        <section className="aud-cost-group">
          <div className="aud-cost-group-head">
            <b>Replaced by the award · {c.overridden!.length}</b>
            <p>The award’s own terms take the place of these, so they don’t count.</p>
          </div>
          <ul>{c.overridden!.map((x) => ruleRow(x, true))}</ul>
        </section>
      )}
    </>
  )
  const amount = money2(e.allocatedAmount)
  const counts = GROUPS.map(
    (g) => [g.outcome, c.rules.filter((x) => x.outcome === g.outcome).length] as const
  )
    .filter(([, n]) => n > 0)
    .map(([o, n]) => COUNTED[o](n))

  return (
    <Modal title="Cost Rule Check" onClose={close} wide>
      <ErrorNote message={error} />
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-3">
          {/* Decided, it reads as the grid's green chip: the rules' label was for the open check. */}
          {/* Open, it reads as the grid's yellow Cost Rule Warning chip, saying what the rules ask. */}
          {choosing ? (
            <span
              className="aud-chip aud-chip-missing aud-chip-caution"
              data-testid="cost-head-chip"
            >
              ⚠ Cost Rule - {HEAD_WORDS[strictest]}
            </span>
          ) : wasExcluded ? (
            <Chip tone="muted" fill>
              ⊘ Excluded from the grant
            </Chip>
          ) : (
            <Chip tone="ok" fill>
              ✓ Cost Rule Explained
            </Chip>
          )}
          <h3 className="text-lg font-extrabold">
            {c.rules.length === 1
              ? `A cost rule for ${kindWords} applies`
              : `${c.rules.length} cost rules for ${kindWords} apply`}
          </h3>
        </div>
        <p className="text-sm text-soft">
          <span className="aud-mono">{e.itemNumber}</span> · {e.vendor} · {shortDate(e.date)}
          {e.budgetLineName ? ` · ${e.budgetLineName}` : ''} · <b className="text-ink">{amount}</b>
          {excluded && (
            <>
              {' · '}
              <b className="text-ink">{money2(0)} charged to the grant</b>
            </>
          )}
        </p>
        {c.account && (
          <p className="text-sm text-soft">
            Not {kindWords}?{' '}
            <Link
              className="font-bold"
              to={`/workspaces/${r.engagement.workspace.id}?settings=financial-categories`}
              onClick={close}
            >
              Change what {c.account} is
            </Link>
            {c.kindBy === 'name' ? ' (read from the name)' : ''}
          </p>
        )}
      </div>

      {decided && !changing && (
        <div className="mt-4">
          <p className="text-sm font-bold">What was decided</p>
          <div className="aud-cost-opt is-on mt-2" data-testid="cost-decision">
            <span>
              <b className={wasExcluded ? 'text-soft' : 'text-ok'}>
                {wasExcluded ? '⊘' : '✓'} {CHECK_DECISION_LABELS[decided.decision]}
                {decided.by ? ` · ${decided.by}` : ''} · {shortDate(decided.at)}
              </b>
              <span className="aud-table-sub">{decided.comment}</span>
            </span>
          </div>
          {wasExcluded && (
            <p className="mt-2 text-sm text-soft">
              Not on the funder’s report or in anything the auditor sees. Change decision brings it
              back to the grant.
            </p>
          )}
          <ChecksRan at={r.checksRanAt} />
          <button
            type="button"
            className="aud-linkbtn mt-2 text-sm font-bold"
            onClick={() => {
              setChanging(true)
              setDecision(waits(decided.decision) ? null : decided.decision)
              setComment(decided.comment)
            }}
          >
            Change decision
          </button>
        </div>
      )}
      {/* Choosing, what we found and why come first; a decided check leads with its decision instead. */}
      {choosing && (
        <div className="aud-cost-what" data-testid="cost-what">
          <b>What we found</b>
          <div>
            {amount} of {kindWords} on {e.vendor}
            {e.budgetLineName ? `, charged to ${e.budgetLineName}` : ''}.{' '}
            {c.rules.length === 1
              ? 'One rule covers it.'
              : `${c.rules.length} rules cover it: ${listed(counts)}.`}
            {limited.map((x) => (
              <span key={x.id}>
                {' '}
                {x.from === 'award' ? 'The award' : x.citation} sets a limit of{' '}
                <b>{limitWords(x.limit!)}</b>.
              </span>
            ))}
          </div>
          <b>Why it matters</b>
          <div>
            {lead?.plain} {AT_STAKE[strictest](amount)}
            {limited.length > 0 &&
              ' We record the amount, not the days, miles or hours, so we can’t check the limit ourselves.'}
          </div>
        </div>
      )}
      {choosing && <ChecksRan at={r.checksRanAt} />}
      {/* Choosing, the rules are open: step 1 is to read them. Decided, they fold away under the decision. */}
      {choosing ? (
        <section className="aud-cost-rules" aria-label="The rules that apply">
          <h4 className="aud-cost-h">{rulesHeading}</h4>
          {rulesBody}
        </section>
      ) : (
        <details className="aud-cost-rules">
          <summary className="aud-cost-h">{rulesHeading}</summary>
          {rulesBody}
        </details>
      )}
      {c.waived.length > 0 && (
        <p className="mt-2 text-sm font-bold text-ok">
          ✓ Allowed by the award: {c.waived.map((w) => w.plain).join(' ')}
        </p>
      )}
      {choosing && (
        <>
          <h4 className="aud-cost-h">How to clear it</h4>
          <ol className="ml-5 list-decimal text-sm">
            <li>
              <b>The rules were met:</b> choose Keep it, and say in your explanation what shows it.
            </li>
            <li>
              <b>It isn’t what the check thinks:</b> choose Fix the data, correct it, then Check
              again. The warning clears by itself once the rule no longer applies.
            </li>
            <li>
              <b>It can’t be charged to the grant:</b>{' '}
              {locked ? 'reopen the month, then choose' : 'choose'} Exclude it and say who is paying
              for it. It stays on this month for you, at {money2(0)} charged, and leaves the grant’s
              totals, the funder’s report and everything the auditor sees.
            </li>
          </ol>
        </>
      )}

      {choosing && (
        <>
          <fieldset className="mt-4 border-t border-line pt-3">
            <legend className="sr-only">What will you do?</legend>
            <p className="text-sm font-bold">What will you do?</p>
            <div className="mt-2 grid gap-2">
              {(
                [
                  [
                    'keep',
                    'Keep it',
                    waits('keep')
                      ? 'Reopen the month first: it charges the expense to the grant again'
                      : 'It meets the rules. Say what shows it.',
                  ],
                  [
                    'fix',
                    'Fix the data',
                    'Correct what the check reads. Saves no decision: the warning clears when the rule no longer applies.',
                  ],
                  [
                    'exclude',
                    'Exclude it',
                    waits('exclude')
                      ? r.status === 'submitted'
                        ? 'Reopen the month first; the funder then needs a corrected report'
                        : 'Reopen the month first'
                      : 'Not charged to the grant: we’re paying for it ourselves. It leaves the grant’s totals and the auditor’s view.',
                  ],
                ] as const
              ).map(([v, label, sub]) => (
                <label key={v} className={`aud-cost-opt ${decision === v ? 'is-on' : ''}`}>
                  <input
                    type="radio"
                    name="decision"
                    checked={decision === v}
                    disabled={waits(v)}
                    onChange={() => setDecision(v)}
                  />
                  <span>
                    <b>{label}</b>
                    <span className="aud-table-sub">{sub}</span>
                  </span>
                </label>
              ))}
            </div>
            {problems.decision && (
              <small className="aud-field-error" role="alert">
                {problems.decision}
              </small>
            )}
          </fieldset>
          {fixing ? (
            <div className="aud-cost-fix" data-testid="cost-fix">
              <b>Ways to clear it</b>
              <ol>
                {c.account && (
                  <li>
                    Not {kindWords}?{' '}
                    <Link
                      className="font-bold"
                      to={`/workspaces/${r.engagement.workspace.id}?settings=financial-categories`}
                      onClick={close}
                    >
                      Change what {c.account} is
                    </Link>{' '}
                    on Map Financial Categories.
                  </li>
                )}
                <li>
                  On the wrong account in your financial records? Correct it there, then import the
                  month again{locked ? ' (reopen the month first)' : ''}.
                </li>
              </ol>
              <div className="aud-cost-fix-again">
                <Button kind="secondary" onClick={() => void checkAgain()} disabled={checking}>
                  {checking ? 'Checking…' : '↻ Check again'}
                </Button>
                <span className="text-soft">
                  Changed it in your financial records? Import the month again first.
                </span>
              </div>
              {mine && rechecked?.stillKind && (
                <p className="aud-cost-fix-still" role="status" data-testid="cost-recheck-result">
                  <b>
                    Checked {clock(rechecked.at)}: still applies, it’s still {rechecked.stillKind}.
                  </b>
                </p>
              )}
            </div>
          ) : (
            <Field label="Explanation" required error={problems.comment} className="mt-3">
              <textarea
                className={inputClass}
                rows={3}
                value={comment}
                maxLength={DECISION_COMMENT_MAX + 100}
                onChange={(ev) => setComment(ev.target.value)}
              />
            </Field>
          )}
        </>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-soft">
          Cost rule check {at + 1} of {list.length} this month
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
        {choosing && !fixing ? (
          <span className="flex gap-2">
            <Button
              kind="ghost"
              onClick={changing ? () => setChanging(false) : close}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button kind="navy" onClick={() => void save()} disabled={busy}>
              Save decision
            </Button>
          </span>
        ) : (
          <Button kind="navy" onClick={close}>
            Close
          </Button>
        )}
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

/** One of the month's cost rule checks, open or decided, in the order of its expense on the grid. */
interface CostCheckItem {
  id: string
  expenseId: string | null
  cost?: CheckCostDto
  decided: CheckDecisionDto | null
  order: number
}

/** The month's cost rule checks the dialog steps through: open ones and decided ones, by the grid's order. */
export function costChecksOf(r: ReportDetail): CostCheckItem[] {
  const order = new Map(r.expenses.map((e, i) => [e.id, i]))
  const at = (id: string | null) => order.get(id ?? '') ?? Number.MAX_SAFE_INTEGER
  return [
    ...r.checks
      .filter((k) => k.code === 'cost-rule')
      .map((k) => ({ id: k.id, expenseId: k.expenseId ?? null, cost: k.cost, decided: null })),
    ...(r.decisions ?? [])
      .filter((d) => d.code === 'cost-rule')
      .map((d) => ({ id: d.checkId, expenseId: d.expenseId, cost: d.cost, decided: d })),
  ]
    .map((k) => ({ ...k, order: at(k.expenseId) }))
    .sort((a, b) => a.order - b.order)
}

/**
 * An expense's cost rule chip, beside its proofs (#116): yellow "Cost Rule Warning" while a check is open, green "Cost
 * Rule Explained" once every one is decided, grey "Excluded from the grant" once excluded. Each opens the check's
 * dialog. None where the page shows no dialog.
 */
export function CostRuleChip({ r, e }: { r: ReportDetail; e: ExpenseDto }) {
  const openCost = useContext(CostCheckOpen)
  if (!openCost) return null
  const open = r.checks.find((k) => k.code === 'cost-rule' && k.expenseId === e.id && k.cost)
  if (open)
    return (
      <button
        type="button"
        className="aud-chip aud-chip-missing aud-chip-caution"
        onClick={() => openCost(open.id)}
        data-testid={`cost-rule-${e.itemNumber}`}
      >
        ⚠ Cost Rule Warning
      </button>
    )
  const done = (r.decisions ?? []).find((d) => d.code === 'cost-rule' && d.expenseId === e.id)
  if (!done) return null
  if (done.decision === 'exclude')
    return (
      <button
        type="button"
        className="aud-chip aud-chip-muted"
        onClick={() => openCost(done.checkId)}
        title={`Excluded from the grant${done.by ? ` by ${done.by}` : ''}`}
        data-testid={`cost-rule-${e.itemNumber}`}
      >
        ⊘ Excluded from the grant
      </button>
    )
  return (
    <button
      type="button"
      className="aud-chip aud-chip-ok aud-chip-fill"
      onClick={() => openCost(done.checkId)}
      title={`${CHECK_DECISION_LABELS[done.decision]}${done.by ? ` by ${done.by}` : ''}`}
      data-testid={`cost-rule-${e.itemNumber}`}
    >
      ✓ Cost Rule Explained
    </button>
  )
}
