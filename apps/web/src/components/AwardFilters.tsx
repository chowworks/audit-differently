/** An award as the Award Name filter offers it: its name and its ID. */
export function awardOption(a: { id: string; name: string; number?: string | null }) {
  return { id: a.id, label: `${a.name} · ${a.number ?? 'no ID'}` }
}

/**
 * The Award Name filter (#90), across awards, and the Refresh button.
 */
export function AwardFilters({
  className,
  awards,
  award,
  onAward,
  onRefresh,
  refreshTitle,
}: {
  className: string
  /** The awards offered, in order; '' is "Every award". */
  awards: { id: string; label: string }[]
  award: string
  onAward: (id: string) => void
  onRefresh: () => void
  refreshTitle: string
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
      <button type="button" className="ad-btn-quiet" onClick={onRefresh} title={refreshTitle}>
        ↻ Refresh
      </button>
    </div>
  )
}
