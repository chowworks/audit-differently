import { useEffect, useRef } from 'react'
import { DATA_CHANGED_EVENT } from '@/services/api'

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

/**
 * Calls `again` once after a change made while something was open over the page (Workspace Settings, a month's popup),
 * even when it is closed before the calls settle; a change on the page itself shows already.
 */
export function useChangedOver(open: boolean, again: () => void) {
  const was = useRef(open)
  if (open) was.current = true
  useDataChanged(() => {
    if (!was.current) return
    was.current = open
    again()
  })
}

/** Calls `again` once after the person's own change on any page, when the calls it makes have settled. */
export function useDataChanged(again: () => void) {
  const latest = useRef(again)
  latest.current = again
  useEffect(() => {
    let timer = 0
    const changed = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => latest.current(), 700)
    }
    window.addEventListener(DATA_CHANGED_EVENT, changed)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener(DATA_CHANGED_EVENT, changed)
    }
  }, [])
}
