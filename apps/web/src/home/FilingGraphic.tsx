import { useEffect, useRef, useState } from 'react'
import { useFit } from './motion'
import './filing-graphic.css'

/**
 * Fits how you work: a dozen systems that never talk to each other, on both sides, file one by one into the
 * audit package. Each tab turns from a question into what it proves. One timeline, --t from 0 to 1, drives the
 * whole drawing in CSS; it plays only while on screen, holds on the finished package, fades and starts again.
 * People who ask for reduced motion see the finished package.
 */
const W = 980
const H = 600
/** Below this width the stage shows only the package and its tabs, cropped from the middle of the drawing. */
const CROP_X = 300
const CROP_W = 520

const SYS: Record<string, [string, string]> = {
  FS: ['Financial systems', 'The books'],
  RA: ['Receipts app', 'Photos, sometimes'],
  PP: ['Payroll portal', 'The payroll company'],
  TS: ['Timesheets', 'Paper and PDF'],
  BW: ['Bank website', 'Statements'],
  SS: ['Spreadsheets', 'Allocation sheets, three versions'],
  SD: ['Shared drive', 'Eligibility files'],
  SP: ['State portal', 'Monthly reports'],
  IM: ['Inbox: Marcus', 'Receipts, approvals'],
  IA: ['Inbox: Angela', 'Approvals'],
  IP: ['Inbox: programs', 'Instructors’ receipts'],
  SN: ['Sticky notes', 'Who approved what'],
}
const ASKING = ['FS', 'BW', 'SP', 'SN', 'PP']

/** The package's six lines, in the order they complete: name, waiting, done, tab, tab detail, colour, systems. */
const LINES: [string, string, string, string, string, string[]][] = [
  [
    'Every charge allowable',
    '40 of 40 sampled charges allowable',
    'Allowable',
    '40 of 40',
    '#1a7a42',
    ['FS'],
  ],
  [
    'Every cost backed by proof',
    '1,214 of 1,214 charges with proof',
    'Proven',
    '1,214 of 1,214',
    '#2563a8',
    ['RA', 'IM', 'BW'],
  ],
  [
    'Payroll matches the hours',
    '288 payroll files, every hour matched',
    'Payroll matched',
    '288 files',
    '#0e7c86',
    ['PP', 'TS'],
  ],
  [
    'Every participant eligible',
    '24 of 24 eligibility files complete',
    'Eligible',
    '24 of 24',
    '#8a5a00',
    ['SD', 'IP'],
  ],
  [
    'Every report signed and approved',
    '12 months signed, every approval logged',
    'Signed',
    '12 months',
    '#0b1f2e',
    ['SP', 'IA', 'SN'],
  ],
  [
    'Shared costs allocated correctly',
    'Every shared cost split the approved way',
    'Allocated',
    '100% of shared costs',
    '#4a5d6c',
    ['SS'],
  ],
]
const ORDER = LINES.flatMap((l) => l[5])
const LEFT = new Set(['FS', 'IM', 'PP', 'SD', 'SP', 'SN'])
/** Each system starts at S0 + i * GAP of the timeline and takes D of it. */
const D = 0.055
const GAP = 0.075
const S0 = 0.06
const sOf = (i: number) => S0 + i * GAP
const tabY = (k: number) => 70 + k * 80
const lineEnd = LINES.map((l) => sOf(Math.max(...l[5].map((k) => ORDER.indexOf(k)))) + D)

const pos: Record<string, [number, number]> = {}
{
  let l = 0
  let r = 0
  ORDER.forEach((k) => {
    const left = LEFT.has(k)
    const j = left ? l++ : r++
    pos[k] = [left ? 20 : 824, 24 + j * 92]
  })
}
const links: [string, string][] = []
for (const left of [true, false]) {
  const ks = ORDER.filter((k) => LEFT.has(k) === left)
  for (let i = 0; i < ks.length - 1; i++) links.push([ks[i], ks[i + 1]])
}
const centre = (k: string): [number, number] => [pos[k][0] + 68, pos[k][1] + 32]

/** The loop: a short hold, the filing, a hold on the finished package, a fade, then again. */
const HOLD_START = 600
const RUN = 14000
const HOLD_END = 3400
const FADE = 400
const TOTAL = HOLD_START + RUN + HOLD_END + FADE * 2

