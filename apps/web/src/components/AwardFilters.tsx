import type { ReactNode } from 'react'

/** A person who keeps an award's books, as the Accountant filter lists them. */
export interface AccountantOption {
  id: string
  email: string | null
}

/** The people who keep these awards' books, once each, by email: the Accountant filter's list. */
export function accountantsOf(
  awards: { accountant: AccountantOption | null }[]
): AccountantOption[] {
  return [
    ...new Map(
      awards.flatMap((a) => (a.accountant ? [[a.accountant.id, a.accountant] as const] : []))
    ).values(),
  ].sort((a, b) => (a.email ?? '').localeCompare(b.email ?? ''))
}

/** An award as the Award Name filter offers it: its name and its ID. */
export function awardOption(a: { id: string; name: string; number?: string | null }) {
  return { id: a.id, label: `${a.name} · ${a.number ?? 'no ID'}` }
}

/**
 * The Award Name and Accountant filters (#90), one bar for the Overview and the burn rate. The page keeps the choice
 * (the Overview on the page, the burn rate in the address); this draws the dropdowns and the Refresh button.
 */
export function AwardFilters({
  className,
  awards,
  award,
  onAward,
  accountants,
  accountant,
  onAccountant,
  hideAccountant,
  onRefresh,
  refreshTitle,
  children,
}: {
  className: string
  /** The awards offered, in order; '' is "Every award". */
  awards: { id: string; label: string }[]
  award: string
  onAward: (id: string) => void
  accountants: AccountantOption[]
  /** '' every Accountant, 'none' unassigned, else one person's id. */
  accountant: string
  onAccountant: (id: string) => void
  /** Leaves out the Accountant dropdown and Refresh (one award is one award, whoever keeps its books). */
  hideAccountant?: boolean
  onRefresh?: () => void
  refreshTitle: string
  /** Anything after the filters, such as a link back. */
  children?: ReactNode
}) {
  return (
    <div className={className}>
      <label>
        Award Name
        <select
          className="ad-input ad-select"
          value={award}
          onChange={(e) => onAward(e.target.value)}
        >
          <option value="">Every award</option>
          {awards.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      {!hideAccountant && (
        <>
          <label>
            Accountant
            <select
              className="ad-input ad-select ad-select-accountant"
              value={accountant}
              onChange={(e) => onAccountant(e.target.value)}
            >
              <option value="">Every Accountant</option>
              <option value="none">Unassigned</option>
              {/* Picked elsewhere but keeping the books of none of the awards listed here. */}
              {accountant &&
                accountant !== 'none' &&
                !accountants.some((a) => a.id === accountant) && (
                  <option value={accountant}>Accountant with no award here</option>
                )}
              {accountants.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email ?? 'No email'}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="ad-btn-quiet" onClick={onRefresh} title={refreshTitle}>
            ↻ Refresh
          </button>
        </>
      )}
      {children}
    </div>
  )
}
