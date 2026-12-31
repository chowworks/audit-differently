// The page after the match (#22, owner's choice 2026-10-20, option D of the design experiment): Actions first, then
// Engagement Budget Tracking, then Workspace Reconciliation (only what is not resolved, its tiles filtering the
// grid), and the files and Match again last.
import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  BOOKS_LINE_STATUS_LABELS,
  cents,
  DOCUMENT_PURPOSE_LABELS,
  type DocumentPurpose,
  type ReportDetail,
  PAY_LINE_FLAG_LABELS,
  PAY_LINE_STATE_LABELS,
  PAYROLL_BUDGET_KIND_LABELS,
  REPORT_STATUS_LABELS,
  type EngagementPayrollCardDto,
  type ForecastWatch,
  type PayLineDto,
  type PayrollReconciliationDto,
  type WorkspaceExpensesDto,
  type WorkspacePayrollOutputDto,
} from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import type { Funds } from '@/hooks/useFunds'
import { SettingsLink } from '@/nav/SettingsLink'
import { engagementPath } from '@/nav/places'
import { ENGAGEMENT_COLORS } from '@/lib/engagement-colors'
import { EngagementMark } from '@/components/EngagementMark'
import { BooksDuplicate } from '@/components/PossibleDuplicate'
import { money, periodLabel, shortDate } from '@/lib/format'
import { Button, Card, Chip, Empty, ErrorNote } from '@/components/ui'
import type { ExpenseAction } from '@/pages/workspace-expenses'
import { SLOT_LABEL } from '@/components/payroll-match/why'
import { Placeholder, PlaceholderRows } from '@/components/Placeholder'
import { kindWord } from '@/pages/workspace-payroll-plan'
import {
  FilterBar,
  searchOf,
  type FieldChoices,
  type FilterToken,
} from '@/pages/report-layouts/FilterBar'
import {
  NO_ENGAGEMENT,
  TONES,
  agrees,
  grouped,
  type ExpenseRow,
  type PayRow,
  type Tone,
} from '@/pages/workspace-reconcile'
import type { RowEditing } from './report-layouts/row-editing'
import {
  addPayrollProof,
  ExpenseHead,
  ExpenseRow as MonthExpenseRow,
  PayrollHead,
  PayrollRow as MonthPayrollRow,
} from './report-layouts/proof-rows'
import {
  LineSections,
  NO_LINE,
  OTHER_LINE,
  WEX_LINE,
  lineGroups,
} from './report-layouts/budget-groups'
import './report-layouts/report-layouts.css'
import './workspace-payroll-summary.css'

const colorOf = (colors: Map<string, string>, id: string) => colors.get(id) ?? 'var(--navy)'

/** One thing to fix on an engagement, and where to fix it. */
interface Fix {
  text: string
  /** The name its row in the grid carries. */
  name: string
}

/** The rows of the grids an action is about, named in the filter box while they are the only ones shown. */
export interface GridOnly {
  label: string
  has: (r: ExpenseRow | PayRow) => boolean
}
export type Grid = 'expenses' | 'payroll'
/** What an action shows in the grids below: a tone, some rows, and the grid they are in. */
export interface GridShow {
  grid: Grid
  tone?: Tone | null
  only?: GridOnly | null
}

/** The staff whose proof this month's match did not find, from the engagement's card. */
function fixesOf(c: EngagementPayrollCardDto): Fix[] {
  const out: Fix[] = []
  for (const x of c.staff)
    if (x.charged !== null) {
      const missing = (['timesheet', 'register', 'bank'] as const).filter((k) => !x.proof[k])
      if (missing.length)
        out.push({
          text: `${x.name}: no ${missing.map((k) => SLOT_LABEL[k].toLowerCase()).join(', ')}`,
          name: x.name,
        })
    }
  return out
}

/** The cards' data, loaded again after a save or a fix. */
export function useCards(workspaceId: string, period: string, version: number, enabled = true) {
  const { data, error, reload } = useLoad<WorkspacePayrollOutputDto>(
    enabled ? `/workspaces/${workspaceId}/payroll/${period}/engagements` : null
  )
  useEffect(() => {
    if (version) void reload()
  }, [version, reload])
  return { cards: data?.engagements ?? null, error }
}

/** Each engagement's colour, as on the staffing page. */
export const colorsOf = (order: string[], ids: string[]) =>
  new Map(ids.map((id, i) => [id, colorAt(order, id, i)]))

const colorAt = (order: string[], id: string, i: number) => {
  const at = order.indexOf(id)
  return ENGAGEMENT_COLORS[(at >= 0 ? at : i) % ENGAGEMENT_COLORS.length]!
}

