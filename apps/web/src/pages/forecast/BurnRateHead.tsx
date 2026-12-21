import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { AwardFunds } from '@ad/types'

/** The burn rate's one title, on every award and on one (#90). */
export const BURN_RATE_TITLE = 'Burn rate and forecast'

/**
 * The burn rate's header (#90): the breadcrumb, the one title, a line on what is shown, and the Award switcher. "Every
 * award" opens the view across awards; an award opens its own burn rate, in the same place on the page.
 */
export function BurnRateHead({
  crumbs,
  sub,
  award,
  awards,
  current,
}: {
  crumbs: ReactNode
  sub: ReactNode
  /** The award shown, or '' for every award. */
  award: string
  /** The awards the switcher offers: every award with a budget the caller keeps the books of. */
  awards: AwardFunds[]
  /** The award shown, when the switcher's list does not have it (a closed award opened from its page). */
  current?: { id: string; name: string }
}) {
  const navigate = useNavigate()
  const listed = [...awards].sort((a, b) => a.name.localeCompare(b.name))
  const missing = current && !listed.some((a) => a.engagementId === current.id)
  return (
    <>
      <nav className="ad-crumbs" aria-label="Breadcrumb">
        {crumbs}
      </nav>
      <div className="ad-head">
        <div>
          <h1 className="ad-h1">{BURN_RATE_TITLE}</h1>
          <p className="ad-sub">{sub}</p>
          {/* The switcher sits in one place on every award and on one, its width fixed so it never moves. */}
          {(listed.length > 0 || missing) && (
            <div className="ad-filters fc-switch">
              <label>
                Award Name
                <select
                  className="ad-input ad-select"
                  value={award}
                  onChange={(e) =>
                    navigate(
                      e.target.value ? `/engagements/${e.target.value}/forecast` : '/burn-rate'
                    )
                  }
                >
                  <option value="">Every award</option>
                  {missing && <option value={current.id}>{current.name}</option>}
                  {listed.map((a) => (
                    <option key={a.engagementId} value={a.engagementId}>
                      {a.name} · {a.number ?? 'no ID'}
                    </option>
                  ))}
                </select>
              </label>
              {award && (
                <Link to="/burn-rate" className="fc-back">
                  ‹ Every award
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
