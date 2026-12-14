import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  FORECAST_MIN_MONTHS,
  UNDERSPEND_PERCENT,
  addMonths,
  awardForecast,
  type ForecastData,
  type ForecastResult,
} from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import { Chip, Empty, ErrorNote, Modal, Tile } from '@/components/ui'
import { money, periodLabel, shortDate } from '@/lib/format'
import {
  forecastCsv,
  matchesTransaction,
  niceTop,
  paceOf,
  shortMonth,
  spanMonths,
} from '@/lib/forecast'
import './forecast.css'

type Row = ForecastResult & { id: string; name: string; byMonth: number[] }

/** A line's forecast in one chip: when it runs out, how much it leaves, on track, or no spending. */
export function ForecastChip({ f, last }: { f: ForecastResult; last?: string }) {
  if (f.status === 'none') return <Chip tone="muted">No spending yet</Chip>
  if (f.status === 'over')
    return (
      <Chip tone="danger">
        {f.runsOut && f.runsOut === last && f.spent >= f.budget
          ? 'Over budget now'
          : `Runs out ${f.runsOut ? periodLabel(f.runsOut) : ''}`}
      </Chip>
    )
  if (f.status === 'under') return <Chip tone="warn">Underspends {f.leftPercent}%</Chip>
  return <Chip tone="ok">On track</Chip>
}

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
  const f = useMemo(() => (d ? awardForecast(d) : null), [d])

  if (status === 404) return <Empty>Not found.</Empty>
  if (error) return <ErrorNote message={error} />
  if (!d || !f) return <p className="text-soft">Loading…</p>

  const e = d.engagement
  const last = d.counted[d.counted.length - 1]
  const end = e.periodEnd ? shortDate(e.periodEnd) : ''
  const rows: Row[] = f.lines
  const watch = rows.filter((l) => l.status === 'over' || l.status === 'under')
  const total: Row = { ...f.total, id: 'all', name: 'Whole award', byMonth: [] }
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
              value={money(f.total.rate ?? 0)}
              note={`a month, average of ${countedWords}`}
            />
            <Tile
              label="Spent to date"
              value={money(f.total.spent)}
              note={`of ${money(f.total.budget)} approved`}
            />
            <Tile
              label={`Projected at ${end}`}
              value={money(f.total.projected ?? f.total.spent)}
              warn={f.total.status === 'over'}
              note={
                (f.total.left ?? 0) >= 0
                  ? `${money(f.total.left ?? 0)} left (${f.total.leftPercent ?? 0}%)`
                  : `${money(-(f.total.left ?? 0))} over`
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
              {view === 'progress' ? (
                <ProgressChart
                  rows={rows}
                  end={end}
                  last={last}
                  pace={
                    f.monthsTotal
                      ? Math.min(
                          1,
                          (spanMonths(e.periodStart!.slice(0, 7), last) + 1) / f.monthsTotal
                        )
                      : 0
                  }
                  onOpen={setOpen}
                />
              ) : (
                <LineChart d={d} rows={[total, ...rows]} last={last} />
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
                      const click = l.status !== 'none' || l.id === 'all'
                      const go = () => click && setOpen(l.id)
                      return (
                        <tr
                          key={l.id}
                          className={click ? 'fc-click' : ''}
                          tabIndex={click ? 0 : undefined}
                          onClick={go}
                          onKeyDown={(k) => {
                            if (k.key === 'Enter' || k.key === ' ') {
                              k.preventDefault()
                              go()
                            }
                          }}
                        >
                          <td>
                            {click ? <span className="fc-link">{l.name}</span> : <b>{l.name}</b>}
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
                            {click && <span className="fc-more">View transactions ›</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <details className="fc-assume">
                <summary>How this is worked out</summary>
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
                    "Underspends" means more than {UNDERSPEND_PERCENT}% of a line would be left.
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
      {open && (
        <TransactionsModal
          d={d}
          row={open === 'all' ? total : rows.find((l) => l.id === open)!}
          last={last}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  )
}

function ProgressChart({
  rows,
  end,
  last,
  pace,
  onOpen,
}: {
  rows: Row[]
  end: string
  last: string
  /** How much of the award period is behind us, 0 to 1: where an even pace would be today. */
  pace: number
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
          const max = Math.max(l.budget, l.projected ?? 0, l.spent) * 1.06 || 1
          const w = (v: number) => `${((v / max) * 100).toFixed(1)}%`
          const click = l.status !== 'none'
          const go = () => click && onOpen(l.id)
          const p = paceOf(l.spent, l.budget, pace)
          const pct = l.budget > 0 ? Math.round((l.spent / l.budget) * 100) : 0
          return (
            <div
              key={l.id}
              className={`fc-row ${click ? 'fc-click' : ''}`}
              tabIndex={click ? 0 : undefined}
              role={click ? 'button' : undefined}
              onClick={go}
              onKeyDown={(k) => {
                if (k.key === 'Enter' || k.key === ' ') {
                  k.preventDefault()
                  go()
                }
              }}
            >
              <div className="fc-name">
                {click ? <span className="fc-link">{l.name}</span> : <b>{l.name}</b>}
                <span className="fc-sub">{money(l.budget)} approved</span>
                {click && <span className="fc-more">View transactions ›</span>}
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
                  {click && (
                    <span className="fc-spent" style={{ width: w(Math.min(l.spent, max)) }}>
                      {pct >= 12 ? `${pct}%` : ''}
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
                  {click && (
                    <span className={`fc-ahead ${p.kind}`}>
                      {p.kind === 'on'
                        ? 'On pace'
                        : `${money(p.amount)} ${p.kind === 'ahead' ? 'ahead of' : 'behind'} pace`}
                    </span>
                  )}
                </div>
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

/** A label on a white pill, as the chart's notes are drawn (about 6.8 units a character at 12px). */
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
  const w = text.length * 6.8 + 18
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

function LineChart({ d, rows, last }: { d: ForecastData; rows: Row[]; last: string }) {
  const [pick, setPick] = useState('all')
  const [hover, setHover] = useState<number | null>(null)
  const l = rows.find((r) => r.id === pick) ?? rows[0]
  const start = d.engagement.periodStart!.slice(0, 7)
  const endP = d.engagement.periodEnd!.slice(0, 7)
  const months = spanMonths(start, endP) + 1
  const byMonth =
    l.id === 'all'
      ? d.counted.map((_, i) => rows.slice(1).reduce((t, r) => t + (r.byMonth[i] ?? 0), 0))
      : l.byMonth
  const W = 760
  const H = 340
  const p = { l: 72, r: 24, t: 26, b: 34 }
  // Spending to date, a point at the end of each counted month (k = months from the start).
  let cum = 0
  const act: [number, number][] = [[0, 0]]
  const atMonth = new Map<number, { cum: number; month: number }>()
  d.counted.forEach((m, i) => {
    cum += byMonth[i] ?? 0
    const k = spanMonths(start, m) + 1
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
  const top = niceTop(Math.max(l.budget, ...proj.map((q) => q[1]), cum) * 1.08 || 1)
  const x = (k: number) => p.l + ((W - p.l - p.r) * k) / months
  const y = (v: number) => p.t + (H - p.t - p.b) * (1 - v / top)
  const pts = (a: [number, number][]) =>
    a.map(([k, v]) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const area = (a: [number, number][]) =>
    `M${x(a[0][0])},${y(0)} L${pts(a).replace(/ /g, ' L')} L${x(a[a.length - 1][0])},${y(0)} Z`
  const ticks = Array.from({ length: Math.floor(months / 2) + 1 }, (_, i) => i * 2)
  const endLabel = `${money(projAt(months)).replace(/\.\d\d$/, '')} by ${shortMonth(endP).split(' ')[0]} ${d.engagement.periodEnd!.slice(8, 10).replace(/^0/, '')}`
  const endY = projAt(months)
  // The end label sits above its point, or below it when it would sit on the approved line (and it does not run out).
  const endLabelY = y(endY) + (!over && Math.abs(y(endY) - y(l.budget)) < 24 ? 26 : -16)
  const outK = over && l.rate ? lastX + (l.budget - cum) / l.rate : null
  const outLabel = l.runsOut ? `Runs out ${shortMonth(l.runsOut)}` : ''
  const hv = hover == null ? null : hover <= lastX ? (atMonth.get(hover) ?? null) : null
  const hoverValue = hover == null ? 0 : hover <= lastX ? (hv?.cum ?? 0) : projAt(hover)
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
              <linearGradient id="fc-ga" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#0b1f2e" stopOpacity={0.28} />
                <stop offset="1" stopColor="#0b1f2e" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="fc-gp" x1="0" y1="0" x2="0" y2="1">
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
            {ticks.map((k) => (
              <text
                key={k}
                x={x(k)}
                y={H - 10}
                textAnchor={k === 0 ? 'start' : k === months ? 'end' : 'middle'}
              >
                {shortMonth(addMonths(start, k)).split(' ')[0]}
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
                <path d={area(act)} fill="url(#fc-ga)" />
                <path d={area(proj)} fill="url(#fc-gp)" />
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
                  x={Math.min(x(outK), W - p.r - (outLabel.length * 6.8 + 18) / 2)}
                  y={y(l.budget) + 32}
                  text={outLabel}
                  anchor="middle"
                  red
                />
              </>
            )}
            {hover != null && (
              <line
                x1={x(hover)}
                x2={x(hover)}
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
          {hover != null && (
            <span
              className="fc-tip"
              style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(hoverValue) / H) * 100}%` }}
            >
              <b>{periodLabel(addMonths(start, hover - 1))}</b>
              {hover <= lastX ? 'Spent to date' : 'Projected'}: {money(hoverValue)}
              {hv && (
                <>
                  <br />
                  That month: {money(hv.month)}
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
                  <b>{money(l.left ?? 0)}</b> left ({l.leftPercent}%).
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
  const [month, setMonth] = useState('')
  const [q, setQ] = useState('')
  const shown = list.filter((t) => (!month || t.period === month) && matchesTransaction(t, q))
  const sum = shown.reduce((t, x) => t + x.amount, 0)
  const exportCsv = () => {
    const blob = new Blob([forecastCsv(shown, names)], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${row.name} transactions.csv`
    a.click()
    URL.revokeObjectURL(a.href)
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
            className="ad-input"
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
                <tr key={t.key}>
                  <td>
                    <Link
                      className="fc-link"
                      to={`/reports/${t.reportId}`}
                      title={`Open ${periodLabel(t.period)}`}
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
