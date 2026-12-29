import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import type { EngagementSummary, ReceiptsInboxDto, Role } from '@ad/types'
import { useMemberships } from '@/auth/memberships'
import { useApi, useLoad } from '@/hooks/useApi'
import { roleIn } from '@/lib/auditor'
import { useDataChanged } from '@/hooks/useChanged'
import { placeOf, type Place } from './places'

/**
 * What the header, the pickers and Find anything read: the person's engagements and the place the address names. Loaded
 * once for the whole app (one line in each workspace's access log, as the list always wrote) and fetched again after the
 * person's own changes, which is not another read.
 */
interface Nav {
  /** Every engagement of the person's workspaces; null until they arrive. */
  engagements: EngagementSummary[] | null
  error: string | null
  place: Place
  /** The person's role in the workspace of this page; null outside any. */
  role: Role | null
  /** Emailed documents still to file in this workspace; 0 for an auditor, who never sees them. */
  toFile: number
  /** Fetches the engagements again and answers once they are in, for an address that names a record just made. */
  refresh: () => Promise<void>
}

const NavContext = createContext<Nav | null>(null)

export function useNav(): Nav {
  const nav = useContext(NavContext)
  if (!nav) throw new Error('useNav needs NavProvider')
  return nav
}

export function NavProvider({ children }: { children: ReactNode }) {
  const api = useApi()
  const memberships = useMemberships()
  const { pathname, search } = useLocation()
  const { data: engagements, error, setData } = useLoad<EngagementSummary[]>('/engagements')
  const refresh = useCallback(async () => {
    setData(await api.get<EngagementSummary[]>('/engagements?again=1'))
  }, [api, setData])

  const found = useMemo(
    () => placeOf(pathname, search, engagements ?? []),
    [pathname, search, engagements]
  )
  const role = roleIn(memberships, found.workspaceId ?? undefined)
  const inside = role && found.workspaceId
  useEffect(() => {
    if (inside) lastWorkspace.set(inside)
  }, [inside])

  const inboxOf = found.workspaceId && role && role !== 'auditor' ? found.workspaceId : null
  const { data: inbox, reload } = useLoad<ReceiptsInboxDto>(
    inboxOf && `/workspaces/${inboxOf}/receipts-inbox`
  )

  useDataChanged(() => {
    void refresh().catch(() => undefined)
    void reload()
  })

  const toFile = inboxOf
    ? (inbox?.items.filter((i) => i.status === 'unmatched' || i.status === 'failed').length ?? 0)
    : 0
  const value = useMemo(
    () => ({ engagements, error, place: found, role, toFile, refresh }),
    [engagements, error, found, role, toFile, refresh]
  )
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>
}

/** The engagements of one workspace, or null while they load. */
export function useEngagementsOf(
  workspaceId: string | null | undefined
): EngagementSummary[] | null {
  const { engagements } = useNav()
  return useMemo(
    () => engagements?.filter((c) => c.workspaceId === workspaceId) ?? null,
    [engagements, workspaceId]
  )
}

const LAST = 'ad-last-workspace'
/** The workspace this browser was last in, so signing in lands there again. */
export const lastWorkspace = {
  get: () => {
    try {
      return localStorage.getItem(LAST)
    } catch {
      return null
    }
  },
  set: (id: string) => {
    try {
      localStorage.setItem(LAST, id)
    } catch {
      /* private window: the first workspace, then */
    }
  },
}
