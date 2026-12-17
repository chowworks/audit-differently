import { useEffect, useRef } from 'react'
import { useFit } from './motion'
import './xray-graphic.css'

/**
 * X-ray any number: a lens over a signed monthly report shows what proves each total underneath. The lens
 * drifts on its own while the graphic is on screen and follows the pointer (or a finger) when there is one.
 * People who ask for reduced motion see it resting on one line.
 */
const W = 560

const ROWS: [string, string, string[]][] = [
  ['Staff salaries', '$8,240.00', ['Timesheets 144 h', 'Register', 'Bank line 9']],
  ['Participant wages', '$3,360.00', ['12 eligibility files', '12 pay stubs']],
  ['Rent and utilities', '$612.40', ['Lease', 'Invoice $612.40', 'Split 100%']],
  ['Supplies', '$1,285.00', ['Receipt $1,285.00', 'Bank line 14']],
  ['Transportation', '$240.00', ['Receipt $240.00', 'Roster']],
]
const top = (i: number) => 62 + i * 66

export function XrayGraphic() {
  const fit = useFit(W)
  const stage = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = stage.current
    if (!el) return
    // Keep the ring and its handle inside the stage, so the lens never widens the page.
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    const set = (x: number, y: number) => {
      el.style.setProperty('--mx', `${clamp(x, 78, 402)}px`)
      el.style.setProperty('--my', `${clamp(y, 78, 322)}px`)
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      set(380, 150)
      return
    }
    set(300, 190)
    let a = 0
    let user = false
    let raf = 0
    const drift = () => {
      if (!user) {
        a += 0.012
        set(240 + 160 * Math.sin(a), 200 + 120 * Math.sin(a * 1.7))
      }
      raf = requestAnimationFrame(drift)
    }
    const move = (e: PointerEvent) => {
      user = true
      const r = el.getBoundingClientRect()
      const k = r.width / W || 1
      set((e.clientX - r.left) / k - 20, (e.clientY - r.top) / k - 20)
    }
    const leave = () => {
      user = false
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerleave', leave)
    const seen = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(raf)
      if (e.isIntersecting) raf = requestAnimationFrame(drift)
    })
    seen.observe(el)
    return () => {
      seen.disconnect()
      cancelAnimationFrame(raf)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerleave', leave)
    }
  }, [])
  const rows = (under: boolean) =>
    ROWS.map(([label, value, proofs], i) => (
      <div className="xr-row" key={label} style={{ top: top(i) }}>
        <span>{label}</span>
        {under ? (
          <span className="xr-proof">
            {proofs.map((p, j) => (
              <span key={p} className={j === 0 ? 'xr-g' : ''}>
                ✓ {p}
              </span>
            ))}
          </span>
        ) : (
          <b className="xr-mono">{value}</b>
        )}
      </div>
    ))
  return (
    <div className="xr-fit" ref={fit.ref}>
      <div
        className="xr-stage"
        ref={stage}
        aria-hidden="true"
        style={{ width: W, zoom: fit.scale }}
      >
        <div className="xr-doc">
          <div className="xr-bar">
            <span>Monthly report · November 2026</span>
            <small>Signed · A. Ruiz</small>
          </div>
          {rows(false)}
          <div className="xr-row xr-last" style={{ top: top(5) }}>
            <b>Total</b>
            <b className="xr-mono">$13,737.40</b>
          </div>
        </div>
        <div className="xr-doc xr-under xr-lensed">
          <div className="xr-bar">
            <span>What proves it</span>
            <small>23 proofs · all matched</small>
          </div>
          {rows(true)}
          <div className="xr-row xr-last" style={{ top: top(5) }}>
            <b>Every line</b>
            <span className="xr-chip">✓ Proof complete</span>
          </div>
        </div>
        <div className="xr-ring"></div>
      </div>
    </div>
  )
}
