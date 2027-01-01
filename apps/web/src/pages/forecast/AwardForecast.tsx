import { workspacePath } from '@/nav/places'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  FORECAST_MIN_MONTHS,
  awardForecast,
  cents,
  draftExplanation,
  monthsBetween,
  planToDate,
  type ExplanationMonth,
  type ForecastData,
  type ForecastResult,
  type SpendPlanData,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { useDataChanged } from '@/hooks/useChanged'
import { Button, Chip, Empty, ErrorNote, Modal, Tile } from '@/components/ui'
import { ForecastChip } from '@/components/ForecastChip'
import { ProgressBars } from '@/components/ProgressBars'
import { Placeholder } from '@/components/Placeholder'
import { SpendingLine } from '@/components/SpendingLine'
import { money, periodLabel, shortDate } from '@/lib/format'
import { forecastCsv, matchesTransaction, safeFileName, shortMonth } from '@/lib/forecast'
import { ExplanationsHead, WhyBox } from './Explanations'
import { SpendPlanModal } from './SpendPlanModal'
import './forecast.css'

type Row = ForecastResult & {
  id: string
  name: string
  byMonth: number[]
  openByMonth?: number[]
  openExpected?: number[]
  plan?: SpendPlanData | null
}

/**
 * Burn rate and forecast (#97): the whole award and each budget line, projected to the end of the award at the pace of
 * the closed and submitted months, with what the open months have charged. On the engagement's Budget tab; owners and bookkeepers only.
 */
