import { useCycle, useFit } from './motion'
import './payments-graphic.css'

/**
 * Faster funder payments: the grantor's own reimbursement form fills in line by line, each line with its
 * proof, is signed, and then the two ways to get paid side by side: the usual back and forth, and approved on
 * first look. Same template as the other homepage graphics (useCycle, useFit).
 */
const W = 560

const LINES: [string, string, string][] = [
  ['2', 'Staff salaries & fringe', '18,400.00'],
  ['4', 'Training supplies', '1,295.00'],
  ['5', 'Participant support', '2,300.00'],
  ['6', 'Program supplies', '640.00'],
]
const USUAL = ['Submitted', 'Questions', 'Resubmitted', 'More justification', 'Paid']
const OURS = ['Submitted', 'Approved on first look', 'Paid']

export function PaymentsGraphic() {
  const { ref, step } = useCycle(9, 600, 4200)
  const fit = useFit(W)
  const signed = step >= 5
  return (
    <div className="pg-fit" ref={fit.ref}>
      <div className="pg-wrap" ref={ref} aria-hidden="true" style={{ width: W, zoom: fit.scale }}>
        <div className="pg-form">
          <div className="pg-form-head">
            <span>Workforce Commission</span>
            <span>Form WC-27 (Rev. 03/1998)</span>
          </div>
          <b className="pg-form-title">Request for reimbursement of allowable costs</b>
          <div className="pg-fields">
            <span>
              <small>1. Provider</small>Northgate Career Academy
            </span>
            <span>
              <small>2. Contract no.</small>YP-26-014
            </span>
            <span>
              <small>3. Period</small>11/01–11/30/26
            </span>
          </div>
          <div className="pg-lines">
            {LINES.map(([n, desc, amt], i) => (
              <div key={n} className={`pg-line ${step > i ? 'pg-in' : ''}`}>
                <span className="pg-mono">{n}</span>
                <span>{desc}</span>
                <span className="pg-mono">{step > i ? amt : ''}</span>
                <span className="pg-proof">✓ Proof</span>
              </div>
            ))}
            <div className={`pg-line pg-total ${step >= 4 ? 'pg-in' : ''}`}>
              <span></span>
              <span>8. Total requested</span>
              <span className="pg-mono">{step >= 4 ? '22,635.00' : ''}</span>
              <span></span>
            </div>
          </div>
          <div className="pg-sign">
            <span>9. I certify that the costs above are allowable and supported.</span>
            <i className={signed ? 'pg-in' : ''}>Angela Ruiz</i>
          </div>
          <span className={`pg-by ${signed ? 'pg-in' : ''}`}>Filled in by Audit Differently</span>
        </div>
      </div>
    </div>
  )
}

/** Before and after, side by side, under the section's words (kept out of the graphic so the columns match). */
export function PaymentsBeforeAfter() {
  return (
    <div className="pg-time pg-in">
      <div className="pg-track pg-usual">
        <span className="pg-tag">Before</span>
        <b>Weeks or months</b>
        <ol>
          {USUAL.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </div>
      <div className="pg-track pg-ours pg-in">
        <span className="pg-tag">After</span>
        <b>Days</b>
        <ol>
          {OURS.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <small>No back and forth</small>
      </div>
    </div>
  )
}
