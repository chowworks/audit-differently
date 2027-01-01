/*
 * One engagement's month, the same on its own page and in the dialog Home and Month End Close open over their lists:
 * three counts, who has it next, the budget, then Expenses & Proof and Payroll & Proof as one table with a search and
 * filter bar. Pressing a count or a budget line filters the table. Receipt matching and payroll proof open as dialogs.
 */
import { cloneElement, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  DOCUMENT_PURPOSE_LABELS,
  type CheckDto,
  type DocumentPurpose,
  type ExpenseDto,
  type LineRow,
  type ReportDetail,
  type Role,
  type TagTarget,
} from '@ad/types'
import { money, shortDate } from '@/lib/format'
import { Button, Chip, Empty, Modal, severityTone } from '@/components/ui'
import { typesFor } from '@/components/Tags'
import { CheckMessage } from '@/components/CheckMessage'
import {
  addPayrollProof,
  cautionOf,
  checksOfExpense,
  ExpenseHead,
  ExpenseRow,
  expensesOf,
  missingOf,
  payFacts,
  PayrollHead,
  PayrollRow,
  payRowsOf,
  requiredPurposes,
  useOpenChecks,
  type PayRow,
} from './proof-rows'
import { LineSections, lineGroups, NO_LINE, WEX_LINE } from './budget-groups'
import { FIELD_WORDS, FilterBar, searchOf, type FieldChoices, type FilterToken } from './FilterBar'
import { monthCounts, nextOf, rowState, stageOf, type NextDo, type RowState } from './month-next'
import { plural, scrollToExpense, StatusPanel, type MonthActions } from './shared'
import './month-view.css'

type Grid = 'expenses' | 'payroll'

/** The words a search matches: amounts as typed, without $ and commas. */
const plain = (s: string) => s.toLowerCase().replace(/[$,]/g, '')
const matchesText = (text: string, parts: (string | number | null | undefined)[]) => {
  if (!text) return true
  const hay = plain(
    parts.map((x) => (typeof x === 'number' ? `${x.toFixed(2)} ${x}` : (x ?? ''))).join(' ')
  )
  return plain(text)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w))
}

/** The engagement's budget lines as the budget tile lists them; `line` is the budget line's id. */
type TileLine = Omit<LineRow, 'line'> & { line: string }
const tileLines = (r: ReportDetail): TileLine[] =>
  r.budgetLines.map((b) => ({
    line: b.id,
    label: b.name,
    budget: b.budget,
    previouslyBilled: b.previouslyBilled,
    billedThisPeriod: b.billedThisPeriod,
    cumulative: b.cumulative,
    remaining: b.remaining,
  }))

/** What a filter on the budget line calls an expense's line: its id, or "none" while it has none. */
const lineKey = (e: ExpenseDto) => e.budgetLineId ?? NO_LINE
const lineName = (r: ReportDetail, key: string) =>
  key === NO_LINE
    ? 'Needs a budget line'
    : key === WEX_LINE
      ? 'Work experience payments'
      : (r.budgetLines.find((b) => b.id === key)?.name ?? key)

function overrunOf(k: CheckDto, lines: TileLine[]) {
  const line = lines.find((l) => k.message.startsWith(`${l.label}:`))
  if (!line) return null
  return { line: line.line }
}

/** The budget line the chips filter to, the last one chosen: the budget box marks it. */
export const lineOf = (tokens: FilterToken[]): FilterToken | null =>
  tokens.filter((t) => t.field === 'line').pop() ?? null

