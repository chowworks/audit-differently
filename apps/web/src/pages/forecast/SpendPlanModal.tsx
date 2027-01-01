import { useEffect, useState, type PointerEvent } from 'react'
import {
  SPEND_PLAN_STEP,
  addMonths,
  cents,
  evenPlan,
  forecastOf,
  monthsBetween,
  type ForecastData,
  type ForecastLineData,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote, Modal, Notice } from '@/components/ui'
import { ForecastChip } from '@/components/ForecastChip'
import { money, shortDate } from '@/lib/format'
import { niceTop } from '@/lib/forecast'
import { PlanTour } from './PlanTour'

/** The chart's drawing box, in its own units: the closed months, a gap, then the months still to come. */
const X0 = 70
const X1 = 990
const Y0 = 290
const Y1 = 24
const H = 340
/** The room between the closed months and the ones to come, where the chart says how far off plan the past came in. */
const GAP = 110
/** Past this many months, the month boxes sit in their own row that scrolls, no longer one under each point. */
const ALIGNED_MONTHS = 18
/** The first-time walkthrough plays once in this browser; the ? in the header plays it again. */
const TOUR_SEEN = 'spend-plan-tour-seen'

/** Shapes to start from: each month's weight, over the months still to come (0 at the first, 1 at the last). */
const SHAPES: [string, (t: number) => number][] = [
  ['Even', () => 1],
  ['Front-loaded', (t) => 3 - 2.7 * t],
  ['Bell curve', (t) => 0.3 + 1.6 * Math.exp(-((t - 0.5) ** 2) / 0.06)],
  ['Back-loaded', (t) => 0.3 + 2.7 * t],
  ['Late spend', (t) => (t < 0.66 ? 1 : 4)],
]

const abbr = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
const fullMonth = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })
const whole = (n: number) => money(n).replace(/\.00$/, '')
const sum = (a: number[]) => cents(a.reduce((t, v) => t + v, 0))

/**
 * A budget line's spend plan (#233), over the Budget tab: what it expects to spend in each month of the award. The
 * closed months are locked, with what was spent beside what the plan said; each month still to come is dragged (in
 * $100 steps) or typed (to the cent). Projected is spent so far plus what the plan still expects, as the Budget tab
 * counts it once the plan is saved. A plan may leave money unspent or run over: the popup says so, and Back on track
 * reshapes the months to come to spend it all. Owners and bookkeepers, as the burn rate is.
 */
