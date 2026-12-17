import { useState } from 'react'
import { useCycle, useFit } from './motion'
import './checks-graphic.css'

/**
 * The checks graphic: a month's findings land; each opens to the two records it compared, side by side, and
 * is fixed, and the count runs down to ready to sign. A visitor can take over: pointing at the card holds the
 * loop, and clicking a finding opens its two records and lets them fix it. Same template as the other
 * homepage graphics (useCycle, useFit).
 */
const W = 560

type Record = [string, string, string]
/**
 * Title, the record on each side (name, a line of it, the value compared), what the fix did, which side was
 * wrong (0 or 1) and what that side reads once fixed.
 */
const FINDINGS: [string, Record, Record, string, 0 | 1, string][] = [
  [
    'Receipt does not match the ledger',
    ['Receipt.pdf', 'Toolbox Direct · Sep 4', '$612.40'],
    ['Ledger line 7', 'Classroom supplies', '$600.00'],
    'Ledger line 7 now $612.40',
    1,
    '$612.40',
  ],
  [
    'Rent split is over the cost',
    ['Allocation sheet', 'Rent, all grants', '110%'],
    ['Rent invoice', 'September rent', '100%'],
    'Split now 100%',
    0,
    '100%',
  ],
  [
    'Invoice charged twice',
    ['Ledger line 9', 'Invoice #4471', '$1,240.00'],
    ['Ledger line 12', 'Invoice #4471', '$1,240.00'],
    'Duplicate line 12 removed',
    1,
    'Removed',
  ],
]

export function ChecksGraphic() {
  const { ref, step } = useCycle(9, 1000, 3800)
  const fit = useFit(W)
  /** Set while the visitor has the card: which finding is open, and which they fixed. */
  const [manual, setManual] = useState<{ open: number | null; fixed: boolean[] } | null>(null)
  const auto = (i: number) => ({
    shown: step > i,
    open: step === 3 + i * 2,
    done: step > 4 + i * 2,
  })
  const takeOver = () =>
    setManual((m) => m ?? { open: null, fixed: FINDINGS.map((_, i) => auto(i).done) })
  const state = (i: number) =>
    manual ? { shown: true, open: manual.open === i, done: manual.fixed[i] } : auto(i)
  const left = FINDINGS.filter((_, i) => !state(i).done).length
  const shownCount = FINDINGS.filter((_, i) => state(i).shown).length
  const ready = left === 0 && shownCount === 3
  return (
    <div className="ck-fit" ref={fit.ref}>
      <div
        className="ck-card ck-inbox"
        ref={ref}
        style={{ width: W, zoom: fit.scale }}
        onPointerEnter={takeOver}
        onFocus={takeOver}
        onPointerLeave={(e) => {
          // A finger lifting also leaves; keep a touch visitor's card until they tap elsewhere.
          // Focus still inside (a finding just clicked) keeps it too, so the keyboard goes on working.
          if (e.pointerType === 'mouse' && !e.currentTarget.contains(document.activeElement))
            setManual(null)
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setManual(null)
        }}
      >
        <div className="ck-head">
          <b>September 2026</b>
          <span className={`ck-count ${ready ? 'ck-ok' : ''}`}>
            {ready ? '✓ Ready to sign' : `${shownCount ? left - (3 - shownCount) : 0} to fix`}
          </span>
        </div>
        {FINDINGS.map(([title, a, b, fix, wrong, corrected], i) => {
          const s = state(i)
          return (
            <div
              key={title}
              className={`ck-find ${s.shown ? 'ck-in' : ''} ${s.done ? 'ck-done' : ''} ${s.open ? 'ck-open' : ''}`}
            >
              <button
                type="button"
                className="ck-find-head"
                aria-expanded={s.open}
                onClick={() =>
                  manual && setManual({ ...manual, open: manual.open === i ? null : i })
                }
              >
                <b>{s.done ? `✓ Fixed · ${fix}` : title}</b>
                <span className="ck-mono">
                  {a[0]} {a[2]} <i>↔</i> {b[0]} {b[2]}
                </span>
              </button>
              {s.open && (
                <div className="ck-compare">
                  {[a, b].map(([name, line, value], j) => (
                    <div key={name} className="ck-rec">
                      <small>{name}</small>
                      <span>{line}</span>
                      <b className={`ck-mono ${s.done || j !== wrong ? 'ck-good' : 'ck-bad'}`}>
                        {s.done && j === wrong ? corrected : value}
                      </b>
                    </div>
                  ))}
                  {manual && !s.done && (
                    <button
                      type="button"
                      className="ck-fix"
                      onClick={() =>
                        setManual({
                          open: null,
                          fixed: manual.fixed.map((f, k) => f || k === i),
                        })
                      }
                    >
                      Fix it
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
        <p className="ck-hint">
          {manual ? 'Click a finding to see the two records it compared.' : ' '}
        </p>
      </div>
    </div>
  )
}
