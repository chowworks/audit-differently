import { useId, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  FORECAST_MIN_MONTHS,
  addMonths,
  awardForecast,
  monthsBetween,
  type ExplanationMonth,
  type ForecastData,
  type ForecastResult,
} from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import { Chip, Empty, ErrorNote, Modal, Tile } from '@/components/ui'
import { ForecastChip } from '@/components/ForecastChip'
import { money, periodLabel, shortDate } from '@/lib/format'
import {
  forecastCsv,
  matchesTransaction,
  monthTicks,
  niceTop,
  paceOf,
  safeFileName,
  shortMonth,
} from '@/lib/forecast'
import { ExplanationsHead, WhyBox } from './Explanations'
import './forecast.css'

type Row = ForecastResult & { id: string; name: string; byMonth: number[] }

/** Room past the largest value, so a bar or line never touches the edge: 6% on the bars, 8% on the chart. */
const BAR_HEADROOM = 1.06
const CHART_HEADROOM = 1.08
/** The smallest share of the bar that has room for its percent inside it. */
const PERCENT_INSIDE_MIN = 12
/** The line chart's drawing, in SVG units: its size and the margins the axes' labels sit in. */
const W = 760
const H = 340
const PAD = { l: 72, r: 24, t: 26, b: 34 }
/** About how wide a character of a 12px label is, for sizing the white pill behind it. */
const CHAR_W = 6.8
const PILL_PAD = 18
/** A label nearer the approved line than this moves below its point; the run-out note sits this far below the line. */
const LABEL_CLEAR = 24
const LABEL_BELOW = 26
const LABEL_ABOVE = 16
const RUN_OUT_BELOW = 32
/** At most this many month labels along the bottom. */
const MAX_TICKS = 8

/**
 * Burn rate and forecast (#97): the whole award and each budget line, projected to the end of the award from what was
 * spent in the closed and submitted months. Opened from Manage Budget; owners and bookkeepers only.
 */
