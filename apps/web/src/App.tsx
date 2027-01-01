import { useEffect, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { SignIn, useClerk } from '@clerk/clerk-react'
import type { Me } from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import { useSession } from '@/auth/session'
import { TermsGate } from '@/components/TermsGate'
import { ME_CHANGED_EVENT, TERMS_REQUIRED_EVENT } from '@/services/api'
import { PlainShell, Shell } from '@/components/Shell'
import { Placeholder } from '@/components/Placeholder'
import { NavProvider } from '@/nav/NavData'
import {
  Emailed,
  Landing,
  Budgets,
  NotForAuditors,
  OldClose,
  OldForecast,
  OrLanding,
  PerId,
  ToEngagement,
  WorkspaceHome,
  WorkspaceTabPage,
} from '@/nav/Doors'
import { SiteFooter } from '@/components/SiteFooter'
import { WorkspacesPage } from '@/pages/WorkspacesPage'
import { WorkspacePage } from '@/pages/WorkspacePage'
import { EngagementMonthsPage, EngagementPage } from '@/pages/EngagementPage'
import { FinalReportPage } from '@/pages/final-report/FinalReportPage'
import { NewEngagementPage } from '@/pages/NewEngagementPage'
import { ReportPage } from '@/pages/ReportPage'
import { ReportFormPage } from '@/pages/ReportFormPage'
import { HomePage } from '@/home/HomePage'
import { SharedPage } from '@/pages/shared/SharedPage'
import { ContactPage } from '@/pages/ContactPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { AdminPage } from '@/pages/AdminPage'
import { AdminWorkspacePage } from '@/pages/AdminWorkspacePage'
import { AdminWorkspacesPage } from '@/pages/AdminWorkspacesPage'
import { AdminAdminsPage } from '@/pages/AdminAdminsPage'
import { AdminEmailPage } from '@/pages/AdminEmailPage'
import { AdminMatchingPage } from '@/pages/AdminMatchingPage'
import { AdminSettingsPage } from '@/pages/AdminSettingsPage'
import { AdminHistoryPage } from '@/pages/AdminHistoryPage'
import { useRole } from '@/hooks/useRole'
import { Mark } from '@/components/Mark'
import { WorkspacePayrollPage } from '@/pages/WorkspacePayrollPage'
import { MembershipsProvider, MonitorProvider } from '@/auth/memberships'
import { MonitorHome, MonitorReport } from '@/pages/MonitorPages'
import { RuleSetsPage } from '@/pages/RuleSetsPage'
import { Button, ErrorNote } from '@/components/ui'

/** The app's own addresses: signed in, each renders its page; signed out, each asks for sign-in. */
const APP_ROUTES: { path: string; element: ReactNode }[] = [
  { path: '/overview', element: <Landing /> },
  // A funder's monitor (#237), in a workspace of their own too or not.
  { path: '/monitor', element: <MonitorHome /> },
  {
    path: '/monitor/:id',
    element: (
      <PerId>
        <MonitorReport />
      </PerId>
    ),
  },
  // Owners and bookkeepers (Chow, 2026-12-29: an auditor sees the final report, not the working tools).
  { path: '/rule-sets', element: <NotForAuditors page={<RuleSetsPage />} /> },
  { path: '/workspaces', element: <OrLanding page={<WorkspacesPage />} /> },
  // One workspace, an address for each tab of its header (nav/places.ts).
  { path: '/workspaces/:id', element: <WorkspaceHome /> },
  {
    path: '/workspaces/:id/engagements',
    element: (
      <WorkspaceTabPage>
        <WorkspacePage view="engagements" />
      </WorkspaceTabPage>
    ),
  },
  {
    path: '/workspaces/:id/close',
    element: (
      <WorkspaceTabPage owners="Month End Close">
        <WorkspacePayrollPage key="close" part="close" />
      </WorkspaceTabPage>
    ),
  },
  {
    path: '/workspaces/:id/budgets',
    element: (
      <WorkspaceTabPage>
        <Budgets />
      </WorkspaceTabPage>
    ),
  },
  {
    path: '/workspaces/:id/files',
    element: (
      <WorkspaceTabPage owners="File Management">
        <WorkspacePayrollPage key="files" part="files" />
      </WorkspaceTabPage>
    ),
  },
  {
    path: '/workspaces/:id/people',
    element: (
      <WorkspaceTabPage owners="People">
        <WorkspacePage view="people" />
      </WorkspaceTabPage>
    ),
  },
  {
    path: '/workspaces/:id/emailed',
    element: (
      <WorkspaceTabPage>
        <Emailed />
      </WorkspaceTabPage>
    ),
  },
  { path: '/workspaces/:id/payroll', element: <OldClose /> },
  { path: '/engagements/new', element: <NotForAuditors page={<NewEngagementPage />} /> },
  {
    path: '/engagements/:id/months',
    element: (
      <PerId>
        <EngagementMonthsPage />
      </PerId>
    ),
  },
  {
    path: '/engagements/:id/report',
    element: (
      <PerId>
        <FinalReportPage />
      </PerId>
    ),
  },
  { path: '/engagements/:id/forecast', element: <OldForecast /> },
  {
    path: '/engagements/:id/:tab?',
    element: (
      <PerId>
        <EngagementPage />
      </PerId>
    ),
  },
  { path: '/reports/:id', element: <ReportPage /> },
  {
    path: '/reports/:id/form',
    element: (
      <PerId>
        <ReportFormPage />
      </PerId>
    ),
  },
  // The platform admin's (Admin tools); anyone else is shown "not found" there.
  { path: '/admin', element: <AdminOnly page={<AdminPage />} /> },
  { path: '/admin/admins', element: <AdminOnly page={<AdminAdminsPage />} /> },
  { path: '/admin/workspaces', element: <AdminOnly page={<AdminWorkspacesPage />} /> },
  { path: '/admin/workspaces/:id', element: <AdminOnly page={<AdminWorkspacePage />} /> },
  { path: '/admin/email', element: <AdminOnly page={<AdminEmailPage />} /> },
  { path: '/admin/matching', element: <AdminOnly page={<AdminMatchingPage />} /> },
  { path: '/admin/settings', element: <AdminOnly page={<AdminSettingsPage />} /> },
  { path: '/admin/history', element: <AdminOnly page={<AdminHistoryPage />} /> },
  { path: '/admin/rule-sets', element: <AdminOnly page={<RuleSetsPage admin />} /> },
  // The tools File Matching took the place of (2026-10-19): their old addresses open it.
  { path: '/admin/highlights', element: <Navigate to="/admin/matching" replace /> },
  { path: '/admin/payroll-reading', element: <Navigate to="/admin/matching" replace /> },
  { path: '/admin/match-stats', element: <Navigate to="/admin/matching" replace /> },
  // Older links.
  { path: '/contracts', element: <Navigate to="/workspaces" replace /> },
  { path: '/contracts/:id', element: <ToEngagement /> },
  { path: '/grants', element: <Navigate to="/workspaces" replace /> },
  { path: '/grants/:id', element: <ToEngagement /> },
]

export default function App() {
  const session = useSession()
  const { pathname } = useLocation()
  // A shared link's page (#236): for a person with no account, the same whether anyone is signed in here or not.
  if (pathname.startsWith('/shared/'))
    return (
      <Routes>
        <Route path="/shared/:token" element={<SharedPage />} />
      </Routes>
    )
  if (!session.ready) return <Placeholder />
  // The public homepage is / for everyone, outside the app's frame; the app starts at /overview.
  if (pathname === '/') return <HomePage />
  if (pathname === '/home') return <Navigate to="/" replace />
  if (!session.signedIn) {
    return (
      <Routes>
        <Route
          path="/sign-in/*"
          element={
            <div className="min-h-screen flex flex-col">
              <main className="flex flex-1 items-center justify-center p-6">
                {/* One form for everyone (#180): an email or Google account with no account yet makes
                    it here, under /sign-in/create, instead of being handed to a sign-up page we don't
                    have. */}
                <SignIn
                  routing="path"
                  path="/sign-in"
                  fallbackRedirectUrl="/overview"
                  signUpFallbackRedirectUrl="/overview"
                  withSignUp
                />
              </main>
              <SiteFooter />
            </div>
          }
        />
        <Route
          path="/contact"
          element={
            <PublicFrame>
              <ContactPage />
            </PublicFrame>
          }
        />
        {/* The app's own addresses ask for sign-in; anything else is not a page. */}
        {APP_ROUTES.map(({ path }) => (
          <Route key={path} path={path} element={<Navigate to="/sign-in" replace />} />
        ))}
        <Route
          path="*"
          element={
            <PublicFrame>
              <NotFoundPage />
            </PublicFrame>
          }
        />
      </Routes>
    )
  }
  return <SignedIn />
}

/** A monitor's two pages, for the frames of a person in no workspace. */
const MONITOR_ROUTES = APP_ROUTES.filter((r) => r.path.startsWith('/monitor')).map((r) => (
  <Route key={r.path} path={r.path} element={r.element} />
))

/**
 * The first call after sign-in is GET /me: it creates the User row on first sight and, when an invitation left
 * a placeholder under this email, hands its memberships to this account. Pages render once that has happened,
 * so a brand-new person sees their workspace on the first load rather than an empty overview.
 */
function SignedIn() {
  const { data: me, error, reload } = useLoad<Me>('/me')
  const { signOut } = useClerk()
  const { displayName } = useSession()
  const { isAdmin } = useRole()
  // The Terms changed while this tab was open (any call the API refused says so, and /me then shows the gate), or the
  // caller's own memberships did (an admin who named themself an owner leaves the admin-only frame).
  useEffect(() => {
    const again = () => void reload()
    window.addEventListener(TERMS_REQUIRED_EVENT, again)
    window.addEventListener(ME_CHANGED_EVENT, again)
    return () => {
      window.removeEventListener(TERMS_REQUIRED_EVENT, again)
      window.removeEventListener(ME_CHANGED_EVENT, again)
    }
  }, [reload])
  if (error) return <ErrorNote message={error} />
  if (!me) return <Placeholder />
  if (!me.termsAccepted) return <TermsGate me={me} onAccepted={reload} />
  // A platform admin in no workspace lands on Admin tools.
  if (me.memberships.length === 0 && isAdmin)
    return (
      <MonitorProvider value={me.monitor}>
        <PlainShell home="/admin" name="Admin tools">
          <Routes>
            {me.monitor && MONITOR_ROUTES}
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/admin/admins" element={<AdminAdminsPage />} />
            <Route path="/admin/workspaces" element={<AdminWorkspacesPage />} />
            <Route path="/admin/workspaces/:id" element={<AdminWorkspacePage />} />
            <Route path="/admin/email" element={<AdminEmailPage />} />
            <Route path="/admin/matching" element={<AdminMatchingPage />} />
            <Route path="/admin/settings" element={<AdminSettingsPage />} />
            <Route path="/admin/history" element={<AdminHistoryPage />} />
            <Route path="/admin/rule-sets" element={<RuleSetsPage admin />} />
            <Route path="/rule-sets" element={<Navigate to="/admin/rule-sets" replace />} />
            <Route path="/admin/highlights" element={<Navigate to="/admin/matching" replace />} />
            <Route
              path="/admin/payroll-reading"
              element={<Navigate to="/admin/matching" replace />}
            />
            <Route path="/admin/match-stats" element={<Navigate to="/admin/matching" replace />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </PlainShell>
      </MonitorProvider>
    )
  // A funder's monitor in no workspace (#237): the engagements they monitor are all there is.
  if (me.memberships.length === 0 && me.monitor)
    return (
      <MonitorProvider value={true}>
        <PlainShell home="/monitor" name="Engagements you monitor">
          <Routes>
            {MONITOR_ROUTES}
            <Route path="/contact" element={<ContactPage />} />
            <Route path="*" element={<Navigate to="/monitor" replace />} />
          </Routes>
        </PlainShell>
      </MonitorProvider>
    )
  if (me.memberships.length === 0)
    return (
      <div className="aud-wrap aud-main">
        <div className="aud-empty">
          <p className="font-semibold">You are not in a workspace yet.</p>
          <p className="mt-1">
            Ask the owner of your team's workspace to invite {displayName || 'you'}; the invitation
            uses the email you signed in with.
          </p>
          <div className="mt-3">
            <Button size="sm" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    )
  return (
    <MembershipsProvider value={me.memberships}>
      <MonitorProvider value={me.monitor}>
        <NavProvider>
          <Shell>
            <Routes>
              {APP_ROUTES.map(({ path, element }) => (
                <Route key={path} path={path} element={element} />
              ))}
              <Route path="/sign-in/*" element={<Navigate to="/overview" replace />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Shell>
        </NavProvider>
      </MonitorProvider>
    </MembershipsProvider>
  )
}

/** A page for the platform admin only. What it shows is decided here; what it may do, by the API. */
function AdminOnly({ page }: { page: ReactNode }) {
  const { isAdmin } = useRole()
  return isAdmin ? page : <NotFoundPage />
}

/** The frame for public pages outside the app: the brand, the page, the footer. */
function PublicFrame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <div className="aud-top">
        <header className="aud-wrap aud-header">
          <Link to="/" className="aud-brand">
            <Mark />
            <span className="aud-wordmark">
              audit<span className="aud-slash">/</span>differently
            </span>
          </Link>
        </header>
      </div>
      <main className="aud-wrap aud-main flex-1">{children}</main>
      <SiteFooter />
    </div>
  )
}