export function AwardForecast({ id, month }: { id: string; month: string | null }) {
  const api = useApi()
  const {
    data: d,
    error,
    status,
    setData,
  } = useLoad<ForecastData>(
    `/engagements/${id}/forecast${month ? `?month=${encodeURIComponent(month)}` : ''}`
  )
  const [view, setView] = useState<'progress' | 'line'>('progress')
  const [open, setOpen] = useState<string | null>(null)
  // The line whose spend plan is open in its popup (#233), and the line just saved, whose rows flash once.
  const [planning, setPlanning] = useState<string | null>(null)
  const [justSaved, setJustSaved] = useState<{ id: string; n: number } | null>(null)
  // The explanations as the person's last action left them (#115): each action answers with the month's explanations.
  const [explained, setExplained] = useState<ExplanationMonth | null>(null)
  // The budget is changed beside it, which can also send closed months back to a draft.
  useDataChanged(() => {
    const q = new URLSearchParams({ again: '1', ...(month ? { month } : {}) })
    void api
      .get<ForecastData>(`/engagements/${id}/forecast?${q}`)
      .then((next) => {
        setData(next)
        setExplained(null)
      })
      .catch(() => undefined)
  })
  const f = useMemo(() => (d ? awardForecast(d) : null), [d])

  if (status === 404) return <Empty>Not found.</Empty>
  if (error) return <ErrorNote message={error} />
  if (!d || !f) return <Placeholder cards={2} title={false} />

  const e = d.engagement
  const explain = explained ?? d.explain
  const last = d.counted[d.counted.length - 1]
  const end = e.periodEnd ? shortDate(e.periodEnd) : ''
  const rows: Row[] = f.lines
  const watch = rows.filter((l) => l.status === 'over' || l.status === 'under')
  const total: Row = { ...f.total, id: 'all', name: 'Whole award', byMonth: [] }
  // A line opens when it has rows behind it, even if they net to nothing (a refund against a charge).
  const withRows = new Set(d.transactions.map((t) => t.budgetLineId))
  const canOpen = (lineId: string) =>
    lineId === 'all' ? d.transactions.length > 0 : withRows.has(lineId)
  const openRow = open === 'all' ? total : rows.find((l) => l.id === open)
  // No counted month yet: no pace either (the page says "Not enough data yet").
  const pace =
    f.monthsTotal && last
      ? Math.min(1, Math.max(0, monthsBetween(e.periodStart!.slice(0, 7), last) / f.monthsTotal))
      : 0
  const countedWords = d.counted.length
    ? `${shortMonth(d.counted[0])}–${shortMonth(last)}`
    : 'none yet'
  // The app's draft is written as of the month explained: its months and transactions up to then.
  const upTo = explain ? d.counted.filter((p) => p <= explain.period).length : d.counted.length
  const asOf = {
    engagement: d.engagement,
    counted: d.counted.slice(0, upTo),
    transactions: d.transactions.filter(
      (t) => d.counted.includes(t.period) && (!explain || t.period <= explain.period)
    ),
  }
  // A line's spend plan (#233): what each month to come expects, where it should be by now, and its chip and link.
  const expectOf = (r: Row) => {
    if (!r.plan) return undefined
    const byMonth = new Map(r.plan.months.map((m, i) => [m, r.plan!.amounts[i]]))
    return (month: string) => byMonth.get(month) ?? 0
  }
  const anyPlan = rows.some((r) => r.plan)
  const usual = (r: Row) =>
    d.counted.length ? r.byMonth.reduce((t, v) => t + v, 0) / d.counted.length : 0
  // Its button opens the line's spend plan over the page; a saved plan replaces its forecast, and says so.
  const planOf = (l: Row) => (
    <span className="sp-line">
      {l.plan && <span className="sp-from">From your plan</span>}
      {l.plan?.scaled && (
        <span className="fc-sub">Plan scaled to the new amount, until the plan is saved</span>
      )}
      <Button
        size="sm"
        kind="secondary"
        aria-label={`${l.name}: ${l.plan ? 'edit plan' : 'set a plan'}`}
        onClick={(ev) => {
          ev.stopPropagation()
          setPlanning(l.id)
        }}
      >
        {l.plan ? 'Edit plan' : 'Set a plan'}
      </Button>
    </span>
  )
  const planLine = planning ? d.lines.find((l) => l.id === planning) : undefined
  const whyOf = (row: {
    id: string
    name: string
    budget: number
    byMonth: number[]
    plan?: SpendPlanData | null
  }) => {
    const line = explain?.lines.find((l) => l.budgetLineId === row.id)
    // A submitted month shows only what printed: a line it never explained gets no box.
    return explain && line && (explain.editable || line.confirmedAt) ? (
      <WhyBox
        engagementId={e.id}
        lineName={row.name}
        explain={explain}
        line={line}
        draft={draftExplanation(asOf, { ...row, byMonth: row.byMonth.slice(0, upTo) })}
        onChange={setExplained}
      />
    ) : null
  }

  return (
    <div>
      <p className="aud-sub !mt-0 mb-3">
        {d.counted.length} of {f.monthsTotal || '?'} months closed.{' '}
        <Link to={workspacePath(e.workspaceId, 'budgets')}>Every engagement&apos;s burn rate</Link>
      </p>

      {f.notReady ? (
        <section className="aud-card">
          <div className="aud-card-body">
            <p className="font-bold text-navy">Not enough data yet</p>
            <p className="text-soft">
              {f.notReady === 'no-dates'
                ? "Add the award's start and end dates to the engagement to see a forecast."
                : `A forecast needs at least ${FORECAST_MIN_MONTHS} months that are closed or submitted. ${d.counted.length} so far.`}
            </p>
            {/* No forecast yet, but a closed month's budget lines are still explained for its form (#115). */}
            {explain && (
              <div className="fc-explain-early">
                <ExplanationsHead explain={explain} />
                {d.lines.map((l) => (
                  <div key={l.id} className="fc-explain-row">
                    <p className="font-bold text-navy">{l.name}</p>
                    {whyOf(l)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : (
        <>
          <div className="fc-tiles">
            <Tile
              label="Burn rate"
              value={f.total.rate == null ? '—' : money(f.total.rate)}
              note={
                f.total.rate == null
                  ? f.total.spent > 0
                    ? 'Nothing spent in the closed months'
                    : 'No spending yet'
                  : `a month, average of ${countedWords}`
              }
            />
            <Tile
              label="Spent to date"
              value={money(f.total.spent)}
              note={`of ${money(f.total.budget)} approved`}
            />
            <Tile
              label={`Projected at ${end}`}
              // No burn rate (spending nets to nothing): no projection either, never a $0 one.
              value={f.total.projected == null ? '—' : money(f.total.projected)}
              warn={f.total.status === 'over'}
              note={
                f.total.left == null
                  ? 'No spending yet'
                  : f.total.left >= 0
                    ? `${money(f.total.left)} left`
                    : `${money(-f.total.left)} over`
              }
            />
            <Tile
              label="Lines to watch"
              value={watch.length}
              warn={rows.some((l) => l.status === 'over')}
              note={`${rows.filter((l) => l.status === 'over').length} runs out early · ${rows.filter((l) => l.status === 'under').length} underspend`}
            />
          </div>

          <section className="aud-card">
            <header className="aud-card-head fc-vis-head">
              <h2 className="aud-card-title">Where the money is going</h2>
              <div className="fc-seg" role="group" aria-label="Show as">
                <button
                  type="button"
                  aria-pressed={view === 'progress'}
                  onClick={() => setView('progress')}
                >
                  Progress chart
                </button>
                <button
                  type="button"
                  aria-pressed={view === 'line'}
                  onClick={() => setView('line')}
                >
                  Line chart
                </button>
              </div>
            </header>
            <div className="aud-card-body">
              {view === 'progress' && explain && <ExplanationsHead explain={explain} />}
              {view === 'progress' ? (
                <ProgressBars
                  rows={rows.map((l) => ({
                    id: l.id,
                    name: l.name,
                    sub: `${money(l.budget)} approved`,
                    budget: l.budget,
                    spent: l.spent,
                    open: cents((l.openByMonth ?? []).reduce((t, v) => t + v, 0)),
                    pace,
                    planned: l.plan && last ? planToDate(l.plan, last) : null,
                    plan: planOf(l),
                    forecast: { ...l, end },
                    below: whyOf(l),
                  }))}
                  projectedLabel={`Projected to ${end}`}
                  openLabel="View transactions"
                  canOpen={canOpen}
                  onOpen={setOpen}
                />
              ) : (
                <SpendingLine
                  series={[
                    {
                      ...total,
                      byMonth: d.counted.map((_, i) =>
                        rows.reduce((t, r) => t + (r.byMonth[i] ?? 0), 0)
                      ),
                      openByMonth: (d.open ?? []).map((_, i) =>
                        rows.reduce((t, r) => t + (r.openByMonth?.[i] ?? 0), 0)
                      ),
                      // As its forecast counts it: each line's own charge or usual month (or plan), whichever is higher.
                      openExpected: (d.open ?? []).map((m, i) =>
                        rows.reduce(
                          (t, r) =>
                            t + Math.max(expectOf(r)?.(m) ?? r.rate ?? 0, r.openByMonth?.[i] ?? 0),
                          0
                        )
                      ),
                      // With a plan on any line, each month to come is its lines' own months added up.
                      expectAll: anyPlan
                        ? (m: string) =>
                            rows.reduce((t, r) => t + (expectOf(r)?.(m) ?? usual(r)), 0)
                        : undefined,
                    },
                    ...rows,
                  ].map((r) => ({
                    id: r.id,
                    name: r.name,
                    budget: r.budget,
                    start: e.periodStart!.slice(0, 7),
                    end: e.periodEnd!.slice(0, 7),
                    endDate: e.periodEnd!,
                    counted: d.counted,
                    byMonth: r.byMonth,
                    open: d.open,
                    openByMonth: r.openByMonth,
                    openExpected: r.openExpected,
                    expected: 'expectAll' in r ? r.expectAll : expectOf(r),
                    forecast: r,
                  }))}
                  openLabel="View transactions"
                  canOpen={canOpen}
                  onOpen={setOpen}
                />
              )}
            </div>
          </section>

          <section className="aud-card mt-5">
            <header className="aud-card-head">
              <h2 className="aud-card-title">Details by budget line</h2>
            </header>
            <div className="aud-card-body">
              <p className="aud-sub !mt-0 mb-3">Click a budget line to see its transactions.</p>
              <div className="aud-tablewrap">
                <table className="aud-table">
                  <thead>
                    <tr>
                      <th>Budget line</th>
                      <th className="aud-num">Approved</th>
                      <th className="aud-num">Spent</th>
                      <th className="aud-num">Burn rate</th>
                      <th className="aud-num">Projected at end</th>
                      <th className="aud-num">Left at end</th>
                      <th>Forecast</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...rows, total].map((l) => {
                      const click = canOpen(l.id)
                      return (
                        // The whole row opens on a click; the keyboard and a screen reader use the line's button.
                        <tr
                          key={
                            justSaved && (l.id === justSaved.id || l.id === 'all')
                              ? `${l.id}-${justSaved.n}`
                              : l.id
                          }
                          className={`${click ? 'fc-click' : ''} ${justSaved && (l.id === justSaved.id || l.id === 'all') ? 'sp-flashrow' : ''}`}
                          onClick={click ? () => setOpen(l.id) : undefined}
                        >
                          <td>
                            <b>{l.name}</b>
                          </td>
                          <td className="aud-num">{money(l.budget)}</td>
                          <td className="aud-num">{money(l.spent)}</td>
                          <td className="aud-num">
                            {l.rate == null ? '—' : `${money(l.rate)}/mo`}
                          </td>
                          <td className="aud-num">
                            {l.projected == null ? '—' : money(l.projected)}
                          </td>
                          <td className="aud-num">{l.left == null ? '—' : money(l.left)}</td>
                          <td>
                            <ForecastChip f={l} />
                            {l.plan && <span className="sp-from ml-2">From your plan</span>}
                          </td>
                          <td className="whitespace-nowrap">
                            {click && (
                              <button
                                type="button"
                                className="fc-more fc-btn"
                                aria-label={`${l.name}: view transactions`}
                                onClick={(ev) => {
                                  ev.stopPropagation()
                                  setOpen(l.id)
                                }}
                              >
                                View transactions ›
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <details className="fc-assume">
                <summary>How this is worked out</summary>
                {/* What each chip means, with an example of each (#97). */}
                <dl className="fc-chips">
                  <dt>
                    <Chip tone="danger">Runs out Apr 2027</Chip>
                  </dt>
                  <dd>
                    Projected to go over its approved amount. Flagged, and on the owner&apos;s Home
                    and Budgets.
                  </dd>
                  <dt>
                    <Chip tone="warn">Set to underspend by $5,520</Chip>
                  </dt>
                  <dd>
                    Projected to leave money at the end. Flagged, and on the owner&apos;s Home and
                    Budgets.
                  </dd>
                  <dt>
                    <Chip tone="ok">On track</Chip>
                  </dt>
                  <dd>Projected to spend its whole amount, to the cent.</dd>
                  <dt>
                    <Chip tone="muted">No spending yet</Chip>
                  </dt>
                  <dd>No burn rate yet.</dd>
                </dl>
                <ul>
                  <li>Spent to date is everything charged so far, open months included.</li>
                  <li>
                    Burn rate is what a line spent in its closed and submitted months (
                    {countedWords}) divided by how many there are ({d.counted.length}). A month
                    still open isn&apos;t averaged in, because it may be half entered.
                  </li>
                  <li>
                    An open month counts in the forecast as what is charged so far or a usual month,
                    whichever is higher.
                  </li>
                  <li>
                    The forecast assumes each line keeps spending at its burn rate until the award
                    ends ({f.monthsLeft} month{f.monthsLeft === 1 ? '' : 's'} left). A line with a
                    spend plan counts what its plan expects in each month instead.
                  </li>
                  <li>
                    Needs at least {FORECAST_MIN_MONTHS} closed or submitted months; before then the
                    page says "Not enough data yet".
                  </li>
                  <li>Approved amounts include saved budget modifications.</li>
                </ul>
              </details>
            </div>
          </section>
        </>
      )}
      {openRow && <TransactionsModal d={d} row={openRow} onClose={() => setOpen(null)} />}
      {planLine && (
        <SpendPlanModal
          key={planLine.id}
          d={d}
          line={planLine}
          onClose={() => setPlanning(null)}
          onSaved={(next) => {
            setData(next)
            setExplained(null)
            setPlanning(null)
            setJustSaved((x) => ({ id: planLine.id, n: (x?.n ?? 0) + 1 }))
          }}
        />
      )}
    </div>
  )
}

/** A line's transactions in every month so far, as the month page's grid lists them, with an export. */
function TransactionsModal({
  d,
  row,
  onClose,
}: {
  d: ForecastData
  row: Row
  onClose: () => void
}) {
  const all = row.id === 'all'
  const months = [...d.counted, ...(d.open ?? [])].sort()
  const names = new Map(d.lines.map((l) => [l.id, l.name]))
  const list = d.transactions.filter((t) => all || t.budgetLineId === row.id)
  const navigate = useNavigate()
  const [month, setMonth] = useState('')
  const [q, setQ] = useState('')
  const shown = list.filter((t) => (!month || t.period === month) && matchesTransaction(t, q))
  const sum = shown.reduce((t, x) => t + x.amount, 0)
  const exportCsv = () => {
    // The byte order mark tells a spreadsheet the file is UTF-8, so a payee's accents read right.
    const blob = new Blob(['\uFEFF', forecastCsv(shown, names)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${safeFileName(row.name)} transactions.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    // Released once the browser has started the download: some revoke too early if it is released at once.
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <Modal title={`${row.name}: transactions`} onClose={onClose} full>
      <div className="fc-tx-top">
        <p>
          {money(row.spent)} spent in {months.length} month{months.length === 1 ? '' : 's'}
          {!!d.open?.length && `, ${d.open.length} of them still open`}
          {row.rate != null && <> · {money(row.rate)} a month</>} · <ForecastChip f={row} />
        </p>
        <div className="fc-tx-tools">
          <select
            className="aud-input aud-select"
            aria-label="Month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          >
            <option value="">All months</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {periodLabel(m)}
              </option>
            ))}
          </select>
          <input
            className="aud-input"
            type="search"
            placeholder="Search item, payee or amount"
            aria-label="Search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button
            type="button"
            className="aud-btn aud-btn-navy"
            onClick={exportCsv}
            disabled={!shown.length}
          >
            Export CSV
          </button>
        </div>
      </div>
      {shown.length ? (
        <div className="fc-tx-scroll">
          <table className="aud-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Date</th>
                <th>Payee</th>
                {all && <th>Budget line</th>}
                <th className="aud-num">Charged</th>
                <th>Proof</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                // The whole row opens its month; the link inside stays for the keyboard and a new tab.
                <tr
                  key={t.key}
                  className="fc-click"
                  title={`Open ${periodLabel(t.period)}`}
                  onClick={(e) =>
                    e.metaKey || e.ctrlKey
                      ? window.open(`/reports/${t.reportId}`, '_blank', 'noopener')
                      : navigate(`/reports/${t.reportId}`)
                  }
                >
                  <td>
                    <Link
                      className="fc-link"
                      to={`/reports/${t.reportId}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {t.itemNumber ?? periodLabel(t.period)}
                    </Link>{' '}
                    {t.description}
                  </td>
                  <td className="whitespace-nowrap">{shortDate(t.date)}</td>
                  <td>{t.vendor}</td>
                  {all && <td>{t.budgetLineId ? names.get(t.budgetLineId) : 'No budget line'}</td>}
                  <td className="aud-num">{money(t.amount)}</td>
                  <td>
                    {t.files ? (
                      <Chip tone="ok">
                        ✓ {t.files} file{t.files === 1 ? '' : 's'}
                      </Chip>
                    ) : (
                      <Chip tone="muted">No file</Chip>
                    )}
                  </td>
                </tr>
              ))}
              <tr className="fc-tx-foot">
                <td colSpan={all ? 4 : 3}>
                  {shown.length} transaction{shown.length === 1 ? '' : 's'}
                </td>
                <td className="aud-num">{money(sum)}</td>
                <td></td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-soft">
          {list.length ? 'Nothing matches.' : 'No spending on this line yet.'}
        </p>
      )}
    </Modal>
  )
}
