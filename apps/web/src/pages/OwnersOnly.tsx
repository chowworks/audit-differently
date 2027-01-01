import { Link } from 'react-router-dom'
import { useClerk } from '@clerk/clerk-react'
import { ROLE_LABELS, type WorkspaceDetail } from '@ad/types'
import { useSession } from '@/auth/session'
import { HandCard } from '@/components/HandCard'
import { Placeholder } from '@/components/Placeholder'
import { Button, ErrorNote } from '@/components/ui'
import { useLoad } from '@/hooks/useApi'
import { useNav } from '@/nav/NavData'
import { landing } from '@/nav/places'

/**
 * An owners' page a bookkeeper or an auditor followed a link to: who runs it, and the way back to their own work. An
 * auditor is told no more than that it is the owners'.
 */
export function OwnersOnly({ what }: { what: string }) {
  const { place, role, engagements, error } = useNav()
  const { displayName, email } = useSession()
  const { signOut } = useClerk()
  const { data: w, loading } = useLoad<WorkspaceDetail>(
    place.workspaceId && `/workspaces/${place.workspaceId}`
  )
  if (error) return <ErrorNote message={error} />
  if (loading || !engagements) return <Placeholder cards={1} />
  const owners = (w?.members ?? []).filter((m) => m.role === 'owner')
  const names = owners.map((m) => m.displayName ?? m.email).join(' and ')
  const to = place.workspaceId ? landing(place.workspaceId, role, engagements) : '/overview'
  return (
    <div className="mx-auto mt-6 max-w-2xl">
      <HandCard
        icon="🔒"
        page
        title={`${what} is for workspace owners`}
        lead={`${names || 'An owner'} runs it${w ? ` in ${w.name}` : ''}.`}
      >
        <p>
          You&apos;re signed in as {displayName || email}
          {role
            ? `, ${role === 'auditor' ? 'an' : 'a'} ${ROLE_LABELS[role].toLowerCase()} here`
            : ''}
          .
        </p>
        <div className="aud-actions mt-3">
          <Link to={to} className="aud-btn aud-btn-sm">
            Go to {role === 'auditor' ? 'the final reports' : 'your work'}
          </Link>
          <Button size="sm" kind="ghost" onClick={() => void signOut({ redirectUrl: '/sign-in' })}>
            Use a different account
          </Button>
        </div>
      </HandCard>
    </div>
  )
}
