import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { SettingsKey } from '@/pages/SettingsSheet'

/** Opens one part of the workspace's settings over the page the person is on, keeping its month and place. */
export function SettingsLink({ at, children }: { at: SettingsKey; children: ReactNode }) {
  const { pathname, search } = useLocation()
  const query = new URLSearchParams(search)
  query.set('settings', at)
  return <Link to={`${pathname}?${query}`}>{children}</Link>
}
