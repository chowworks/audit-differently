import { useEffect, useRef } from 'react'

/**
 * Calls `onChanged` each time `data` changes after it first loaded: a card on the workspace page tells the page it
 * saved something, so the setup list there (#143) is worked out again.
 */
export function useChanged(data: unknown, onChanged?: () => void) {
  const loaded = useRef(false)
  useEffect(() => {
    if (!data) return
    if (!loaded.current) {
      loaded.current = true
      return
    }
    onChanged?.()
    // Only a change of the data calls it, not a new callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])
}
