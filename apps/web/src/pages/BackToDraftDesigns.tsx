/**
 * DESIGN EXPERIMENT (owner review, 2026-11-28): four versions of the popup shown after a payroll mapping save sends
 * months back to draft, switched by `?design=a|b|c|d`. Review only: once the owner picks one, keep it, delete the
 * others, the switch, the sample opening and the `ad-btd-*` CSS marked the same way.
 */
import { Link, useLocation } from 'react-router-dom'
import type { PayrollRollupSaved } from '@ad/types'
import { periodLabel } from '@/lib/format'
import { Button, Modal } from '@/components/ui'

type Months = PayrollRollupSaved['backToDraft']
const DESIGNS = ['a', 'b', 'c', 'd'] as const
type Design = (typeof DESIGNS)[number]
const NAMES: Record<Design, string> = {
  a: 'A · Original',
  b: 'B · Compact list',
  c: 'C · Status cards',
  d: 'D · Alert',
}

/** Fictional months, so the popup can be opened for review without a save that reopens anything. */
export const SAMPLE_BACK: { what: string; months: Months } = {
  what: 'Staff pay saved',
  months: [
    { engagementName: 'In-School Youth Coding Pathway', period: '2026-08', was: 'submitted' },
    { engagementName: 'In-School Youth Coding Pathway', period: '2026-09', was: 'closed' },
  ],
}

export function useDesign(): Design | null {
  const d = new URLSearchParams(useLocation().search).get('design')
  return DESIGNS.includes(d as Design) ? (d as Design) : null
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const count = (n: number) => (n === 1 ? 'One month' : `${n} months`)

export function BackToDraftDialog({
  what,
  months,
  onClose,
}: {
  what: string
  months: Months
  onClose: () => void
}) {
  const design = useDesign() ?? 'a'
  const key = (m: Months[number]) => `${m.engagementName}-${m.period}`
  // One line (owner, 2026-11-28).
  const next = (
    <p className="ad-btd-next">
      <span aria-hidden="true">📝</span> <b>What to do next:</b> close and submit each month again.
    </p>
  )
  const close = (
    <div className="flex justify-end">
      <Button kind="navy" onClick={onClose}>
        Close
      </Button>
    </div>
  )

  if (design === 'b')
    return (
      <Modal title={what} onClose={onClose} wide>
        <div className="grid gap-4">
          <p className="ad-btd-b-head">
            <span aria-hidden="true">✓</span> {what}. {count(months.length)} reopened:
          </p>
          <table className="ad-table">
            <thead>
              <tr>
                <th>Engagement</th>
                <th>Month</th>
                <th>Was</th>
                <th>Now</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={key(m)}>
                  <td>{m.engagementName}</td>
                  <td>{periodLabel(m.period)}</td>
                  <td>{cap(m.was)}</td>
                  <td>
                    <span className="ad-btd-chip">Draft</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-sm text-soft">Next: close and submit each month again.</p>
          {close}
        </div>
      </Modal>
    )

  if (design === 'c')
    return (
      <Modal title={what} onClose={onClose} wide>
        <div className="grid gap-4">
          <div className="ad-btd-c-head">
            <span className="ad-done-check" aria-hidden="true">
              ✓
            </span>
            <div>
              <h3>{what}</h3>
              <p>{count(months.length)} reopened because their numbers changed.</p>
            </div>
          </div>
          <div className="ad-btd-c-cards">
            {months.map((m) => (
              <div key={key(m)} className="ad-btd-c-card">
                <span className="ad-btd-c-month">{periodLabel(m.period)}</span>
                <b>{m.engagementName}</b>
                <span className="ad-btd-c-move">
                  <span className="ad-btd-chip ad-btd-chip-was">{cap(m.was)}</span>
                  <span aria-hidden="true">→</span>
                  <span className="ad-btd-chip">Draft</span>
                </span>
              </div>
            ))}
          </div>
          {next}
          {close}
        </div>
      </Modal>
    )

  if (design === 'd')
    return (
      <Modal title="Months reopened" onClose={onClose}>
        <div className="grid gap-3">
          <div className="ad-btd-d-alert">
            <span aria-hidden="true">⚠️</span>
            <div>
              <b>
                {what}. {count(months.length)} went back to draft.
              </b>
              <ul>
                {months.map((m) => (
                  <li key={key(m)}>
                    {m.engagementName}, {periodLabel(m.period)} (was {m.was})
                  </li>
                ))}
              </ul>
              <p>Close and submit each one again.</p>
            </div>
          </div>
          {close}
        </div>
      </Modal>
    )

  // A: the original.
  return (
    <Modal title={what} onClose={onClose} wide>
      <div className="grid gap-4">
        <div className="ad-done">
          <span className="ad-done-check" aria-hidden="true">
            ✓
          </span>
          <h3>{what}</h3>
          <p>
            {months.length === 1
              ? 'One month went back to draft, because its numbers changed.'
              : `${months.length} months went back to draft, because their numbers changed.`}
          </p>
        </div>
        <ul className="ad-back-list">
          {months.map((m) => (
            <li key={key(m)}>
              <b>
                {m.engagementName} - {periodLabel(m.period)}:
              </b>{' '}
              Was {m.was}, reopened due to this change.
            </li>
          ))}
        </ul>
        {next}
        {close}
      </div>
    </Modal>
  )
}

/** The review pill, bottom left: one link per design, other parameters kept. */
export function ReviewSwitch() {
  const { pathname, search, hash } = useLocation()
  const design = useDesign()
  if (!design) return null
  const to = (d: Design) => {
    const p = new URLSearchParams(search)
    p.set('design', d)
    return `${pathname}?${p}${hash}`
  }
  return (
    <nav className="ad-btd-switch" aria-label="Design review">
      {DESIGNS.map((d) => (
        <Link key={d} to={to(d)} className={d === design ? 'is-on' : undefined}>
          {NAMES[d]}
        </Link>
      ))}
    </nav>
  )
}