/** What to do this month: match it when it has no payroll files yet, else each thing to fix and where. */
export function PayrollActions({
  period,
  matched,
  cards,
  recon,
  colors,
  onMatch,
  onShow,
  onMonth,
  programs,
  expenses,
  added,
}: {
  period: string
  matched: boolean
  /**
   * The month's payroll files emailed in or moved in File Management since it was last matched (issue #82): they count
   * once the owner matches it again, which `onMatch` starts. Owners only.
   */
  added?: { count: number; onMatch: () => void } | null
  /**
   * The month's expense to-dos (owner's decision, 2026-11-13), with what their buttons do: open Expense matching, and
   * upload receipts right here (owners only).
   */
  expenses?: {
    rows: ExpenseAction[]
    onOpen: () => void
    onUpload?: (files: File[]) => void
    busy: boolean
    error: string | null
  }
  /**
   * The month's engagements no program name is (`engagementsWithoutProgram`), to link one: a timesheet's
   * project proves nothing of theirs until then.
   */
  programs?: { engagements: string[] } | null
  cards: EngagementPayrollCardDto[] | null
  recon: PayrollReconciliationDto | null
  colors: Map<string, string>
  /** Opens the match: owners only (an auditor changes nothing, so sees no button). */
  onMatch?: () => void
  /** Filters the grids below to an action's rows and goes to them. */
  onShow: (show: GridShow) => void
  /** Opens an engagement's month over this page, while there are no grids to show its rows in. */
  onMonth: (reportId: string) => void
}) {
  // One press starts one re-match: pressed again only once the count it answered has changed.
  const [rematching, setRematching] = useState(false)
  const addedCount = added?.count ?? 0
  useEffect(() => setRematching(false), [addedCount])
  const rows: {
    key: string
    sign: string
    color?: string
    who: ReactNode
    text: string
    sub?: string
    go: ReactNode
  }[] = []
  /** What is over its budget, one row for each engagement, after everything else to do. */
  const over: typeof rows = []
  const all = cards ?? []
  /** An action's rows in the grids below; before the first match there are none, so its month opens. */
  const showRows = (show: GridShow, reportId: string) => (
    <button
      type="button"
      className="wpd-linkbtn"
      onClick={() => (matched ? onShow(show) : onMonth(reportId))}
    >
      {matched ? 'Show the rows ↓' : 'Open the month'}
    </button>
  )
  // A payroll category with no clear budget line blocks the month (#138): first, as the month page shows it.
  for (const c of all)
    for (const message of c.payrollUnclear ?? [])
      rows.push({
        key: `${c.engagementId}-unclear-${message}`,
        sign: '⛔',
        color: colorOf(colors, c.engagementId),
        who: c.engagementName,
        text: 'Workspace configuration issue',
        sub: message.replace(/^Workspace configuration issue: /, ''),
        go: <SettingsLink at="payroll-rollup">Map Payroll Budget Line Items →</SettingsLink>,
      })
  if (!matched) {
    // The engagements' payroll is on their months already (the bookkeeper's ledger); the files that prove it are not.
    const staffPay = all.reduce((t, c) => t + c.charged, 0)
    const wex = all.reduce((t, c) => t + c.wex.payments, 0)
    const wexPay = all.reduce((t, c) => t + c.wex.thisMonth, 0)
    const parts = [
      staffPay > 0 && `${money(staffPay)} of staff pay and taxes`,
      wex > 0 && `${wex} work-experience ${wex === 1 ? 'payment' : 'payments'} (${money(wexPay)})`,
    ].filter(Boolean)
    rows.push({
      key: 'match',
      sign: '🧾',
      who: `${all.length} ${all.length === 1 ? 'engagement' : 'engagements'}`,
      text: `Match ${periodLabel(period)}'s payroll`,
      sub: added?.count
        ? `${added.count} ${added.count === 1 ? 'file is' : 'files are'} in File Management waiting to be matched. Upload the month's zip once; they are matched with it.`
        : parts.length
          ? `${parts.join(' and ')} on the months, with no payroll files to prove ${parts.length > 1 || wex > 1 ? 'them' : 'it'}. Upload the month's zip once.`
          : "No payroll on the months yet, and no payroll files. Upload the month's zip once.",
      go: onMatch ? (
        <Button kind="navy" onClick={onMatch}>
          Match payroll &amp; timecards
        </Button>
      ) : null,
    })
  }
  if (matched && added?.count)
    rows.push({
      key: 'added',
      sign: '📥',
      who: 'File Management',
      text: `${added.count} ${added.count === 1 ? 'file' : 'files'} added since the last match`,
      sub: 'Emailed in or moved there: they count once the month is matched again.',
      go: (
        <Button
          kind="navy"
          disabled={rematching}
          onClick={() => {
            setRematching(true)
            added.onMatch()
          }}
        >
          Re-match with same files
        </Button>
      ),
    })
  for (const name of programs?.engagements ?? [])
    rows.push({
      key: `no-program-${name}`,
      sign: '⚠️',
      who: name,
      text: 'No program name is linked to it',
      sub: "Its timesheets' projects prove none of its pay until one is. Link its program under Map Payroll Project Names.",
      go: <SettingsLink at="program-names">Link its program →</SettingsLink>,
    })
  for (const c of all) {
    const color = colorOf(colors, c.engagementId)
    for (const f of fixesOf(c))
      rows.push({
        key: `${c.engagementId}-${f.text}`,
        sign: '⚠️',
        color,
        who: c.engagementName,
        text: f.text,
        go: showRows(
          {
            grid: 'payroll',
            only: {
              label: `${f.name} · ${c.engagementName}`,
              has: (r) =>
                r.kind === 'month' &&
                r.group === c.engagementId &&
                'row' in r &&
                payText(r).includes(f.name),
            },
          },
          c.reportId
        ),
      })
    for (const k of c.unbudgeted)
      rows.push({
        key: `${c.engagementId}-unbudgeted-${k}`,
        sign: '⛔',
        color,
        who: c.engagementName,
        text: `No budget line takes ${PAYROLL_BUDGET_KIND_LABELS[k].toLowerCase()}`,
        sub: 'Its payroll from the files is left off the budget. Link it to one of its budget lines, then Re-match with same files and Save.',
        go: <SettingsLink at="payroll-rollup">Map Payroll Budget Line Items →</SettingsLink>,
      })
    const past = c.lines.filter((l) => l.remaining < 0)
    if (past.length) {
      const ids = new Set(past.map((l) => l.id))
      over.push({
        key: `${c.engagementId}-over`,
        sign: '⛔',
        color,
        who: c.engagementName,
        text:
          past.length === 1
            ? `${past[0]!.name} is ${money(-past[0]!.remaining)} over its approved budget`
            : `${past.length} budget lines are over their approved budget`,
        sub:
          past.length === 1
            ? undefined
            : past.map((l) => `${l.name} ${money(-l.remaining)}`).join(' · '),
        go: showRows(
          {
            grid: 'expenses',
            only: {
              label: `${c.engagementName} · ${past.length === 1 ? past[0]!.name : 'lines over budget'}`,
              has: (r) => r.kind === 'month' && r.group === c.engagementId && onLines(r, ids),
            },
          },
          c.reportId
        ),
      })
    }
  }
  for (const x of expenses?.rows ?? [])
    rows.push({
      key: x.key,
      sign: x.go === 'upload' ? '🧾' : '⚠️',
      who: x.who,
      text: x.text,
      sub: x.sub,
      go:
        x.go === 'upload' && expenses!.onUpload ? (
          <label
            className={`aud-btn aud-btn-navy aud-btn-sm wpd-upload ${expenses!.busy ? 'is-busy' : ''}`}
          >
            <input
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg"
              disabled={expenses!.busy}
              aria-label="Upload receipts"
              onChange={(ev) => {
                expenses!.onUpload!([...(ev.target.files ?? [])])
                ev.target.value = ''
              }}
            />
            {expenses!.busy ? 'Reading…' : x.label}
          </label>
        ) : (
          <button type="button" className="wpd-linkbtn" onClick={expenses!.onOpen}>
            {x.go === 'upload' ? 'See them' : x.label} →
          </button>
        ),
    })
  // Before the first match the reconciliation is not on the page: the match row above says it all.
  const counts = resolveCounts(matched ? recon : null)
  for (const k of RESOLVE_KINDS)
    if (counts[k] && k !== 'not-funded')
      rows.push({
        key: k,
        sign: RESOLVE[k].sign,
        who: 'Workspace',
        text: `${counts[k]} ${RESOLVE[k].action}`,
        go: (
          <button
            type="button"
            className="wpd-linkbtn"
            onClick={() =>
              onShow({
                grid: 'payroll',
                ...(k === 'missing'
                  ? { tone: 'red' }
                  : { only: { label: RESOLVE[k].label, has: (r) => rowOf(k, r) } }),
              })
            }
          >
            Show the rows ↓
          </button>
        ),
      })
  rows.push(...over)
  return (
    <Card
      title={
        <span className="wpd-actions-title">
          Actions
          {rows.length > 0 && <span className="wpd-count">{rows.length}</span>}
        </span>
      }
    >
      <ErrorNote message={expenses?.error ?? null} />
      {rows.length === 0 ? (
        <p className="text-sm font-semibold text-ok">✓ Nothing to fix for {periodLabel(period)}.</p>
      ) : (
        <ul className="wpd-actions">
          {rows.map((r) => (
            <li key={r.key}>
              <span className="wpd-action-sign" aria-hidden="true">
                {r.sign}
              </span>
              <span>
                <b>{r.text}</b>
                {r.sub && <span className="wpd-action-sub">{r.sub}</span>}
                <span className="aud-table-sub">
                  {r.color && <EngagementMark color={r.color} />}
                  {r.who}
                </span>
              </span>
              {r.go}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** Two-part bar: spent before this month, then this month, against the approved amount; red when over. */
function UsedBar({
  before,
  now,
  budget,
  color,
}: {
  before: number
  now: number
  budget: number
  color: string
}) {
  if (budget <= 0) return <span className="text-soft text-sm">No approved amount</span>
  const over = before + now > budget
  const pct = (n: number) => `${Math.max(0, Math.min(100, (n / budget) * 100))}%`
  return (
    <span className="wpd-bar" title={`${money(before + now)} of ${money(budget)}`}>
      <span className="wpd-track">
        <i
          className="wpd-before"
          style={{ width: pct(before), background: over ? 'var(--danger)' : color }}
        />
        <i
          className="wpd-now"
          style={{
            left: pct(before),
            width: pct(Math.min(now, Math.max(0, budget - before))),
            background: over ? 'var(--danger)' : color,
          }}
        />
      </span>
      <span className={`wpd-pct ${over ? 'wps-over' : ''}`}>
        {Math.round(((before + now) / budget) * 100)}%
      </span>
    </span>
  )
}

/** The tracking over every month so far: one card per engagement, each budget line's whole spending (open months too). */
export function AllMonthsTracking({
  funds: { data, error },
  pick,
  colors,
}: {
  funds: Funds
  pick: ReactNode
  colors: Map<string, string>
}) {
  return (
    <section className="grid gap-3" aria-label="Engagement Budget Tracking">
      <div className="wpd-month">
        <h2 className="aud-card-title">Engagement Budget Tracking</h2>
        {pick}
      </div>
      <ErrorNote message={error} />
      {!data && !error && <Placeholder title={false} />}
      {data?.length === 0 && <Empty>No engagement with an approved budget yet.</Empty>}
      <div className="wpd-cards">
        {(data ?? []).map((f) => {
          const color = colorOf(colors, f.engagementId)
          const used = f.lines.filter((l) => l.budget > 0 || l.spent !== 0)
          const lines = used.length ? used : f.lines
          const spent = cents(lines.reduce((t, l) => t + l.spent, 0))
          const row = (l: { budget: number; spent: number }) => (
            <>
              <td className="aud-num">{money(l.budget)}</td>
              <td className="aud-num">{money(l.spent)}</td>
              <td className={`aud-num ${l.spent > l.budget ? 'wps-over' : ''}`}>
                {money(cents(l.budget - l.spent))}
              </td>
              <td>
                <UsedBar before={0} now={l.spent} budget={l.budget} color={color} />
              </td>
            </>
          )
          return (
            <section
              key={f.engagementId}
              className="aud-card wps-card"
              style={{ borderTopColor: color }}
            >
              <header className="wps-card-head">
                <span className="wps-name">
                  <EngagementMark color={color} />
                  {f.name}
                </span>
                {f.closed && <Chip tone="muted">Closed</Chip>}
              </header>
              <div className="aud-tablewrap">
                <table className="aud-table wpd-table">
                  <thead>
                    <tr>
                      <th>Budget line</th>
                      <th className="aud-num">Approved</th>
                      <th className="aud-num">Spent</th>
                      <th className="aud-num">Left</th>
                      <th>Used to date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <span className="font-semibold">{l.name}</span>
                        </td>
                        {row(l)}
                      </tr>
                    ))}
                  </tbody>
                  {lines.length > 1 && (
                    <tfoot>
                      <tr className="font-bold">
                        <td>Total</td>
                        {row({ budget: f.budget, spent })}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              <Link to={engagementPath(f.engagementId, 'budget')} className="wpd-more">
                See its budget →
              </Link>
            </section>
          )
        })}
      </div>
    </section>
  )
}

/** One card per engagement: the month page's budget table, each line with its bar, and the way to the month. */
export function BudgetTracking({
  pick,
  cards,
  error,
  watch,
  colors,
  onMatchAgain,
}: {
  /** The control that chooses the month, beside its name. */
  pick: ReactNode
  cards: EngagementPayrollCardDto[] | null
  error: string | null
  /** Every open engagement's whole budget: the ones that have not started the month show by it. */
  watch: ForecastWatch[] | null
  colors: Map<string, string>
  /** Owners, when the month has files: match them again, for a month started after the last match. */
  onMatchAgain?: () => void
}) {
  return (
    <section className="grid gap-3" aria-label="Engagement Budget Tracking">
      <div className="wpd-month">
        <h2 className="aud-card-title">Engagement Budget Tracking</h2>
        {pick}
      </div>
      {/* The key to Used to date's two shades (owner's decision, 2026-10-20). */}
      <p className="wpd-key">
        <span>
          <i className="wpd-key-before" /> Before this month
        </span>
        <span>
          <i className="wpd-key-now" /> This month
        </span>
      </p>
      {error && <p className="text-danger">{error}</p>}
      {!cards && !error && <Placeholder title={false} />}
      <div className="wpd-cards">
        {(cards ?? []).map((c) => {
          const color = colorOf(colors, c.engagementId)
          // Its budget lines with an amount or spending; with none, every line it has, so a budget with no amounts yet
          // still shows as one.
          const used = c.lines.filter(
            (l) => l.budget > 0 || l.billedThisPeriod > 0 || l.previouslyBilled > 0
          )
          const lines = used.length ? used : c.lines
          const total = lines.reduce(
            (t, l) => ({
              budget: t.budget + l.budget,
              before: t.before + l.previouslyBilled,
              now: t.now + l.billedThisPeriod,
            }),
            { budget: 0, before: 0, now: 0 }
          )
          return (
            <section
              key={c.engagementId}
              className="aud-card wps-card"
              style={{ borderTopColor: color }}
            >
              <header className="wps-card-head">
                <span className="wps-name">
                  <EngagementMark color={color} />
                  {c.engagementName}
                </span>
                <Chip tone="muted">{REPORT_STATUS_LABELS[c.monthStatus]}</Chip>
              </header>
              {c.notMatched && (
                <div className="wpd-unmatched" role="status">
                  <p className="text-sm">
                    <b>Not matched yet.</b> This month started after the last payroll match, so its
                    payroll is not on it yet. Match the same files again to bring it in.
                  </p>
                  {onMatchAgain && (
                    <Button size="sm" kind="navy" onClick={onMatchAgain}>
                      Re-match with same files
                    </Button>
                  )}
                </div>
              )}
              <div className="aud-tablewrap">
                <table className="aud-table wpd-table">
                  <thead>
                    <tr>
                      <th>Budget line</th>
                      <th className="aud-num">This month</th>
                      <th className="aud-num">Left</th>
                      <th>Used to date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.length === 0 && (
                      <tr>
                        <td colSpan={4} className="text-soft">
                          No budget lines yet.
                        </td>
                      </tr>
                    )}
                    {lines.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <span className="font-semibold">{l.name}</span>
                        </td>
                        <td className="aud-num">{money(l.billedThisPeriod)}</td>
                        <td className={`aud-num ${l.remaining < 0 ? 'wps-over' : ''}`}>
                          {money(l.remaining)}
                        </td>
                        <td>
                          <UsedBar
                            before={l.previouslyBilled}
                            now={l.billedThisPeriod}
                            budget={l.budget}
                            color={color}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {lines.length > 1 && (
                    <tfoot>
                      <tr>
                        <th>Total</th>
                        <th className="aud-num">{money(total.now)}</th>
                        <th className="aud-num">
                          {money(total.budget - total.before - total.now)}
                        </th>
                        <th>
                          <UsedBar
                            before={total.before}
                            now={total.now}
                            budget={total.budget}
                            color={color}
                          />
                        </th>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              <p className="text-sm text-soft">
                {c.wex.payments} work-experience {c.wex.payments === 1 ? 'payment' : 'payments'}{' '}
                this month
              </p>
              <Link to={`/reports/${c.reportId}`} className="wpd-more">
                View Month&apos;s Financial →
              </Link>
            </section>
          )
        })}
        {cards &&
          (watch ?? [])
            .filter((f) => !cards.some((c) => c.engagementId === f.engagementId))
            .map((f) => {
              const color = colorOf(colors, f.engagementId)
              return (
                <section
                  key={f.engagementId}
                  className="aud-card wps-card"
                  style={{ borderTopColor: color }}
                >
                  <header className="wps-card-head">
                    <span className="wps-name">
                      <EngagementMark color={color} />
                      {f.name}
                    </span>
                    <Chip tone="muted">Not started</Chip>
                  </header>
                  <p className="text-sm">
                    {f.total.budget > 0
                      ? `${money(f.total.spent)} of ${money(f.total.budget)} used to date.`
                      : 'No approved budget yet.'}
                  </p>
                  {f.total.budget > 0 && (
                    <UsedBar before={f.total.spent} now={0} budget={f.total.budget} color={color} />
                  )}
                  <Link to={engagementPath(f.engagementId, 'budget')} className="wpd-more">
                    See each line →
                  </Link>
                </section>
              )
            })}
      </div>
    </section>
  )
}

/** What the reconciliation grid filters by, one tile each: the problems first, then the items whose proof is complete. */
export type ResolveKind =
  | 'missing'
  | 'guessed'
  | 'unassigned'
  | 'staff'
  | 'two'
  | 'dropped'
  | 'differ'
  | 'not-funded'
  | 'nocharge'
  | 'proved'
const RESOLVE_KINDS: ResolveKind[] = [
  'missing',
  'guessed',
  'unassigned',
  'staff',
  'two',
  'dropped',
  'differ',
  'not-funded',
]
const RESOLVE: Record<ResolveKind, { label: string; sign: string; action: string; warn: boolean }> =
  {
    missing: {
      label: 'Missing proof',
      sign: '📎',
      action: 'payroll items missing proof',
      warn: true,
    },
    guessed: {
      label: 'Guessed, to confirm',
      sign: '🔎',
      action: 'pays guessed by amount: confirm each',
      warn: true,
    },
    unassigned: {
      label: 'Paid, on no item',
      sign: '⚠️',
      action: 'pays on no engagement: link each or mark it not grant-funded',
      warn: true,
    },
    staff: {
      label: 'Charged, on no engagement',
      sign: '👤',
      action: 'staff charged to the grant in payroll details are on no engagement',
      warn: true,
    },
    two: {
      label: 'Two files for one proof',
      sign: '⚖️',
      action: 'items have two different files as one proof',
      warn: true,
    },
    dropped: {
      label: 'Decisions dropped',
      sign: '↩️',
      action: 'decisions were dropped with their files',
      warn: true,
    },
    differ: {
      label: 'Expenses differ',
      sign: '🧾',
      action: 'payroll lines in expenses differ from the payroll files',
      warn: true,
    },
    'not-funded': {
      label: 'Not grant-funded',
      sign: '🚫',
      action: 'not grant-funded',
      warn: false,
    },
    nocharge: {
      label: 'Staff w/o charges',
      sign: '·',
      action: 'staff with no charges',
      warn: false,
    },
    proved: { label: 'Proof complete', sign: '✓', action: 'items with every proof', warn: false },
  }

const missingOf = (i: PayrollReconciliationDto['items'][number]) =>
  i.needed.filter((s) => !i.item.proved.includes(s))

/** Whether a payroll row is one an action counts, so pressing it shows those rows and no others. */
export function rowOf(k: ResolveKind, r: ExpenseRow | PayRow): boolean {
  if (r.kind === 'pay') return k === r.p.state
  if (r.kind === 'staff') return k === 'staff' && r.tone === 'yellow'
  return (k === 'differ' && r.kind === 'run') || k === r.kind
}

export function resolveCounts(d: PayrollReconciliationDto | null): Record<ResolveKind, number> {
  const staff = d?.staffOnNoEngagement.filter((s) => s.inFiles) ?? []
  const items = d?.items ?? []
  return {
    missing: items.filter((i) => missingOf(i).length).length,
    guessed: d?.counts.guessed ?? 0,
    unassigned: d?.counts.unassigned ?? 0,
    staff: staff.filter((s) => s.charged !== null).length,
    two: d?.twoProofs.length ?? 0,
    dropped: d?.dropped.length ?? 0,
    differ: (d?.books ?? []).filter((r) => !agrees(r)).length,
    'not-funded':
      (d?.counts['not-funded'] ?? 0) +
      staff.filter((s) => s.charged === null && s.paid !== null).length,
    nocharge: staff.filter((s) => s.charged === null && s.paid === null).length,
    proved: items.filter((i) => !missingOf(i).length).length,
  }
}

/**
 * Whether a month's row is charged to one of these budget lines. A participant's payment names no line, so it is on the
 * one whose month holds more than its own expenses.
 */
function onLines(r: Extract<ExpenseRow | PayRow, { kind: 'month' }>, ids: Set<string>): boolean {
  const e = 'e' in r ? r.e : r.row.kind === 'expense' ? r.row.e : null
  if (e) return ids.has(e.budgetLineId ?? '')
  return r.r.budgetLines.some((l) => {
    const charged = r.r.expenses
      .filter((x) => x.counts && x.budgetLineId === l.id)
      .reduce((n, x) => n + x.allocatedAmount, 0)
    return ids.has(l.id) && l.billedThisPeriod - charged > 0.005
  })
}

const TILE: Record<Tone, { label: string; none: string; className: string }> = {
  red: { label: 'Missing proof', none: 'Nothing missing', className: 'aud-tile-warn' },
  yellow: { label: 'Needs attention', none: 'Nothing flagged', className: 'rl-c-tile-attention' },
  green: { label: 'Complete', none: 'Nothing complete yet', className: '' },
}
/** "Showing 2 of 5 expenses that need attention". */
const TONE_WORDS: Record<Tone, string> = {
  red: 'missing proof',
  yellow: 'that need attention',
  green: 'complete',
}

/**
 * The month end's three tiles (owner's decision, 2026-11-14, as the month page's): red counts the rows with proof
 * missing, yellow the rows with an alert, green the rows complete, over both grids; a click filters both.
 */
export function ReconcileTiles({
  counts,
  filter,
  onFilter,
  show = 'Show them in the grids',
}: {
  /** What a tile's click does, in its note. */
  show?: string
  counts: Record<Tone, number>
  filter: Tone | null
  onFilter: (t: Tone | null) => void
}) {
  return (
    <div className="wpd-rtiles" id="wpd-grid">
      {TONES.map((t) => (
        <button
          key={t}
          type="button"
          className={`aud-tile rl-c-tilebtn ${counts[t] ? TILE[t].className : ''}`}
          aria-pressed={filter === t}
          disabled={!counts[t]}
          onClick={() => onFilter(filter === t ? null : t)}
        >
          <span className="aud-tile-label">{TILE[t].label}</span>
          <span className="aud-tile-value">{counts[t]}</span>
          <span className="aud-tile-note">
            {!counts[t] ? TILE[t].none : filter === t ? 'Shown below · click to clear' : show}
          </span>
        </button>
      ))}
    </div>
  )
}

/** The filter set from outside a grid, as its search box's first chip: an action's rows, else a tile. */
const pinnedBy = (filter: Tone | null, only: GridOnly | null, onRemove: () => void) =>
  only
    ? { label: filter ? `${only.label} · ${TILE[filter].label}` : only.label, onRemove }
    : filter
      ? { label: TILE[filter].label, onRemove }
      : null

const plain = (x: string) => x.toLowerCase().replace(/[$,]/g, '')

/** One grid's search and the rows it leaves: the tile's tone, the "missing:" chips and the words. */
function useGridFilter<R extends ExpenseRow | PayRow>(
  rows: R[],
  filter: Tone | null,
  only: GridOnly | null,
  fields: FieldChoices[],
  textOf: (r: R) => string,
  missingOf: (r: R) => string[]
) {
  const [text, setText] = useState('')
  const [tokens, setTokens] = useState<FilterToken[]>([])
  const search = searchOf(text, fields)
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = rows.filter(
    (r) =>
      (!filter || r.tone === filter) &&
      (!only || only.has(r)) &&
      tokens.every((t) => missingOf(r).includes(t.value)) &&
      words.every((w) => plain(textOf(r)).includes(plain(w)))
  )
  /** Anything narrowing the grid: complete rows then show instead of folding. */
  const narrowed = !!filter || !!only || tokens.length > 0 || words.length > 0
  return { text, setText, tokens, setTokens, search, shown, narrowed }
}

/** "Showing 2 of 5 expenses that need attention · Clear filter", while anything filters the grid. */
function GridNote({
  shown,
  total,
  noun,
  filter,
  only,
  tokens,
  search,
  onClear,
}: {
  shown: number
  total: number
  noun: [string, string]
  filter: Tone | null
  only: GridOnly | null
  tokens: FilterToken[]
  search: string
  onClear: () => void
}) {
  if (!filter && !only && !tokens.length && !search) return null
  const parts = [
    ...tokens.map((t) => `missing: ${t.label}`),
    search && `matching "${search}"`,
  ].filter(Boolean)
  return (
    <div className="rl-c-filternote" role="status">
      <span>
        Showing <strong>{shown}</strong> of {total} {total === 1 ? noun[0] : noun[1]}
        {filter ? ` ${TONE_WORDS[filter]}` : ''}
        {only ? ` · ${only.label}` : ''}
        {parts.length ? ` · ${parts.join(' · ')}` : ''}
      </span>
      <Button size="sm" kind="navy" onClick={onClear}>
        Clear filter
      </Button>
    </div>
  )
}

/** A grid's rows in engagement groups, complete rows folded into "+ N complete" until asked for. */
export function GroupedRows<R extends { key: string; tone: Tone; group: string }>({
  rows,
  all,
  names,
  reports,
  colors,
  columns,
  narrowed,
  row,
  foldWords,
  foldComplete = false,
  openNone = false,
  inner,
}: {
  /** What is on no engagement starts open too (the match's review: it is work to do there). */
  openNone?: boolean
  /** An engagement's shown rows laid out in budget-line sections (budget-groups.tsx); `row` still lays out the rest. */
  inner?: (group: string, shown: R[], all: R[]) => ReactNode
  /** Complete rows start folded (the match's review steps: the focus is what needs work). */
  foldComplete?: boolean
  /** The rows the filters leave. */
  rows: R[]
  /** Every row of the grid: each engagement's "N of M complete" counts them all, whatever the filter. */
  all: R[]
  names: Map<string, string>
  reports: Map<string, string>
  colors: Map<string, string>
  columns: number
  narrowed: boolean
  row: (r: R) => ReactNode
  /** What the folded rows are: "fully proved" in an engagement, "settled" on none. */
  foldWords: (group: string) => string
}) {
  // Each engagement's group starts open with its complete rows shown, and what is on no engagement yet starts closed
  // (owner's decision, 2026-11-14); every group opens while a tile or a search narrows the rows. `flipped` holds the
  // groups the owner opened or closed against that, until the narrowing changes. `hid` holds groups whose complete
  // rows the owner hid.
  const [flipped, setFlipped] = useState<Set<string>>(new Set())
  useEffect(() => setFlipped(new Set()), [narrowed])
  const [hid, setHid] = useState<Set<string>>(new Set())
  const flip = (set: Set<string>, id: string) => {
    const n = new Set(set)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  }
  return (
    <tbody>
      {grouped(rows, names).map((g) => {
        const mine = all.filter((r) => r.group === g.id)
        const done = mine.filter((r) => r.tone === 'green')
        const closedFirst = !narrowed && !openNone && g.id === NO_ENGAGEMENT
        const isClosed = closedFirst !== flipped.has(g.id)
        const unfolded = narrowed || foldComplete === hid.has(g.id)
        const shown = unfolded ? g.rows : g.rows.filter((r) => r.tone !== 'green')
        const greens = g.rows.filter((r) => r.tone === 'green').length
        const report = reports.get(g.id)
        return (
          <Fragment key={g.id || 'none'}>
            {/* The row folds on a click; the keyboard and a screen reader use the name's button (#118). */}
            <tr
              className={`wpd-group${g.id === NO_ENGAGEMENT ? ' wpd-group-none' : ''}`}
              onClick={(e) => {
                // A click on the row folds the group; its link still opens the month.
                if ((e.target as HTMLElement).closest('a')) return
                setFlipped(flip(flipped, g.id))
              }}
            >
              <td colSpan={columns}>
                {g.id !== NO_ENGAGEMENT && (
                  <span className="wpd-group-end">
                    {done.length === mine.length ? (
                      <Chip tone="ok" fill>
                        ✓ Complete
                      </Chip>
                    ) : report ? (
                      <Link to={`/reports/${report}`}>View Month&apos;s Financial →</Link>
                    ) : null}
                  </span>
                )}
                <button
                  type="button"
                  className="wpd-group-name"
                  aria-expanded={!isClosed}
                  onClick={(e) => {
                    e.stopPropagation()
                    setFlipped(flip(flipped, g.id))
                  }}
                >
                  <span className="wpd-group-caret" aria-hidden>
                    {isClosed ? '▸' : '▾'}
                  </span>
                  {g.id !== NO_ENGAGEMENT && <EngagementMark color={colorOf(colors, g.id)} />}
                  {g.name}
                  <span className="wpd-group-meta">
                    {' '}
                    ·{' '}
                    {g.id !== NO_ENGAGEMENT
                      ? `${done.length} of ${mine.length} complete`
                      : `${mine.length} ${mine.length === 1 ? 'row' : 'rows'}`}
                  </span>
                </button>
              </td>
            </tr>
            {!isClosed &&
              (inner && g.id !== NO_ENGAGEMENT
                ? inner(g.id, shown, mine)
                : shown.map((r) => <Fragment key={r.key}>{row(r)}</Fragment>))}
            {!isClosed && greens > 0 && !narrowed && (
              <tr className="wpd-fold">
                <td colSpan={columns}>
                  <button
                    type="button"
                    className="wpd-linkbtn"
                    aria-expanded={unfolded}
                    onClick={() => setHid(flip(hid, g.id))}
                  >
                    {unfolded
                      ? `− Hide ${greens} ${foldWords(g.id)}`
                      : `+ ${greens} ${foldWords(g.id)}`}
                  </button>
                </td>
              </tr>
            )}
          </Fragment>
        )
      })}
    </tbody>
  )
}

/**
 * A row's alerts as the month page's checks: "see 1 check" under the proofs, each an ATTENTION pill with its words,
 * opened by a click or by the Needs attention tile.
 */
function Alerts({ alerts, open }: { alerts: string[]; open: boolean }) {
  const [mine, setMine] = useState(false)
  if (!alerts.length) return null
  const shown = open || mine
  return (
    <>
      <button
        type="button"
        className="rl-c-seechecks rl-c-seechecks-attention"
        aria-expanded={shown}
        onClick={() => setMine(!shown)}
      >
        {shown ? 'hide' : 'see'} {alerts.length} {alerts.length === 1 ? 'check' : 'checks'}
      </button>
      <ul className="rl-c-rowchecks" hidden={!shown}>
        {alerts.map((a, n) => (
          <li key={n}>
            <Chip tone="warn" fill className="rl-c-chip-caution">
              attention
            </Chip>
            <span>{a}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

/** Each row keeps its own "see checks"; the red and yellow tiles open them all, as on the month page. */
function useRowChecks(filter: Tone | null) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  return {
    isOpen: (key: string) => filter === 'red' || filter === 'yellow' || open.has(key),
    toggle: (key: string) =>
      setOpen((o) => {
        const n = new Set(o)
        if (n.has(key)) n.delete(key)
        else n.add(key)
        return n
      }),
  }
}

/** The engagement month a group's rows are from, for its budget lines' order and names. */
const monthOf = (rows: { kind: string; r?: unknown }[]) =>
  (rows.find((x) => x.kind === 'month')?.r as ReportDetail | undefined) ?? null

const missingField = (purposes: DocumentPurpose[]): FieldChoices => ({
  field: 'missing',
  hint: 'missing proof',
  options: purposes.map((x) => ({ value: x, label: DOCUMENT_PURPOSE_LABELS[x] })),
})

/**
 * Expenses & Proof (owner's decision, 2026-11-14): each engagement month's expenses, the month page's own rows, by
 * engagement; then the receipts matched to no bill and the books' lines on no engagement.
 */
export function ExpensesGrid({
  workspaceId,
  onExpenses,
  data,
  months,
  edit,
  rows,
  filter,
  only,
  onFilter,
  colors,
  reports,
  onOpen,
}: {
  workspaceId: string
  /** Owners: a possible duplicate kept or left out, and the month's expenses worked out again. */
  onExpenses?: (expenses: WorkspaceExpensesDto) => void
  data: WorkspaceExpensesDto | null
  months: ReportDetail[] | null
  /** A month row's edit, attach and remove: the month page's own dialogs. */
  edit: RowEditing['forMonth']
  rows: ExpenseRow[]
  filter: Tone | null
  /** The rows an action asked for; `onFilter` clears them too. */
  only: GridOnly | null
  onFilter: (t: Tone | null) => void
  colors: Map<string, string>
  reports: Map<string, string>
  /** Opens Expense matching, where every expense's proof is found and chosen. */
  onOpen?: () => void
}) {
  const fields: FieldChoices[] = [missingField(['invoice', 'payment', 'allocation'])]
  const f = useGridFilter(
    rows,
    filter,
    only,
    fields,
    (r) =>
      r.kind === 'month'
        ? `${r.e.vendor} ${r.e.itemNumber} ${r.e.memo} ${r.e.account ?? ''} ${r.r.engagement.name} ${r.e.totalCost} ${r.e.allocatedAmount}`
        : r.kind === 'receipt'
          ? `${r.r.vendor ?? ''} ${r.r.fileName} ${r.r.amount?.toFixed(2) ?? ''}`
          : `${r.l.vendor} ${r.l.description} ${r.l.budgetLineName ?? ''} ${r.l.amount.toFixed(2)}`,
    (r) => (r.kind === 'month' ? r.missing : [])
  )
  const checks = useRowChecks(filter)
  const expenseLine = (r: ExpenseRow) =>
    r.kind === 'month' ? (r.e.budgetLineId ?? NO_LINE) : OTHER_LINE
  const expenseRow = (r: ExpenseRow) =>
    r.kind === 'month' ? (
      <MonthExpenseRow
        r={r.r}
        e={r.e}
        checksOpen={checks.isOpen(r.key)}
        onToggleChecks={() => checks.toggle(r.key)}
        onAdd={(purpose) => edit(r.r).attach(r.e, purpose)}
        act={edit(r.r)}
        actions
        end={r.r.can.edit ? undefined : null}
      />
    ) : (
      <ExpenseLine
        r={r}
        onOpen={onOpen}
        checks={filter === 'yellow'}
        workspaceId={workspaceId}
        period={data?.period ?? ''}
        onExpenses={onExpenses}
      />
    )
  const names = new Map<string, string>([
    ...(data?.engagements ?? []).map((e) => [e.id, e.name] as [string, string]),
    ...(months ?? []).map((m) => [m.engagement.id, m.engagement.name] as [string, string]),
  ])
  const clear = () => {
    onFilter(null)
    f.setTokens([])
    f.setText('')
  }
  return (
    <Card
      title="Expenses & Proof"
      aside={
        onOpen && data?.file ? (
          <Button kind="navy" onClick={onOpen}>
            Expense matching
          </Button>
        ) : undefined
      }
    >
      <div className="grid gap-3">
        <p className="rl-c-sectionnote">
          Invoice, evidence of payment and, on a shared cost, the allocation worksheet for each
          expense.
        </p>
        {!months ? (
          <PlaceholderRows />
        ) : (
          <>
            <FilterBar
              fields={fields}
              tokens={f.tokens}
              onTokens={f.setTokens}
              text={f.text}
              onText={f.setText}
              pinned={pinnedBy(filter, only, () => onFilter(null))}
              placeholder="Search vendor, item, memo or amount · type missing:"
            />
            <GridNote
              shown={f.shown.length}
              total={rows.length}
              noun={['expense', 'expenses']}
              filter={filter}
              only={only}
              tokens={f.tokens}
              search={f.search}
              onClear={clear}
            />
            {rows.length === 0 ? (
              <Empty>No expenses for {data ? periodLabel(data.period) : 'this month'} yet.</Empty>
            ) : f.shown.length === 0 ? (
              <Empty>No expense matches this filter.</Empty>
            ) : (
              <div className="aud-tablewrap wpd-recwrap">
                <table className="aud-table wpd-recgrid">
                  <thead>
                    <ExpenseHead actions />
                  </thead>
                  <GroupedRows
                    rows={f.shown}
                    all={rows}
                    names={names}
                    reports={reports}
                    colors={colors}
                    columns={7}
                    narrowed={f.narrowed}
                    foldWords={(g) => (g === NO_ENGAGEMENT ? 'settled' : 'fully proved')}
                    row={expenseRow}
                    inner={(_g, shown, mine) => (
                      <LineSections
                        groups={lineGroups(monthOf(mine), shown, mine, expenseLine)}
                        columns={7}
                        noun={['expense', 'expenses']}
                        amountOf={(r) => (r.kind === 'month' ? r.e.allocatedAmount : 0)}
                        provedOf={(r) => r.kind === 'month' && r.missing.length === 0}
                        excludedOf={(r) => r.kind === 'month' && r.e.excludedFromGrant}
                        rowKey={(r) => r.key}
                        render={expenseRow}
                      />
                    )}
                  />
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  )
}

/** A row the month page doesn't have: a receipt matched to no bill, or a books line on no engagement. */
function ExpenseLine({
  r,
  onOpen,
  checks,
  workspaceId,
  period,
  onExpenses,
}: {
  r: Exclude<ExpenseRow, { kind: 'month' }>
  onOpen?: () => void
  checks: boolean
  workspaceId: string
  /** The month whose books were uploaded. */
  period: string
  onExpenses?: (expenses: WorkspaceExpensesDto) => void
}) {
  if (r.kind === 'receipt')
    return (
      <tr>
        <td className="whitespace-nowrap">
          <span className="aud-table-sub">{r.r.date ?? ''}</span>
        </td>
        <td>
          <span className="font-semibold">{r.r.vendor ?? 'Receipt'}</span>
          <span className="aud-table-sub">{r.r.fileName}</span>
        </td>
        <td></td>
        <td className="aud-num">{r.r.amount === null ? '' : money(r.r.amount)}</td>
        <td className="aud-num"></td>
        <td>
          <div className="flex flex-wrap gap-1">
            <Chip tone="muted">Receipt</Chip>
          </div>
          <Alerts
            alerts={['This receipt is matched to no expense from the books.']}
            open={checks}
          />
        </td>
        <td className="aud-num whitespace-nowrap">
          {onOpen && (
            <button type="button" className="wpd-linkbtn" onClick={onOpen}>
              Match it →
            </button>
          )}
        </td>
      </tr>
    )
  const l = r.l
  return (
    <tr>
      <td className="whitespace-nowrap">
        <span className="aud-mono font-semibold">{l.transactionId}</span>
        <span className="aud-table-sub">{l.date}</span>
      </td>
      <td>
        <span className="font-semibold">{l.vendor || 'No vendor'}</span>
        <span className="aud-table-sub">
          {l.description}
          {l.account ? ` · ${l.account}` : ''}
        </span>
      </td>
      <td>{l.budgetLineName ?? ''}</td>
      <td className="aud-num">{money(l.amount)}</td>
      <td className="aud-num"></td>
      <td>
        {l.status === 'possible-duplicate' ? (
          <BooksDuplicate
            workspaceId={workspaceId}
            period={period}
            line={l}
            onChanged={onExpenses}
          />
        ) : r.tone === 'yellow' ? (
          <Alerts alerts={[BOOKS_LINE_STATUS_LABELS[l.status]]} open={checks} />
        ) : (
          <Chip tone="muted">{BOOKS_LINE_STATUS_LABELS[l.status]}</Chip>
        )}
      </td>
      <td></td>
    </tr>
  )
}

/**
 * Payroll & Proof (owner's decision, 2026-11-14): every engagement's payroll items by engagement, each with its proofs,
 * and a run whose expenses differ from the payroll files in its engagement; then the pays and people in the files on
 * no item yet, the decisions dropped with their files, and the pays marked not grant-funded (settled, folded).
 */
export function PayrollGrid({
  workspaceId,
  data,
  months,
  edit,
  rows,
  filter,
  only,
  onFilter,
  colors,
  reports,
  action,
}: {
  workspaceId: string
  data: PayrollReconciliationDto
  months: ReportDetail[]
  edit: RowEditing['forMonth']
  rows: PayRow[]
  filter: Tone | null
  /** The rows an action asked for; `onFilter` clears them too. */
  only: GridOnly | null
  onFilter: (t: Tone | null) => void
  colors: Map<string, string>
  reports: Map<string, string>
  action?: (p: PayLineDto) => ReactNode
}) {
  const fields: FieldChoices[] = [missingField(['timesheet', 'register', 'payment', 'allocation'])]
  const f = useGridFilter(rows, filter, only, fields, payText, (r) =>
    r.kind === 'month' ? r.missing : []
  )
  const checks = useRowChecks(filter)
  const payLine = (r: PayRow) =>
    r.kind !== 'month'
      ? OTHER_LINE
      : r.row.kind === 'wex'
        ? WEX_LINE
        : (r.row.e.budgetLineId ?? NO_LINE)
  const payrollRow = (r: PayRow) =>
    r.kind === 'month' ? (
      <MonthPayrollRow
        r={r.r}
        row={r.row}
        checksOpen={checks.isOpen(r.key)}
        onToggleChecks={() => checks.toggle(r.key)}
        onAdd={(purpose) => addPayrollProof(r.r, edit(r.r), r.row, purpose)}
        act={edit(r.r)}
        actions
        end={r.r.can.edit ? undefined : null}
      />
    ) : (
      <PayrollLine r={r} workspaceId={workspaceId} action={action} checks={filter === 'yellow'} />
    )
  const names = new Map<string, string>()
  for (const i of data.items) names.set(i.item.engagementId, i.item.engagementName)
  for (const r of data.books) names.set(r.engagementId, r.engagementName)
  for (const m of months) names.set(m.engagement.id, m.engagement.name)
  const clear = () => {
    onFilter(null)
    f.setTokens([])
    f.setText('')
  }
  const notImported = data.booksNotImported ?? []
  return (
    <Card title="Payroll & Proof">
      <div className="grid gap-3">
        <p className="rl-c-sectionnote">
          Timesheet, payroll register and evidence of payment for each payroll line and each
          participant paid.
        </p>
        {notImported.length > 0 && (
          <p className="text-sm text-soft">
            Expenses for {periodLabel(data.period)} not imported yet for{' '}
            {notImported.map((m) => m.engagementName).join(', ')}: import them to check them against
            payroll.
          </p>
        )}
        <FilterBar
          fields={fields}
          tokens={f.tokens}
          onTokens={f.setTokens}
          text={f.text}
          onText={f.setText}
          pinned={pinnedBy(filter, only, () => onFilter(null))}
          placeholder="Search name, engagement, file or amount · type missing:"
        />
        <GridNote
          shown={f.shown.length}
          total={rows.length}
          noun={['payroll row', 'payroll rows']}
          filter={filter}
          only={only}
          tokens={f.tokens}
          search={f.search}
          onClear={clear}
        />
        {rows.length === 0 ? (
          <Empty>No payroll this month.</Empty>
        ) : f.shown.length === 0 ? (
          <Empty>No payroll row matches this filter.</Empty>
        ) : (
          <div className="aud-tablewrap wpd-recwrap">
            <table className="aud-table wpd-recgrid">
              <thead>
                <PayrollHead actions />
              </thead>
              <GroupedRows
                rows={f.shown}
                all={rows}
                names={names}
                reports={reports}
                colors={colors}
                columns={5}
                narrowed={f.narrowed}
                foldWords={(g) => (g === NO_ENGAGEMENT ? 'settled' : 'fully proved')}
                inner={(_g, shown, mine) => (
                  <LineSections
                    groups={lineGroups(monthOf(mine), shown, mine, payLine)}
                    columns={5}
                    noun={['payroll row', 'payroll rows']}
                    amountOf={(r) =>
                      r.kind !== 'month'
                        ? 0
                        : r.row.kind === 'expense'
                          ? r.row.e.allocatedAmount
                          : r.row.w.grossAmount
                    }
                    provedOf={(r) => r.kind === 'month' && r.missing.length === 0}
                    rowKey={(r) => r.key}
                    render={payrollRow}
                  />
                )}
                row={payrollRow}
              />
            </table>
          </div>
        )}
      </div>
    </Card>
  )
}

/** What the payroll grid's search reads: names, engagement, file, amount. */
function payText(r: PayRow) {
  switch (r.kind) {
    case 'month':
      return r.row.kind === 'expense'
        ? `${r.row.e.vendor} ${r.row.e.itemNumber} ${r.row.e.memo} ${r.r.engagement.name} ${r.row.e.allocatedAmount}`
        : `${r.row.w.participantName} ${r.row.w.participantNumber} ${r.r.engagement.name} ${r.row.w.grossAmount}`
    case 'pay':
      return `${r.p.named ?? ''} ${r.p.mark?.text ?? ''} ${r.p.fileName} ${r.p.staff?.name ?? ''} ${r.p.item?.engagementName ?? ''}`
    case 'staff':
      return r.s.name
    case 'two':
      return `${r.t.message} ${r.t.engagementName}`
    case 'dropped':
      return r.d.fileName
    case 'run':
      return `${r.r.engagementName} ${PAYROLL_BUDGET_KIND_LABELS[r.r.kind]} ${r.r.books ?? ''} ${r.r.files ?? ''}`
  }
}

function PayrollLine({
  r,
  workspaceId,
  action,
  checks,
}: {
  r: Exclude<PayRow, { kind: 'month' }>
  workspaceId: string
  action?: (p: PayLineDto) => ReactNode
  checks: boolean
}) {
  switch (r.kind) {
    case 'pay': {
      const p = r.p
      return (
        <tr>
          <td>
            {/* Whose pay it is; the date and amount columns carry what the line says. */}
            <span className="font-semibold">{p.named ?? p.staff?.name ?? p.fileName}</span>
            {!p.mark && <span className="aud-table-sub">The whole file (scanned)</span>}
            {p.notFunded && (
              <span className="aud-table-sub">
                “{p.notFunded.reason}” · {p.notFunded.by}, {shortDate(p.notFunded.at)}
              </span>
            )}
          </td>
          <td className="whitespace-nowrap">{p.payDate ? shortDate(p.payDate) : '—'}</td>
          <td className="aud-num font-semibold">{p.amount != null ? money(p.amount) : ''}</td>
          <td>
            <span className="flex flex-wrap gap-1">
              <span className="wpd-file">
                {p.fileName}
                {p.mark ? `, page ${p.mark.page}` : ''}
              </span>
              {p.state === 'not-funded' && (
                <Chip tone="muted">🚫 {PAY_LINE_STATE_LABELS[p.state]}</Chip>
              )}
            </span>
            <Alerts
              alerts={[
                ...(p.state === 'not-funded'
                  ? []
                  : p.state === 'guessed' && p.item
                    ? [
                        `Guessed: ${p.item.engagementName}, ${p.item.title}. Confirm it or choose another.`,
                      ]
                    : [PAY_LINE_STATE_LABELS[p.state]]),
                ...p.flags.map((x) => PAY_LINE_FLAG_LABELS[x]),
              ]}
              open={checks}
            />
          </td>
          <td className="wpd-act">{action?.(p) ?? null}</td>
        </tr>
      )
    }
    case 'staff':
      return (
        <tr>
          <td>
            <span className="font-semibold">{r.s.name}</span>
            <span className="aud-table-sub">
              {r.s.charged !== null
                ? 'Charged to the grant in payroll details, on no engagement'
                : 'Paid in the files, charged to no grant'}
            </span>
          </td>
          <td className="whitespace-nowrap">—</td>
          <td className="aud-num font-semibold">{money((r.s.charged ?? r.s.paid)!)}</td>
          <td>
            {r.s.charged !== null ? (
              <Alerts
                alerts={['Charged to the grant but on no engagement: tag them to one.']}
                open={checks}
              />
            ) : (
              <Chip tone="muted">Not grant-funded</Chip>
            )}
          </td>
          <td className="whitespace-nowrap">
            {r.s.charged !== null && (
              <Link to={`/workspaces/${workspaceId}/people#staff`}>Tag to an engagement →</Link>
            )}
          </td>
        </tr>
      )
    case 'two':
      return (
        <tr>
          <td>
            <span className="font-semibold">{r.t.title}</span>
          </td>
          <td className="whitespace-nowrap">—</td>
          <td className="aud-num"></td>
          <td>
            <Alerts alerts={[r.t.message]} open={checks} />
          </td>
          <td className="whitespace-nowrap">
            <Link to={`/reports/${r.t.reportId}`}>View Month&apos;s Financial →</Link>
          </td>
        </tr>
      )
    case 'dropped':
      return (
        <tr>
          <td>
            <span className="font-semibold">{r.d.fileName}</span>
            <span className="aud-table-sub">{kindWord(r.d.kind)}</span>
          </td>
          <td className="whitespace-nowrap">{r.d.at ? shortDate(r.d.at) : '—'}</td>
          <td className="aud-num"></td>
          <td>
            <Alerts alerts={['A decision was dropped with its file.']} open={checks} />
          </td>
          <td></td>
        </tr>
      )
    case 'run': {
      const diff = r.r.books !== null && r.r.files !== null ? r.r.files - r.r.books : null
      return (
        <tr>
          <td>
            <span className="font-semibold">
              {PAYROLL_BUDGET_KIND_LABELS[r.r.kind]}, run paid {shortDate(r.r.date)}
            </span>
            <span className="aud-table-sub">
              Expenses {r.r.books === null ? 'none' : money(r.r.books)} · payroll files{' '}
              {r.r.files === null ? 'none' : money(r.r.files)}
            </span>
          </td>
          <td className="whitespace-nowrap">{shortDate(r.r.date)}</td>
          <td className="aud-num font-semibold">
            {diff === null ? '' : `${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}`}
          </td>
          <td>
            <Alerts
              alerts={[
                `${
                  r.r.books === null
                    ? 'Not in the expenses from the books.'
                    : r.r.files === null
                      ? 'Not in the payroll files.'
                      : 'The expenses from the books differ from the payroll files.'
                } Correct it in your accounting system, then import the month again.`,
              ]}
              open={checks}
            />
          </td>
          <td className="whitespace-nowrap">
            <Link to={`/reports/${r.r.reportId}`}>View Month&apos;s Financial →</Link>
          </td>
        </tr>
      )
    }
  }
}
