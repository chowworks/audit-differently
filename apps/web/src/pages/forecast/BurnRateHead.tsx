import type { ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import type { AwardFunds } from '@ad/types'
import { burnRateTo, byAccountant } from '@/lib/funds'
import { AwardFilters, accountantsOf, awardOption } from '@/components/AwardFilters'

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
  onRefresh,
}: {
  crumbs: ReactNode
  sub: ReactNode
  /** The award shown, or '' for every award. */
  award: string
  /** The awards the switcher offers: every award with a budget the caller keeps the books of. */
  awards: AwardFunds[]
  /** The award shown, when the switcher's list does not have it (a closed award opened from its page). */
  current?: { id: string; name: string }
  /** Every award only: load its numbers again, as the Overview's Refresh does. */
  onRefresh?: () => void
}) {
  const navigate = useNavigate()
  // The Accountant filter, as the Overview's: carried in the address and kept as the person moves between awards.
  const accountant = useSearchParams()[0].get('accountant') ?? ''
  const accountants = accountantsOf(awards)
  // One award has no Accountant dropdown, so its list is every award; the filter still waits in the address.
  const listed = (award ? [...awards] : byAccountant(awards, accountant)).sort((a, b) =>
    a.name.localeCompare(b.name)
  )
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
          {(awards.length > 0 || missing) && (
            <AwardFilters
              className="ad-filters fc-switch"
              awards={[
                ...(missing ? [{ id: current.id, label: current.name }] : []),
                ...listed.map((a) => awardOption({ ...a, id: a.engagementId })),
              ]}
              award={award}
              onAward={(id) => navigate(burnRateTo(id, accountant))}
              accountants={accountants}
              accountant={accountant}
              onAccountant={(id) => navigate(burnRateTo('', id))}
              // Every award only: one award is one award, whoever keeps its books.
              hideAccountant={!!award}
              onRefresh={onRefresh}
              refreshTitle="Count every number again"
            >
              {award && (
                <Link to={burnRateTo('', accountant)} className="fc-back">
                  ‹ Every award
                </Link>
              )}
            </AwardFilters>
          )}
        </div>
      </div>
    </>
  )
}
