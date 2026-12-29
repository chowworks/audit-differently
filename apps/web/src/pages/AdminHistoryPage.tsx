import { useMemo, useState } from 'react'
import { ADMIN_HISTORY_AREAS, type AdminHistoryArea, type AdminHistoryEntry } from '@ad/types'
import { useLoad } from '@/hooks/useApi'
import { toCsv } from '@/components/AccessLog'
import { Placeholder } from '@/components/Placeholder'
import { Button, Card, Chip, Empty, ErrorNote, inputClass } from '@/components/ui'
import { AdminToolHead } from '@/pages/AdminPage'
import './admin-history.css'

/** The most changes the API answers (`ADMIN_HISTORY_LIMIT`). */
const NEWEST = 300
/** How many changes the list shows at a time, as the workspace access log. */
const PAGE = 20

const who = (e: AdminHistoryEntry) => e.byEmail ?? 'An admin'
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
const what = (e: AdminHistoryEntry) =>
  [e.subject, ...e.changes, e.failed ? 'failed' : ''].filter(Boolean).join(' · ')

/** One row of quick-filter chips: "All", then one chip per value; one picked at a time. */
function QuickFilter({
  label,
  options,
  value,
  onPick,
}: {
  label: string
  options: [string, string][]
  value: string
  onPick: (v: string) => void
}) {
  return (
    <div className="ad-qf" role="group" aria-label={label}>
      <span className="ad-qf-label">{label}</span>
      {[['', 'All'] as [string, string], ...options].map(([k, words]) => (
        <button
          key={k || 'all'}
          type="button"
          aria-pressed={value === k}
          className={value === k ? 'on' : ''}
          onClick={() => onPick(k)}
        >
          {words}
        </button>
      ))}
    </div>
  )
}

/**
 * Admin tools → Admin change history (Chow, 2026-12-29): every change a platform admin made, in one list, newest first:
 * who is an admin, File Matching's configuration, system settings, emails run again and documents addresses released.
 * Admin-specific only: what an admin changes inside a workspace stays in that workspace's own access log. Laid out as
 * the workspace access log (search, Export CSV, 20 a page), with quick filters by tool and by admin.
 */
export function AdminHistoryPage() {
  const { data, error } = useLoad<AdminHistoryEntry[]>('/admin/history')
  const [area, setArea] = useState<AdminHistoryArea | ''>('')
  const [admin, setAdmin] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const all = useMemo(() => data ?? [], [data])
  const admins = useMemo(() => [...new Set(all.map(who))].sort(), [all])
  const tools = (Object.keys(ADMIN_HISTORY_AREAS) as AdminHistoryArea[]).filter((k) =>
    all.some((e) => e.area === k)
  )
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return all.filter(
      (e) =>
        (!area || e.area === area) &&
        (!admin || who(e) === admin) &&
        (!needle ||
          [when(e.at), who(e), ADMIN_HISTORY_AREAS[e.area], what(e)]
            .join(' ')
            .toLowerCase()
            .includes(needle))
    )
  }, [all, area, admin, q])
  const from = page * PAGE
  const pick =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v)
      setPage(0)
    }
  const exportCsv = () => {
    const csv = toCsv([
      ['When', 'Who (email)', 'Tool', 'What changed'],
      ...rows.map((e) => [e.at, who(e), ADMIN_HISTORY_AREAS[e.area], what(e)]),
    ])
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'Admin change history.csv'
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <>
      <AdminToolHead to="/admin/history" />
      <Card icon="history" title="Every change">
        <ErrorNote message={error} />
        {!data && !error && <Placeholder />}
        {data?.length === 0 && <Empty>No admin has changed anything yet.</Empty>}
        {all.length > 0 && (
          <>
            <div className="mb-3 grid gap-2">
              <QuickFilter
                label="Tool"
                options={tools.map((k) => [k, ADMIN_HISTORY_AREAS[k]])}
                value={area}
                onPick={pick((v) => setArea(v as AdminHistoryArea | ''))}
              />
              {admins.length > 1 && (
                <QuickFilter
                  label="Admin"
                  options={admins.map((p) => [p, p])}
                  value={admin}
                  onPick={pick(setAdmin)}
                />
              )}
            </div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <input
                className={`${inputClass} max-w-xs`}
                placeholder="Search by email, tool or change"
                aria-label="Search the history"
                value={q}
                onChange={(e) => pick(setQ)(e.target.value)}
              />
              <span className="text-xs text-soft">
                {rows.length} of {all.length}
                {all.length >= NEWEST && ` (the newest ${NEWEST})`}
              </span>
              <span className="flex-1" />
              <Button size="sm" onClick={exportCsv} disabled={rows.length === 0}>
                Export CSV
              </Button>
            </div>
          </>
        )}
        {all.length > 0 && rows.length === 0 && <Empty>Nothing matches.</Empty>}
        {rows.length > 0 && (
          <div className="ad-tablewrap">
            <table className="ad-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who (email)</th>
                  <th>Tool</th>
                  <th>What changed</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(from, from + PAGE).map((e, i) => (
                  <tr key={`${e.at}-${from + i}`}>
                    <td className="whitespace-nowrap">{when(e.at)}</td>
                    <td className="whitespace-nowrap">{who(e)}</td>
                    <td className="whitespace-nowrap">{ADMIN_HISTORY_AREAS[e.area]}</td>
                    <td>
                      <b>{e.subject}</b>{' '}
                      {e.failed && (
                        <Chip tone="warn" fill>
                          ⚠️ failed
                        </Chip>
                      )}
                      {e.changes.map((line) => (
                        <span key={line} className="block text-soft">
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
        {rows.length > PAGE && (
          <nav className="mt-3 flex items-center justify-end gap-3" aria-label="History pages">
            <span className="text-sm text-soft" aria-live="polite">
              {from + 1} to {Math.min(from + PAGE, rows.length)} of {rows.length}
            </span>
            {page > 0 && (
              <Button size="sm" onClick={() => setPage(page - 1)}>
                Previous
              </Button>
            )}
            {from + PAGE < rows.length && (
              <Button size="sm" onClick={() => setPage(page + 1)}>
                Next
              </Button>
            )}
          </nav>
        )}
      </Card>
    </>
  )
}
