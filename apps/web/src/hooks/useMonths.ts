import { useRef } from 'react'
import type { ReportDetail } from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { useDataChanged } from '@/hooks/useChanged'

/**
 * Each engagement's month for one period, as its month page has it: an owner's Home counts its proof and Month End Close
 * lists its rows. Opened once (one read line); after a change on the page it is fetched again quietly, not logged again.
 */
export function useMonths(workspaceId: string, period: string | null) {
  const api = useApi()
  const path = period && `/workspaces/${workspaceId}/payroll/${period}/months`
  const months = useLoad<ReportDetail[]>(path)
  const { setData } = months
  // An answer for the workspace or month left meanwhile is dropped.
  const now = useRef(path)
  now.current = path
  useDataChanged(() => {
    if (path)
      void api
        .get<ReportDetail[]>(`${path}?again=1`)
        .then((m) => now.current === path && setData(m))
        .catch(() => undefined)
  })
  return months
}
