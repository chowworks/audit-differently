/**
 * A page's shape while it loads (docs/ui-design-rules.md, 3.1): its title, its cards and their rows as grey blocks, so
 * nothing jumps when the data arrives. Main pages and the cards a month fills; a dialog keeps its "Loading…".
 */
export function Placeholder({ cards = 2, title = true }: { cards?: number; title?: boolean }) {
  return (
    <div className="aud-ph" role="status">
      <span className="sr-only">Loading…</span>
      {title && (
        <>
          <i className="aud-ph-kick" />
          <i className="aud-ph-title" />
          <i className="aud-ph-line" />
        </>
      )}
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="aud-card aud-ph-card">
          <i className="aud-ph-head" />
          {[88, 72, 80].map((w) => (
            <i key={w} style={{ width: `${w}%` }} />
          ))}
        </div>
      ))}
    </div>
  )
}

/** The rows of a card that is there already, while they load: a month's expenses, its files. */
export function PlaceholderRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="aud-ph" role="status">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} style={{ width: `${[88, 72, 80][i % 3]}%` }} />
      ))}
    </div>
  )
}
