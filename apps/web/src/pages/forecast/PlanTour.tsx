import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui'

/**
 * The spend plan's first-time walkthrough (#233): about 18 seconds, three steps, a small replay of the popup itself on
 * a made-up line. A pointer drags a month, types an exact amount in a box, then presses Back on track: Keep the shape,
 * while the boxes and the projection follow. It plays once in a browser; the ? in the popup's header plays it again.
 */
const STEPS = [
  {
    h: '1. Drag a remaining month up or down',
    p: 'Each point is that month alone: the others keep theirs. Its box underneath and the projection follow as you drag. The closed months on the left are locked.',
  },
  {
    h: '2. Type a box for dollars and cents',
    p: "Dragging moves in $100 steps. Type in a month's box for an exact amount, and its point moves to match.",
  },
  {
    h: '3. Off track? Back on track',
    p: "Keep the shape grows the remaining months together until the plan spends it all; Even spreads what's left the same each month. Save, and the plan replaces the forecast.",
  },
]
const STEP_MS = 6000

// The made-up line: $61,250 over 12 months, four closed.
const B = 61250
const SPENT = [3400, 4000, 1500, 500]
const PAST = [6500, 7200, 4800, 4100]
const REM = [2500, 2000, 2500, 3000, 3500, 4000, 6150, 15000]
const NAMES = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']
const SPENT_ALL = SPENT.reduce((a, b) => a + b, 0)
// Step 1 drags Jan well up, so the move (and the projection catching up) is easy to see.
const DRAG_TO = 11000
const AFTER_DRAG = REM.map((v, i) => (i === 2 ? DRAG_TO : v))
const AFTER_TYPE = AFTER_DRAG.map((v, i) => (i === 4 ? 3675.5 : v))
const KEPT = (() => {
  const t = AFTER_TYPE.reduce((a, b) => a + b, 0)
  const rest = B - SPENT_ALL
  const k = AFTER_TYPE.map((v) => Math.round(((v / t) * rest) / 100) * 100)
  k[k.length - 1] += rest - k.reduce((a, b) => a + b, 0)
  return k
})()

const ease = (x: number) =>
  x < 0 ? 0 : x > 1 ? 1 : x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2
