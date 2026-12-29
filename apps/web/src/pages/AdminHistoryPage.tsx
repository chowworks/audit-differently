import { useState } from 'react'
import { ADMIN_HISTORY_AREAS, type AdminHistoryArea, type AdminHistoryEntry } from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import { shortDate } from '@/lib/format'
import { Placeholder } from '@/components/Placeholder'
import { Card, Chip, Empty, ErrorNote, inputClass } from '@/components/ui'
import { AdminToolHead } from '@/pages/AdminPage'

/**
 * Admin tools → Admin change history (Chow, 2026-12-29): every change a platform admin made, in one list, newest first:
 * who is an admin, File Matching's configuration, system settings, emails run again and documents addresses released.
 * Admin-specific only: what an admin changes inside a workspace stays in that workspace's own access log.
 */
export function AdminHistoryPage() {
  const { data, error } = useLoad<AdminHistoryEntry[]>('/admin/history')
  const [area, setArea] = useState<AdminHistoryArea | ''>('')
  const [who, setWho] = useState('')
  const people = [...new Set((data ?? []).map((e) => e.byEmail ?? 'An admin'))].sort()
  const shown = (data ?? []).filter(
    (e) => (!area || e.area === area) && (!who || (e.byEmail ?? 'An admin') === who)
  )
  return (
    <>
      <AdminToolHead to="/admin/history" />
      <Card
        title="Every change"
        aside={
          data && data.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <select
                className={inputClass}
                aria-label="Where"
                value={area}
                onChange={(e) => setArea(e.target.value as AdminHistoryArea | '')}
              >
                <option value="">Every tool</option>
                {Object.entries(ADMIN_HISTORY_AREAS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                className={inputClass}
                aria-label="Who"
                value={who}
                onChange={(e) => setWho(e.target.value)}
              >
                <option value="">Every admin</option>
                {people.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          ) : undefined
        }
      >
        <ErrorNote message={error} />
        {!data && !error && <Placeholder />}
        {data?.length === 0 && <Empty>No admin has changed anything yet.</Empty>}
        {data && data.length > 0 && shown.length === 0 && <Empty>Nothing matches.</Empty>}
        {shown.length > 0 && (
          <div className="ad-tablewrap">
            <table className="ad-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Where</th>
                  <th>What changed</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e, i) => (
                  <tr key={`${e.at}-${i}`}>
                    <td className="whitespace-nowrap">
                      {shortDate(e.at)}
                      <span className="ad-table-sub">
                        {new Date(e.at).toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </span>
                    </td>
                    <td className="ad-mono text-xs">{e.byEmail ?? 'An admin'}</td>
                    <td className="whitespace-nowrap">{ADMIN_HISTORY_AREAS[e.area]}</td>
                    <td className="text-sm">
                      <span className="block font-semibold">
                        {e.subject}{' '}
                        {e.failed && (
                          <Chip tone="warn" fill>
                            ⚠️ failed
                          </Chip>
                        )}
                      </span>
                      {e.changes.map((line) => (
                        <span key={line} className="block">
                          {line}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.length >= 300 && (
          <p className="mt-2 text-xs text-soft">Showing the newest 300 changes.</p>
        )}
      </Card>
    </>
  )
}
