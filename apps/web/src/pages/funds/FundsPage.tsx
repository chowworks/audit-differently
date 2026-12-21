import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AWARD_STATE_LABELS,
  cents,
  type AwardFunds,
  type AwardState,
  type EngagementSummary,
} from '@ad/types'
import { useMemberships } from '@/auth/memberships'
import { auditsIn } from '@/lib/auditor'
import { useLoad } from '@/hooks/useApi'
import { money, periodLabel } from '@/lib/format'
import { chipMoney } from '@/lib/forecast'
import { filterPortfolio, stateOf, type PortfolioFilter, type TileKey } from '@/lib/portfolio'
import {
  LOW_PERCENT,
  fundsRows,
  lowRows,
  monthsOf,
  stageTotals,
  type FundsMonth,
  type FundsRow,
} from '@/lib/funds'
import { Card, Empty, ErrorNote } from '@/components/ui'
import './funds.css'

const short = (period: string) => {
  const [y, m] = period.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  })
}
const pctText = (n: number) => `${n.toFixed(1)}%`
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Escape closes a chart's hover detail without moving the pointer (WCAG 1.4.13). */
function useEscape(setTip: (tip: null) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setTip(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setTip])
}

/** A card's heading names its chart for a screen reader; the eyebrow above shows the name on screen. */
const named = (name: string, title: string) => (
  <>
    <span className="sr-only">{name}: </span>
    {title}
  </>
)

/**
 * Funds and budgets (#90, D-02): what each award has left, its spending against its budget month by month, the award
 * dollars by stage and the awards nearly spent, all following the Overview's Award Name and Accountant. Owners and
 * bookkeepers only, as the burn rate is.
 */
