import { createContext, useContext } from 'react'
import type { Memberships } from '@/lib/auditor'

/** The signed-in person's workspaces and role in each, from GET /me (#186). */
const MembershipsContext = createContext<Memberships>([])

export const MembershipsProvider = MembershipsContext.Provider

/** Whether a workspace made the signed-in person its funder's monitor (#237), from GET /me: they then have /monitor. */
const MonitorContext = createContext(false)

export const MonitorProvider = MonitorContext.Provider

export const useIsMonitor = () => useContext(MonitorContext)

export function useMemberships(): Memberships {
  return useContext(MembershipsContext)
}
