import { createContext, useContext } from 'react'
import type { Memberships } from '@/lib/auditor'

/** The signed-in person's workspaces and role in each, from GET /me (#186). */
const MembershipsContext = createContext<Memberships>([])

export const MembershipsProvider = MembershipsContext.Provider

export function useMemberships(): Memberships {
  return useContext(MembershipsContext)
}
