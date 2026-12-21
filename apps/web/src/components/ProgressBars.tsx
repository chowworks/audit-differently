import { useState, type ReactNode } from 'react'
import type { ForecastResult } from '@ad/types'
import { ForecastChip } from '@/components/ForecastChip'
import { money } from '@/lib/format'
import { paceOf, percentText } from '@/lib/forecast'
import '@/pages/forecast/forecast.css'

/**
 * Spent against approved, one bar each (#97, #90): the burn rate's budget lines and the Funds page's awards are drawn
 * the same way. Each bar shows what was spent, what is projected by the end, the approved amount and where an even
 * pace would be.
 */

/** Room past the largest value, so a bar never touches the edge. */
const BAR_HEADROOM = 1.06
/** The smallest share of the bar that has room for its percent inside it. */
const PERCENT_INSIDE_MIN = 12

export interface ProgressRow {
  id: string
  name: string
  /** Under the name: the approved amount, and what else names it. */
  sub: string
  budget: number
  spent: number
  /** How much of its period is behind it, 0 to 1: where an even pace would be. Not drawn for shares. */
  pace: number
  /** Its forecast, where the page shows one: its last counted month ('YYYY-MM') and its end as the tooltip writes it. */
  forecast?: ForecastResult & { last: string; end: string }
  /** The right-hand column when there is no forecast. */
  right?: ReactNode
}

export function ProgressBars({
  rows,
  kind = 'budget',
  projectedLabel,
  openLabel,
  canOpen,
  onOpen,
}: {
  rows: ProgressRow[]
  /**
   * budget: spent against approved, with the approved amount and an even pace marked. share: each row's amount as a
   * share of `budget`, the whole (the award dollars by stage), with nothing else marked.
   */
  kind?: 'budget' | 'share'
  /** The legend's words for the projection, e.g. "Projected to Jun 30, 2027"; none without a forecast. */
  projectedLabel?: string
  /** The button that opens a row, e.g. "View transactions". */
  openLabel: string
  canOpen: (id: string) => boolean
  onOpen: (id: string) => void
}) {
  const [tip, setTip] = useState<{ id: string; x: number } | null>(null)
  return (
    <>
      {kind === 'budget' && (
        <div className="fc-legend">
          <span>
            <i className="fc-key-spent" />
            Spent to date
          </span>
          {projectedLabel && (
            <span>
              <i className="fc-key-proj" />
              {projectedLabel}
            </span>
          )}
          <span>
            <i className="fc-key-cap" />
            Approved
          </span>
          <span>
            <i className="fc-key-pace" />
            Where an even pace would be today
          </span>
        </div>
      )}
      <div className="fc-rows">
        {rows.map((l) => {
          const f = l.forecast
          // A share fills the bar at the whole; a budget bar leaves room past the largest value.
          const max =
            kind === 'share'
              ? Math.max(l.budget, l.spent) || 1
              : Math.max(l.budget, f?.projected ?? 0, l.spent) * BAR_HEADROOM || 1
          const w = (v: number) => `${((Math.max(0, v) / max) * 100).toFixed(1)}%`
          const click = canOpen(l.id)
          const p = paceOf(l.spent, l.budget, l.pace)
          const share = l.budget > 0 ? (l.spent / l.budget) * 100 : 0
          const pct = percentText(l.spent, l.budget)
          return (
            // The whole row opens on a click; the keyboard and a screen reader use the row's button.
            <div
              key={l.id}
              className={`fc-row ${click ? 'fc-click' : ''}`}
              onClick={click ? () => onOpen(l.id) : undefined}
            >
              <div className="fc-name">
                <b>{l.name}</b>
                <span className="fc-sub">{l.sub}</span>
                {click && (
                  <button
                    type="button"
                    className="fc-more fc-btn"
                    aria-label={`${l.name}: ${openLabel.toLowerCase()}`}
                    onClick={(ev) => {
                      ev.stopPropagation()
                      onOpen(l.id)
                    }}
                  >
                    {openLabel} ›
                  </button>
                )}
              </div>
              <div>
                <div
                  className="fc-track"
                  onMouseMove={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    setTip({ id: l.id, x: ((e.clientX - r.left) / r.width) * 100 })
                  }}
                  onMouseLeave={() => setTip(null)}
                >
                  {l.spent > 0 && (
                    <span className="fc-spent" style={{ width: w(Math.min(l.spent, max)) }}>
                      {share >= PERCENT_INSIDE_MIN ? pct : ''}
                    </span>
                  )}
                  {f?.projected != null && (
                    <span
                      className={`fc-proj ${f.status === 'over' ? 'over' : ''}`}
                      style={{ left: w(l.spent), width: w(Math.max(0, f.projected - l.spent)) }}
                    />
                  )}
                  {kind === 'budget' && (
                    <>
                      <span className="fc-cap" style={{ left: w(l.budget) }} />
                      <span className="fc-pace" style={{ left: w(l.budget * l.pace) }} />
                    </>
                  )}
                  {tip?.id === l.id && kind === 'share' && (
                    <span className="fc-tip" style={{ left: `${tip.x}%`, top: 0 }}>
                      <b>{l.name}</b>
                      {money(l.spent)}, {pct} of {money(l.budget)}
                    </span>
                  )}
                  {tip?.id === l.id && kind === 'budget' && (
                    <span className="fc-tip" style={{ left: `${tip.x}%`, top: 0 }}>
                      <b>{l.name}</b>
                      Spent {money(l.spent)} of {money(l.budget)} ({pct})
                      <br />
                      Even pace today: {money(l.budget * l.pace)}
                      {f?.projected != null && (
                        <>
                          <br />
                          Projected by {f.end}: {money(f.projected)}
                        </>
                      )}
                    </span>
                  )}
                </div>
                {kind === 'budget' && (
                  <div className="fc-bar-meta">
                    <span>
                      <b>{money(l.spent)}</b> spent
                      {f?.rate != null && <> · {money(f.rate)} a month</>}
                    </span>
                    {l.spent > 0 && (
                      <span className={`fc-ahead ${p.kind}`}>
                        {p.kind === 'on'
                          ? 'On pace'
                          : `${money(p.amount)} ${p.kind === 'ahead' ? 'ahead of' : 'behind'} pace`}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div>
                {f ? (
                  <>
                    <ForecastChip f={f} last={f.last} />
                    {f.left != null && (
                      <span className="fc-sub">
                        {f.left >= 0
                          ? `${money(f.left)} left at end`
                          : `${money(-f.left)} over at end`}
                      </span>
                    )}
                  </>
                ) : (
                  l.right
                )}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
