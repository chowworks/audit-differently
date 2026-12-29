import type { ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { AwardFunds } from '@ad/types'
import { burnRateTo, byAccountant } from '@/lib/funds'
import { AwardFilters, accountantsOf, awardOption } from '@/components/AwardFilters'

/** The burn rate's one title, on every award and on one (#90). */
export const BURN_RATE_TITLE = 'Burn rate and forecast'

/** The burn rate's header across awards (#90): the title, a line on what is shown, and an award to open. */
export function BurnRateHead({
  sub,
  awards,
  onRefresh,
}: {
  sub: ReactNode
  /** The awards the switcher offers: every award with a budget the caller keeps the books of. */
  awards: AwardFunds[]
  /** Load the numbers again. */
  onRefresh: () => void
}) {
  const navigate = useNavigate()
  // The Accountant filter is carried in the address.
  const accountant = useSearchParams()[0].get('accountant') ?? ''
  const listed = [...byAccountant(awards, accountant)].sort((a, b) => a.name.localeCompare(b.name))
  return (
    <div className="ad-head">
      <div>
        <h1 className="ad-h1">{BURN_RATE_TITLE}</h1>
        <p className="ad-sub">{sub}</p>
        {awards.length > 0 && (
          <AwardFilters
            className="ad-filters fc-switch"
            awards={listed.map((a) => awardOption({ ...a, id: a.engagementId }))}
            award=""
            onAward={(id) => navigate(burnRateTo(id, accountant))}
            accountants={accountantsOf(awards)}
            accountant={accountant}
            onAccountant={(id) => navigate(burnRateTo('', id))}
            onRefresh={onRefresh}
            refreshTitle="Count every number again"
          />
        )}
      </div>
    </div>
  )
}
