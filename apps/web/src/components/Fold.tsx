import type { ReactNode } from 'react'

/**
 * A closed part of a page: its line is always there, the rest opens under it. The plain sibling of the "How to …?" line
 * (`.ss-help`), for what is folded because it is done or rarely needed.
 */
export function Fold({
  head,
  aside,
  open,
  onToggle,
  id,
  className = '',
  children,
}: {
  head: ReactNode
  /** At the right end of the line: a count, a state. */
  aside?: ReactNode
  open?: boolean
  onToggle?: (open: boolean) => void
  id?: string
  className?: string
  children: ReactNode
}) {
  return (
    <details
      id={id}
      className={`ad-fold ${className}`}
      open={open}
      onToggle={(e) => onToggle?.(e.currentTarget.open)}
    >
      <summary>
        <span className="ad-fold-chev" aria-hidden="true">
          ▶
        </span>
        <span className="ad-fold-head">{head}</span>
        {aside && <span className="ad-fold-aside">{aside}</span>}
      </summary>
      <div className="ad-fold-body">{children}</div>
    </details>
  )
}
