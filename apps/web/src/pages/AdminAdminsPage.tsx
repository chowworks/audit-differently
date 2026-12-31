import { useState } from 'react'
import { useUser } from '@clerk/clerk-react'
import type { AdminListDto, AdminUserDto } from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { usePeopleSearch } from '@/hooks/usePeopleSearch'
import { useSystemValues } from '@/hooks/useSystemValues'
import { Placeholder } from '@/components/Placeholder'
import { Button, Card, Chip, Empty, ErrorNote, SavedMark, inputClass } from '@/components/ui'
import { HandCard } from '@/components/HandCard'
import { AdminHow, AdminToolHead } from '@/pages/AdminPage'

/** Admin tools → Manage admins: who is a platform admin. Every attempt to make or unmake one is in the Admin change history. */
export function AdminAdminsPage() {
  return (
    <>
      <AdminToolHead to="/admin/admins" />
      <Admins />
    </>
  )
}

/** Who is a platform admin. Nobody changes their own role, so the platform always keeps one. */
function Admins() {
  const api = useApi()
  const { user } = useUser()
  const admins = useLoad<AdminListDto>('/admin/admins')
  const most = useSystemValues()['max-platform-admins']
  const [query, setQuery] = useState('')
  const { found, error: searchError } = usePeopleSearch(query)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ at: number; text: string } | null>(null)
  const setRole = async (u: AdminUserDto, role: 'admin' | null) => {
    const who = u.email ?? u.displayName ?? u.id
    if (!confirm(role ? `Make ${who} a platform admin?` : `Remove ${who} as a platform admin?`))
      return
    setBusy(true)
    setError(null)
    try {
      await api.put<AdminUserDto>(`/admin/users/${u.id}/role`, { role })
      // The admins list is the one place a person shows as an admin: the search is done with.
      setQuery('')
      setDone({
        at: Date.now(),
        text: role ? `${who} is now a platform admin` : `${who} is no longer a platform admin`,
      })
      await admins.reload()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const row = (u: AdminUserDto, inSearch = false) => (
    <tr key={u.id}>
      <td>
        <span className="font-semibold">{u.displayName ?? u.email ?? u.id}</span>
        {u.email && <span className="aud-table-sub">{u.email}</span>}
      </td>
      <td>
        {u.role === 'admin' ? (
          <Chip tone="accent" fill>
            admin
          </Chip>
        ) : null}
      </td>
      <td className="aud-num">
        {u.id === user?.id ? (
          // Nobody changes their own role (the API refuses it too).
          <Chip tone="muted" fill>
            you
          </Chip>
        ) : u.role === 'admin' && inSearch ? (
          // Removing is done from the admins list above, so there is one place for it.
          <span className="text-xs text-soft">already an admin</span>
        ) : u.role === 'admin' ? (
          <Button kind="navy" size="sm" disabled={busy} onClick={() => setRole(u, null)}>
            Remove admin
          </Button>
        ) : (
          <Button kind="navy" size="sm" disabled={busy} onClick={() => setRole(u, 'admin')}>
            Make admin
          </Button>
        )}
      </td>
    </tr>
  )
  const head = (
    <thead>
      <tr>
        <th>Person</th>
        <th>Role</th>
        <th className="aud-num">Change</th>
      </tr>
    </thead>
  )
  return (
    <div className="grid gap-4 lg:grid-cols-4">
      <div className="lg:col-span-3">
        <Card title="Admins">
          <ErrorNote message={error ?? admins.error} />
          {admins.loading && !admins.data && <Placeholder />}
          {admins.data && (
            <>
              <table className="aud-table">
                {head}
                <tbody>{admins.data.admins.map((u) => row(u))}</tbody>
              </table>
              {!admins.data.complete && (
                <p className="mt-2 text-xs text-soft">
                  Too many accounts to read them all: search to find anyone else who is an admin.
                </p>
              )}
            </>
          )}
          <input
            type="search"
            className={`${inputClass} mt-4`}
            placeholder="Find a person by name or email"
            aria-label="Find a person by name or email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <p className="mt-2 text-xs text-soft">
            Results appear as you type. Use * as a wildcard (<code>*</code> alone lists everyone,{' '}
            <code>*@example.org</code> a whole domain). Only people who have signed in at least once
            can be found.
          </p>
          <ErrorNote message={searchError} />
          {done && (
            <p className="mt-2">
              <SavedMark at={done.at}>{done.text}</SavedMark>
            </p>
          )}
          {found?.length === 0 && <Empty>Nobody matches.</Empty>}
          {!!found?.length && (
            <>
              <p className="aud-group-title mt-4">Search results</p>
              <table className="aud-table">
                {head}
                <tbody>{found.map((u) => row(u, true))}</tbody>
              </table>
              {found.length >= 100 && (
                <p className="mt-2 text-xs text-soft">Showing the first 100: narrow the search.</p>
              )}
            </>
          )}
          <AdminHow to="/admin/admins" />
        </Card>
      </div>
      <div className="grid content-start gap-4">
        <HandCard lead="Admins run the platform, not the records.">
          <p>
            An admin sets up workspaces and their people. You cannot change your own role, so there
            is always at least one admin, and there can be at most {most} (a system setting).
          </p>
        </HandCard>
      </div>
    </div>
  )
}
