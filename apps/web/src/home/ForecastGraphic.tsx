import { useCycle, useFit } from './motion'
import './forecast-graphic.css'

/**
 * Forecasting: one budget line's spending, month by month, then the projection to the end of the award,
 * which crosses the approved budget months early; then the lines to watch, as the app's forecast chips say
 * them. Same template as the other homepage graphics (useCycle, useFit).
 */
const W = 560

const MONTHS = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']
const SPENT = [0, 1100, 3300, 4100, 7000, 9120]
const BUDGET = 16000
const PROJECTED = 21888
const x = (m: number) => 34 + m * 40
const y = (v: number) => 180 - (v / 24000) * 160
/** Where the projection crosses the approved budget: 16,000 at 1,824 a month, in month 8.8 (March). */
const CROSS = BUDGET / (9120 / 5)

const WATCH: [string, string, string, 'danger' | 'ok' | 'warn'][] = [
  ['Training supplies', '57% spent', 'Runs out Mar 2027', 'danger'],
  ['Staff salaries', '41% spent', 'On track', 'ok'],
  ['Participant support', '22% spent', 'Underspends $2,400', 'warn'],
]

export function ForecastGraphic() {
  const { ref, step } = useCycle(9, 600, 3800)
  const fit = useFit(W)
  const shown = Math.min(step, 5)
  const actual = SPENT.slice(0, shown + 1)
    .map((v, m) => `${x(m)},${y(v)}`)
    .join(' ')
  const projecting = step >= 6
  const crossed = step >= 7
  return (
    <div className="fc2-fit" ref={fit.ref}>
      <div className="fc2-card" ref={ref} aria-hidden="true" style={{ width: W, zoom: fit.scale }}>
        <div className="fc2-head">
          <b>Burn rate and forecast</b>
          <span>Youth Pathways Grant · Training supplies</span>
        </div>
        <div className="fc2-tiles">
          <div>
            <small>Burn rate</small>
            <b>{shown ? '$1,824' : '—'}</b>
            <span>a month</span>
          </div>
          <div>
            <small>Spent to date</small>
            <b>${SPENT[shown].toLocaleString('en-US')}</b>
            <span>of $16,000 approved</span>
          </div>
          <div className={crossed ? 'fc2-warn' : ''}>
            <small>Projected at Jun 2027</small>
            <b>{projecting ? '$21,888' : '—'}</b>
            <span>{crossed ? '$5,888 over' : ' '}</span>
          </div>
        </div>
        <svg className="fc2-chart" viewBox="0 0 520 210">
          <line className="fc2-budget" x1={x(0)} x2={x(12)} y1={y(BUDGET)} y2={y(BUDGET)} />
          <text className="fc2-label" x={x(0)} y={y(BUDGET) - 8}>
            Approved budget · $16,000
          </text>
          <line className="fc2-axis" x1={x(0)} x2={x(12)} y1={y(0)} y2={y(0)} />
          {MONTHS.map((m, i) => (
            <text key={m} className="fc2-month" x={x(i + 1)} y={y(0) + 18} textAnchor="middle">
              {m}
            </text>
          ))}
          <line
            className={`fc2-proj ${projecting ? 'fc2-in' : ''}`}
            x1={x(5)}
            y1={y(9120)}
            x2={x(12)}
            y2={y(PROJECTED)}
          />
          <polyline className="fc2-actual" points={actual} />
          {SPENT.slice(1, shown).map((v, i) => (
            <circle key={i} className="fc2-pt" cx={x(i + 1)} cy={y(v)} r="3" />
          ))}
          {shown > 0 && <circle className="fc2-dot" cx={x(shown)} cy={y(SPENT[shown])} r="5" />}
          <g className={`fc2-cross ${crossed ? 'fc2-in' : ''}`}>
            <circle cx={x(CROSS)} cy={y(BUDGET)} r="7" />
            <text x={x(CROSS) + 12} y={y(BUDGET) + 24}>
              Runs out Mar 2027
            </text>
          </g>
        </svg>
        <div className="fc2-watch">
          <small>Lines to watch</small>
          {WATCH.map(([line, pct, chip, tone], i) => (
            <div
              key={line}
              className={`fc2-line ${step >= 8 || (crossed && i === 0) ? 'fc2-in' : ''}`}
            >
              <b>{line}</b>
              <span>{pct}</span>
              <span className={`fc2-chip fc2-${tone}`}>{chip}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