const seg = (k: number, a: number, b: number) => ease((k - a) / (b - a))
const tx = (i: number) => (i < 4 ? 28 + i * 34 + 17 : 28 + 4 * 34 + 56 + (i - 4) * 42 + 21)
const ty = (v: number) => 182 - (v / 22000) * 112
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`
const box = (v: number) =>
  Number.isInteger(Math.round(v * 100) / 100) ? Math.round(v).toLocaleString('en-US') : v.toFixed(2)

/** One frame of step `step`, `k` of the way through it (0 to 1). */
function Scene({ step, k }: { step: number; k: number }) {
  let rem = REM.slice()
  let cur: [number, number] = [0, 0]
  let down = false
  let tip: string | null = null
  let hot = -1
  let typed: string | null = null
  let pressed = false
  const glide = (a: [number, number], b: [number, number], m: number): [number, number] => [
    a[0] + (b[0] - a[0]) * m,
    a[1] + (b[1] - a[1]) * m,
  ]
  if (step === 0) {
    rem[2] = Math.round((2500 + (DRAG_TO - 2500) * seg(k, 0.28, 0.75)) / 100) * 100
    down = k > 0.24 && k < 0.85
    cur = k < 0.24 ? glide([470, 40], [tx(6), ty(2500)], seg(k, 0, 0.2)) : [tx(6), ty(rem[2])]
    if (k > 0.24) {
      tip = `Jan: ${usd(rem[2])}.00`
      hot = 2
    }
  } else if (step === 1) {
    rem = AFTER_DRAG.slice()
    cur = glide([tx(6), ty(DRAG_TO)], [tx(8), 232], seg(k, 0, 0.2))
    down = k > 0.2 && k < 0.26
    const s = '3675.50'
    const n = Math.floor(Math.max(0, Math.min(1, (k - 0.3) / 0.35)) * s.length)
    if (k > 0.26 && k < 0.72) {
      typed = s.slice(0, n) + (Math.floor(k * 20) % 2 ? '|' : '')
      hot = 4
    }
    if (k >= 0.72) {
      rem[4] = 3675.5
      hot = k < 0.9 ? 4 : -1
    }
  } else {
    cur = glide([tx(8), 232], [86, 20], seg(k, 0, 0.25))
    pressed = down = k > 0.27 && k < 0.33
    const g = seg(k, 0.35, 0.75)
    rem = AFTER_TYPE.map((v, i) => v + (KEPT[i] - v) * g)
  }
  const proj = SPENT_ALL + rem.reduce((a, b) => a + b, 0)
  const left = Math.round(B - proj)
  const chip =
    Math.abs(left) < 1
      ? { cls: 'on', text: 'ON TRACK' }
      : left > 0
        ? { cls: 'under', text: `SET TO UNDERSPEND BY ${usd(left)}` }
        : { cls: 'over', text: `OVER BY ${usd(-left)}` }
  const cw = chip.text.length * 6.2 + 16
  const gx = 28 + 4 * 34 + 8 + (tx(4) - 21 - (28 + 4 * 34 + 8)) / 2
  return (
    <>
      <text className="pt-lbl" x={14} y={25}>
        Back on track:
      </text>
      <rect
        className={pressed ? 'pt-btn pt-btn-down' : 'pt-btn'}
        x={92}
        y={10}
        width={92}
        height={22}
        rx={6}
      />
      <text
        className={pressed ? 'pt-btn-t pt-btn-t-down' : 'pt-btn-t'}
        x={138}
        y={25}
        textAnchor="middle"
      >
        Keep the shape
      </text>
      <rect className="pt-btn" x={190} y={10} width={44} height={22} rx={6} />
      <text className="pt-btn-t" x={212} y={25} textAnchor="middle">
        Even
      </text>
      <text className="pt-lbl" x={626} y={18} textAnchor="end">
        Projected at Jun 30, 2027
      </text>
      <text className="pt-proj" x={626} y={36} textAnchor="end">
        {usd(proj)}
      </text>
      <rect
        className={`pt-chip pt-chip-${chip.cls}`}
        x={626 - cw}
        y={42}
        width={cw}
        height={18}
        rx={9}
      />
      <text
        className={`pt-chip-t pt-chip-t-${chip.cls}`}
        x={626 - cw / 2}
        y={55}
        textAnchor="middle"
      >
        {chip.text}
      </text>
      <rect className="pt-closed" x={24} y={52} width={4 * 34 + 8} height={138} rx={6} />
      <text className="pt-zone pt-zone-closed" x={28 + 68} y={66} textAnchor="middle">
        CLOSED · LOCKED
      </text>
      <text className="pt-zone" x={tx(4) - 21 + 8} y={66}>
        REMAINING MONTHS · DRAG A POINT
      </text>
      <text className="pt-gap" x={gx} y={112} textAnchor="middle">
        −$13,200
      </text>
      <text className="pt-gap-w" x={gx} y={125} textAnchor="middle">
        under plan
      </text>
      <polyline className="pt-past" points={PAST.map((v, i) => `${tx(i)},${ty(v)}`).join(' ')} />
      <polyline className="pt-spent" points={SPENT.map((v, i) => `${tx(i)},${ty(v)}`).join(' ')} />
      {PAST.map((v, i) => (
        <g key={i}>
          <circle className="pt-past-pt" cx={tx(i)} cy={ty(v)} r={4} />
          <circle className="pt-spent-pt" cx={tx(i)} cy={ty(SPENT[i])} r={3} />
        </g>
      ))}
      <polyline className="pt-plan" points={rem.map((v, i) => `${tx(i + 4)},${ty(v)}`).join(' ')} />
      {rem.map((v, i) => (
        <circle key={i} className="pt-pt" cx={tx(i + 4)} cy={ty(v)} r={hot === i ? 7 : 5.5} />
      ))}
      {NAMES.map((n, i) => (
        <text
          key={n}
          className={i < 4 ? 'pt-m pt-m-closed' : 'pt-m'}
          x={tx(i)}
          y={202}
          textAnchor="middle"
        >
          {n}
        </text>
      ))}
      {rem.map((v, i) => (
        <g key={i}>
          <rect
            className={hot === i ? 'pt-box pt-box-hot' : 'pt-box'}
            x={tx(i + 4) - 19}
            y={212}
            width={38}
            height={20}
            rx={4}
          />
          <text className="pt-box-t" x={tx(i + 4) + 16} y={226} textAnchor="end">
            {typed != null && i === 4 ? typed : box(v)}
          </text>
        </g>
      ))}
      {PAST.map((v, i) => (
        <g key={i}>
          <rect className="pt-box pt-box-lk" x={tx(i) - 15} y={212} width={30} height={20} rx={4} />
          <text className="pt-box-t pt-box-t-lk" x={tx(i) + 13} y={226} textAnchor="end">
            {(v / 1000).toFixed(1)}k
          </text>
        </g>
      ))}
      {tip && (
        <g>
          <rect
            className="pt-tip"
            x={Math.min(
              630 - (tip.length * 6 + 14),
              Math.max(10, cur[0] - (tip.length * 6 + 14) / 2)
            )}
            y={cur[1] - 34}
            width={tip.length * 6 + 14}
            height={20}
            rx={5}
          />
          <text
            className="pt-tip-t"
            x={
              Math.min(
                630 - (tip.length * 6 + 14),
                Math.max(10, cur[0] - (tip.length * 6 + 14) / 2)
              ) +
              (tip.length * 6 + 14) / 2
            }
            y={cur[1] - 20}
            textAnchor="middle"
          >
            {tip}
          </text>
        </g>
      )}
      <g transform={`translate(${cur[0]},${cur[1]}) scale(${down ? 0.85 : 1})`}>
        <path className="pt-cursor" d="M0 0 L0 17 L4.5 13 L8 20 L11 18.5 L7.5 12 L13 12 Z" />
      </g>
    </>
  )
}

export function PlanTour({ onDone }: { onDone: () => void }) {
  const [at, setAt] = useState({ step: 0, k: 0 })
  const [run, setRun] = useState(0)
  const done = at.step >= STEPS.length
  const frame = useRef(0)
  useEffect(() => {
    // Without motion, each step shows its end, and moves on at the same pace.
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const t0 = performance.now()
    const tick = (now: number) => {
      // A frame's time can be a moment before t0: never a step before the first.
      const el = Math.max(0, now - t0)
      const step = Math.floor(el / STEP_MS)
      if (step >= STEPS.length) return setAt({ step: STEPS.length, k: 1 })
      setAt({ step, k: still ? 1 : (el % STEP_MS) / STEP_MS })
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame.current)
  }, [run])
  const shown = Math.min(at.step, STEPS.length - 1)
  return (
    <div className="pt-tour" aria-live="polite">
      <div className="pt-stage">
        <svg viewBox="0 0 640 244" aria-hidden="true">
          <Scene step={shown} k={done ? 1 : at.k} />
        </svg>
      </div>
      <h3 className="pt-h">{STEPS[shown].h}</h3>
      <p className="pt-p">{STEPS[shown].p}</p>
      <div className="pt-prog" aria-hidden="true">
        {STEPS.map((s, i) => (
          <span key={s.h}>
            <i style={{ width: `${i < at.step ? 100 : i === at.step ? at.k * 100 : 0}%` }} />
          </span>
        ))}
      </div>
      <div className="pt-acts">
        {done ? (
          <>
            <button type="button" className="aud-linkbtn" onClick={() => setRun((r) => r + 1)}>
              Watch again
            </button>
            <Button size="sm" kind="navy" onClick={onDone}>
              Got it
            </Button>
          </>
        ) : (
          <button type="button" className="aud-linkbtn" onClick={onDone}>
            Skip
          </button>
        )}
      </div>
    </div>
  )
}
