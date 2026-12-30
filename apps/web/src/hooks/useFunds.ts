import type { AwardFunds } from '@ad/types'
import { useLoad } from './useApi'
import { useDataChanged } from './useChanged'

/** A workspace's Budgets tab reads this once, for its burn rate and its tracking over all months. Null loads nothing. */
export function useFunds(workspaceId: string | null) {
  const { data, error, reload } = useLoad<AwardFunds[]>(
    workspaceId ? `/workspaces/${workspaceId}/funds` : null
  )
  useDataChanged(() => void reload())
  return { data, error }
}

export type Funds = ReturnType<typeof useFunds>
