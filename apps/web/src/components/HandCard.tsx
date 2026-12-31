import { Link } from 'react-router-dom'

/** "Need a hand?": a short, plain-words note for the bookkeeper, tied to where they are. Navy, like the header. */
export function HandCard({
  title = 'Need a hand?',
  icon = '?',
  lead,
  children,
  more,
  page = false,
}: {
  title?: string
  /** The sign in the yellow circle; "?" unless the card is about one thing (an envelope for email). */
  icon?: string
  /** The one-line takeaway, in bold. */
  lead: string
  children: React.ReactNode
  /** Where to read more, when there is somewhere. */
  more?: { label: string; href: string }
  /** The card is the whole page (a page someone may not open), so its title is the page's heading. */
  page?: boolean
}) {
  const Heading = page ? 'h1' : 'h2'
  return (
    <aside className="aud-hand" aria-label={title}>
      <div className="aud-hand-head">
        <span
          className={`aud-hand-icon ${icon === '?' ? '' : 'aud-hand-icon-emoji'}`}
          aria-hidden="true"
        >
          {icon}
        </span>
        <Heading>{title}</Heading>
      </div>
      <p>
        <b>{lead}</b>
      </p>
      {children}
      {more && (
        <Link to={more.href} className="aud-hand-more">
          {more.label} →
        </Link>
      )}
    </aside>
  )
}
