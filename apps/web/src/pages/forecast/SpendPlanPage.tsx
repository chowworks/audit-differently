import { useEffect, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  SPEND_PLAN_STEP,
  addMonths,
  cents,
  evenPaceShare,
  forecastOf,
  monthsBetween,
  planToDate,
  spendPlanProblem,
  type ForecastData,
  type ForecastResult,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { Button, Empty, ErrorNote, Modal, Notice, Tile } from '@/components/ui'
import { Placeholder } from '@/components/Placeholder'
import { money, periodLabel, shortDate } from '@/lib/format'
import { monthTicks, niceTop, paceOf, shortMonth } from '@/lib/forecast'
import { engagementPath } from '@/nav/places'
import './forecast.css'

/** The plan chart's drawing box, in its own units. */
const W = 1000
const H = 360
const X0 = 70
const X1 = 980
const Y0 = 320
const Y1 = 30
/** The bars' box under it: tall enough to drag a month's point with care. */
const BAR_H = 240
const BAR_BASE = 210
const BAR_TOP = 180
/** With Shift, an arrow key moves a point this much. */
const BIG_STEP = 1000
/** While it is drawn, a plan may run this far past the approved amount (Save still waits for it to match). */
const DRAW_ROOM = 1.25

/** Shapes to start from: each month's weight, stretched over the award's months. */
const SHAPES: [string, string, (t: number) => number][] = [
  ['even', 'Even', () => 1],
  ['front', 'Front-loaded', (t) => 3 - 2.7 * t],
  ['bell', 'Bell curve', (t) => 0.3 + 1.6 * Math.exp(-((t - 0.5) ** 2) / 0.06)],
  ['back', 'Back-loaded', (t) => 0.3 + 2.7 * t],
  ['late', 'Late spend', (t) => 0.2 + 3.8 * t ** 3],
]

/**
 * Set a plan (#233): a budget line's spend plan, drawn as what it should have spent by the end of each month and set
 * by dragging the points (or typing each month). The pace and the forecast follow as it changes; Save waits until the
 * plan reaches the approved amount by the last month. Owners and bookkeepers, as the burn rate is.
 */
export function SpendPlanPage({ engagementId, lineId }: { engagementId: string; lineId: string }) {
  const { data: d, error, status } = useLoad<ForecastData>(`/engagements/${engagementId}/forecast`)
  if (status === 404) return <Empty>Not found.</Empty>
  if (error) return <ErrorNote message={error} />
  if (!d) return <Placeholder cards={2} title={false} />
  const line = d.lines.find((l) => l.id === lineId)
  if (!line) return <Empty>That budget line is not on this engagement.</Empty>
  const { periodStart, periodEnd } = d.engagement
  if (!periodStart || !periodEnd || monthsBetween(periodStart, periodEnd) <= 0)
    return (
      <Empty>
        Add the award&apos;s start and end dates to the engagement before setting a plan.
      </Empty>
    )
  return <PlanEditor key={line.id} d={d} lineId={line.id} />
}

function PlanEditor({ d, lineId }: { d: ForecastData; lineId: string }) {
  const api = useApi()
  const navigate = useNavigate()
  const line = d.lines.find((l) => l.id === lineId)!
  const e = d.engagement
  const start = e.periodStart!.slice(0, 7)
  const end = e.periodEnd!.slice(0, 7)
  const n = monthsBetween(start, end)
  const months = useMemo(() => Array.from({ length: n }, (_, i) => addMonths(start, i)), [n, start])
  const budget = line.budget
  const back = engagementPath(e.id, 'budget')
  const last = d.counted[d.counted.length - 1] ?? null
  const lastI = last ? months.indexOf(last) : -1

  const snap = (v: number) =>
    Math.min(budget, Math.max(0, Math.round(v / SPEND_PLAN_STEP) * SPEND_PLAN_STEP))
  /** A shape over the award's months, to date: snapped, the last month exactly the approved amount. */
  const shaped = (weight: (t: number) => number) => {
    const w = months.map((_, i) => weight(n > 1 ? i / (n - 1) : 0))
    const total = w.reduce((a, b) => a + b, 0)
    let run = 0
    return w.map((x, i) => {
      run += x
      return i === n - 1 ? budget : snap((run / total) * budget)
    })
  }
  const toDate = (monthly: number[]) => {
    let run = 0
    return monthly.map((x) => (run = cents(run + x)))
  }
  const saved = line.plan
  const [loaded] = useState<number[]>(() =>
    saved ? toDate(months.map((m) => saved.amounts[saved.months.indexOf(m)] ?? 0)) : shaped(() => 1)
  )
  const [cum, setCum] = useState<number[]>(loaded)
  const [shape, setShape] = useState<string | null>(saved ? null : 'even')
  // The point being dragged: on the plan to date or on a month's bar, and that chart's scale when the drag began.
  const [drag, setDrag] = useState<{ on: 'plan' | 'bar'; i: number; scale: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  // The month box being typed in, as typed: every other box shows its month's amount.
  const [typing, setTyping] = useState<{ i: number; text: string } | null>(null)
  // Leaving with a changed plan asks first (#233 review): Cancel here, and the browser's own close or reload.
  const [leaving, setLeaving] = useState(false)
  const dirty = cum.some((v, i) => v !== loaded[i])
  useEffect(() => {
    if (!dirty || busy) return
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])

  const monthly = cum.map((v, i) => cents(v - (i ? cum[i - 1] : 0)))
  /**
   * Sets one month's own amount, up or down: the other months keep theirs, and the plan to date follows. A month never
   * goes below $0, and the whole plan never past the room it may be drawn in (nor a month below what it already holds
   * because of that room: one typed past it). A drag snaps to the step (`snapIt`); the arrow keys move by the step from
   * where the month is. Within a step of the approved amount, the plan lands on it exactly, so an amount that isn't a
   * whole step can still be reached by dragging (#233 review).
   */
  const setMonth = (i: number, v: number, snapIt = true) => {
    const others = cents(cum[n - 1] - monthly[i])
    let want = Math.max(0, snapIt ? Math.round(v / SPEND_PLAN_STEP) * SPEND_PLAN_STEP : cents(v))
    if (Math.abs(others + want - budget) < SPEND_PLAN_STEP) want = Math.max(0, budget - others)
    const room = Math.max(monthly[i], budget * DRAW_ROOM - others)
    const next = monthly.slice()
    next[i] = cents(Math.min(want, Math.max(0, room)))
    if (next[i] === monthly[i]) return
    setCum(toDate(next))
    setShape(null)
  }
  /**
   * Moves a point of the plan to date: that month changes, and the points after it move with it, so later months keep
   * their amounts. A point comes down only as far as the one before it (that month at $0).
   */
  const setToDate = (i: number, v: number) => setMonth(i, v - (i ? cum[i - 1] : 0))
  const planMap = new Map(months.map((m, i) => [m, monthly[i]]))

  // What was spent: the counted months, and what the open ones charged so far.
  const spentIn = new Map(d.counted.map((p, i) => [p, line.byMonth[i] ?? 0]))
  const openIn = new Map((d.open ?? []).map((p, i) => [p, line.openByMonth?.[i] ?? 0]))
  const closed = cents(line.byMonth.reduce((t, v) => t + v, 0))
  const spentCum = toDate(months.map((m) => spentIn.get(m) ?? 0))
  // With nothing counted yet, the forecast starts at the award's first month: counted from the month before it.
  const lastCounted = last ?? addMonths(start, -1)
  const monthsLeft = Math.max(0, monthsBetween(lastCounted, end) - 1)
  const open = (d.open ?? []).map((period) => ({ period, amount: openIn.get(period) ?? 0 }))
  const forecast = (perMonth?: (m: string) => number): ForecastResult =>
    forecastOf(budget, closed, d.counted.length, monthsLeft, lastCounted, open, perMonth)
  const withPlan = forecast((m) => planMap.get(m) ?? 0)
  // Today: the saved plan, else the burn rate.
  const savedMap = saved && new Map(saved.months.map((m, i) => [m, saved.amounts[i]]))
  const today = forecast(savedMap ? (m) => savedMap.get(m) ?? 0 : undefined)
  const share = last ? evenPaceShare(e.periodStart!, e.periodEnd!, last) : 0
  const todayPace = paceOf(closed, budget, share, saved && last ? planToDate(saved, last) : null)

  const unscheduled = cents(budget - cum[n - 1])
  const problem = spendPlanProblem(
    Object.fromEntries(planMap),
    e.periodStart!,
    e.periodEnd!,
    budget
  )
  /** Exact, no band (owner's decision, 2026-12-29): on plan only when it spends the approved amount to the cent. */
  const planWords = (f: ForecastResult) =>
    f.left == null
      ? 'No spending yet'
      : f.left === 0
        ? 'On plan'
        : f.left > 0
          ? `${money(f.left)} behind plan`
          : `${money(-f.left)} ahead of plan`
  const draftWords =
    unscheduled > 0 ? `The plan leaves ${money(unscheduled)} unscheduled` : planWords(withPlan)
  const todayWords = saved
    ? planWords(today)
    : todayPace.kind === 'on'
      ? 'On pace'
      : `${money(todayPace.amount)} ${todayPace.kind === 'ahead' ? 'ahead of' : 'behind'} pace`
  const endWords = shortDate(e.periodEnd!)
  const outcome = (f: ForecastResult) =>
    f.projected == null
      ? 'No spending yet, so no forecast.'
      : `Projected ${money(f.projected)} at ${endWords}: ${
          f.left === 0
            ? 'spends it all.'
            : (f.left ?? 0) > 0
              ? `set to underspend by ${money(f.left ?? 0)}.`
              : `set to run ${money(-(f.left ?? 0))} over.`
        }`

  // The chart.
  // Room for a plan drawn past the approved amount; and while a point is dragged, the scale it began with.
  const topNow = niceTop(
    Math.max(budget * DRAW_ROOM, withPlan.projected ?? 0, spentCum[Math.max(0, lastI)] ?? 0)
  )
  const top = drag?.on === 'plan' ? drag.scale : topNow
  const xOf = (i: number) => X0 + ((i + 1) / n) * (X1 - X0)
  const yOf = (v: number) => Y0 - (v / top) * (Y0 - Y1)
  const pt = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`
  const line0 = pt(X0, Y0)
  const evenPts = [line0, ...months.map((_, i) => pt(xOf(i), yOf(((i + 1) / n) * budget)))].join(
    ' '
  )
  const planPts = [line0, ...cum.map((v, i) => pt(xOf(i), yOf(v)))].join(' ')
  const spentPts =
    lastI >= 0
      ? [line0, ...spentCum.slice(0, lastI + 1).map((v, i) => pt(xOf(i), yOf(v)))].join(' ')
      : ''
  const spentNow = lastI >= 0 ? spentCum[lastI] : 0
  let proj = spentNow
  const projPts =
    lastI >= 0
      ? [
          pt(xOf(lastI), yOf(spentNow)),
          ...months.slice(lastI + 1).map((m, k) => {
            proj += Math.max(planMap.get(m) ?? 0, openIn.get(m) ?? 0)
            return pt(xOf(lastI + 1 + k), yOf(proj))
          }),
        ].join(' ')
      : ''
  const grid = [0, 1, 2, 3, 4].map((k) => (top / 4) * k)
  const ticks = monthTicks(start, n, 12)
  // The bars' scale holds still while a point is dragged, so the point stays under the pointer.
  const barScale = niceTop(
    Math.max(...monthly, ...months.map((m) => spentIn.get(m) ?? 0), (budget / n) * 2, 1) * 1.1
  )
  const maxBar = drag?.on === 'bar' ? drag.scale : barScale
  const bh = (v: number) => (Math.min(maxBar, Math.max(0, v)) / maxBar) * BAR_TOP
  const move = (ev: PointerEvent<SVGSVGElement>) => {
    if (drag == null) return
    const r = ev.currentTarget.getBoundingClientRect()
    if (drag.on === 'bar') {
      const y = ((ev.clientY - r.top) / r.height) * BAR_H
      setMonth(drag.i, ((BAR_BASE - y) / BAR_TOP) * drag.scale)
    } else {
      const y = ((ev.clientY - r.top) / r.height) * H
      setToDate(drag.i, ((Y0 - y) / (Y0 - Y1)) * drag.scale)
    }
  }
  const stop = () => setDrag(null)
  /** A point pressed: the drag follows the pointer even past the chart's edge, and a box being typed in lets go. */
  const grab = (on: 'plan' | 'bar', i: number, scale: number) => (ev: PointerEvent<SVGElement>) => {
    ev.preventDefault()
    ev.currentTarget.setPointerCapture?.(ev.pointerId)
    setTyping(null)
    setDrag({ on, i, scale })
  }
  // Each point's touch area, round it: as wide as a month's room allows, up to 22 units.
  const hitR = Math.max(10, Math.min(22, (X1 - X0) / n / 2))
  // Either chart's point, by the keyboard: the same step moves the month, and with it the plan to date.
  const key = (i: number) => (ev: KeyboardEvent) => {
    const step = ev.shiftKey ? BIG_STEP : SPEND_PLAN_STEP
    if (ev.key === 'ArrowUp' || ev.key === 'ArrowRight') {
      ev.preventDefault()
      setMonth(i, monthly[i] + step, false)
    } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft') {
      ev.preventDefault()
      setMonth(i, monthly[i] - step, false)
    }
  }
  const bw = Math.max(4, Math.min(20, (X1 - X0) / n / 2 - 3))

  const save = async () => {
    setBusy(true)
    setFailed(null)
    try {
      // What this page planned against: the server refuses the save if either changed meanwhile.
      await api.put(`/engagements/${e.id}/spend-plans/${line.id}`, {
        months: Object.fromEntries(planMap),
        total: budget,
        savedAt: saved?.savedAt ?? null,
      })
      navigate(back)
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  const remove = async () => {
    setBusy(true)
    setFailed(null)
    try {
      await api.del(`/engagements/${e.id}/spend-plans/${line.id}`)
      navigate(back)
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
      setRemoving(false)
      setBusy(false)
    }
  }

  return (
    <div>
      <div className="ad-head">
        <div className="min-w-0">
          <h1 className="ad-h1">Set a plan: {line.name}</h1>
          <p className="ad-sub">
            Drag a green point on either chart: the plan to date above, or what each month spends
            below. The pace and the forecast follow as you go.
          </p>
        </div>
      </div>

      {saved?.scaled && (
        <Notice tone="info">
          Plan scaled to the new amount: the approved amount changed since it was saved, and each
          month kept its share. Save it to keep it as it is now. Once you save, this note goes away
          and the burn rate stops saying &ldquo;Plan scaled to the new amount&rdquo;.
        </Notice>
      )}

      <div className="fc-tiles">
        <Tile
          label="Approved"
          value={money(budget)}
          note={`${shortDate(e.periodStart!)} – ${endWords}`}
        />
        <Tile
          label="Spent to date"
          value={money(closed)}
          note={
            last
              ? `${shortMonth(d.counted[0]).split(' ')[0]}–${shortMonth(last).split(' ')[0]}, ${d.counted.length} month${d.counted.length === 1 ? '' : 's'} counted`
              : 'No month counted yet'
          }
        />
        <Tile
          label={last ? `Plan by the end of ${periodLabel(last)}` : 'Plan to date'}
          value={money(last ? planToDate({ months, amounts: monthly }, last) : 0)}
          note={draftWords}
        />
        <Tile
          label={`Projected at ${endWords}`}
          value={withPlan.projected == null ? '—' : money(withPlan.projected)}
          warn={withPlan.status === 'over'}
          note={
            withPlan.left == null
              ? 'No spending yet'
              : withPlan.left >= 0
                ? `${money(withPlan.left)} left`
                : `${money(-withPlan.left)} over`
          }
        />
      </div>

      <section className="ad-card">
        <header className="ad-card-head fc-vis-head">
          <h2 className="ad-card-title">The plan</h2>
          <div className="pl-shapes" role="group" aria-label="Start from a shape">
            {SHAPES.map(([k, label, weight]) => (
              <button
                key={k}
                type="button"
                className="pl-shape"
                aria-pressed={shape === k}
                onClick={() => {
                  setCum(shaped(weight))
                  setShape(k)
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </header>
        <div className="ad-card-body">
          <div className="fc-legend">
            <span>
              <i className="pl-key-plan" />
              The plan to date (drag a point)
            </span>
            {lastI >= 0 && (
              <>
                <span>
                  <i className="pl-key-spent" />
                  Spent to date
                </span>
                <span>
                  <i className="pl-key-proj" />
                  Projected with this plan
                </span>
              </>
            )}
            <span>
              <i className="pl-key-even" />
              Even pace
            </span>
            <span>
              <i className="pl-key-cap" />
              Approved
            </span>
          </div>
          <svg
            className="pl-chart"
            viewBox={`0 0 ${W} ${H}`}
            role="group"
            aria-label={`${line.name}: the plan to date against what was spent`}
            onPointerMove={move}
            onPointerUp={stop}
            onPointerCancel={stop}
          >
            {grid.map((v) => (
              <g key={v}>
                <line x1={X0} x2={X1} y1={yOf(v)} y2={yOf(v)} className="pl-grid" />
                <text x={X0 - 8} y={yOf(v) + 4} textAnchor="end" className="pl-axis">
                  {v ? money(v).replace(/\.\d\d$/, '') : '$0'}
                </text>
              </g>
            ))}
            <line x1={X0} x2={X1} y1={yOf(budget)} y2={yOf(budget)} className="pl-cap" />
            <text x={X1 - 4} y={yOf(budget) - 6} textAnchor="end" className="pl-cap-label">
              Approved {money(budget).replace(/\.\d\d$/, '')}
            </text>
            {lastI >= 0 && (
              <>
                <line x1={xOf(lastI)} x2={xOf(lastI)} y1={20} y2={Y0} className="pl-last" />
                <text x={xOf(lastI)} y={14} textAnchor="middle" className="pl-axis">
                  Last counted: {shortMonth(last!).split(' ')[0]}
                </text>
              </>
            )}
            <polyline points={evenPts} className="pl-even" />
            {projPts && <polyline points={projPts} className="pl-proj" />}
            {spentPts && <polyline points={spentPts} className="pl-spent" />}
            <polyline points={planPts} className="pl-plan" />
            {cum.map((v, i) => (
              <circle
                key={`hit-${months[i]}`}
                className="pl-hit"
                cx={xOf(i)}
                cy={yOf(v)}
                r={hitR}
                aria-hidden="true"
                onPointerDown={grab('plan', i, topNow)}
              />
            ))}
            {cum.map((v, i) => (
              <circle
                key={months[i]}
                className="pl-pt"
                cx={xOf(i)}
                cy={yOf(v)}
                r={9}
                tabIndex={0}
                role="slider"
                aria-label={`Plan to date by the end of ${periodLabel(months[i])}`}
                aria-valuemin={i ? cum[i - 1] : 0}
                aria-valuemax={budget * DRAW_ROOM}
                aria-valuenow={v}
                aria-valuetext={money(v)}
                onPointerDown={grab('plan', i, topNow)}
                onKeyDown={key(i)}
              >
                <title>{`Plan to date by the end of ${periodLabel(months[i])}: ${money(v)}`}</title>
              </circle>
            ))}
            {ticks.map((t) => (
              <text key={t.k} x={xOf(t.k - 1)} y={342} textAnchor="middle" className="pl-axis">
                {t.label}
              </text>
            ))}
          </svg>
          <h3 className="ad-eyebrow mt-2 mb-1">Each month&apos;s own spending (drag a point)</h3>
          <svg
            className="pl-chart"
            viewBox={`0 0 ${W} ${BAR_H}`}
            role="group"
            aria-label="Planned and spent by month"
            onPointerMove={move}
            onPointerUp={stop}
            onPointerCancel={stop}
          >
            <line x1={X0} x2={X1} y1={BAR_BASE} y2={BAR_BASE} className="pl-grid" />
            {months.map((m, i) => {
              const x = xOf(i) - bw - 1
              const pv = monthly[i]
              const sv = spentIn.get(m)
              return (
                <g key={m}>
                  <rect
                    x={x}
                    y={BAR_BASE - bh(pv)}
                    width={bw}
                    height={bh(pv)}
                    rx={3}
                    className="pl-bar-plan"
                  >
                    <title>{`Planned ${money(pv)} in ${periodLabel(m)}`}</title>
                  </rect>
                  <circle
                    className="pl-hit"
                    cx={x + bw / 2}
                    cy={BAR_BASE - bh(pv)}
                    r={hitR}
                    aria-hidden="true"
                    onPointerDown={grab('bar', i, barScale)}
                  />
                  <circle
                    className="pl-pt"
                    cx={x + bw / 2}
                    cy={BAR_BASE - bh(pv)}
                    r={8}
                    tabIndex={0}
                    role="slider"
                    aria-label={`Point for ${periodLabel(m)}`}
                    aria-valuemin={0}
                    aria-valuemax={budget * DRAW_ROOM}
                    aria-valuenow={pv}
                    aria-valuetext={money(pv)}
                    onPointerDown={grab('bar', i, barScale)}
                    onKeyDown={key(i)}
                  >
                    <title>{`Planned ${money(pv)} in ${periodLabel(m)}`}</title>
                  </circle>
                  {sv != null && (
                    <rect
                      x={x + bw + 2}
                      y={BAR_BASE - bh(sv)}
                      width={bw}
                      height={bh(sv)}
                      rx={3}
                      className="pl-bar-spent"
                    >
                      <title>{`Spent ${money(sv)} in ${periodLabel(m)}`}</title>
                    </rect>
                  )}
                </g>
              )
            })}
            {ticks.map((t) => (
              <text
                key={t.k}
                x={xOf(t.k - 1)}
                y={BAR_BASE + 22}
                textAnchor="middle"
                className="pl-axis"
              >
                {t.label}
              </text>
            ))}
          </svg>
          <p className="pl-help">
            Above, a point comes down only as far as the one before it, and the points after it move
            with it. Below, each point is that month alone: drag it up or down, and the other months
            keep theirs. Points snap to {money(SPEND_PLAN_STEP).replace(/\.\d\d$/, '')}, and a month
            never goes below $0. With the keyboard: Tab to a point, then the arrow keys (
            {money(SPEND_PLAN_STEP).replace(/\.\d\d$/, '')}; with Shift,{' '}
            {money(BIG_STEP).replace(/\.\d\d$/, '')}). On a small screen, typing each month in the
            By month table below is easier.
          </p>
          <div className="fc-legend mt-1">
            <span>
              <i className="pl-sq-plan" />
              Planned
            </span>
            <span>
              <i className="pl-sq-spent" />
              Spent
            </span>
          </div>
        </div>
      </section>

      <div className="pl-compare">
        <section className="ad-card">
          <div className="ad-card-body">
            <p className="ad-eyebrow">
              {saved ? 'Today, with the saved plan' : 'Today, with no plan (straight line)'}
            </p>
            <p className={`pl-big ${todayWords.startsWith('On ') ? 'on' : ''}`}>{todayWords}</p>
            <p className="text-soft">{outcome(today)}</p>
          </div>
        </section>
        <section className="ad-card">
          <div className="ad-card-body">
            <p className="ad-eyebrow">With this plan</p>
            <p className={`pl-big ${draftWords === 'On plan' ? 'on' : ''}`}>{draftWords}</p>
            <p className="text-soft">{outcome(withPlan)}</p>
          </div>
        </section>
      </div>

      <section className="ad-card mt-4">
        <header className="ad-card-head">
          <h2 className="ad-card-title">By month</h2>
        </header>
        <div className="ad-card-body">
          <div className="ad-tablewrap">
            <table className="ad-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="ad-num">Plan this month</th>
                  <th className="ad-num">Plan to date</th>
                  <th className="ad-num">Spent this month</th>
                  <th className="ad-num">Spent to date</th>
                  <th>Against the plan</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m, i) => {
                  const counted = spentIn.has(m)
                  const diff = cents(spentCum[i] - cum[i])
                  const kind = !counted ? '' : diff === 0 ? 'on' : diff < 0 ? 'behind' : 'ahead'
                  return (
                    <tr key={m}>
                      <td>
                        <b>{periodLabel(m)}</b>
                      </td>
                      <td className="ad-num">
                        <label className="sr-only" htmlFor={`plan-${m}`}>
                          Plan for {periodLabel(m)}
                        </label>
                        <input
                          id={`plan-${m}`}
                          className="ad-input pl-num"
                          inputMode="decimal"
                          // Counts as it is typed: this month alone changes, any amount from $0 up.
                          value={typing?.i === i ? typing.text : String(monthly[i])}
                          onChange={(ev) => {
                            const text = ev.target.value
                            setTyping({ i, text })
                            const clean = text.replace(/[$,\s]/g, '')
                            const want = clean === '' ? 0 : Number(clean)
                            if (!Number.isFinite(want) || want < 0) return
                            const next = monthly.slice()
                            next[i] = cents(want)
                            setCum(toDate(next))
                            setShape(null)
                          }}
                          onBlur={() => setTyping(null)}
                        />
                      </td>
                      <td className="ad-num">{money(cum[i])}</td>
                      <td className="ad-num">{counted ? money(spentIn.get(m)!) : '—'}</td>
                      <td className="ad-num">{counted ? money(spentCum[i]) : '—'}</td>
                      <td>
                        <span className={`fc-ahead ${kind}`}>
                          {!counted
                            ? 'Not counted yet'
                            : kind === 'on'
                              ? 'On plan'
                              : `${money(Math.abs(diff))} ${diff < 0 ? 'behind' : 'ahead'}`}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <div className="pl-actions">
        {problem && (
          <div className="ad-error pl-full" role="alert">
            <p className="m-0">⚠️ {problem}</p>
          </div>
        )}
        <ErrorNote message={failed} />
        <Button kind="navy" disabled={!!problem || busy} onClick={() => void save()}>
          Save plan
        </Button>
        <Link
          to={back}
          className="ad-btn-quiet pl-cancel"
          onClick={(ev) => {
            if (!dirty) return
            ev.preventDefault()
            setLeaving(true)
          }}
        >
          Cancel
        </Link>
        <span className="pl-gap" />
        {saved && (
          <button
            type="button"
            className="pl-remove"
            disabled={busy}
            onClick={() => setRemoving(true)}
          >
            Use even pace
          </button>
        )}
      </div>
      <p className="pl-help">
        A plan changes the burn rate page only: the pace marker, the forecast, the
        explanations&apos; drafts and Engagements to watch. The approved budget, the funder&apos;s
        form and the month checks stay as they are.
      </p>

      {leaving && (
        <Modal title="Leave without saving?" onClose={() => setLeaving(false)}>
          <p>Your changes to the plan for {line.name} aren&apos;t saved, and leaving drops them.</p>
          <div className="pl-actions">
            <Button kind="danger" onClick={() => navigate(back)}>
              Leave without saving
            </Button>
            <button
              type="button"
              className="ad-btn-quiet pl-cancel"
              onClick={() => setLeaving(false)}
            >
              Keep editing
            </button>
          </div>
        </Modal>
      )}

      {removing && (
        <Modal title="Use even pace?" onClose={() => setRemoving(false)}>
          <p>
            The spend plan for {line.name} is removed, and its burn rate goes back to an even pace
            over the award.
          </p>
          <div className="pl-actions">
            <Button kind="danger" disabled={busy} onClick={() => void remove()}>
              Remove the plan
            </Button>
            <button
              type="button"
              className="ad-btn-quiet pl-cancel"
              onClick={() => setRemoving(false)}
            >
              Keep it
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
