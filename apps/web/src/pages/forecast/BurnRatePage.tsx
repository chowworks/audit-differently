import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { cents, type AwardFunds } from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import { Empty, ErrorNote, Tile } from '@/components/ui'
import { ProgressBars } from '@/components/ProgressBars'
import { SpendingLine } from '@/components/SpendingLine'
import { money } from '@/lib/format'
import { chipMoney } from '@/lib/forecast'
import {
  awardRows,
  awardTotals,
  burnRateTo,
  byAccountant,
  lineSeries,
  watchCounts,
  type AwardRow,
} from '@/lib/funds'
import { BURN_RATE_TITLE, BurnRateHead } from './BurnRateHead'
import './forecast.css'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The words for where an award stands, as its bar says them. */
function paceWords(r: AwardRow): string {
  if (r.watch === 'over') return `${money(-r.left)} over budget`
  if (r.watch === 'on') return 'On pace'
  return `${money(r.paceAmount)} ${r.watch === 'ahead' ? 'ahead of' : 'behind'} pace`
}

/**
 * The burn rate across every award (#90, replacing Funds and budgets): each award drawn as the burn rate draws a
 * budget line, spent against approved with an even pace marked, and no forecast. Clicking an award opens its own burn
 * rate, picked in the same switcher. Owners and bookkeepers only, as the burn rate is.
 */
export function BurnRatePage() {
  const navigate = useNavigate()
  const accountant = useSearchParams()[0].get('accountant') ?? ''
  const burnRateOf = (id: string) => burnRateTo(id, accountant)
  const funds = useLoad<AwardFunds[]>('/forecasts/funds')
  const [view, setView] = useState<'progress' | 'line'>('progress')
  const rows = awardRows(byAccountant(funds.data ?? [], accountant))
  const watch = watchCounts(rows)
  const totals = awardTotals(rows)
  const { series, undated } = lineSeries(rows)
  // The line chart's Every award line, said as the tiles say it: left and over apart, over its dated awards only.
  const dated = awardTotals(rows.filter((r) => r.f.periodStart && r.f.periodEnd))
  const open = (id: string) => navigate(burnRateOf(id))
  const watchNote = [
    watch.ahead && `${watch.ahead} ahead of pace`,
    watch.behind && `${watch.behind} behind pace`,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div>
      <BurnRateHead
        crumbs={
          <>
            <Link to="/overview">Overview</Link> / {BURN_RATE_TITLE}
          </>
        }
        sub={`Every award · ${plural(rows.length, 'award')} with an approved budget · closed and submitted months only`}
        award=""
        awards={funds.data ?? []}
        onRefresh={funds.reload}
      />
      <ErrorNote message={funds.error} />
      {!funds.data ? (
        !funds.error && <p className="text-soft">Loading…</p>
      ) : rows.length === 0 ? (
        <Empty>
          {accountant
            ? 'No award with an approved budget for this Accountant.'
            : 'No award with an approved budget yet.'}
        </Empty>
      ) : (
        <>
          <div className="fc-tiles fc-tiles-awards">
            <Tile
              label="Spent to date"
              value={money(totals.spent)}
              note={`of ${money(totals.budget)} approved`}
            />
            <Tile
              label="Total award funds remaining"
              value={money(totals.remaining)}
              note={`on ${plural(rows.length - totals.overRows.length, 'award')} under budget`}
            />
            <Tile
              label="Awards over budget"
              value={
                totals.overRows.length ? (
                  <>
                    {totals.overRows.length} <small className="fc-tile-word">totaling</small>{' '}
                    <span className="fc-left over">{money(totals.over)}</span>
                  </>
                ) : (
                  0
                )
              }
              warn={totals.overRows.length > 0}
              note={
                totals.overRows.length ? (
                  <span className="fc-over-list">
                    {totals.overRows.slice(0, 3).map((r) => (
                      <Link key={r.f.engagementId} to={burnRateOf(r.f.engagementId)}>
                        <span>{r.f.name}</span>
                        <b className="fc-left over">{money(-r.left)}</b>
                      </Link>
                    ))}
                    {totals.overRows.length > 3 && (
                      <span>and {totals.overRows.length - 3} more</span>
                    )}
                  </span>
                ) : (
                  'Every award is within its budget'
                )
              }
            />
            <Tile
              label="Awards to watch"
              value={watch.total}
              note={
                watchNote ||
                (totals.overRows.length ? 'The rest are on pace' : 'Every award is on pace')
              }
            />
          </div>

          <section className="ad-card">
            <header className="ad-card-head fc-vis-head">
              <h2 className="ad-card-title">Where the money is going</h2>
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
            <div className="ad-card-body">
              {view === 'progress' ? (
                <>
                  <p className="fc-hint">
                    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                      <circle cx="9" cy="9" r="8" fill="currentColor" />
                      <path
                        d="M9 8v5M9 5.2v.1"
                        stroke="#fff"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </svg>
                    Click an award to see its burn rate.
                  </p>
                  <ProgressBars
                    rows={rows.map((r) => ({
                      id: r.f.engagementId,
                      name: r.f.name,
                      sub: `${r.f.number ?? 'No ID yet'} · ${money(r.f.budget)} approved`,
                      budget: r.f.budget,
                      spent: r.spent,
                      pace: r.pace,
                      right: (
                        <b className={r.left < 0 ? 'fc-left over' : 'fc-left'}>
                          {r.left < 0 ? `${money(-r.left)} over` : `${money(r.left)} left`}
                        </b>
                      ),
                    }))}
                    openLabel="Show its burn rate"
                    nameOpens
                    canOpen={() => true}
                    onOpen={open}
                  />
                </>
              ) : (
                <SpendingLine
                  series={series.map((s) => {
                    if (s.id === 'all')
                      return {
                        ...s,
                        chip: (
                          <span className="fc-left">
                            {chipMoney(dated.remaining)} left
                            {dated.over > 0 && (
                              <span className="fc-left over"> · {chipMoney(dated.over)} over</span>
                            )}
                          </span>
                        ),
                      }
                    const spentOf = cents(s.byMonth.reduce((t, n) => t + n, 0))
                    return {
                      ...s,
                      chip: (
                        <span className={spentOf > s.budget ? 'fc-left over' : 'fc-left'}>
                          {spentOf > s.budget
                            ? `${chipMoney(spentOf - s.budget)} over`
                            : `${chipMoney(s.budget - spentOf)} left`}
                        </span>
                      ),
                    }
                  })}
                  openLabel="Show its burn rate"
                  canOpen={(id) => id !== 'all'}
                  onOpen={open}
                />
              )}
              <p className="text-soft mt-3">
                Closed and submitted months only, as each award&apos;s burn rate counts them.
                {undated > 0 &&
                  view === 'line' &&
                  ` ${plural(undated, 'award')} with no start or end date left out of the line chart.`}
              </p>
              <details className="fc-table-toggle mt-3">
                <summary>Show as a table</summary>
                <div className="overflow-x-auto">
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>Award</th>
                        <th className="ad-num">Approved</th>
                        <th className="ad-num">Spent to date</th>
                        <th className="ad-num">Left</th>
                        <th>Pace</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr
                          key={r.f.engagementId}
                          className="fc-click"
                          onClick={() => open(r.f.engagementId)}
                        >
                          <td>
                            <Link
                              to={burnRateOf(r.f.engagementId)}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {r.f.name}
                            </Link>
                          </td>
                          <td className="ad-num">{money(r.f.budget)}</td>
                          <td className="ad-num">{money(r.spent)}</td>
                          <td className="ad-num">{money(r.left)}</td>
                          <td>{paceWords(r)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