export function SpendPlanModal({
  d,
  line,
  onClose,
  onSaved,
}: {
  d: ForecastData
  line: ForecastLineData
  onClose: () => void
  /** The Budget tab as it now stands, once the plan is saved or removed. */
  onSaved: (next: ForecastData) => void
}) {
  const api = useApi()
  const e = d.engagement
  const start = e.periodStart!.slice(0, 7)
  const end = e.periodEnd!.slice(0, 7)
  const n = Math.max(0, monthsBetween(start, end))
  const months = Array.from({ length: n }, (_, i) => addMonths(start, i))
  const budget = line.budget
  const saved = line.plan ?? null
  const last = d.counted[d.counted.length - 1] ?? null
  // The closed months: through the last one closed or submitted.
  const locked = last ? months.filter((m) => m <= last).length : 0
  const ahead = n - locked

  // What was spent each month: a closed month's spending, or what an open one has charged so far.
  const spentIn = new Map(d.counted.map((p, i) => [p, line.byMonth[i] ?? 0]))
  const openIn = new Map((d.open ?? []).map((p, i) => [p, line.openByMonth?.[i] ?? 0]))
  const spentOf = (m: string) => spentIn.get(m) ?? openIn.get(m) ?? 0
  const pastSpent = sum(months.slice(0, locked).map(spentOf))
  const closed = sum(line.byMonth)
  const lastCounted = last ?? addMonths(start, -1)
  const monthsLeft = Math.max(0, monthsBetween(lastCounted, end) - 1)
  const open = (d.open ?? []).map((period) => ({ period, amount: openIn.get(period) ?? 0 }))
  const rate = d.counted.length ? closed / d.counted.length : 0

  // Where it starts: the saved plan, else the closed months at an even spread (what the page measured them against)
  // and the months to come at the burn rate, so the popup opens on today's forecast.
  const [loaded] = useState<number[]>(() => {
    if (saved) return months.map((m) => saved.amounts[saved.months.indexOf(m)] ?? 0)
    const even = evenPlan(e.periodStart!, e.periodEnd!, budget)
    return months.map((_, i) => (i < locked ? (even[i] ?? 0) : cents(rate)))
  })
  const [plan, setPlan] = useState<number[]>(loaded)
  // What the months to come were when a shape or Back on track last set them: a preset over changes of the person's
  // own asks first.
  const [base, setBase] = useState<number[]>(loaded)
  const [flash, setFlash] = useState<{ at: number[]; n: number }>({ at: [], n: 0 })
  const [drag, setDrag] = useState<{ i: number; top: number } | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [typing, setTyping] = useState<{ i: number; text: string } | null>(null)
  const [preset, setPreset] = useState<string | null>(null)
  const [ask, setAsk] = useState<'leave' | 'remove' | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [tour, setTour] = useState(() => {
    try {
      return !localStorage.getItem(TOUR_SEEN)
    } catch {
      return false
    }
  })
  const endTour = () => {
    setTour(false)
    try {
      localStorage.setItem(TOUR_SEEN, '1')
    } catch {
      // A browser that keeps nothing plays it each time: no harm.
    }
  }

  const dirty = plan.some((v, i) => v !== loaded[i])
  useEffect(() => {
    if (!dirty || busy) return
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])

  /** Spent so far plus what the plan still expects, as the Budget tab counts it (an open month's charge if higher). */
  const forecast = (p: number[]) =>
    forecastOf(budget, closed, d.counted.length, monthsLeft, lastCounted, open, (m) => {
      const i = months.indexOf(m)
      return i < 0 ? 0 : p[i]
    })
  const f = forecast(plan)
  const projected = f.projected ?? pastSpent
  const left = cents(budget - projected)
  const pastPlan = sum(plan.slice(0, locked))
  const off = cents(pastPlan - pastSpent)
  const future = sum(plan.slice(locked))
  const rest = Math.max(0, cents(budget - pastSpent))

  /** The months to come set to `weights`, shared out to spend what is left, to the cent (the cents on the last one). */
  const spread = (weights: number[]) => {
    const t = weights.reduce((a, b) => a + b, 0)
    const out = weights.map((w) => cents(t > 0 ? (w / t) * rest : rest / weights.length))
    if (out.length) out[out.length - 1] = cents(out[out.length - 1] + rest - sum(out))
    return [...plan.slice(0, locked), ...out]
  }
  const keepShape = () => spread(plan.slice(locked))
  const even = () => spread(plan.slice(locked).map(() => 1))
  const shaped = (k: string) => {
    const w = SHAPES.find(([name]) => name === k)![1]
    return spread(plan.slice(locked).map((_, j) => w(ahead > 1 ? j / (ahead - 1) : 0)))
  }
  const changedAt = (next: number[]) => next.flatMap((v, i) => (v !== plan[i] ? [i] : []))
  const apply = (next: number[]) => {
    setFlash((x) => ({ at: changedAt(next), n: x.n + 1 }))
    setPlan(next)
    setBase(next)
  }
  /**
   * One month set, up or down: the others keep theirs. A drag snaps to $100; typed, to the cent. Dragged within $100 of
   * spending it all, it lands on it exactly, so the approved amount can be reached by dragging.
   */
  const set = (i: number, v: number, snapIt = true) => {
    const next = plan.slice()
    next[i] = Math.max(0, snapIt ? Math.round(v / SPEND_PLAN_STEP) * SPEND_PLAN_STEP : cents(v))
    const gap = cents(budget - (forecast(next).projected ?? 0))
    if (snapIt && gap !== 0 && Math.abs(gap) < SPEND_PLAN_STEP)
      next[i] = Math.max(0, cents(next[i] + gap))
    if (next[i] === plan[i]) return
    setFlash((x) => ({ at: [i], n: x.n + 1 }))
    setPlan(next)
  }
  const custom = plan.some((v, i) => v !== base[i])
  const choose = (k: string) => {
    if (custom) setPreset(k)
    else apply(shaped(k))
  }

  // The chart.
  const gap = locked > 0 && ahead > 0 ? GAP : 0
  const colW = n ? (X1 - X0 - gap) / n : 1
  const xOf = (i: number) => X0 + (i + 0.5) * colW + (i >= locked ? gap : 0)
  const gapX0 = X0 + locked * colW
  /** Back on track: what each month to come needs to spend it all, keeping the plan's shape. */
  const needs = keepShape().slice(locked)
  const topNow = niceTop(
    Math.max(...plan, ...months.slice(0, locked).map(spentOf), ...needs, SPEND_PLAN_STEP) * 1.2
  )
  const top = drag?.top ?? topNow
  const yOf = (v: number) => Y0 - (Math.max(0, v) / top) * (Y0 - Y1)
  const pts = (ids: number[], at: (i: number) => number) =>
    ids.map((i) => `${xOf(i).toFixed(1)},${yOf(at(i)).toFixed(1)}`).join(' ')
  const past = months.slice(0, locked).map((_, i) => i)
  const ahead_ = months.slice(locked).map((_, j) => locked + j)
  const r = Math.max(4, Math.min(9, colW / 4))
  const every = Math.ceil(36 / colW)
  const move = (ev: PointerEvent<SVGSVGElement>) => {
    if (!drag) return
    const box = ev.currentTarget.getBoundingClientRect()
    const y = ((ev.clientY - box.top) / box.height) * H
    set(drag.i, ((Y0 - y) / (Y0 - Y1)) * drag.top)
  }
  const shown = drag?.i ?? hover
  const tip =
    shown == null
      ? null
      : shown < locked
        ? `${abbr(months[shown])}: ${whole(plan[shown])} planned, ${whole(spentOf(months[shown]))} spent`
        : `${abbr(months[shown])}: ${money(plan[shown])}`

  const range = (a: number, b: number) =>
    a === b ? abbr(months[a]) : `${abbr(months[a])}–${abbr(months[b])}`
  const pastWords = locked ? range(0, locked - 1) : ''
  const aheadWords = ahead ? range(locked, n - 1) : ''
  const pastLong = locked
    ? `${fullMonth(months[0])} to ${fullMonth(months[locked - 1])}`
    : 'Nothing so far'
  const aheadLong = ahead ? `${fullMonth(months[locked])} to ${fullMonth(months[n - 1])}` : ''
  const endWords = shortDate(e.periodEnd!)
  const offWords =
    off === 0 ? 'On plan' : off > 0 ? `${money(off)} under plan` : `${money(-off)} over plan`
  const pastCame = `${pastLong} came in ${off === 0 ? 'on plan' : offWords}`
  const tone = left === 0 ? 'on' : left > 0 ? 'under' : 'over'

  const aligned = n <= ALIGNED_MONTHS
  const pct = (v: number) => `${((v / 1000) * 100).toFixed(3)}%`
  const cols = aligned
    ? [
        pct(X0),
        ...past.map(() => pct(colW)),
        ...(gap ? [pct(gap)] : []),
        ...ahead_.map(() => pct(colW)),
        pct(1000 - X1),
      ].join(' ')
    : `56px repeat(${n}, minmax(84px, 1fr))`
  // Aligned, the gap's column sits between the closed months and the ones to come.
  const withGap = (row: JSX.Element[]) =>
    aligned && gap
      ? [...row.slice(0, locked + 1), <span key="gap" />, ...row.slice(locked + 1)]
      : row
  const planRow = withGap([
    <span key="l" className="sp-rl">
      Plan
    </span>,
    ...months.map((m, i) => (
      <span key={m} className="sp-c">
        {i < locked ? (
          <span className="sp-lk" title="Closed: locked">
            {whole(plan[i])}
          </span>
        ) : (
          <input
            key={flash.at.includes(i) ? `${m}-${flash.n}` : m}
            className={`aud-input sp-in ${flash.at.includes(i) ? 'sp-flash' : ''}`}
            inputMode="decimal"
            aria-label={`Plan for ${fullMonth(m)}`}
            value={typing?.i === i ? typing.text : String(plan[i])}
            onFocus={() => setTyping({ i, text: String(plan[i]) })}
            onChange={(ev) => setTyping({ i, text: ev.target.value })}
            onKeyDown={(ev) => ev.key === 'Enter' && (ev.target as HTMLInputElement).blur()}
            onBlur={() => {
              const v = Number((typing?.text ?? '').replace(/[$,\s]/g, ''))
              setTyping(null)
              if (typing?.text.trim() && Number.isFinite(v)) set(i, v, false)
            }}
          />
        )}
      </span>
    )),
  ])
  const spentRow = withGap([
    <span key="l" className="sp-rl">
      Spent
    </span>,
    ...months.map((m, i) => (
      <span key={m} className={i < locked ? 'sp-sp' : 'sp-none'}>
        {i < locked ? whole(spentOf(m)) : '—'}
      </span>
    )),
  ])

  const save = async () => {
    setBusy(true)
    setFailed(null)
    try {
      // What this popup planned against: the server refuses the save if either changed meanwhile.
      const next = await api.put<ForecastData>(`/engagements/${e.id}/spend-plans/${line.id}`, {
        months: Object.fromEntries(months.map((m, i) => [m, plan[i]])),
        total: budget,
        savedAt: saved?.savedAt ?? null,
      })
      onSaved(next)
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  const remove = async () => {
    setBusy(true)
    setFailed(null)
    try {
      onSaved(await api.del<ForecastData>(`/engagements/${e.id}/spend-plans/${line.id}`))
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
      setAsk(null)
      setBusy(false)
    }
  }
  const leave = () => (dirty && !busy ? setAsk('leave') : onClose())

  return (
    <Modal
      title={`Spend plan: ${line.name}`}
      onClose={leave}
      full
      className="sp-modal"
      headExtra={
        <button
          type="button"
          className="sp-help"
          aria-label="How the spend plan works"
          title="How the spend plan works"
          onClick={() => setTour(true)}
        >
          ?
        </button>
      }
    >
      {saved?.scaled && (
        <Notice tone="info">
          The approved amount changed since this plan was saved, so each month grew or shrank with
          it. Save to keep it as it is now. Once you save, this note goes away and the Budget tab
          stops saying &ldquo;Plan scaled to the new amount&rdquo;.
        </Notice>
      )}

      <div className="sp-tiles">
        <div className="aud-tile">
          <span className="aud-tile-label">Approved</span>
          <span className="aud-tile-value">{money(budget)}</span>
          <span className="aud-tile-note">
            {shortDate(e.periodStart!)} – {endWords}
          </span>
        </div>
        <div className="aud-tile">
          <span className="aud-tile-label">Spent{pastWords && `, ${pastWords}`}</span>
          <span className="aud-tile-value">{money(pastSpent)}</span>
          <span className="aud-tile-note">{locked ? offWords : 'No closed month yet'}</span>
        </div>
        <div className="aud-tile">
          <span className="aud-tile-label">Planned{aheadWords && `, ${aheadWords}`}</span>
          <span className="aud-tile-value">{money(future)}</span>
          <span className="aud-tile-note">{money(rest)} left to spend</span>
        </div>
        <div className={`aud-tile sp-tile-${tone}`}>
          <span className="aud-tile-label">Projected at {endWords}</span>
          <span className="aud-tile-value">{money(projected)}</span>
          <span>
            <ForecastChip f={f} />
          </span>
        </div>
      </div>

      <div className={`sp-summary sp-summary-${tone}`} aria-live="polite">
        <p>
          <b>
            {left === 0
              ? `This plan spends all ${money(budget)} by ${endWords}.`
              : left > 0
                ? `This plan leaves ${money(left)} unspent at ${endWords}.`
                : `This plan spends ${money(-left)} more than approved by ${endWords}.`}
          </b>
        </p>
        <p>
          {!ahead
            ? `${pastCame}. Every month is closed: there is nothing left to plan.`
            : left === 0
              ? `${pastCame}; ${aheadLong} account for the rest.`
              : left > 0
                ? `${pastCame}. To spend it all, ${aheadLong} need ${money(rest)}: choose Back on track, or raise a month.`
                : `${pastCame}. Lower a month, or choose Back on track.`}
        </p>
      </div>

      {ahead > 0 && (
        <div className="sp-tools">
          <span className="sp-lbl">Back on track:</span>
          <Button size="sm" kind="secondary" onClick={() => apply(keepShape())}>
            Keep the shape
          </Button>
          <Button size="sm" kind="secondary" onClick={() => apply(even())}>
            Even
          </Button>
          <span className="sp-grow" />
          <label className="sp-lbl" htmlFor="sp-preset">
            Start from a shape
          </label>
          <select
            id="sp-preset"
            className="aud-input aud-select sp-select"
            value=""
            onChange={(ev) => ev.target.value && choose(ev.target.value)}
          >
            <option value="">Choose…</option>
            {SHAPES.map(([k]) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </div>
      )}
      {preset && (
        <div className="sp-warn" role="alert">
          <span>
            {preset} replaces {aheadLong}, your changes to them included.
          </span>
          <Button
            size="sm"
            kind="navy"
            onClick={() => {
              apply(shaped(preset))
              setPreset(null)
            }}
          >
            Replace my changes
          </Button>
          <button type="button" className="aud-linkbtn" onClick={() => setPreset(null)}>
            Keep my changes
          </button>
        </div>
      )}

      <svg
        className="sp-chart"
        viewBox={`0 0 1000 ${H}`}
        role="img"
        aria-label={`Each month's plan against what was spent. Change a month in its box under the chart.`}
        onPointerMove={move}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onPointerLeave={() => setHover(null)}
      >
        {[0, 1, 2, 3, 4].map((k) => {
          const y = yOf((top / 4) * k)
          return (
            <g key={k}>
              {locked > 0 && <line className="sp-grid" x1={X0} x2={gapX0} y1={y} y2={y} />}
              {ahead > 0 && <line className="sp-grid" x1={gapX0 + gap} x2={X1} y1={y} y2={y} />}
              <text className="sp-axis" x={X0 - 8} y={y + 4} textAnchor="end">
                {whole((top / 4) * k)}
              </text>
            </g>
          )
        })}
        {locked > 0 && (
          <>
            <rect
              className="sp-closed"
              x={X0}
              y={Y1 - 14}
              width={gapX0 - X0}
              height={Y0 - Y1 + 14}
              rx={6}
            />
            <text
              className="sp-zone sp-zone-closed"
              x={(X0 + gapX0) / 2}
              y={Y1}
              textAnchor="middle"
            >
              CLOSED MONTHS · LOCKED
            </text>
          </>
        )}
        {ahead > 0 && (
          <text className="sp-zone" x={(gapX0 + gap + X1) / 2} y={Y1} textAnchor="middle">
            REMAINING MONTHS · DRAG A POINT
          </text>
        )}
        {gap > 0 && (
          <g className={`sp-gap sp-gap-${off === 0 ? 'on' : off > 0 ? 'under' : 'over'}`}>
            <text x={gapX0 + gap / 2} y={Y0 / 2 - 26} textAnchor="middle" className="sp-gap-when">
              {pastWords}
            </text>
            <text x={gapX0 + gap / 2} y={Y0 / 2 - 4} textAnchor="middle" className="sp-gap-big">
              {off === 0 ? 'On plan' : `${off > 0 ? '−' : '+'}${whole(Math.abs(off))}`}
            </text>
            <text x={gapX0 + gap / 2} y={Y0 / 2 + 14} textAnchor="middle" className="sp-gap-word">
              {off === 0 ? '' : off > 0 ? 'under plan' : 'over plan'}
            </text>
            <text x={gapX0 + gap / 2} y={Y0 / 2 + 40} textAnchor="middle" className="sp-gap-when">
              →
            </text>
          </g>
        )}
        {/* The past: its plan (grey, locked) and what was spent. Never joined to the months to come. */}
        <polyline className="sp-past-plan" points={pts(past, (i) => plan[i])} />
        <polyline className="sp-past-spent" points={pts(past, (i) => spentOf(months[i]))} />
        {past.map((i) => (
          <g key={i}>
            <circle className="sp-past-pt" cx={xOf(i)} cy={yOf(plan[i])} r={r * 0.7} />
            <circle className="sp-spent-pt" cx={xOf(i)} cy={yOf(spentOf(months[i]))} r={r / 2} />
            <circle
              className="sp-hit-hover"
              cx={xOf(i)}
              cy={yOf(Math.max(plan[i], spentOf(months[i])))}
              r={18}
              onPointerEnter={() => setHover(i)}
            />
          </g>
        ))}
        {/* The months to come: back on track (dashed), then the plan (green, dragged). */}
        <polyline
          className="sp-need"
          points={ahead_
            .map(
              (i, j) =>
                `${(xOf(i) - colW / 2).toFixed(1)},${yOf(needs[j]).toFixed(1)} ${(xOf(i) + colW / 2).toFixed(1)},${yOf(needs[j]).toFixed(1)}`
            )
            .join(' ')}
        />
        <polyline className="sp-plan" points={pts(ahead_, (i) => plan[i])} />
        {ahead_.map((i) => (
          <g key={i}>
            <circle className="sp-pt" cx={xOf(i)} cy={yOf(plan[i])} r={drag?.i === i ? r + 2 : r} />
            <circle
              className="sp-hit"
              cx={xOf(i)}
              cy={yOf(plan[i])}
              r={Math.max(12, Math.min(22, colW / 2))}
              onPointerEnter={() => setHover(i)}
              onPointerDown={(ev) => {
                ev.preventDefault()
                ev.currentTarget.ownerSVGElement?.setPointerCapture?.(ev.pointerId)
                setTyping(null)
                setDrag({ i, top })
              }}
            />
          </g>
        ))}
        {months.map((m, i) =>
          i % every === 0 || i === locked ? (
            <text
              key={m}
              className={i < locked ? 'sp-axis sp-axis-closed' : 'sp-axis'}
              x={xOf(i)}
              y={Y0 + 22}
              textAnchor="middle"
            >
              {abbr(m)}
            </text>
          ) : null
        )}
        {tip && shown != null && (
          <TipBox
            text={tip}
            x={xOf(shown)}
            y={yOf(Math.max(plan[shown], shown < locked ? spentOf(months[shown]) : 0))}
          />
        )}
      </svg>

      <div className={aligned ? 'sp-months' : 'sp-months-wrap'}>
        <div className="sp-months-grid" style={{ gridTemplateColumns: cols }}>
          {planRow}
          {aligned && <span />}
          {spentRow}
          {aligned && <span />}
        </div>
      </div>

      <div className="fc-legend sp-legend">
        <span>
          <i className="sp-key-plan" />
          Plan{aheadWords && `, ${aheadWords}`} (drag a point)
        </span>
        {locked > 0 && (
          <span>
            <i className="sp-key-past" />
            Plan, {pastWords} (closed, locked)
          </span>
        )}
        <span>
          <i className="sp-key-spent" />
          Spent
        </span>
        <span>
          <i className="sp-key-need" />
          Back on track: what each month needs to spend it all
        </span>
      </div>
      <p className="sp-hint">
        Drag snaps to $100; type in a month&apos;s box for dollars and cents. Keep the shape grows
        or shrinks {aheadLong || 'the months to come'} together; Even spreads what&apos;s left the
        same each month (for flat monthly purchases).
      </p>

      {ask === 'leave' && (
        <div className="sp-warn" role="alert">
          <span>Close without saving? Your changes to this plan are lost.</span>
          <Button size="sm" kind="navy" onClick={onClose}>
            Close without saving
          </Button>
          <button type="button" className="aud-linkbtn" onClick={() => setAsk(null)}>
            Keep editing
          </button>
        </div>
      )}
      {ask === 'remove' && (
        <div className="sp-warn" role="alert">
          <span>Remove this plan? The forecast for {line.name} goes back to its burn rate.</span>
          <Button size="sm" kind="danger" disabled={busy} onClick={() => void remove()}>
            Remove plan
          </Button>
          <button type="button" className="aud-linkbtn" onClick={() => setAsk(null)}>
            Keep it
          </button>
        </div>
      )}
      {failed && <ErrorNote message={failed} />}

      <div className="sp-foot">
        <span className="sp-note">
          Once saved, this plan replaces the forecast for {line.name} on the Budget tab. Remove it
          and the forecast comes back.
        </span>
        {saved && (
          <button
            type="button"
            className="aud-linkbtn sp-remove"
            disabled={busy}
            onClick={() => setAsk('remove')}
          >
            Remove plan
          </button>
        )}
        <button type="button" className="aud-linkbtn" onClick={leave}>
          Cancel
        </button>
        {ahead > 0 && (
          <Button kind="navy" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save plan'}
          </Button>
        )}
      </div>

      {tour && <PlanTour onDone={endTour} />}
    </Modal>
  )
}

/** The value under the pointer: a dark label over the point, kept inside the chart. */
function TipBox({ text, x, y }: { text: string; x: number; y: number }) {
  const w = text.length * 7.2 + 20
  const cx = Math.min(X1 - w / 2, Math.max(X0 + w / 2, x))
  const cy = Math.max(Y1 + 20, y - 22)
  return (
    <g pointerEvents="none">
      <rect className="sp-tip" x={cx - w / 2} y={cy - 17} width={w} height={26} rx={6} />
      <text className="sp-tip-text" x={cx} y={cy + 1} textAnchor="middle">
        {text}
      </text>
    </g>
  )
}
