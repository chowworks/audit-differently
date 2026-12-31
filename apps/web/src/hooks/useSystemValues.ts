import { INITIAL_SYSTEM_VALUES, type SystemValues } from '@ad/types'
import { useLoad } from '@/hooks/useApi'

/** The last values loaded, so a dialog opened on a page that already has them starts with them. */
let lastLoaded: SystemValues | null = null

/**
 * The system settings in force (Admin tools → System settings), for a screen that shows or checks one: the last ones
 * loaded, else as the app ships them, until they load. The API checks every value again.
 */
export function useSystemValues(): SystemValues {
  const { data } = useLoad<SystemValues>('/settings')
  if (data) lastLoaded = data
  return data ?? lastLoaded ?? INITIAL_SYSTEM_VALUES
}