/** Where each check shows: on its expense row, its payroll row, its budget line (above the table too when it blocks), or above the table. */
export function placeChecks(r: ReportDetail) {
  const onLine = new Map<string, { check: CheckDto }>()
  const loose: CheckDto[] = []
  const expenseIds = new Set(r.expenses.map((e) => e.id))
  const wexIds = new Set(r.wexPayments.map((w) => w.id))
  const paid = new Set(r.wexPayments.map((w) => w.participantId))
  for (const k of r.checks) {
    if (k.code === 'budget-overrun') {
      const o = overrunOf(k, tileLines(r))
      if (o) onLine.set(o.line, { check: k })
      if (!o || k.severity === 'blocker') loose.push(k)
    } else if (k.expenseId ? expenseIds.has(k.expenseId) : false) continue
    else if (k.wexPaymentId ? wexIds.has(k.wexPaymentId) : false) continue
    else if (k.participantId && paid.has(k.participantId)) continue
    else loose.push(k)
  }
  return { onLine, loose }
}

const STATE_WORDS: Record<RowState, string> = {
  missing: 'missing proof',
  attention: 'that need attention',
  complete: 'complete',
}
const STATE_CHIPS: Record<RowState, string> = {
  missing: 'Proof missing',
  attention: 'Needs attention',
  complete: 'Complete',
}