export function FundsPage() {
  const [params, setParams] = useSearchParams()
  const filter: PortfolioFilter = {
    award: params.get('award') ?? '',
    accountant: params.get('accountant') ?? '',
  }
  const setFilter = (f: PortfolioFilter) =>
    setParams(
      {
        ...(f.award && { award: f.award }),
        ...(f.accountant && { accountant: f.accountant }),
      },
      { replace: true }
    )
  const list = useLoad<EngagementSummary[]>('/engagements')
  const funds = useLoad<AwardFunds[]>('/forecasts/funds')
  const memberships = useMemberships()
  const today = new Date()
  const working = (list.data ?? []).filter((c) => !auditsIn(memberships, c.workspaceId))
  const picked = filterPortfolio(working, filter)
  const rows = fundsRows(picked, funds.data ?? [], today)
  const accountants = [
    ...new Map(
      working.flatMap((c) => (c.accountant ? [[c.accountant.id, c.accountant]] : []))
    ).values(),
  ].sort((a, b) => a.email.localeCompare(b.email))
  const query = new URLSearchParams({
    ...(filter.award && { award: filter.award }),
    ...(filter.accountant && { accountant: filter.accountant }),
  }).toString()
  const loading = (list.loading && !list.data) || (funds.loading && !funds.data)

  return (
    <>
      <div className="ad-head">
        <div>
          <p className="ad-eyebrow">
            <Link to="/overview">Overview</Link> / Funds and budgets
          </p>
          <h1 className="ad-h1">Funds and budgets</h1>
          <p className="ad-sub">
            What each award has left, and how its spending compares with its budget.
          </p>
        </div>
        <div className="ad-actions ad-filters">
          <label>
            Award Name
            <select
              className="ad-input ad-select"
              value={filter.award}
              onChange={(e) => setFilter({ ...filter, award: e.target.value })}
            >
              <option value="">Every award</option>
              {working.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.number ?? '(no ID)'} · {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Accountant
            <select
              className="ad-input ad-select"
              value={filter.accountant}
              onChange={(e) => setFilter({ ...filter, accountant: e.target.value })}
            >
              <option value="">Every Accountant</option>
              <option value="none">Unassigned</option>
              {accountants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <ErrorNote message={list.error ?? funds.error} />
      <p className="sr-only" aria-live="polite">
        {loading ? 'Loading the charts…' : `Charts for ${plural(picked.length, 'award')}.`}
      </p>
      {loading ? (
        <Empty>Loading…</Empty>
      ) : (
        <div className="fd-page">
          <FundsChart rows={rows} picked={picked} today={today} />
          <ActualChart rows={rows} />
          <StageChart list={picked} today={today} query={query} />
          <LowTable rows={rows} />
        </div>
      )}
    </>
  )
}

/** Award funds remaining: one bar per award, approved budget minus spent, an overspent one below zero. */
function FundsChart({
  rows,
  picked,
  today,
}: {
  rows: FundsRow[]
  picked: EngagementSummary[]
  today: Date
}) {
  const [tip, setTip] = useState<string | null>(null)
  useEscape(setTip)
  const lo = Math.min(0, ...rows.map((r) => r.left))
  const hi = Math.max(0, ...rows.map((r) => r.left))
  const span = hi - lo || 1
  const zero = (-lo / span) * 100
  const total = cents(rows.reduce((t, r) => t + r.left, 0))
  // Awarded, with no approved budget yet: nothing to measure against.
  const noBudget = picked.filter(
    (c) => !rows.some((r) => r.c.id === c.id) && ['active', 'awarded'].includes(stateOf(c, today))
  ).length
  return (
    <Card
      eyebrow="Award funds remaining"
      title={named(
        'Award funds remaining',
        rows.length
          ? `${money(total)} left across ${plural(rows.length, 'award')}`
          : 'Nothing to show'
      )}
      aside={<span className="fd-note">Approved budget minus spent</span>}
    >
      {rows.length === 0 ? (
        <Empty>No active or awarded award with an approved budget matches the filters.</Empty>
      ) : (
        <ul className="fd-bars">
          {rows.map((r) => {
            const w = (Math.abs(r.left) / span) * 100
            const over = r.left < 0
            return (
              <li
                key={r.c.id}
                className="fd-bar-row"
                onMouseEnter={() => setTip(r.c.id)}
                onMouseLeave={() => setTip(null)}
              >
                <span className="fd-name">
                  <Link to={`/engagements/${r.c.id}/forecast`} title={r.c.name}>
                    {r.c.name}
                  </Link>
                  <small>{r.c.number ?? 'No ID yet'}</small>
                </span>
                <span className="fd-track">
                  <i className="fd-zero" style={{ left: `${zero}%` }} />
                  <i
                    className={`fd-bar ${over ? 'over' : ''}`}
                    style={{ left: `${over ? zero - w : zero}%`, width: `${w}%` }}
                  />
                  {tip === r.c.id && (
                    <span
                      className="fc-tip"
                      style={{ left: `${over ? zero - w / 2 : zero + w / 2}%`, top: 0 }}
                    >
                      <b>{r.c.name}</b>
                      {over ? `${money(-r.left)} over` : `${money(r.left)} left`} of{' '}
                      {money(r.budget)} ({pctText(r.pct)})
                      <br />
                      {money(r.spent)} spent
                    </span>
                  )}
                </span>
                <b className={`fd-amount ${over ? 'over' : ''}`}>
                  {over && <Warn />}
                  {chipMoney(r.left)}
                </b>
              </li>
            )
          })}
        </ul>
      )}
      <p className="fd-legend">
        <span>
          <i className="fd-key" /> Left to spend
        </span>
        <span>
          <Warn decorative /> Over budget, shown below zero
        </span>
        {noBudget > 0 && (
          <span>{plural(noBudget, 'award')} with no approved budget yet: not shown</span>
        )}
      </p>
      {rows.length > 0 && (
        <details className="fd-table">
          <summary>Show as a table</summary>
          <table className="ad-table">
            <thead>
              <tr>
                <th>Award</th>
                <th className="ad-num">Approved</th>
                <th className="ad-num">Spent</th>
                <th className="ad-num">Left</th>
                <th className="ad-num">Left %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.c.id}>
                  <td>{r.c.name}</td>
                  <td className="ad-num">{money(r.budget)}</td>
                  <td className="ad-num">{money(r.spent)}</td>
                  <td className="ad-num">{money(r.left)}</td>
                  <td className="ad-num">{pctText(r.pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </Card>
  )
}

/** Award actual vs budget: by month (each month's spending beside its even share) or to date (against an even pace). */
function ActualChart({ rows }: { rows: FundsRow[] }) {
  const [view, setView] = useState<'month' | 'date'>('month')
  const [tip, setTip] = useState<number | null>(null)
  useEscape(setTip)
  const { months, undated } = monthsOf(rows)
  const counted = months.filter((m) => m.spent != null)
  const spent = cents(counted.reduce((t, m) => t + (m.spent ?? 0), 0))
  const budget = cents(
    rows.filter((r) => r.c.periodStart && r.c.periodEnd).reduce((t, r) => t + r.budget, 0)
  )
  let a = 0
  let p = 0
  const toDate = months.map((m) => ({
    m,
    actual: m.spent == null ? null : (a = cents(a + m.spent)),
    pace: (p = cents(p + m.share)),
  }))
  return (
    <Card
      eyebrow="Award actual vs budget"
      title={named(
        'Award actual vs budget',
        months.length ? `${money(spent)} spent of ${money(budget)}` : 'Nothing to show'
      )}
      aside={
        <div className="fd-views" role="group" aria-label="How to show it">
          <button type="button" aria-pressed={view === 'month'} onClick={() => setView('month')}>
            By month
          </button>
          <button type="button" aria-pressed={view === 'date'} onClick={() => setView('date')}>
            To date
          </button>
        </div>
      }
    >
      {counted.length === 0 ? (
        <Empty>No closed or submitted month yet for the awards the filters pick.</Empty>
      ) : view === 'month' ? (
        <ByMonth months={counted} tip={tip} setTip={setTip} />
      ) : (
        <ToDate points={toDate} tip={tip} setTip={setTip} />
      )}
      <p className="fd-legend">
        {view === 'month' ? (
          <>
            <span>
              <i className="fd-key" /> Spent that month
            </span>
            <span>
              <i className="fd-key share" /> Budget for a month: the approved budget spread evenly
              over the award's months
            </span>
            <span>
              <Warn decorative /> Spent more than that month's share
            </span>
          </>
        ) : (
          <>
            <span>
              <i className="fd-key line" /> Spent to date: {money(spent)}
            </span>
            <span>
              <i className="fd-key dash" /> An even pace to the approved budget, {money(budget)}, at
              the award's end
            </span>
          </>
        )}
      </p>
      <p className="fd-note">
        Closed and submitted months only, as the burn rate counts them. There are no monthly
        budgets, so a month's budget is its even share.
        {undated > 0 && ` ${plural(undated, 'award')} with no start or end date left out.`}
      </p>
      {counted.length > 0 && (
        <details className="fd-table">
          <summary>Show as a table</summary>
          <table className="ad-table">
            <thead>
              <tr>
                <th>Month</th>
                <th className="ad-num">Budget for the month</th>
                <th className="ad-num">Spent</th>
                <th className="ad-num">Spent to date</th>
                <th className="ad-num">Even pace to date</th>
              </tr>
            </thead>
            <tbody>
              {toDate
                .filter((x) => x.actual != null)
                .map((x) => (
                  <tr key={x.m.period}>
                    <td>{periodLabel(x.m.period)}</td>
                    <td className="ad-num">{money(x.m.share)}</td>
                    <td className="ad-num">{money(x.m.spent ?? 0)}</td>
                    <td className="ad-num">{money(x.actual ?? 0)}</td>
                    <td className="ad-num">{money(x.pace)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </details>
      )}
    </Card>
  )
}

/** Each counted month: its share of the budget beside what it spent, red when it spent more than its share. */
function ByMonth({
  months,
  tip,
  setTip,
}: {
  months: FundsMonth[]
  tip: number | null
  setTip: (i: number | null) => void
}) {
  const top = Math.max(1, ...months.flatMap((m) => [m.share, m.spent ?? 0])) * 1.1
  const h = (v: number) => `${(Math.max(0, v) / top) * 100}%`
  const overCount = months.filter((m) => (m.spent ?? 0) > m.share).length
  return (
    <div
      className="fd-plot"
      role="img"
      aria-label={`${plural(months.length, 'month')} of spending beside each month's share of the budget; ${overCount} spent more than its share. The table below has the numbers.`}
    >
      <span className="fd-y" aria-hidden="true">
        <span>{chipMoney(top)}</span>
        <span>{chipMoney(top / 2)}</span>
        <span>$0</span>
      </span>
      <div>
        <div className="fd-cols" onMouseLeave={() => setTip(null)}>
          {months.map((m, i) => {
            const over = (m.spent ?? 0) > m.share
            return (
              <div key={m.period} className="fd-col" onMouseEnter={() => setTip(i)}>
                <i className="fd-vbar share" style={{ height: h(m.share) }} />
                <span className="fd-vstack">
                  {over && <Warn decorative />}
                  <i
                    className={`fd-vbar ${over ? 'over' : ''}`}
                    style={{ height: h(m.spent ?? 0) }}
                  />
                </span>
                {tip === i && (
                  <span className="fc-tip" style={{ left: '50%', top: 0 }}>
                    <b>{periodLabel(m.period)}</b>
                    Spent {money(m.spent ?? 0)}
                    <br />
                    The month's share {money(m.share)}
                    {over && (
                      <>
                        <br />
                        {money((m.spent ?? 0) - m.share)} over its share
                      </>
                    )}
                  </span>
                )}
              </div>
            )
          })}
        </div>
        <div className="fd-x" aria-hidden="true">
          {months.map((m) => (
            <span key={m.period}>{short(m.period)}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Spent to date against an even pace to the approved budget, over every month of the awards' periods. */
function ToDate({
  points,
  tip,
  setTip,
}: {
  points: { m: FundsMonth; actual: number | null; pace: number }[]
  tip: number | null
  setTip: (i: number | null) => void
}) {
  const top = Math.max(1, ...points.flatMap((x) => [x.pace, x.actual ?? 0])) * 1.05
  const n = points.length
  const x = (i: number) => ((i + 0.5) / n) * 100
  const y = (v: number) => 100 - (v / top) * 100
  const line = (vals: (number | null)[]) =>
    vals.flatMap((v, i) => (v == null ? [] : [`${x(i)},${y(v)}`])).join(' ')
  const at = tip == null ? null : points[tip]
  // A year's labels in full; a longer period every third month, so they never collide.
  const every = n > 18 ? 3 : 1
  return (
    <div className="fd-plot">
      <span className="fd-y" aria-hidden="true">
        <span>{chipMoney(top)}</span>
        <span>{chipMoney(top / 2)}</span>
        <span>$0</span>
      </span>
      <div>
        <div className="fd-line-plot" onMouseLeave={() => setTip(null)}>
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            role="img"
            aria-label={`Spent to date ${money(points.reduce((t, p) => p.actual ?? t, 0))}, against an even pace to ${money(points[n - 1]?.pace ?? 0)}`}
          >
            <polyline className="fd-pace" points={line(points.map((p) => p.pace))} />
            <polyline className="fd-actual" points={line(points.map((p) => p.actual))} />
          </svg>
          {/* A series of one point draws no line: a dot shows it (one counted month, or a one-month award). */}
          {(['pace', 'actual'] as const).map((k) => {
            const at = points.flatMap((p, i) => (p[k] == null ? [] : [{ i, v: p[k] }]))
            return at.length === 1 ? (
              <i
                key={k}
                className={`fd-dot ${k}`}
                aria-hidden="true"
                style={{ left: `${x(at[0].i)}%`, top: `${y(at[0].v)}%` }}
              />
            ) : null
          })}
          <div className="fd-hits">
            {points.map((p, i) => (
              <span key={p.m.period} onMouseEnter={() => setTip(i)} />
            ))}
          </div>
          {at && tip != null && (
            <>
              <i className="fd-cross" style={{ left: `${x(tip)}%` }} />
              <span className="fc-tip" style={{ left: `${x(tip)}%`, top: 0 }}>
                <b>{periodLabel(at.m.period)}</b>
                {at.actual == null ? 'Not counted yet' : `Spent to date ${money(at.actual)}`}
                <br />
                Even pace {money(at.pace)}
              </span>
            </>
          )}
        </div>
        <div className="fd-x" aria-hidden="true">
          {points.map((p, i) => (
            <span key={p.m.period}>{i % every === 0 ? short(p.m.period) : ''}</span>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The award list's tile for each stage, where it has one: a stage opens the awards behind its total. */
const STAGE_TILE: Partial<Record<AwardState, TileKey>> = {
  application: 'application',
  active: 'active',
  expired: 'expired',
  lost: 'lost',
}

/** Award dollars by stage: requested for a proposal, awarded for the rest. */
function StageChart({
  list,
  today,
  query,
}: {
  list: EngagementSummary[]
  today: Date
  query: string
}) {
  const stages = stageTotals(list, today)
  const max = Math.max(1, ...stages.map((s) => s.total))
  const total = cents(stages.reduce((t, s) => t + s.total, 0))
  return (
    <Card
      eyebrow="Award dollars"
      title={named('Award dollars', `${money(total)} across ${plural(list.length, 'award')}`)}
    >
      <ul className="fd-bars">
        {stages.map((s) => {
          const tile = STAGE_TILE[s.state]
          const label = AWARD_STATE_LABELS[s.state]
          return (
            <li
              key={s.state}
              className="fd-bar-row"
              title={`${label}: ${money(s.total)} across ${plural(s.count, 'award')}`}
            >
              <span className="fd-name">
                {tile && s.count > 0 ? (
                  <Link to={`/awards?tile=${tile}${query ? `&${query}` : ''}`}>{label}</Link>
                ) : (
                  <b>{label}</b>
                )}
                <small>{plural(s.count, 'award')}</small>
              </span>
              <span className="fd-track">
                <i className="fd-bar" style={{ left: 0, width: `${(s.total / max) * 100}%` }} />
              </span>
              <b className="fd-amount">{chipMoney(s.total)}</b>
            </li>
          )
        })}
      </ul>
      <p className="fd-note">
        In application and Lost count the amount requested; every other stage, the amount awarded.
      </p>
    </Card>
  )
}

/** Under 10% left: the awards nearly spent, and those spent past their budget with a negative amount. */
function LowTable({ rows }: { rows: FundsRow[] }) {
  const low = lowRows(rows)
  return (
    <Card
      eyebrow={`Under ${LOW_PERCENT}% left`}
      title={named(
        `Under ${LOW_PERCENT}% left`,
        low.length ? `${plural(low.length, 'award')} nearly spent or over` : 'None right now'
      )}
    >
      {low.length === 0 ? (
        <Empty>Every award the filters pick has {LOW_PERCENT}% or more of its budget left.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="ad-table">
            <thead>
              <tr>
                <th>Award</th>
                <th>Accountant</th>
                <th className="ad-num">Approved</th>
                <th className="ad-num">Spent</th>
                <th className="ad-num">Left</th>
                <th className="ad-num">Left %</th>
              </tr>
            </thead>
            <tbody>
              {low.map((r) => (
                <tr key={r.c.id}>
                  <td>
                    <Link to={`/engagements/${r.c.id}/forecast`}>{r.c.name}</Link>
                    <small className="fd-sub">{r.c.number ?? 'No ID yet'}</small>
                  </td>
                  <td>{r.c.accountant?.email ?? 'Unassigned'}</td>
                  <td className="ad-num">{money(r.budget)}</td>
                  <td className="ad-num">{money(r.spent)}</td>
                  <td className={`ad-num ${r.left < 0 ? 'fd-over' : ''}`}>{money(r.left)}</td>
                  <td className={`ad-num ${r.left < 0 ? 'fd-over' : ''}`}>{pctText(r.pct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="fd-note">
        An award stays here while less than {LOW_PERCENT}% of its approved budget is left. Awards
        with no approved budget are left out.
      </p>
    </Card>
  )
}

/** The over-budget sign: a red triangle beside the amount, never colour alone. Decorative where text beside it says it. */
function Warn({ decorative = false }: { decorative?: boolean }) {
  return (
    <svg
      className="fd-warn"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': 'Over budget' })}
    >
      <path d="M6 1 11 11H1Z" />
    </svg>
  )
}
