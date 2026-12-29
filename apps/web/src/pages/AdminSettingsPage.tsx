import { useState } from 'react'
import { DEFAULT_MAX_FUNDERS, MAX_FUNDERS_RANGE, type SystemSettingsDto } from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { shortDate } from '@/lib/format'
import { Placeholder } from '@/components/Placeholder'
import { Button, Card, Empty, ErrorNote, inputClass } from '@/components/ui'
import { AdminHow, AdminToolHead } from '@/pages/AdminPage'
import './admin-highlights.css'

/** Admin tools → System settings (#96): the numbers that hold for every workspace, and every change to them. */
export function AdminSettingsPage() {
  const { data, error, setData } = useLoad<SystemSettingsDto>('/admin/settings')
  return (
    <>
      <AdminToolHead to="/admin/settings" />
      <ErrorNote message={error} />
      {!data && !error && <Placeholder />}
      {data && (
        <div className="grid gap-6">
          <Limits data={data} onSaved={setData} />
          <History data={data} />
        </div>
      )}
    </>
  )
}

function Limits({
  data,
  onSaved,
}: {
  data: SystemSettingsDto
  onSaved: (d: SystemSettingsDto) => void
}) {
  const api = useApi()
  const [typed, setTyped] = useState(String(data.maxFunders))
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { min, max } = MAX_FUNDERS_RANGE
  const last = data.history[0]
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setBusy(true)
    setSaved(false)
    setError(null)
    try {
      const now = await api.put<SystemSettingsDto>('/admin/settings', { maxFunders: Number(typed) })
      onSaved(now)
      setTyped(String(now.maxFunders))
      setSaved(true)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="Limits">
      <form className="ad-pr-row" onSubmit={save}>
        <div className="ad-hl-head">
          <b>Funders on one award</b>
          <span className="text-xs text-soft">
            The most funders an award can have, from {min} to {max}.
          </span>
          <span className="text-xs text-soft" role="status">
            {busy
              ? 'Saving…'
              : saved
                ? '✓ Saved'
                : last
                  ? `Changed by ${last.changedByEmail ?? 'an admin'}, ${shortDate(last.changedAt)}`
                  : `Default: ${DEFAULT_MAX_FUNDERS}`}
          </span>
        </div>
        <div className="grid gap-1">
          <div className="flex items-center gap-2 text-sm">
            <span className="ad-pr-days">
              <input
                type="number"
                required
                min={min}
                max={max}
                className={inputClass}
                value={typed}
                aria-label="Funders on one award"
                onChange={(e) => {
                  setTyped(e.target.value)
                  setSaved(false)
                }}
              />
            </span>
            funders
            <Button
              type="submit"
              kind="navy"
              size="sm"
              disabled={busy || typed === String(data.maxFunders)}
            >
              Save
            </Button>
          </div>
          {error && <p className="text-sm font-semibold text-danger">{error}</p>}
        </div>
      </form>
      <AdminHow to="/admin/settings" />
    </Card>
  )
}

function History({ data }: { data: SystemSettingsDto }) {
  return (
    <Card title="Change history">
      {data.history.length === 0 ? (
        <Empty>Nothing changed yet: every setting is as the app ships it.</Empty>
      ) : (
        <div className="ad-tablewrap">
          <table className="ad-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>What changed</th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((c) => (
                <tr key={c.changedAt}>
                  <td className="whitespace-nowrap">
                    {shortDate(c.changedAt)}
                    <span className="ad-table-sub">
                      {new Date(c.changedAt).toLocaleTimeString([], {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                  </td>
                  <td>{c.changedByEmail ?? 'An admin'}</td>
                  <td>
                    Funders on one award: {c.before} → {c.after}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
