import { createContext, useContext, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CHECK_DECISION_LABELS,
  DECISION_COMMENT_MAX,
  RULE_OUTCOME_DESCRIPTIONS,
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
import { Button, Chip, ErrorNote, Field, Modal, inputClass, type Tone } from '@/components/ui'
import { money, shortDate } from '@/lib/format'

/**
 * A cost rule check (#116): what we found, why it matters, how to clear it and every rule behind it, then Keep it or
 * Fixed it with a comment. It opens from the expense's chip on the month's grid (yellow while open, green once
 * decided); the decision stays on file, and Change decision replaces it.
 */

/** Opens a cost rule check's dialog. Absent where no page shows the dialog (the month end's grid): no chip then. */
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
  const list = costChecksOf(r)
  const at = list.findIndex((k) => k.id === checkId)
  const check = list[at]
  const e: ExpenseDto | undefined = r.expenses.find((x) => x.id === check?.expenseId)
  const decided = check?.decided
  // A decided check shows its decision; Change decision opens the choice again, with the comment as it was.
  const [changing, setChanging] = useState(false)
  const choosing = !decided || changing
  const [decision, setDecision] = useState<CheckDecision | null>(null)
  const [comment, setComment] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
            <span className="ad-table-sub">{decided.comment}</span>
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
  // The "not allowed" rules that only name a case to confirm (labelOutcome): a shared rule's, a limit's, travel abroad.
  const cases = c.rules.filter(
    (x) => x.outcome === 'not-allowed' && labelOutcome(x) !== 'not-allowed'
  )
  // A closed or submitted month's expenses can't be changed until it is reopened, so Fixed it waits for that.
  const locked = r.status !== 'draft'
  // While a decision saves, the dialog stays put: closing or moving on would land somewhere the person didn't pick.
  const close = () => {
    if (!busy) onClose()
  }
  const limited = raising.filter((x) => x.limit)
  const kindWords = SPENDING_KIND_LABELS[c.kind].toLowerCase()

  const problems = {
    decision: tried && !decision ? 'Choose Keep it or Fixed it.' : null,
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
  const rulesBody = (
    <>
      <p className="ad-cost-help">
        These are the rules set up for this engagement that apply to this expense. Some may allow
        it, some may not, and some ask for more records.{' '}
        {choosing
          ? 'Review the rules and the expense, then choose Keep it or Fixed it below and explain why.'
          : 'What was decided, and why, is above.'}
      </p>
      {groupsOf(c).map((g) => (
        <section key={g.from} className="ad-cost-set">
          <h5>
            {g.code && <b>{g.code}</b>} {g.name}
          </h5>
          <ul>
            {g.rules.map((x) => (
              <li key={x.id} className={`ad-cost-rule is-${x.outcome}`}>
                <span className="ad-cost-rule-head">
                  <Chip tone={TONE[x.outcome]}>{RULE_OUTCOME_LABELS[x.outcome]}</Chip>
                  <b>{x.citation}</b>
                </span>
                <span>{x.plain}</span>
              </li>
            ))}
            {/* The regulation the award replaces: shown beside the award's term, never counted. */}
            {g.overridden.map((x) => (
              <li key={x.id} className="ad-cost-rule is-replaced">
                <span className="ad-cost-rule-head">
                  <Chip tone="muted">Replaced by the award</Chip>
                  <b>{x.citation}</b>
                </span>
                <span>
                  <s>{x.plain}</s>
                  {x.overriddenBy ? ` (${x.overriddenBy})` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )

  return (
    <Modal title="Cost Rule Check" onClose={close} wide>
      <ErrorNote message={error} />
      <div className="grid gap-1">
        <div>
          {/* Decided, it reads as the grid's green chip: the rules' label was for the open check. */}
          {choosing ? (
            <Chip tone={TONE[strictest]} fill>
              {RULE_OUTCOME_LABELS[strictest]}
            </Chip>
          ) : (
            <Chip tone="ok" fill>
              ✓ Cost Rule Explained
            </Chip>
          )}
        </div>
        <h3 className="text-lg font-extrabold">
          {c.rules.length === 1
            ? `A cost rule for ${kindWords} applies`
            : `${c.rules.length} cost rules for ${kindWords} apply`}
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
          <div className="ad-cost-opt is-on mt-2" data-testid="cost-decision">
            <span>
              <b className="text-ok">
                ✓ {CHECK_DECISION_LABELS[decided.decision]}
                {decided.by ? ` · ${decided.by}` : ''} · {shortDate(decided.at)}
              </b>
              <span className="ad-table-sub">{decided.comment}</span>
            </span>
          </div>
          <button
            type="button"
            className="ad-linkbtn mt-2 text-sm font-bold"
            onClick={() => {
              setChanging(true)
              setDecision(decided.decision === 'fix' && locked ? null : decided.decision)
              setComment(decided.comment)
            }}
          >
            Change decision
          </button>
        </div>
      )}
      {/* Choosing, the rules come first, open: step 1 is to read them. Decided, they fold away under the decision. */}
      {choosing ? (
        <section className="ad-cost-rules" aria-label="The rules that apply">
          <h4 className="ad-cost-h">{rulesHeading}</h4>
          {rulesBody}
        </section>
      ) : (
        <details className="ad-cost-rules">
          <summary className="ad-cost-h">{rulesHeading}</summary>
          {rulesBody}
        </details>
      )}
      {c.waived.length > 0 && (
        <p className="mt-2 text-sm font-bold text-ok">
          ✓ Allowed by the award: {c.waived.map((w) => w.plain).join(' ')}
        </p>
      )}
      {/* Changing a decision shows the whole explanation again; a decided check leads with its decision. */}
      {choosing && (
        <>
          <h4 className="ad-cost-h">What we found</h4>
          <p className="text-sm">
            {money2(e.allocatedAmount)} of {kindWords}. {lead?.plain}
            {cases.length > 0 &&
              ` Also confirm it isn’t ${cases.length === 1 ? 'the case' : `one of the ${cases.length} cases`} the rules above don’t allow.`}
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
            <li>Read each rule above.</li>
            <li>{ATTACH[strictest]} Use the Proof column’s chips on the month.</li>
            <li>
              <b>The rules were met:</b> choose Keep it, and say in the comment what shows it.
            </li>
            <li>
              <b>They weren’t:</b>{' '}
              {locked
                ? 'reopen the month and change the expense yourself (its amount or budget line), then choose Fixed it and say what you changed.'
                : 'change the expense yourself (its amount or budget line), then choose Fixed it and say what you changed.'}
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
                  ['keep', 'Keep it', 'The proof shows it meets the rules'],
                  [
                    'fix',
                    'Fixed it',
                    locked
                      ? 'Reopen the month first, then change the expense yourself'
                      : 'I changed the expense myself (its amount or budget line); the app doesn’t change it for you',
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
        {choosing ? (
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

/**
 * The rules by the rule set they come from, each set named once: "2 CFR 200: federal cost principles…" reads as its
 * code ("2 CFR 200") and its name, and the award's own terms come first.
 */
function groupsOf(c: CheckCostDto) {
  const groups = new Map<
    string,
    { from: string; code: string | null; name: string; rules: CostRule[]; overridden: CostRule[] }
  >()
  const group = (from: string) => {
    let g = groups.get(from)
    if (!g) {
      const at = from.indexOf(': ')
      const [code, name] =
        from === 'award'
          ? [null, 'The award’s own terms']
          : at > 0
            ? [from.slice(0, at), from.slice(at + 2)]
            : [null, from]
      g = {
        from,
        code,
        name: name.charAt(0).toUpperCase() + name.slice(1),
        rules: [],
        overridden: [],
      }
      groups.set(from, g)
    }
    return g
  }
  for (const x of c.rules) group(x.from).rules.push(x)
  for (const x of c.overridden ?? []) group(x.from).overridden.push(x)
  return [...groups.values()].sort(
    (a, b) => Number(b.from === 'award') - Number(a.from === 'award')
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
 * Rule Explained" once every one is decided. Either opens the check's dialog. None where the page shows no dialog.
 */
export function CostRuleChip({ r, e }: { r: ReportDetail; e: ExpenseDto }) {
  const openCost = useContext(CostCheckOpen)
  if (!openCost) return null
  const open = r.checks.find((k) => k.code === 'cost-rule' && k.expenseId === e.id && k.cost)
  if (open)
    return (
      <button
        type="button"
        className="ad-chip ad-chip-missing ad-chip-caution"
        onClick={() => openCost(open.id)}
        data-testid={`cost-rule-${e.itemNumber}`}
      >
        ⚠ Cost Rule Warning
      </button>
    )
  const done = (r.decisions ?? []).find((d) => d.code === 'cost-rule' && d.expenseId === e.id)
  if (!done) return null
  return (
    <button
      type="button"
      className="ad-chip ad-chip-ok ad-chip-fill"
      onClick={() => openCost(done.checkId)}
      title={`${CHECK_DECISION_LABELS[done.decision]}${done.by ? ` by ${done.by}` : ''}`}
      data-testid={`cost-rule-${e.itemNumber}`}
    >
      ✓ Cost Rule Explained
    </button>
  )
}