export function FilingGraphic() {
  const stage = useRef<HTMLDivElement>(null)
  const fit = useFit(W)
  const [crop, setCrop] = useState(false)
  const [done, setDone] = useState(0)
  const [live, setLive] = useState(-1)

  useEffect(() => {
    const el = fit.ref.current
    if (!el) return
    const watch = new ResizeObserver(([e]) => setCrop(e.contentRect.width < 700))
    watch.observe(el)
    return () => watch.disconnect()
  }, [fit.ref])

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const apply = (t: number, opacity = 1) => {
      el.style.setProperty('--t', t.toFixed(4))
      el.style.opacity = String(opacity)
      setDone(lineEnd.filter((e) => t >= e + 0.01).length)
      setLive(ORDER.findIndex((_, i) => t >= sOf(i) - 0.02 && t < sOf(i) + D))
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply(1)
      return
    }
    apply(0)
    let raf = 0
    let start = 0
    let visible = false
    const frame = (now: number) => {
      if (!start) start = now
      const el2 = (now - start) % TOTAL
      if (el2 < HOLD_START) apply(0)
      else if (el2 < HOLD_START + RUN) apply((el2 - HOLD_START) / RUN)
      else if (el2 < HOLD_START + RUN + HOLD_END) apply(1)
      else if (el2 < HOLD_START + RUN + HOLD_END + FADE)
        apply(1, 1 - (el2 - HOLD_START - RUN - HOLD_END) / FADE)
      else apply(0, (el2 - HOLD_START - RUN - HOLD_END - FADE) / FADE)
      raf = requestAnimationFrame(frame)
    }
    const seen = new IntersectionObserver(([e]) => {
      if (e.isIntersecting === visible) return
      visible = e.isIntersecting
      cancelAnimationFrame(raf)
      if (visible) {
        start = 0
        raf = requestAnimationFrame(frame)
      }
    })
    seen.observe(el)
    return () => {
      seen.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])

  const viewW = crop ? CROP_W : W
  const scale = fit.width ? Math.min(1, fit.width / viewW) : 1
  return (
    <div className="fl-fit" ref={fit.ref}>
      <div className="fl-view" style={{ width: viewW, height: H, zoom: scale }}>
        <div
          className="fl-stage"
          ref={stage}
          aria-hidden="true"
          style={{ width: W, height: H, left: crop ? -CROP_X : 0 }}
        >
          <svg viewBox={`0 0 ${W} ${H}`}>
            {links.map(([a, b]) => {
              const [x1, y1] = centre(a)
              const [, y2] = centre(b)
              const my = (y1 + y2) / 2
              const i = Math.min(ORDER.indexOf(a), ORDER.indexOf(b))
              return (
                <g
                  key={a + b}
                  style={{ ['--p' as string]: `clamp(0, calc((var(--t) - ${sOf(i)}) / ${D}), 1)` }}
                >
                  <line className="fl-brk" x1={x1} y1={y1 + 30} x2={x1} y2={y2 - 30} />
                  <circle className="fl-brkx" cx={x1} cy={my} r="8" />
                  <text x={x1} y={my + 4} textAnchor="middle">
                    ✕
                  </text>
                </g>
              )
            })}
          </svg>
          <div className="fl-cover">
            <div className="fl-kick">
              <span>AUDIT PACKAGE</span>
              <span className={`fl-chip ${done === 6 ? 'fl-ok' : 'fl-warn'}`}>
                {done === 6 ? 'Ready for the audit' : `${done} of 6 ready`}
              </span>
            </div>
            <h5>Youth Pathways Grant</h5>
            <div className="fl-meta">
              Northgate Career Academy · Contract YP-26-014
              <br />
              Award period Jul 1, 2026 to Jun 30, 2027 · read-only for the auditor
            </div>
            <div className="fl-toc">
              {LINES.map((l, i) => (
                <div className="fl-row" key={l[0]} style={{ ['--e' as string]: lineEnd[i] }}>
                  <span className="fl-n">{i + 1}</span>
                  <b>{l[0]}</b>
                  <span className="fl-a">
                    Waiting on {l[5].length === 1 ? SYS[l[5][0]][0] : `${l[5].length} systems`}
                  </span>
                  <span className="fl-z">✓ {l[1]}</span>
                </div>
              ))}
            </div>
            <div className="fl-cert">
              <span>
                Approved for the company<i>A. Ruiz</i>Angela Ruiz, CEO · Dec 1, 2028
              </span>
              <span className="fl-chip fl-ok">✓ 0 missing</span>
            </div>
          </div>
          {LINES.map((l, i) => (
            <div
              className="fl-tab"
              key={l[2]}
              style={{ top: tabY(i), ['--c' as string]: l[4], ['--e' as string]: lineEnd[i] }}
            >
              <span className="fl-pend">
                {l[2]}?<small>Not checked</small>
              </span>
              <span className="fl-done">
                ✓ {l[2]}
                <small>{l[3]}</small>
              </span>
            </div>
          ))}
          {ORDER.map((k, i) => {
            const [x, y] = pos[k]
            const ki = LINES.findIndex((l) => l[5].includes(k))
            return (
              <div
                key={k}
                className={`fl-sys ${live === i ? 'fl-live' : ''}`}
                style={{
                  ['--sx' as string]: `${x}px`,
                  ['--sy' as string]: `${y}px`,
                  ['--ex' as string]: '700px',
                  ['--ey' as string]: `${tabY(ki) + 2}px`,
                  ['--s' as string]: sOf(i),
                  ['--d' as string]: D,
                }}
              >
                <div className="fl-w">
                  <i></i>
                  <i></i>
                  <i></i>
                </div>
                <b>{SYS[k][0]}</b>
                <small>{SYS[k][1]}</small>
                {ASKING.includes(k) && <span className="fl-q">?</span>}
              </div>
            )
          })}
          {(
            [
              ['Is every charge allowable?', 20, 566],
              ['Is every cost backed by proof?', 824, 566],
              ['Are shared costs split correctly?', 20, -6],
            ] as const
          ).map(([a, left, top]) => (
            <div className="fl-ask" key={a} style={{ left, top }}>
              ? {a}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
