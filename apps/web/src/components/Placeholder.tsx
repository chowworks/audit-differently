/**
 * A page's shape while it loads (docs/ui-design-rules.md, 3.1): its title, its cards and their rows as grey blocks, so
 * nothing jumps when the data arrives. Main pages only; a dialog keeps its "Loading…".
 */
export function Placeholder({ cards = 2, title = true }: { cards?: number; title?: boolean }) {
  return (
    <div className="ad-ph" role="status">
      <span className="sr-only">Loading…</span>
      {title && (
        <>
          <i className="ad-ph-kick" />
          <i className="ad-ph-title" />
          <i className="ad-ph-line" />
        </>
      )}
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="ad-card ad-ph-card">
          <i className="ad-ph-head" />
          {[88, 72, 80].map((w) => (
            <i key={w} style={{ width: `${w}%` }} />
          ))}
        </div>
      ))}
    </div>
  )
}
