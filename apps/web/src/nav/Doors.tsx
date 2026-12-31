// The addresses that lead somewhere else: signing in, a workspace's own address, a tab that is another role's, and the
// two pages that moved with the navigation of #216, for a bookmark to them.
import { Fragment, type ReactNode } from 'react'
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useMemberships } from '@/auth/memberships'
import { Placeholder } from '@/components/Placeholder'
import { ErrorNote } from '@/components/ui'
import { auditorOnly, roleIn } from '@/lib/auditor'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { OwnersOnly } from '@/pages/OwnersOnly'
import { useFunds } from '@/hooks/useFunds'
import { WorkspaceBurnRate } from '@/pages/forecast/WorkspaceBurnRate'
import { WorkspacePayrollPage } from '@/pages/WorkspacePayrollPage'
import { WorkspacePage } from '@/pages/WorkspacePage'
import { lastWorkspace, useNav } from './NavData'
import { engagementPath, landing, workspacePath } from './places'

/**
 * A page of its own for each workspace or engagement its address names: a dialog, a filter or a notice open on one is
 * never carried to the next. (Its records never are: `useLoad` keeps each answer with its address.)
 */
export function PerId({ children }: { children: ReactNode }) {
  return <Fragment key={useParams().id}>{children}</Fragment>
}

/** Where a person starts: the workspace this browser was last in, at their role's own page. */
export function Landing() {
  const memberships = useMemberships()
  const { engagements, error } = useNav()
  if (error) return <ErrorNote message={error} />
  if (!engagements) return <Placeholder />
  const m = memberships.find((x) => x.workspaceId === lastWorkspace.get()) ?? memberships[0]!
  return <Navigate to={landing(m.workspaceId, m.role, engagements)} replace />
}

/** `/workspaces/:id`: an owner's Home and an auditor's final reports; a bookkeeper goes on to the month to work on. */
export function WorkspaceHome() {
  const { id = '' } = useParams()
  const [query] = useSearchParams()
  const role = roleIn(useMemberships(), id)
  const { engagements, error } = useNav()
  if (!role) return <NotFoundPage />
  if (role !== 'bookkeeper')
    return (
      <PerId>
        <WorkspacePage view="home" />
      </PerId>
    )
  if (error) return <ErrorNote message={error} />
  if (!engagements) return <Placeholder />
  const to = landing(id, role, engagements)
  // The settings open over the page they land on.
  const settings = query.get('settings')
  const search = settings ? `?settings=${encodeURIComponent(settings)}` : ''
  return <Navigate to={to + (to.includes('?') ? search.replace('?', '&') : search)} replace />
}

/** A tab of a workspace: an owner's own, or one its bookkeepers have too. Anyone else is told whose it is. */
export function WorkspaceTabPage({
  owners,
  auditors,
  children,
}: {
  /** The name of an owners' page. */
  owners?: string
  auditors?: boolean
  children: ReactNode
}) {
  const { id = '' } = useParams()
  const role = roleIn(useMemberships(), id)
  if (!role) return <NotFoundPage />
  if (owners && role !== 'owner') return <OwnersOnly what={owners} />
  if (role === 'auditor' && !auditors) return <Navigate to={workspacePath(id)} replace />
  return <PerId>{children}</PerId>
}

/** Emailed documents are on an owner's Files tab. */
export function Emailed() {
  const { id = '' } = useParams()
  return roleIn(useMemberships(), id) === 'owner' ? (
    <Navigate to={workspacePath(id, 'files')} replace />
  ) : (
    <WorkspacePage view="emailed" />
  )
}

/** Budgets: an owner's month tracking under the burn rate; a bookkeeper has the burn rate. */
export function Budgets() {
  const { id = '' } = useParams()
  const owner = roleIn(useMemberships(), id) === 'owner'
  const funds = useFunds(owner ? null : id)
  return owner ? (
    <WorkspacePayrollPage key="budgets" part="budgets" />
  ) : (
    <>
      <div className="aud-head">
        <div>
          <h1 className="aud-h1">Budgets</h1>
          <p className="aud-sub">Every engagement&apos;s spending against its approved budget.</p>
        </div>
      </div>
      <WorkspaceBurnRate funds={funds} />
    </>
  )
}

/** The workspaces to choose from; with one there is nothing to choose. */
export function OrLanding({ page }: { page: ReactNode }) {
  return useMemberships().length === 1 ? <Landing /> : page
}

/** The old address of Month End Close. */
export function OldClose() {
  const { id = '' } = useParams()
  const { search } = useLocation()
  return <Navigate to={workspacePath(id, 'close') + search} replace />
}

/** The burn rate of one award is on its Budget tab. */
export function OldForecast() {
  const { id = '' } = useParams()
  const { search } = useLocation()
  return <Navigate to={engagementPath(id, 'budget') + search} replace />
}

/** `/grants/:id` and `/contracts/:id`, older still. */
export function ToEngagement() {
  const { id = '' } = useParams()
  return <Navigate to={engagementPath(id)} replace />
}

/** A page across workspaces an auditor of all of them has no use for (#186): not found, without asking the API first. */
export function NotForAuditors({ page }: { page: ReactNode }) {
  return auditorOnly(useMemberships()) ? <NotFoundPage /> : page
}
