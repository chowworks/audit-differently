import { Placeholder } from '@/components/Placeholder'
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
import { BurnRateHead } from './BurnRateHead'
import './forecast.css'

/** How many awards over budget show as chips before the rest fold behind Show N more. */
const OVER_SHOWN = 2

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The words for where an award stands, as its bar says them. */
function paceWords(r: AwardRow): string {
  if (r.watch === 'over') return `${money(-r.left)} over budget`
  if (!r.f.counted.length) return 'No closed month yet'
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
  // Awards over budget past the first few are folded until asked for.
  const [allOver, setAllOver] = useState(false)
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
        sub={`Every award · ${plural(rows.length, 'award')} with an approved budget`}
        awards={funds.data ?? []}
        onRefresh={funds.reload}
      />
      <ErrorNote message={funds.error} />
      {!funds.data ? (
        !funds.error && <Placeholder title={false} />
      ) : rows.length === 0 ? (
        <Empty>
          {accountant
            ? 'No award with an approved budget for this Accountant.'
            : 'No award with an approved budget yet.'}
        </Empty>
      ) : (
        <>
          <div className="fc-tiles three">
            <Tile
              label="Spent to date"
              value={money(totals.spent)}
              note={`of ${money(totals.budget)} approved`}
            />
            <Tile
              label="Total award funds remaining"
              value={money(totals.remaining)}
              note={`on ${plural(rows.filter((r) => r.left > 0).length, 'award')} under budget`}
            />
            <Tile
              label="Awards to watch"
              value={watch.total}
              note={
                watchNote ||
                (totals.overRows.length
                  ? 'None of the rest ahead or behind'
                  : 'None ahead of or behind pace')
              }
            />
            {/* Only while an award is over its budget: across the row, each such award a chip opening its burn rate. */}
            {totals.overRows.length > 0 && (
              <div className="ad-tile ad-tile-warn fc-over-band">
                <b className="fc-left over">
                  ⚠️ {plural(totals.overRows.length, 'award')} over budget
                </b>
                {(allOver ? totals.overRows : totals.overRows.slice(0, OVER_SHOWN)).map((r) => (
                  <Link
                    key={r.f.engagementId}
                    to={burnRateOf(r.f.engagementId)}
                    className="fc-over-chip"
                  >
                    {r.f.name} <span className="fc-left over">{money(-r.left)} over</span> ›
                  </Link>
                ))}
                {totals.overRows.length > OVER_SHOWN && (
                  <button
                    type="button"
                    className="fc-more"
                    aria-expanded={allOver}
                    onClick={() => setAllOver(!allOver)}
                  >
                    {allOver ? 'Show fewer' : `Show ${totals.overRows.length - OVER_SHOWN} more`}
                  </button>
                )}
              </div>
            )}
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
                      open: r.open,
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
                Open months count as spent. Pace is measured at each award&apos;s last closed month.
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
