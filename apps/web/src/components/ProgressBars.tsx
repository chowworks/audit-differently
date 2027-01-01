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
  /** Everything charged so far, the open months included. */
  spent: number
  /** The part of it charged in months still open: drawn lighter, and not held against an even pace. */
  open?: number
  /**
   * How much of its period is behind it, 0 to 1: where an even pace would be. Not drawn for shares. Left out, the row
   * is held against no pace and never flagged as underspending: a funder's page (#237).
   */
  pace?: number
  /** Its spend plan's amount by the last closed month (#233): where it should be, in place of an even pace. */
  planned?: number | null
  /** On the right, under its forecast chip: the spend plan's words and button (#233). */
  plan?: ReactNode
  /** Its forecast, where the page shows one: its end as the tooltip writes it. */
  forecast?: ForecastResult & { end: string }
  /** The right-hand column when there is no forecast. */
  right?: ReactNode
  /** Under the bar: the burn rate's explanation of the line (#115). */
  below?: ReactNode
}

export function ProgressBars({
  rows,
  projectedLabel,
  openLabel,
  nameOpens = false,
  canOpen,
  onOpen,
}: {
  rows: ProgressRow[]
  /** The legend's words for the projection, e.g. "Projected to Jun 30, 2027"; none without a forecast. */
  projectedLabel?: string
  /** What opening a row does, e.g. "View transactions": a button under its name, or its name's label. */
  openLabel: string
  /** The row's name is what opens it, with no button under it (the page says so in a line of its own). */
  nameOpens?: boolean
  canOpen: (id: string) => boolean
  onOpen: (id: string) => void
}) {
  const [tip, setTip] = useState<{ id: string; x: number } | null>(null)
  return (
    <>
      <div className="fc-legend">
        <span>
          <i className="fc-key-spent" />
          Spent to date
        </span>
        {rows.some((l) => (l.open ?? 0) > 0) && (
          <span>
            <i className="fc-key-open" />
            Of it, in open months
          </span>
        )}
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
        {rows.some((l) => l.pace != null) && (
          <span>
            <i className="fc-key-pace" />
            {rows.some((l) => l.planned != null)
              ? 'Where its plan, or else an even pace, would be at the last closed month'
              : 'Where an even pace would be at the last closed month'}
          </span>
        )}
      </div>
      <div className="fc-rows">
        {rows.map((l) => {
          const f = l.forecast
          const max = Math.max(l.budget, f?.projected ?? 0, l.spent) * BAR_HEADROOM || 1
          const w = (v: number) => `${((Math.max(0, v) / max) * 100).toFixed(1)}%`
          const click = canOpen(l.id)
          const open = Math.max(0, l.open ?? 0)
          const pace = l.pace ?? 0
          const p = paceOf(l.spent - (l.open ?? 0), l.budget, pace, l.planned)
          const planned = l.planned != null
          // Where it should be by now: its plan, else an even pace (none before a closed month).
          const target = pace > 0 ? (l.planned ?? l.budget * pace) : null
          const word = planned ? 'plan' : 'pace'
          const share = l.budget > 0 ? (l.spent / l.budget) * 100 : 0
          const pct = percentText(l.spent, l.budget)
          return (
            // The whole row opens on a click; the keyboard and a screen reader use the row's button.
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
            <div
              key={l.id}
              className={`fc-row ${click ? 'fc-click' : ''}`}
              onClick={click ? () => onOpen(l.id) : undefined}
            >
              <div className="fc-name">
                {click && nameOpens ? (
                  <button
                    type="button"
                    className="fc-name-btn"
                    aria-label={`${l.name}: ${openLabel.toLowerCase()}`}
                    onClick={(ev) => {
                      ev.stopPropagation()
                      onOpen(l.id)
                    }}
                  >
                    {l.name}
                  </button>
                ) : (
                  <b>{l.name}</b>
                )}
                <span className="fc-sub">{l.sub}</span>
                {click && !nameOpens && (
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
                  role="img"
                  aria-label={`${l.name}: ${money(l.spent)} spent of ${money(l.budget)} (${pct})`}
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
                  {open > 0 && (
                    <span
                      className="fc-open"
                      style={{
                        left: w(Math.max(0, l.spent - open)),
                        width: w(Math.min(open, l.spent)),
                      }}
                    />
                  )}
                  {f?.projected != null && (
                    <span
                      className={`fc-proj ${f.status === 'over' ? 'over' : ''}`}
                      style={{ left: w(l.spent), width: w(Math.max(0, f.projected - l.spent)) }}
                    />
                  )}
                  <span className="fc-cap" style={{ left: w(l.budget) }} />
                  {target != null && <span className="fc-pace" style={{ left: w(target) }} />}
                  {tip?.id === l.id && (
                    <span className="fc-tip" style={{ left: `${tip.x}%`, top: 0 }}>
                      <b>{l.name}</b>
                      Spent {money(l.spent)} of {money(l.budget)} ({pct})
                      {open > 0 && (
                        <>
                          <br />
                          In open months: {money(open)}
                        </>
                      )}
                      {l.pace != null && (
                        <>
                          <br />
                          {target == null
                            ? 'No closed month yet'
                            : `${planned ? 'Plan' : 'Even pace'} at the last closed month: ${money(target)}`}
                        </>
                      )}
                      {f?.projected != null && (
                        <>
                          <br />
                          Projected by {f.end}: {money(f.projected)}
                        </>
                      )}
                    </span>
                  )}
                </div>
                <div className="fc-bar-meta">
                  <span>
                    <b>{money(l.spent)}</b> spent
                    {f?.rate != null && <> · {money(f.rate)} a month</>}
                  </span>
                  {l.spent > 0 && pace > 0 && (
                    <span className={`fc-ahead ${p.kind}`}>
                      {p.kind === 'on'
                        ? `On ${word}`
                        : `${money(p.amount)} ${p.kind === 'ahead' ? 'ahead of' : 'behind'} ${word}`}
                    </span>
                  )}
                </div>
                {l.below}
              </div>
              <div>
                {f ? (
                  <>
                    {(l.pace != null || f.status !== 'under') && <ForecastChip f={f} />}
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
                {l.plan}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}
