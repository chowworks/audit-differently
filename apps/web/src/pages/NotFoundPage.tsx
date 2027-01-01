import { Link, useLocation } from 'react-router-dom'
import { useSession } from '@/auth/session'
import './not-found.css'

/** Any address the app does not know, signed in or out (App.tsx routes it in both trees). */
export function NotFoundPage() {
  const { pathname } = useLocation()
  const { signedIn } = useSession()
  return (
    <div className="aud-notfound">
      <p className="aud-notfound-code aud-mono" aria-hidden="true">
        404
      </p>
      <h1 className="aud-h1">This page isn't on file.</h1>
      <p className="aud-sub">
        Nothing is missing from your records, only this address. It may have moved, or the link has
        a typo.
      </p>
      <p className="aud-notfound-finding">
        <span className="aud-chip aud-chip-danger">Finding</span>
        <span className="aud-mono">{pathname}</span>
        <span>no page at this address</span>
      </p>
      <div className="aud-notfound-actions">
        {signedIn ? (
          <Link to="/overview" className="aud-btn">
            Back to your work
          </Link>
        ) : (
          <Link to="/" className="aud-btn">
            Go to the homepage
          </Link>
        )}
        <Link
          to={`/contact?topic=broken-link&page=${encodeURIComponent(pathname)}`}
          className="aud-btn-secondary"
        >
          Tell us what you were looking for
        </Link>
      </div>
    </div>
  )
}
