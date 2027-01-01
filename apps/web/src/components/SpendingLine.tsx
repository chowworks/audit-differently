import { useId, useState, type ReactNode } from 'react'
import { addMonths, monthsBetween, type ForecastResult } from '@ad/types'
import { ChartTable } from '@/components/ChartTable'
import { ForecastChip } from '@/components/ForecastChip'
import { money, periodLabel, shortDate } from '@/lib/format'
import { monthTicks, niceTop, projectedSteps, shortMonth } from '@/lib/forecast'
import '@/pages/forecast/forecast.css'

/**
 * Spending to date against the approved amount, one series at a time, picked from a list beside it (#97, #90): the
 * burn rate's budget lines and the Funds page's awards are drawn the same way. With a forecast, the line runs on to
 * the end at the burn rate and marks where it runs out.
 */

/** Room past the largest value, so the line never touches the edge. */
const CHART_HEADROOM = 1.08
/** The drawing, in SVG units: its size and the margins the axes' labels sit in. */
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

export interface LineSeries {
  id: string
  name: string
  budget: number
  /** Its first and last months, 'YYYY-MM'. */
  start: string
  end: string
  /** Its last day, ISO, for the end label and the summary under the chart. */
  endDate: string
  /** The counted months, 'YYYY-MM', oldest first, and what each spent. */
  counted: string[]
  byMonth: number[]
  /** The months still open and what each has charged so far. */
  open?: string[]
  openByMonth?: number[]
  /** What each open month is expected to come to, where that is more than its own charges: a whole award's, its lines' added up. */
  openExpected?: number[]
  /** Its forecast, where the page shows one. */
  forecast?: ForecastResult
  /** What each month to come expects, 'YYYY-MM', when a spend plan says it (#233); else the burn rate. */
  expected?: (month: string) => number
  /** Beside its name in the list when there is no forecast. */
  chip?: ReactNode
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

export function SpendingLine({
  series,
  openLabel,
  canOpen,
  onOpen,
}: {
  series: LineSeries[]
  /** The button that opens a series, e.g. "View transactions". */
  openLabel: string
  canOpen: (id: string) => boolean
  onOpen: (id: string) => void
}) {
  const [pick, setPick] = useState(series[0]?.id ?? '')
  const [hover, setHover] = useState<number | null>(null)
  // Ids unique on the page, so a second chart never borrows this one's gradients.
  const gid = useId().replace(/:/g, '')
  const l = series.find((r) => r.id === pick) ?? series[0]
  if (!l) return null
  const f = l.forecast
  const rate = f?.rate ?? null
  const start = l.start
  const endP = l.end
  const last = l.counted[l.counted.length - 1] ?? start
  const openMonths = (l.open ?? []).map((m, i) => {
    const amount = l.openByMonth?.[i] ?? 0
    return { m, amount, expected: l.openExpected?.[i] ?? amount }
  })
  // With a forecast, an open month after the last closed one is part of the projection; without, every month is spent.
  const points = [
    ...l.counted.map((m, i) => ({ m, amount: l.byMonth[i] ?? 0 })),
    ...openMonths.filter((o) => !f || o.m <= last),
  ].sort((a, b) => a.m.localeCompare(b.m))
  const months = monthsBetween(start, endP)
  const p = PAD
  // Spending to date, a point at the end of each counted month (k = months from the start).
  let cum = 0
  const act: [number, number][] = [[0, 0]]
  const atMonth = new Map<number, { cum: number; month: number }>()
  points.forEach(({ m, amount }) => {
    cum += amount
    const k = monthsBetween(start, m)
    act.push([k, cum])
    atMonth.set(k, { cum, month: amount })
  })
  const lastX = act[act.length - 1][0]
  const over = f?.status === 'over'
  const tone = over ? '#9b1c1c' : '#4a5d6c'
  // The forecast's own months, from the last counted one on.
  const steps: [number, number][] =
    f?.projected == null
      ? [[lastX, cum]]
      : projectedSteps(
          cum,
          lastX,
          months,
          l.expected ? (k) => l.expected!(addMonths(start, k - 1)) : (rate ?? 0),
          new Map(openMonths.map((o) => [monthsBetween(start, o.m), o.expected]))
        )
  const projAt = (k: number) => steps.find(([at]) => at === k)?.[1] ?? cum
  const proj: [number, number][] = f?.projected == null ? [] : steps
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
  const endLabel = `${money(projAt(months)).replace(/\.\d\d$/, '')} by ${shortMonth(endP).split(' ')[0]} ${l.endDate.slice(8, 10).replace(/^0/, '')}`
  const endY = projAt(months)
  // The end label sits above its point, or below it when it would sit on the approved line (and it does not run out).
  const endLabelY =
    y(endY) + (!over && Math.abs(y(endY) - y(l.budget)) < LABEL_CLEAR ? LABEL_BELOW : -LABEL_ABOVE)
  // Where the projection crosses the approved amount, between the months on either side; at once when it is passed.
  const cross = proj.findIndex((q) => q[1] >= l.budget)
  const outK = !over
    ? null
    : cross <= 0
      ? lastX
      : proj[cross - 1][0] + (l.budget - proj[cross - 1][1]) / (proj[cross][1] - proj[cross - 1][1])
  const outLabel = !f?.runsOut
    ? ''
    : f.spent >= f.budget
      ? 'Over budget now'
      : `Runs out ${shortMonth(f.runsOut)}`
  // Up to the last counted month the line holds its last counted total through a draft month (not counted).
  const cumAt = (k: number) => {
    let v = 0
    for (const [kk, m] of atMonth) if (kk <= k) v = m.cum
    return v
  }
  const hv = hover == null || hover > lastX ? null : (atMonth.get(hover) ?? null)
  // Past the last counted month a series with no burn rate has nothing to project: no readout there.
  const showTip = hover != null && (hover <= lastX || proj.length > 0)
  const hoverValue = hover == null ? 0 : hover <= lastX ? cumAt(hover) : projAt(hover)
  const budgetLabel = `Approved ${money(l.budget).replace(/\.\d\d$/, '')}`
  return (
    <div className="fc-chart-wrap">
      <div className="fc-pick">
        {series.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={r.id === l.id}
            onClick={() => setPick(r.id)}
          >
            <span>{r.name}</span>
            {r.forecast ? <ForecastChip f={r.forecast} /> : r.chip}
          </button>
        ))}
      </div>
      <div>
        <div className="fc-legend">
          <span>
            <i className="fc-key-line" />
            Spent to date
          </span>
          {f && (
            <span>
              <i className="fc-key-dash" />
              Projected
            </span>
          )}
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
            aria-label={`${l.name}: spending${f ? ' and forecast' : ' to date'}`}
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
            {/* No counted month yet (an award on the Every award view): no marker to place. */}
            {points.length > 0 && (
              <>
                <line
                  x1={x(lastX)}
                  x2={x(lastX)}
                  y1={p.t}
                  y2={y(0)}
                  stroke="#9aa9b5"
                  strokeDasharray="3 4"
                />
                <text x={x(lastX) + 6} y={p.t + 12}>
                  {f ? 'Last closed month' : 'Latest month'} ·{' '}
                  {shortMonth(f ? last : points[points.length - 1].m)}
                </text>
              </>
            )}
            {proj.length > 0 ? (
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
            ) : (
              !f && act.length > 1 && <path d={area(act)} fill={`url(#${gid}-a)`} />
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
            {proj.length > 0 && (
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
                  {hv ? `That month: ${money(hv.month)}` : 'That month: not started'}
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
          {!f ? (
            <>
              has spent <b>{money(cum)}</b> of <b>{money(l.budget)}</b>:{' '}
              {l.budget - cum >= 0 ? (
                <>
                  <b>{money(l.budget - cum)}</b> left.
                </>
              ) : (
                <>
                  <b>{money(cum - l.budget)}</b> over.
                </>
              )}
            </>
          ) : rate == null ? (
            "has no spending yet, so there's no burn rate or forecast."
          ) : (
            <>
              spends about <b>{money(rate)}</b> a month
              {l.expected ? ', follows its spend plan from here,' : ''} and is set to reach{' '}
              <b>{money(f.projected ?? 0)}</b> by {shortDate(l.endDate)}:{' '}
              {(f.left ?? 0) >= 0 ? (
                <>
                  <b>{money(f.left ?? 0)}</b> left.
                </>
              ) : (
                <>
                  <b>{money(-(f.left ?? 0))}</b> over
                  {f.runsOut && (
                    <>
                      , running out in <b>{periodLabel(f.runsOut)}</b>
                    </>
                  )}
                  .
                </>
              )}
            </>
          )}
        </p>
        {(proj.length ? months : lastX) > 0 && (
          <ChartTable
            caption={`${l.name}: spending by month, approved ${money(l.budget)}`}
            head={[
              'Month',
              'Spent that month',
              'Spent to date',
              ...(proj.length ? ['Projected'] : []),
            ]}
            rows={Array.from({ length: proj.length ? months : lastX }, (_, i) => i + 1).map((k) => {
              const at = atMonth.get(k)
              return [
                periodLabel(addMonths(start, k - 1)),
                at ? money(at.month) : k <= lastX ? 'Not started' : '',
                k <= lastX ? money(cumAt(k)) : '',
                ...(proj.length ? [k > lastX ? money(projAt(k)) : ''] : []),
              ]
            })}
          />
        )}
        {canOpen(l.id) && (
          <div className="fc-more-row">
            <button
              type="button"
              className="fc-more fc-btn"
              aria-label={`${l.name}: ${openLabel.toLowerCase()}`}
              onClick={() => onOpen(l.id)}
            >
              {openLabel} ›
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