export function ForecastPage() {
  const { id } = useParams()
  const {
    data: d,
    error,
    status,
  } = useLoad<ForecastData>(id ? `/engagements/${id}/forecast` : null)
  const [view, setView] = useState<'progress' | 'line'>('progress')
  const [open, setOpen] = useState<string | null>(null)
  // The explanations as the person's last action left them (#115): each action answers with the month's explanations.
  const [explained, setExplained] = useState<ExplanationMonth | null>(null)
  const f = useMemo(() => (d ? awardForecast(d) : null), [d])

  if (status === 404) return <Empty>Not found.</Empty>
  if (error) return <ErrorNote message={error} />
  if (!d || !f) return <p className="text-soft">Loading…</p>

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
  const countedWords = d.counted.length
    ? `${shortMonth(d.counted[0])}–${shortMonth(last)}`
    : 'none yet'

  return (
    <div>
      <nav className="ad-crumbs" aria-label="Breadcrumb">
        <Link to="/workspaces">Workspace Manager</Link> /{' '}
        <Link to={`/workspaces/${e.workspaceId}`}>{e.workspaceName}</Link> /{' '}
        <Link to={`/engagements/${e.id}`}>{e.name}</Link> / Burn rate and forecast
      </nav>
      <h1 className="ad-h1">Burn rate and forecast</h1>
      <p className="ad-sub mb-4">
        {e.name}
        {e.periodStart && e.periodEnd && (
          <>
            {' '}
            · award period {shortDate(e.periodStart)} – {end}
          </>
        )}{' '}
        · {d.counted.length} of {f.monthsTotal || '?'} months counted
      </p>

      {f.notReady ? (
        <section className="ad-card">
          <div className="ad-card-body">
            <p className="font-bold text-navy">Not enough data yet</p>
            <p className="text-soft">
              {f.notReady === 'no-dates'
                ? "Add the award's start and end dates to the engagement to see a forecast."
                : `A forecast needs at least ${FORECAST_MIN_MONTHS} months that are closed or submitted. ${d.counted.length} so far.`}
            </p>
          </div>
        </section>
      ) : (
        <>
          <div className="fc-tiles">
            <Tile
              label="Burn rate"
              value={f.total.rate == null ? '—' : money(f.total.rate)}
              note={
                f.total.rate == null ? 'No spending yet' : `a month, average of ${countedWords}`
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
              {view === 'progress' && explain && (
                <ExplanationsHead engagementId={e.id} explain={explain} onChange={setExplained} />
              )}
              {view === 'progress' ? (
                <ProgressChart
                  why={(row) => {
                    const line = explain?.lines.find((l) => l.budgetLineId === row.id)
                    // A submitted month shows only what printed: a line it never explained gets no box.
                    return explain && line && (explain.editable || line.confirmedAt) ? (
                      <WhyBox
                        engagementId={e.id}
                        lineName={row.name}
                        explain={explain}
                        line={line}
                        onChange={setExplained}
                      />
                    ) : null
                  }}
                  rows={rows}
                  end={end}
                  last={last}
                  pace={
                    f.monthsTotal
                      ? Math.min(
                          1,
                          Math.max(
                            0,
                            monthsBetween(e.periodStart!.slice(0, 7), last) / f.monthsTotal
                          )
                        )
                      : 0
                  }
                  canOpen={canOpen}
                  onOpen={setOpen}
                />
              ) : (
                <LineChart
                  d={d}
                  rows={[total, ...rows]}
                  last={last}
                  canOpen={canOpen}
                  onOpen={setOpen}
                />
              )}
            </div>
          </section>

          <section className="ad-card mt-5">
            <header className="ad-card-head">
              <h2 className="ad-card-title">Details by budget line</h2>
            </header>
            <div className="ad-card-body">
              <p className="ad-sub !mt-0 mb-3">Click a budget line to see its transactions.</p>
              <div className="ad-tablewrap">
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>Budget line</th>
                      <th className="ad-num">Approved</th>
                      <th className="ad-num">Spent</th>
                      <th className="ad-num">Burn rate</th>
                      <th className="ad-num">Projected at end</th>
                      <th className="ad-num">Left at end</th>
                      <th>Forecast</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...rows, total].map((l) => {
                      const click = canOpen(l.id)
                      return (
                        // The whole row opens on a click; the keyboard and a screen reader use the line's button.
                        <tr
                          key={l.id}
                          className={click ? 'fc-click' : ''}
                          onClick={click ? () => setOpen(l.id) : undefined}
                        >
                          <td>
                            <b>{l.name}</b>
                          </td>
                          <td className="ad-num">{money(l.budget)}</td>
                          <td className="ad-num">{money(l.spent)}</td>
                          <td className="ad-num">{l.rate == null ? '—' : `${money(l.rate)}/mo`}</td>
                          <td className="ad-num">
                            {l.projected == null ? '—' : money(l.projected)}
                          </td>
                          <td className="ad-num">{l.left == null ? '—' : money(l.left)}</td>
                          <td>
                            <ForecastChip f={l} last={last} />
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
                  <dd>Projected to go over its approved amount. Flagged, and on the Overview.</dd>
                  <dt>
                    <Chip tone="warn">Underspends $5,520</Chip>
                  </dt>
                  <dd>Projected to leave money at the end. Flagged, and on the Overview.</dd>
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
                  <li>
                    Counts only months that are closed or submitted ({countedWords}). Drafts aren't
                    counted.
                  </li>
                  <li>
                    Burn rate is what a line spent in those months divided by the months counted (
                    {d.counted.length}).
                  </li>
                  <li>
                    The forecast assumes each line keeps spending at its burn rate until the award
                    ends ({f.monthsLeft} month{f.monthsLeft === 1 ? '' : 's'} left).
                  </li>
                  <li>
                    Needs at least {FORECAST_MIN_MONTHS} counted months; before then the page says
                    "Not enough data yet".
                  </li>
                  <li>Approved amounts include saved budget modifications.</li>
                </ul>
              </details>
            </div>
          </section>
        </>
      )}
      {openRow && (
        <TransactionsModal d={d} row={openRow} last={last} onClose={() => setOpen(null)} />
      )}
    </div>
  )
}

function ProgressChart({
  rows,
  end,
  last,
  pace,
  canOpen,
  onOpen,
  why,
}: {
  rows: Row[]
  end: string
  last: string
  /** How much of the award period is behind us, 0 to 1: where an even pace would be today. */
  pace: number
  /** The line's explanation, under its bar (#115). */
  why: (row: Row) => React.ReactNode
  canOpen: (lineId: string) => boolean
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
        <span>
          <i className="fc-key-proj" />
          Projected to {end}
        </span>
        <span>
          <i className="fc-key-cap" />
          Approved
        </span>
        <span>
          <i className="fc-key-pace" />
          Where an even pace would be today
        </span>
      </div>
      <div className="fc-rows">
        {rows.map((l) => {
          const max = Math.max(l.budget, l.projected ?? 0, l.spent) * BAR_HEADROOM || 1
          const w = (v: number) => `${((Math.max(0, v) / max) * 100).toFixed(1)}%`
          const click = canOpen(l.id)
          const p = paceOf(l.spent, l.budget, pace)
          const pct = l.budget > 0 ? Math.round((l.spent / l.budget) * 100) : 0
          return (
            // The whole row opens on a click; the keyboard and a screen reader use the line's button.
            <div
              key={l.id}
              className={`fc-row ${click ? 'fc-click' : ''}`}
              onClick={click ? () => onOpen(l.id) : undefined}
            >
              <div className="fc-name">
                <b>{l.name}</b>
                <span className="fc-sub">{money(l.budget)} approved</span>
                {click && (
                  <button
                    type="button"
                    className="fc-more fc-btn"
                    aria-label={`${l.name}: view transactions`}
                    onClick={(ev) => {
                      ev.stopPropagation()
                      onOpen(l.id)
                    }}
                  >
                    View transactions ›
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
                      {pct >= PERCENT_INSIDE_MIN ? `${pct}%` : ''}
                    </span>
                  )}
                  {l.projected != null && (
                    <span
                      className={`fc-proj ${l.status === 'over' ? 'over' : ''}`}
                      style={{ left: w(l.spent), width: w(Math.max(0, l.projected - l.spent)) }}
                    />
                  )}
                  <span className="fc-cap" style={{ left: w(l.budget) }} />
                  <span className="fc-pace" style={{ left: w(l.budget * pace) }} />
                  {tip?.id === l.id && (
                    <span className="fc-tip" style={{ left: `${tip.x}%`, top: 0 }}>
                      <b>{l.name}</b>
                      Spent {money(l.spent)} of {money(l.budget)} ({pct}%)
                      <br />
                      Even pace today: {money(l.budget * pace)}
                      {l.projected != null && (
                        <>
                          <br />
                          Projected by {end}: {money(l.projected)}
                        </>
                      )}
                    </span>
                  )}
                </div>
                <div className="fc-bar-meta">
                  <span>
                    <b>{money(l.spent)}</b> spent
                    {l.rate != null && <> · {money(l.rate)} a month</>}
                  </span>
                  {l.status !== 'none' && (
                    <span className={`fc-ahead ${p.kind}`}>
                      {p.kind === 'on'
                        ? 'On pace'
                        : `${money(p.amount)} ${p.kind === 'ahead' ? 'ahead of' : 'behind'} pace`}
                    </span>
                  )}
                </div>
                {why(l)}
              </div>
              <div>
                <ForecastChip f={l} last={last} />
                {l.left != null && (
                  <span className="fc-sub">
                    {l.left >= 0 ? `${money(l.left)} left at end` : `${money(-l.left)} over at end`}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

/** A label on a white pill, as the chart's notes are drawn. */
function Pill({
  x,
  y,
  text,
  anchor = 'start',
  red,
}: {
  x: number
  y: number
  text: string
  anchor?: 'start' | 'middle' | 'end'
  red?: boolean
}) {
  const w = pillWidth(text)
  const left = anchor === 'start' ? x - 9 : anchor === 'end' ? x - w + 9 : x - w / 2
  return (
    <g>
      <rect className="fc-pill" x={left} y={y - 14} rx={10} width={w} height={20} />
      <text className={red ? 'fc-svg-red' : 'fc-svg-strong'} x={x} y={y} textAnchor={anchor}>
        {text}
      </text>
    </g>
  )
}

const pillWidth = (text: string) => text.length * CHAR_W + PILL_PAD

function LineChart({
  d,
  rows,
  last,
  canOpen,
  onOpen,
}: {
  d: ForecastData
  rows: Row[]
  last: string
  canOpen: (lineId: string) => boolean
  onOpen: (lineId: string) => void
}) {
  const [pick, setPick] = useState('all')
  const [hover, setHover] = useState<number | null>(null)
  // Ids unique on the page, so a second chart never borrows this one's gradients.
  const gid = useId().replace(/:/g, '')
  const l = rows.find((r) => r.id === pick) ?? rows[0]
  const start = d.engagement.periodStart!.slice(0, 7)
  const endP = d.engagement.periodEnd!.slice(0, 7)
  const months = monthsBetween(start, endP)
  const byMonth =
    l.id === 'all'
      ? d.counted.map((_, i) => rows.slice(1).reduce((t, r) => t + (r.byMonth[i] ?? 0), 0))
      : l.byMonth
  const p = PAD
  // Spending to date, a point at the end of each counted month (k = months from the start).
  let cum = 0
  const act: [number, number][] = [[0, 0]]
  const atMonth = new Map<number, { cum: number; month: number }>()
  d.counted.forEach((m, i) => {
    cum += byMonth[i] ?? 0
    const k = monthsBetween(start, m)
    act.push([k, cum])
    atMonth.set(k, { cum, month: byMonth[i] ?? 0 })
  })
  const lastX = act[act.length - 1][0]
  const over = l.status === 'over'
  const tone = over ? '#9b1c1c' : '#4a5d6c'
  const projAt = (k: number) => cum + (l.rate ?? 0) * Math.max(0, k - lastX)
  const proj: [number, number][] =
    l.rate == null
      ? []
      : [
          [lastX, cum],
          [months, projAt(months)],
        ]
  // Sized to the highest point drawn: after a refund an earlier total can be higher than the latest.
  const top = niceTop(
    Math.max(l.budget, ...proj.map((q) => q[1]), ...act.map((q) => q[1])) * CHART_HEADROOM || 1
  )
  const x = (k: number) => p.l + ((W - p.l - p.r) * k) / months
  const y = (v: number) => p.t + (H - p.t - p.b) * (1 - v / top)
  const pts = (a: [number, number][]) =>
    a.map(([k, v]) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const area = (a: [number, number][]) =>
    `M${x(a[0][0])},${y(0)} L${pts(a).replace(/ /g, ' L')} L${x(a[a.length - 1][0])},${y(0)} Z`
  const ticks = monthTicks(start, months, MAX_TICKS)
  const endLabel = `${money(projAt(months)).replace(/\.\d\d$/, '')} by ${shortMonth(endP).split(' ')[0]} ${d.engagement.periodEnd!.slice(8, 10).replace(/^0/, '')}`
  const endY = projAt(months)
  // The end label sits above its point, or below it when it would sit on the approved line (and it does not run out).
  const endLabelY =
    y(endY) + (!over && Math.abs(y(endY) - y(l.budget)) < LABEL_CLEAR ? LABEL_BELOW : -LABEL_ABOVE)
  const outK = over && l.rate ? lastX + (l.budget - cum) / l.rate : null
  const outLabel = l.runsOut ? `Runs out ${shortMonth(l.runsOut)}` : ''
  // Up to the last counted month the line holds its last counted total through a draft month (not counted).
  const cumAt = (k: number) => {
    let v = 0
    for (const [kk, m] of atMonth) if (kk <= k) v = m.cum
    return v
  }
  const hv = hover == null || hover > lastX ? null : (atMonth.get(hover) ?? null)
  // Past the last counted month a line with no burn rate has nothing to project: no readout there.
  const showTip = hover != null && (hover <= lastX || l.rate != null)
  const hoverValue = hover == null ? 0 : hover <= lastX ? cumAt(hover) : projAt(hover)
  const budgetLabel = `Approved ${money(l.budget).replace(/\.\d\d$/, '')}`
  return (
    <div className="fc-chart-wrap">
      <div className="fc-pick">
        {rows.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={r.id === l.id}
            onClick={() => setPick(r.id)}
          >
            <span>{r.name}</span>
            <ForecastChip f={r} last={last} />
          </button>
        ))}
      </div>
      <div>
        <div className="fc-legend">
          <span>
            <i className="fc-key-line" />
            Spent to date
          </span>
          <span>
            <i className="fc-key-dash" />
            Projected
          </span>
          <span>
            <i className="fc-key-dot" />
            Approved
          </span>
        </div>
        <div className="fc-plot">
          <svg
            className="fc-svg"
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={`${l.name}: spending and forecast`}
          >
            <defs>
              <linearGradient id={`${gid}-a`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#0b1f2e" stopOpacity={0.28} />
                <stop offset="1" stopColor="#0b1f2e" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id={`${gid}-p`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={tone} stopOpacity={0.16} />
                <stop offset="1" stopColor={tone} stopOpacity={0.01} />
              </linearGradient>
            </defs>
            {[0, 1, 2, 3, 4].map((t) => {
              const v = (top / 4) * t
              return (
                <g key={t}>
                  <line x1={p.l} x2={W - p.r} y1={y(v)} y2={y(v)} stroke="#e8edf1" />
                  <text x={p.l - 10} y={y(v) + 4} textAnchor="end">
                    {money(v).replace(/\.\d\d$/, '')}
                  </text>
                </g>
              )
            })}
            {ticks.map((t) => (
              <text key={t.k} x={x(t.k)} y={H - 10} textAnchor={t.k === months ? 'end' : 'middle'}>
                {t.label}
              </text>
            ))}
            {/* Above the approved amount: over budget. */}
            <rect
              x={p.l}
              y={p.t}
              width={W - p.l - p.r}
              height={Math.max(0, y(l.budget) - p.t)}
              fill="#9b1c1c"
              fillOpacity={0.04}
            />
            <line
              x1={p.l}
              x2={W - p.r}
              y1={y(l.budget)}
              y2={y(l.budget)}
              stroke="#0b1f2e"
              strokeWidth={1.5}
              strokeDasharray="5 4"
            />
            <line
              x1={x(lastX)}
              x2={x(lastX)}
              y1={p.t}
              y2={y(0)}
              stroke="#9aa9b5"
              strokeDasharray="3 4"
            />
            <text x={x(lastX) + 6} y={p.t + 12}>
              Last counted month · {shortMonth(last)}
            </text>
            {l.rate != null && (
              <>
                <path d={area(act)} fill={`url(#${gid}-a)`} />
                <path d={area(proj)} fill={`url(#${gid}-p)`} />
                <polyline
                  fill="none"
                  stroke={tone}
                  strokeWidth={2.5}
                  strokeDasharray="7 6"
                  strokeLinecap="round"
                  points={pts(proj)}
                />
              </>
            )}
            <polyline
              fill="none"
              stroke="#0b1f2e"
              strokeWidth={3}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={pts(act)}
            />
            {act.slice(1).map(([k, v]) => (
              <circle
                key={k}
                cx={x(k)}
                cy={y(v)}
                r={5}
                fill="#0b1f2e"
                stroke="#fff"
                strokeWidth={2}
              />
            ))}
            <Pill x={p.l + 15} y={y(l.budget) - 8} text={budgetLabel} />
            {l.rate != null && (
              <>
                <circle
                  cx={x(months)}
                  cy={y(endY)}
                  r={6}
                  fill="#fff"
                  stroke={tone}
                  strokeWidth={3}
                />
                <Pill x={x(months) - 12} y={endLabelY} text={endLabel} anchor="end" red={over} />
              </>
            )}
            {outK != null && (
              <>
                <circle
                  cx={x(outK)}
                  cy={y(l.budget)}
                  r={7}
                  fill="#9b1c1c"
                  stroke="#fff"
                  strokeWidth={2}
                />
                <Pill
                  x={Math.min(x(outK), W - p.r - pillWidth(outLabel) / 2)}
                  y={y(l.budget) + RUN_OUT_BELOW}
                  text={outLabel}
                  anchor="middle"
                  red
                />
              </>
            )}
            {showTip && (
              <line
                x1={x(hover!)}
                x2={x(hover!)}
                y1={p.t}
                y2={y(0)}
                stroke="#0b1f2e"
                strokeOpacity={0.35}
              />
            )}
            <rect
              x={p.l}
              y={p.t}
              width={W - p.l - p.r}
              height={y(0) - p.t}
              fill="transparent"
              onMouseMove={(e) => {
                const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect()
                const vx = ((e.clientX - r.left) / r.width) * W
                setHover(
                  Math.max(1, Math.min(months, Math.round(((vx - p.l) / (W - p.l - p.r)) * months)))
                )
              }}
              onMouseLeave={() => setHover(null)}
            />
          </svg>
          {showTip && (
            <span
              className="fc-tip"
              style={{ left: `${(x(hover!) / W) * 100}%`, top: `${(y(hoverValue) / H) * 100}%` }}
            >
              <b>{periodLabel(addMonths(start, hover! - 1))}</b>
              {hover! <= lastX ? 'Spent to date' : 'Projected'}: {money(hoverValue)}
              {hover! <= lastX && (
                <>
                  <br />
                  {hv ? `That month: ${money(hv.month)}` : 'That month: not counted (a draft)'}
                </>
              )}
              <br />
              {l.budget - hoverValue >= 0
                ? `${money(l.budget - hoverValue)} left`
                : `${money(hoverValue - l.budget)} over`}
            </span>
          )}
        </div>
        <p className="fc-call">
          <b>{l.name}</b>{' '}
          {l.rate == null ? (
            "has no spending yet, so there's no burn rate or forecast."
          ) : (
            <>
              spends about <b>{money(l.rate)}</b> a month. At that rate it reaches{' '}
              <b>{money(l.projected ?? 0)}</b> by {shortDate(d.engagement.periodEnd)}:{' '}
              {(l.left ?? 0) >= 0 ? (
                <>
                  <b>{money(l.left ?? 0)}</b> left.
                </>
              ) : (
                <>
                  <b>{money(-(l.left ?? 0))}</b> over
                  {l.runsOut && (
                    <>
                      , running out in <b>{periodLabel(l.runsOut)}</b>
                    </>
                  )}
                  .
                </>
              )}
            </>
          )}
        </p>
        {canOpen(l.id) && (
          <div className="fc-more-row">
            <button
              type="button"
              className="fc-more fc-btn"
              aria-label={`${l.name}: view transactions`}
              onClick={() => onOpen(l.id)}
            >
              View transactions ›
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** A line's transactions in the counted months, as the month page's grid lists them, with an export. */
function TransactionsModal({
  d,
  row,
  last,
  onClose,
}: {
  d: ForecastData
  row: Row
  last: string
  onClose: () => void
}) {
  const all = row.id === 'all'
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
          {money(row.spent)} spent in {d.counted.length} counted month
          {d.counted.length === 1 ? '' : 's'} (closed or submitted)
          {row.rate != null && <> · {money(row.rate)} a month</>} ·{' '}
          <ForecastChip f={row} last={last} />
        </p>
        <div className="fc-tx-tools">
          <select
            className="ad-input ad-select"
            aria-label="Month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          >
            <option value="">All counted months</option>
            {d.counted.map((m) => (
              <option key={m} value={m}>
                {periodLabel(m)}
              </option>
            ))}
          </select>
          <input
            className="ad-input"
            type="search"
            placeholder="Search item, payee or amount"
            aria-label="Search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button
            type="button"
            className="ad-btn ad-btn-navy"
            onClick={exportCsv}
            disabled={!shown.length}
          >
            Export CSV
          </button>
        </div>
      </div>
      {shown.length ? (
        <div className="fc-tx-scroll">
          <table className="ad-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Date</th>
                <th>Payee</th>
                {all && <th>Budget line</th>}
                <th className="ad-num">Charged</th>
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
                  <td className="ad-num">{money(t.amount)}</td>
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
                <td className="ad-num">{money(sum)}</td>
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