export function MonthView({
  r,
  role,
  busy,
  notice,
  highlight,
  receipts,
  payrollProof,
  act,
}: {
  r: ReportDetail
  role: Role | null
  busy: boolean
  notice: ReactNode
  highlight: string | null
  /** The matching cards, opened as dialogs. */
  receipts: ReactNode
  payrollProof: ReactNode
  act: MonthActions
}) {
  const n = monthCounts(r)
  const placed = placeChecks(r)
  const lines = tileLines(r)
  const over = lines.filter((l) => l.remaining < 0).length
  const next = nextOf(r, role, n, over)
  const late =
    r.status !== 'submitted' && r.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10)

  const [state, setState] = useState<RowState | null>(null)
  const [tokens, setTokens] = useState<FilterToken[]>([])
  const [text, setText] = useState('')
  const [grid, setGrid] = useState<Grid>(
    n.payrollMissing && !n.expensesMissing ? 'payroll' : 'expenses'
  )
  const [dialog, setDialog] = useState<'receipts' | 'payroll' | null>(null)
  const alerts = useRef<HTMLUListElement>(null)
  // A check's link to one of the month's expenses (#204): a filter that hides its row is cleared first (and the grid
  // that holds it shown: Payroll & Proof for a payroll line), then the page scrolls once the row is drawn (its budget line opens by itself, LineSections' reveal).
  const inPayroll =
    !!highlight && payRowsOf(r).some((row) => row.kind === 'expense' && row.id === highlight)
  useEffect(() => {
    if (!highlight) return
    if (!document.getElementById(`expense-${highlight}`)) {
      setState(null)
      setTokens([])
      setText('')
      setGrid(inPayroll ? 'payroll' : 'expenses')
    }
    const t = setTimeout(() => scrollToExpense(highlight), 60)
    return () => clearTimeout(t)
  }, [highlight, inPayroll])

  const [openChecks, toggleChecks] = useOpenChecks()
  const expenses = expensesOf(r)
  const payroll = payRowsOf(r)
  const facts = {
    expenses: expenses.map((e) => factsOfExpense(r, e)),
    payroll: payroll.map((row) => factsOfPay(r, row)),
  }
  const fields = fieldsOf(r, facts[grid], grid)
  const search = searchOf(text, fields)
  const passes = (f: Facts, s = state, t = tokens) =>
    (!s || f.state === s) && matchesTokens(t, f) && matchesText(search, f.words)
  const shownIn = (g: Grid, s = state, t = tokens) => facts[g].filter((f) => passes(f, s, t)).length
  const filtered = !!state || tokens.length > 0 || !!search

  /** Filters the table; where that empties this tab and not the other, the other one opens. */
  const filterTo = (s: RowState | null, t: FilterToken[]) => {
    setState(s)
    setTokens(t)
    const other: Grid = grid === 'expenses' ? 'payroll' : 'expenses'
    if ((s || t.length) && !shownIn(grid, s, t) && shownIn(other, s, t)) setGrid(other)
  }
  const show = (s: RowState) => filterTo(state === s ? null : s, tokens)
  const line = lineOf(tokens)
  const showLine = (l: TileLine) =>
    filterTo(state, [
      ...tokens.filter((t) => t.field !== 'line'),
      ...(line?.value === l.line ? [] : [{ field: 'line', value: l.line, label: l.label }]),
    ])
  const clear = () => {
    filterTo(null, [])
    setText('')
  }
  const toTable = () =>
    document.getElementById('mv-table')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })

  const doIt = (what: NextDo) => {
    const does: Record<NextDo, () => void> = {
      'show-missing': () => (filterTo('missing', []), toTable()),
      'show-attention': () => (filterTo('attention', []), toTable()),
      'show-checks': () => alerts.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      receipts: () => setDialog('receipts'),
      payroll: () => setDialog('payroll'),
      import: act.importTransactions,
      approve: act.approve,
      'request-edits': act.requestEdits,
      'send-back': act.sendBack,
      explain: act.explain,
      sign: act.attachSigned,
      submit: act.submit,
      reopen: act.reopen,
      delete: act.deleteMonth,
    }
    does[what]()
  }

  const unmatched = r.matching.receipts.filter(
    (x) => !x.dismissed && x.matchedTo.length === 0
  ).length
  // "Bookkeepers see staff payroll" off: the same rows, but no proof opens its file (the screen only).
  const files = r.can.seeStaffPayroll !== false
  const unproved = facts.payroll.filter((f) => f.missing.length).length
  const rowProps = (id: string) => ({
    r,
    checksOpen: state === 'attention' || openChecks.has(id),
    onToggleChecks: () => toggleChecks(id),
    act,
    actions: r.can.edit,
  })
  const count = (s: RowState, value: number, note: string) => (
    <button
      type="button"
      className={`mv-count mv-count-${s}`}
      aria-pressed={state === s}
      disabled={!value}
      onClick={() => show(s)}
    >
      <i>{state === s ? 'Clear ✕' : 'Show ›'}</i>
      <span>{STATE_CHIPS[s]}</span>
      <b>{value}</b>
      <small>{note}</small>
    </button>
  )
  const tab = (g: Grid, words: string) => (
    <button
      type="button"
      role="tab"
      id={`mv-tab-${g}`}
      aria-selected={grid === g}
      aria-controls="mv-table"
      onClick={() => setGrid(g)}
    >
      {words}
      <em>
        {filtered ? `${shownIn(g)} of ` : ''}
        {facts[g].length}
      </em>
    </button>
  )

  return (
    <div className="mv">
      <StatusPanel r={r} />
      <div className="mv-top">
        <div>
          <div className="mv-counts">
            {count('missing', n.missing, n.missing === 1 ? 'charge' : 'charges')}
            {count('attention', n.attention, n.attention ? 'to check' : 'nothing flagged')}
            {count('complete', n.complete, `of ${plural(n.all, 'charge')}`)}
          </div>
          <Stages r={r} role={role} late={late} />
          <div className="mv-next" role="region" aria-label="What to do now">
            <div>
              <b>{next.title}</b>
              <small>{next.note}</small>
              {!!next.links?.length && (
                <span className="mv-links">
                  {next.links.map((l) => (
                    <button
                      key={l.do}
                      type="button"
                      className={`aud-linkbtn ${l.danger ? 'aud-linkbtn-danger' : ''}`}
                      disabled={busy}
                      onClick={() => doIt(l.do)}
                    >
                      {l.label}
                    </button>
                  ))}
                </span>
              )}
            </div>
            {next.button && (
              <Button kind="navy" disabled={busy} onClick={() => doIt(next.button!.do)}>
                {next.button.label}
              </Button>
            )}
          </div>
        </div>
        <Budget
          r={r}
          lines={lines}
          overruns={placed.onLine}
          over={over}
          chosen={line?.value ?? null}
          onLine={showLine}
        />
      </div>

      {notice}

      {placed.loose.length > 0 && (
        <ul className="rl-c-alerts" aria-label="Checks on the whole month" ref={alerts}>
          {placed.loose.map((k) => (
            <li key={k.id} className={`rl-c-alert rl-c-alert-${k.severity}`}>
              <Chip tone={severityTone[k.severity]} fill className={cautionOf(k)}>
                {k.severity === 'blocker' ? 'blocking' : k.severity}
              </Chip>
              <span>
                <CheckMessage
                  code={k.code}
                  message={k.message}
                  link={r.can.edit || r.can.reopen || r.can.close || r.can.submit}
                />
              </span>
              {k.participantId && (
                <Link to={`/engagements/${r.engagement.id}/participants`}>Open the file</Link>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mv-gridhead">
        <div className="mv-tabs" role="tablist" aria-label="Charges">
          {tab('expenses', 'Expenses & Proof')}
          {tab('payroll', 'Payroll & Proof')}
        </div>
        <div className="mv-gridacts">
          {/* A button What to do now already offers above is not shown a second time here. */}
          {grid === 'expenses' ? (
            <>
              {next.button?.do !== 'receipts' && (
                <Button
                  size="sm"
                  kind="navy"
                  onClick={() => setDialog('receipts')}
                  className="rl-c-badged"
                >
                  {r.can.edit ? 'Match receipts' : 'Receipts'}
                  <Badge n={r.can.edit ? unmatched : 0} what="unmatched receipt" />
                </Button>
              )}
              {r.can.edit && (
                <>
                  <button type="button" className="aud-linkbtn" onClick={act.importTransactions}>
                    Import transactions
                  </button>
                  <button
                    type="button"
                    className="aud-linkbtn"
                    onClick={act.addExpense}
                    data-testid="add-expense"
                  >
                    + Add expense
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              {/* The match shows the files themselves, so it is not offered when they are hidden. */}
              {files && next.button?.do !== 'payroll' && (
                <Button
                  size="sm"
                  kind="navy"
                  onClick={() => setDialog('payroll')}
                  className="rl-c-badged"
                >
                  Match payroll &amp; timecards
                  <Badge n={r.can.edit ? unproved : 0} what="payroll row missing proof" />
                </Button>
              )}
              {r.can.edit && (
                <button type="button" className="aud-linkbtn" onClick={act.addPayroll}>
                  + Add payroll
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div id="mv-table" role="tabpanel" aria-labelledby={`mv-tab-${grid}`}>
        {facts[grid].length > 0 && (
          <FilterBar
            fields={fields}
            tokens={tokens}
            onTokens={(t) => filterTo(state, t)}
            text={text}
            onText={setText}
            pinned={
              state ? { label: STATE_CHIPS[state], onRemove: () => filterTo(null, tokens) } : null
            }
            placeholder={`Search ${grid === 'expenses' ? 'vendor' : 'name'}, item or amount · type tag:, budget line: or missing:`}
          />
        )}
        <FilterNote
          shown={shownIn(grid)}
          total={facts[grid].length}
          noun={grid === 'expenses' ? 'expense' : 'payroll row'}
          state={state}
          tokens={tokens}
          text={search}
          onClear={clear}
          onRecheck={r.can.edit ? act.recheck : undefined}
          busy={busy}
        />
        {facts[grid].length === 0 ? (
          <Empty>{grid === 'expenses' ? 'No expenses yet.' : 'No payroll this month.'}</Empty>
        ) : (
          shownIn(grid) === 0 && <Empty>No row here matches this filter.</Empty>
        )}
        {shownIn(grid) > 0 && (
          <div className="aud-tablewrap">
            <table className="aud-table">
              <thead>
                {grid === 'expenses' ? (
                  <ExpenseHead actions={r.can.edit} />
                ) : (
                  <PayrollHead actions={r.can.edit} />
                )}
              </thead>
              <tbody>
                {grid === 'expenses' ? (
                  <LineSections
                    groups={lineGroups(
                      r,
                      expenses.filter((_, i) => passes(facts.expenses[i]!)),
                      expenses,
                      lineKey
                    )}
                    columns={r.can.edit ? 7 : 6}
                    noun={['expense', 'expenses']}
                    amountOf={(e) => e.allocatedAmount}
                    provedOf={(e) => !missingOf(requiredPurposes(e), e.documents).length}
                    excludedOf={(e) => e.excludedFromGrant}
                    rowKey={(e) => e.id}
                    reveal={highlight}
                    render={(e) => (
                      <ExpenseRow
                        {...rowProps(e.id)}
                        e={e}
                        onAdd={(purpose) =>
                          purpose === 'invoice' && unmatched > 0
                            ? setDialog('receipts')
                            : act.attach(e, purpose)
                        }
                        highlight={highlight === e.id}
                      />
                    )}
                  />
                ) : (
                  <LineSections
                    groups={lineGroups(
                      r,
                      payroll.filter((_, i) => passes(facts.payroll[i]!)),
                      payroll,
                      payLine
                    )}
                    columns={r.can.edit ? 5 : 4}
                    noun={['payroll row', 'payroll rows']}
                    amountOf={(row) =>
                      row.kind === 'expense' ? row.e.allocatedAmount : row.w.grossAmount
                    }
                    provedOf={(row) => {
                      const f = payFacts(r, row)
                      return !missingOf(f.needed, f.docs).length
                    }}
                    rowKey={(row) => row.id}
                    reveal={highlight}
                    render={(row) => (
                      <PayrollRow
                        {...rowProps(row.id)}
                        row={row}
                        onAdd={(purpose) => addPayrollProof(r, act, row, purpose)}
                      />
                    )}
                  />
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {dialog === 'receipts' && (
        <Modal title="Match receipts" onClose={() => setDialog(null)} wide>
          <div className="rl-c-dialog">{receipts}</div>
        </Modal>
      )}
      {dialog === 'payroll' && (
        <Modal title="Match payroll & timecards" onClose={() => setDialog(null)} full>
          <div className="rl-c-dialog">
            {isValidElement<{ onDone?: () => void }>(payrollProof)
              ? cloneElement(payrollProof, { onDone: () => setDialog(null) })
              : payrollProof}
          </div>
        </Modal>
      )}
    </div>
  )
}

/** A count on a button, as a phone shows it on an app icon. */
function Badge({ n, what }: { n: number; what: string }) {
  if (!n) return null
  return (
    <span className="rl-c-badge" title={plural(n, what)}>
      <span aria-hidden="true">{n}</span>
      <span className="sr-only">, {plural(n, what)}</span>
    </span>
  )
}

/** Proof, Approve, Sign, Submit: who has each, and when it was done. */
function Stages({ r, role, late }: { r: ReportDetail; role: Role | null; late: boolean }) {
  const at = stageOf(r)
  const day = (iso: string | null) => (iso ? shortDate(iso).replace(/, \d{4}$/, '') : '')
  const owner = role === 'owner' ? 'You' : 'An owner'
  const books = role === 'bookkeeper' ? 'You' : 'The bookkeeper'
  const steps: [string, string][] = [
    ['Proof', at > 0 ? 'Complete' : books],
    ['Approve', at > 1 ? `${r.authorizedByName ?? 'Approved'}, ${day(r.authorizedAt)}` : owner],
    ['Sign', r.signedCopy ? `On file, ${day(r.signedCopy.uploadedAt)}` : owner],
    [
      'Submit',
      r.submittedAt
        ? `${r.preparedByName ?? 'Submitted'}, ${day(r.submittedAt)}`
        : `${books}, by ${day(r.dueDate)}`,
    ],
  ]
  return (
    <ol className="mv-stages" aria-label="The month's steps">
      {steps.map(([name, note], i) => (
        <li
          key={name}
          className={
            i < at ? 'is-done' : i === at ? `is-now ${late || at === 0 ? 'is-bad' : ''}` : ''
          }
          aria-current={i === at ? 'step' : undefined}
        >
          {name}
          {/* The colour says done or late; a screen reader is told in words. */}
          <span className="sr-only">
            {i < at
              ? ', done'
              : i === at && late
                ? ', late'
                : i === at && at === 0
                  ? ', not complete'
                  : ''}
          </span>
          <small>{note}</small>
        </li>
      ))}
    </ol>
  )
}

/** How many budget lines the box lists; more open in a dialog ("Show all"). */
const LINES_SHOWN = 6

/** The month's spending by budget line; pressing a line filters the table to it. */
function Budget({
  r,
  lines: all,
  overruns,
  over,
  chosen,
  onLine,
}: {
  r: ReportDetail
  lines: TileLine[]
  overruns: Map<string, { check: CheckDto }>
  over: number
  chosen: string | null
  onLine: (l: TileLine) => void
}) {
  const [open, setOpen] = useState(false)
  const used = all.filter((l) => l.budget > 0 || l.billedThisPeriod > 0 || l.previouslyBilled > 0)
  // Lines over their budget first, so the short list always shows them.
  const lines = [...used.filter((l) => l.remaining < 0), ...used.filter((l) => l.remaining >= 0)]
  const limit = Math.max(LINES_SHOWN, over)
  const table = (rows: TileLine[], after?: () => void) => (
    <table className="rl-c-lines-table">
      <thead>
        <tr>
          <th>Budget line</th>
          <th className="aud-num">This month</th>
          <th className="aud-num">Left</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((l) => (
          <tr key={l.line} className={chosen === l.line ? 'mv-line-on' : undefined}>
            <td>
              <button
                type="button"
                className="rl-c-linkbtn"
                aria-pressed={chosen === l.line}
                onClick={() => {
                  onLine(l)
                  after?.()
                }}
                title={overruns.get(l.line)?.check.message ?? `Show the ${l.label} rows`}
              >
                {l.label}
              </button>
            </td>
            <td className="aud-num">{money(l.billedThisPeriod)}</td>
            <td className={`aud-num ${l.remaining < 0 ? 'rl-c-neg' : ''}`}>{money(l.remaining)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
  return (
    <section
      className={`aud-tile rl-c-lines ${over ? 'aud-tile-warn' : ''}`}
      aria-label="Monthly budget status"
    >
      <span className="rl-c-lines-head">
        <span className="aud-tile-label">Monthly budget status</span>
        <b>{money(r.lines.reduce((t, l) => t + l.billedThisPeriod, 0))}</b>
      </span>
      {table(lines.slice(0, limit))}
      {over > 0 && (
        <p className="mv-over">{plural(over, 'budget line')} over the approved budget</p>
      )}
      <span className="rl-c-lines-foot">
        {lines.length > limit && (
          <button type="button" className="aud-linkbtn" onClick={() => setOpen(true)}>
            Show all {lines.length} budget lines
          </button>
        )}
        <Link to={`/engagements/${r.engagement.id}/budget?month=${r.id}`}>Budget and forecast</Link>
      </span>
      {open && (
        <Modal title="Monthly budget status" onClose={() => setOpen(false)} wide>
          {table(lines, () => setOpen(false))}
        </Modal>
      )}
    </section>
  )
}

/** "Showing 17 of 40 expenses missing proof · Clear filter", when anything filters the grid. */
function FilterNote({
  shown,
  total,
  noun,
  state,
  tokens,
  text,
  onClear,
  onRecheck,
  busy,
}: {
  shown: number
  total: number
  noun: string
  state: RowState | null
  tokens: FilterToken[]
  text: string
  onClear: () => void
  /** Run the month's checks again: offered to whoever edits the month. */
  onRecheck?: () => void
  busy?: boolean
}) {
  if (!state && !tokens.length && !text) return null
  const parts = [
    ...tokens.map((t) => `${FIELD_WORDS[t.field]}: ${t.label}`),
    text && `matching "${text}"`,
  ].filter(Boolean)
  return (
    <div className="rl-c-filternote" role="status">
      <span>
        Showing <strong>{shown}</strong> of {plural(total, noun)}
        {state ? ` ${STATE_WORDS[state]}` : ''}
        {parts.length ? ` · ${parts.join(' · ')}` : ''}
      </span>
      <span className="flex flex-wrap gap-2">
        {onRecheck && (
          <Button
            size="sm"
            kind="ghost"
            onClick={onRecheck}
            disabled={busy}
            title="Run this month's checks again, as the rules now stand"
          >
            Recheck
          </Button>
        )}
        <Button size="sm" kind="navy" onClick={onClear}>
          Clear filter
        </Button>
      </span>
    </div>
  )
}

const tagChoices = (r: ReportDetail, target: TagTarget): FieldChoices => ({
  field: 'tag',
  hint: 'a tag',
  options: typesFor(r.tagTypes, target).flatMap((t) =>
    t.values.map((v) => ({ value: `${t.key}:${v.key}`, label: `${t.label}: ${v.label}` }))
  ),
})

const matchesTokens = (
  tokens: FilterToken[],
  row: { tags: string[]; line: string; missing: DocumentPurpose[] }
) =>
  tokens.every((t) =>
    t.field === 'tag'
      ? row.tags.includes(t.value)
      : t.field === 'line'
        ? row.line === t.value
        : row.missing.includes(t.value as DocumentPurpose)
  )

/** What the search, the counts and the filters read off a row. */
interface Facts {
  state: RowState
  missing: DocumentPurpose[]
  needed: DocumentPurpose[]
  tags: string[]
  line: string
  words: (string | number | null | undefined)[]
}
const payLine = (row: PayRow) => (row.kind === 'expense' ? lineKey(row.e) : WEX_LINE)
const wordsOf = (e: ExpenseDto) => [
  e.vendor,
  e.itemNumber,
  e.memo,
  e.account,
  e.totalCost,
  e.allocatedAmount,
]
function factsOfExpense(r: ReportDetail, e: ExpenseDto): Facts {
  const needed = requiredPurposes(e)
  const missing = missingOf(needed, e.documents)
  const state = rowState(missing, checksOfExpense(r, e))
  return { state, missing, needed, tags: e.tags, line: lineKey(e), words: wordsOf(e) }
}
function factsOfPay(r: ReportDetail, row: PayRow): Facts {
  const f = payFacts(r, row)
  const missing = missingOf(f.needed, f.docs)
  return {
    state: rowState(missing, f.checks),
    missing,
    needed: f.needed,
    tags: f.tags,
    line: payLine(row),
    words:
      row.kind === 'expense'
        ? wordsOf(row.e)
        : [row.w.participantName, row.w.participantNumber, row.w.grossAmount],
  }
}

/** What the search offers on a tab: its tags, the budget lines its rows are on, the proof they need. */
function fieldsOf(r: ReportDetail, facts: Facts[], grid: Grid): FieldChoices[] {
  const needed = new Set(facts.flatMap((f) => f.needed))
  const purposes: DocumentPurpose[] =
    grid === 'expenses'
      ? ['invoice', 'payment', 'allocation']
      : ['timesheet', 'register', 'payment', 'allocation']
  const tags = tagChoices(r, 'expense')
  return [
    grid === 'expenses'
      ? tags
      : {
          ...tags,
          options: [...tagChoices(r, 'payroll').options, ...tags.options].filter(
            (o, i, xs) => xs.findIndex((x) => x.value === o.value) === i
          ),
        },
    {
      field: 'line',
      hint: 'a budget line',
      options: [...new Set(facts.map((f) => f.line))].map((l) => ({
        value: l,
        label: lineName(r, l),
      })),
    },
    {
      field: 'missing',
      hint: 'missing proof',
      options: purposes
        .filter((x) => needed.has(x))
        .map((x) => ({ value: x, label: DOCUMENT_PURPOSE_LABELS[x] })),
    },
  ]
}
