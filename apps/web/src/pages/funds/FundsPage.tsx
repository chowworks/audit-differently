import { Link, useNavigate, useSearchParams } from 'react-router-dom'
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
  awardPace,
  budgetRows,
  fundsRows,
  lineSeries,
  stageTotals,
  type FundsRow,
} from '@/lib/funds'
import { Card, Chip, Empty, ErrorNote } from '@/components/ui'
import { ProgressBars, type ProgressRow } from '@/components/ProgressBars'
import { SpendingLine } from '@/components/SpendingLine'
import './funds.css'

const pctText = (n: number) => `${n.toFixed(1)}%`
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const burnRate = (id: string) => `/engagements/${id}/forecast`

/** A card's heading names its chart for a screen reader; the eyebrow above shows the name on screen. */
const named = (name: string, title: string) => (
  <>
    <span className="sr-only">{name}: </span>
    {title}
  </>
)

/**
 * Funds and budgets (#90, D-02): what each award has left, its spending to date against its budget and the award
 * dollars by stage, all following the Overview's Award Name and Accountant. Owners and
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
  const compared = budgetRows(picked, funds.data ?? [], today)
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
  // A failed read is never shown as an empty one: the charts wait for both.
  const ready = !!list.data && !!funds.data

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
                  {c.name} · {c.number ?? 'no ID'}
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
        {loading
          ? 'Loading the charts…'
          : ready
            ? `Charts for ${plural(picked.length, 'award')}.`
            : ''}
      </p>
      {loading ? (
        <Empty>Loading…</Empty>
      ) : !ready ? null : (
        <div className="fd-page">
          <FundsChart rows={rows} picked={picked} today={today} />
          <ActualChart rows={compared} />
          <StageChart list={picked} today={today} query={query} />
        </div>
      )}
    </>
  )
}

/** Award funds remaining: each award drawn as the burn rate draws a budget line, spent against approved. */
function FundsChart({
  rows,
  picked,
  today,
}: {
  rows: FundsRow[]
  picked: EngagementSummary[]
  today: Date
}) {
  const navigate = useNavigate()
  const total = cents(rows.reduce((t, r) => t + r.left, 0))
  // Awarded, with no approved budget yet: nothing to measure against.
  const noBudget = picked.filter(
    (c) => !rows.some((r) => r.c.id === c.id) && ['active', 'awarded'].includes(stateOf(c, today))
  ).length
  const bars: ProgressRow[] = rows.map((r) => ({
    id: r.c.id,
    name: r.c.name,
    sub: `${r.c.number ?? 'No ID yet'} · ${money(r.budget)} approved`,
    budget: r.budget,
    spent: r.spent,
    pace: awardPace(r),
    right:
      r.left < 0 ? (
        <b className="fd-amount over">
          <Warn />
          {money(-r.left)} over
        </b>
      ) : (
        <b className="fd-amount">{money(r.left)} left</b>
      ),
  }))
  return (
    <Card
      eyebrow="Award funds remaining"
      title={named(
        'Award funds remaining',
        rows.length
          ? `${money(total)} left across ${plural(rows.length, 'award')}`
          : 'Nothing to show'
      )}
    >
      {rows.length === 0 ? (
        <Empty>No active or awarded award with an approved budget matches the filters.</Empty>
      ) : (
        <ProgressBars
          rows={bars}
          openLabel="Burn rate"
          canOpen={() => true}
          onOpen={(id) => navigate(burnRate(id))}
        />
      )}
      {noBudget > 0 && (
        <p className="fd-legend">
          <span>{plural(noBudget, 'award')} with no approved budget yet: not shown</span>
        </p>
      )}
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
                <tr key={r.c.id} className="fc-click" onClick={() => navigate(burnRate(r.c.id))}>
                  <td>
                    <AwardLink r={r} />
                  </td>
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

/** The award's name in a table row, which opens its burn rate; the whole row opens it on a click. */
function AwardLink({ r }: { r: FundsRow }) {
  return (
    <Link to={burnRate(r.c.id)} onClick={(e) => e.stopPropagation()}>
      {r.c.name}
    </Link>
  )
}

/** "$X left" or "$X over" beside an award in the line chart's list. */
const leftChip = (budget: number, spent: number) =>
  spent > budget ? (
    <Chip tone="danger">{chipMoney(spent - budget)} over</Chip>
  ) : (
    <Chip tone="muted">{chipMoney(budget - spent)} left</Chip>
  )

/** Award actual vs budget: spending to date against the approved budget, drawn as the burn rate's line chart. */
function ActualChart({ rows }: { rows: FundsRow[] }) {
  const navigate = useNavigate()
  const { series, undated } = lineSeries(rows)
  const sum = (a: number[]) => cents(a.reduce((t, v) => t + v, 0))
  const shown = series.map((s) => ({ ...s, chip: leftChip(s.budget, sum(s.byMonth)) }))
  const each = series.filter((s) => s.id !== 'all')
  const spent = sum(each.map((s) => sum(s.byMonth)))
  const budget = sum(each.map((s) => s.budget))
  const byId = new Map(rows.map((r) => [r.c.id, r]))
  const counted = each.some((s) => s.counted.length > 0)
  return (
    <Card
      eyebrow="Award actual vs budget"
      title={named(
        'Award actual vs budget',
        each.length ? `${money(spent)} spent of ${money(budget)}` : 'Nothing to show'
      )}
    >
      {!counted ? (
        <Empty>No closed or submitted month yet for the awards the filters pick.</Empty>
      ) : (
        <SpendingLine
          series={shown}
          openLabel="Burn rate"
          canOpen={(id) => id !== 'all'}
          onOpen={(id) => navigate(burnRate(id))}
        />
      )}
      <p className="fd-note">
        Closed and submitted months only, as the burn rate counts them.
        {undated > 0 && ` ${plural(undated, 'award')} with no start or end date left out.`}
      </p>
      {counted && (
        <details className="fd-table">
          <summary>Show as a table</summary>
          <table className="ad-table">
            <thead>
              <tr>
                <th>Award</th>
                <th className="ad-num">Approved</th>
                <th className="ad-num">Spent to date</th>
                <th className="ad-num">Left</th>
                <th>Last counted month</th>
              </tr>
            </thead>
            <tbody>
              {each.map((s) => {
                const r = byId.get(s.id)!
                const last = s.counted[s.counted.length - 1]
                return (
                  <tr key={s.id} className="fc-click" onClick={() => navigate(burnRate(s.id))}>
                    <td>
                      <AwardLink r={r} />
                    </td>
                    <td className="ad-num">{money(s.budget)}</td>
                    <td className="ad-num">{money(sum(s.byMonth))}</td>
                    <td className="ad-num">{money(s.budget - sum(s.byMonth))}</td>
                    <td>{last ? periodLabel(last) : 'None yet'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </details>
      )}
    </Card>
  )
}

/** The award list's tile for each stage, where it has one: a stage opens the awards behind its total. */
const STAGE_TILE: Partial<Record<AwardState, TileKey>> = {
  application: 'application',
  active: 'active',
  expired: 'expired',
  lost: 'lost',
}

/** Award dollars by stage, drawn as the burn rate's bars: each stage's share of every award's dollars. */
function StageChart({
  list,
  today,
  query,
}: {
  list: EngagementSummary[]
  today: Date
  query: string
}) {
  const navigate = useNavigate()
  const stages = stageTotals(list, today)
  const total = cents(stages.reduce((t, s) => t + s.total, 0))
  const tileOf = (state: AwardState) => {
    const tile = STAGE_TILE[state]
    const s = stages.find((x) => x.state === state)
    return tile && s && s.count > 0 ? `/awards?tile=${tile}${query ? `&${query}` : ''}` : null
  }
  const bars: ProgressRow[] = stages.map((s) => ({
    id: s.state,
    name: AWARD_STATE_LABELS[s.state],
    sub: plural(s.count, 'award'),
    budget: total,
    spent: s.total,
    pace: 0,
    right: <b className="fd-amount">{money(s.total)}</b>,
  }))
  return (
    <Card
      eyebrow="Award dollars"
      title={named('Award dollars', `${money(total)} across ${plural(list.length, 'award')}`)}
    >
      <ProgressBars
        rows={bars}
        kind="share"
        openLabel="See the awards"
        canOpen={(id) => tileOf(id as AwardState) != null}
        onOpen={(id) => navigate(tileOf(id as AwardState)!)}
      />
      <p className="fd-note">
        In application and Lost count the amount requested; every other stage, the amount awarded.
      </p>
      <details className="fd-table">
        <summary>Show as a table</summary>
        <table className="ad-table">
          <thead>
            <tr>
              <th>Stage</th>
              <th className="ad-num">Awards</th>
              <th className="ad-num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {stages.map((s) => {
              const to = tileOf(s.state)
              const label = AWARD_STATE_LABELS[s.state]
              return (
                <tr
                  key={s.state}
                  className={to ? 'fc-click' : ''}
                  onClick={to ? () => navigate(to) : undefined}
                >
                  <td>
                    {to ? (
                      <Link to={to} onClick={(e) => e.stopPropagation()}>
                        {label}
                      </Link>
                    ) : (
                      label
                    )}
                  </td>
                  <td className="ad-num">{s.count}</td>
                  <td className="ad-num">{money(s.total)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </details>
    </Card>
  )
}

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
