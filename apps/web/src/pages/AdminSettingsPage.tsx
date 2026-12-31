import { useState } from 'react'
import {
  EMAIL_PAGE_SETTINGS,
  SYSTEM_SETTINGS,
  SYSTEM_SETTING_KEYS,
  systemSettingProblem,
  type SystemSettingKey,
  type SystemSettingsDto,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { shortDate } from '@/lib/format'
import { Placeholder } from '@/components/Placeholder'
import { Button, Card, ErrorNote, inputClass } from '@/components/ui'
import { AdminToolHead } from '@/pages/AdminPage'
import './admin-settings.css'

/**
 * Admin tools → System settings (#96; Chow, 2026-12-29): the numbers that hold for every workspace, in one table that
 * reads as plain values. Change opens one value with its own Save and Cancel. Every change goes to the Admin change
 * history. Email administration keeps its own on its page.
 */
export function AdminSettingsPage() {
  const keys = SYSTEM_SETTING_KEYS.filter((k) => !EMAIL_PAGE_SETTINGS.includes(k))
  return (
    <>
      <AdminToolHead to="/admin/settings" />
      <SettingsForm keys={keys} />
    </>
  )
}

/**
 * The settings `keys` names as one table, a heading row per group. A value is read as text; Change opens it in place
 * with Save and Cancel, checked beside the box before it can be saved (the API checks it again).
 */
export function SettingsForm({ keys }: { keys: SystemSettingKey[] }) {
  const { data, error, setData } = useLoad<SystemSettingsDto>('/admin/settings')
  const [open, setOpen] = useState<SystemSettingKey | null>(null)
  if (error) return <ErrorNote message={error} />
  if (!data) return <Placeholder />

  const groups = [...new Set(keys.map((k) => SYSTEM_SETTINGS[k].group))]
  return (
    <Card>
      <div className="aud-tablewrap">
        <table className="aud-table ast-table">
          <thead>
            <tr>
              <th>Setting</th>
              <th>Value</th>
              <th>Last change</th>
              <th />
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g}>
              <tr className="aud-table-group">
                <th colSpan={4} scope="colgroup">
                  {g}
                </th>
              </tr>
              {keys
                .filter((k) => SYSTEM_SETTINGS[k].group === g)
                .map((k) => (
                  <SettingRow
                    key={k}
                    k={k}
                    data={data}
                    editing={open === k}
                    onOpen={() => setOpen(k)}
                    onClose={() => setOpen(null)}
                    onSaved={(d) => {
                      // Only this setting from the answer: a later save of another may have answered first.
                      setData((prev) =>
                        prev
                          ? {
                              values: { ...prev.values, [k]: d.values[k] },
                              lastChange: { ...prev.lastChange, [k]: d.lastChange[k] },
                            }
                          : d
                      )
                      // Only this row: another may have been opened while this one saved.
                      setOpen((o) => (o === k ? null : o))
                    }}
                  />
                ))}
            </tbody>
          ))}
        </table>
      </div>
    </Card>
  )
}

function SettingRow({
  k,
  data,
  editing,
  onOpen,
  onClose,
  onSaved,
}: {
  k: SystemSettingKey
  data: SystemSettingsDto
  editing: boolean
  onOpen: () => void
  onClose: () => void
  onSaved: (d: SystemSettingsDto) => void
}) {
  const api = useApi()
  const s = SYSTEM_SETTINGS[k]
  const last = data.lastChange[k]
  const [typed, setTyped] = useState(String(data.values[k]))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const value = typed.trim() === '' ? NaN : Number(typed)
  const changed = value !== data.values[k]
  const problem = changed ? systemSettingProblem(k, value, { ...data.values, [k]: value }) : null

  const close = () => {
    setTyped(String(data.values[k]))
    setFailed(null)
    onClose()
  }
  const save = async () => {
    if (!changed || problem) return
    setBusy(true)
    setFailed(null)
    try {
      onSaved(await api.put<SystemSettingsDto>('/admin/settings', { values: { [k]: value } }))
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <tr className={editing ? 'ast-editing' : undefined}>
      <td>
        <label htmlFor={`setting-${k}`}>
          <b>{s.label}</b>
        </label>
        <span className="block text-sm text-soft">{s.hint}</span>
      </td>
      <td className="whitespace-nowrap">
        {editing ? (
          <>
            <span className="ast-value">
              <input
                id={`setting-${k}`}
                type="number"
                required
                min={s.min}
                max={s.max}
                step={1}
                inputMode="numeric"
                autoFocus
                className={`${inputClass} aud-input-sm`}
                value={typed}
                aria-invalid={!!problem}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void save()
                  if (e.key === 'Escape') close()
                }}
              />
              {s.unit}
            </span>
            <span className="block text-xs text-soft">
              {s.min} to {s.max}
            </span>
            {problem && <p className="ast-problem">{problem}</p>}
          </>
        ) : (
          <span className="ast-read">
            {data.values[k]} {s.unit}
          </span>
        )}
      </td>
      <td className="text-sm text-soft">
        {last
          ? `${last.changedByEmail ?? 'An admin'}, ${shortDate(last.changedAt)}`
          : 'Not changed yet'}
      </td>
      <td className="text-right">
        {editing ? (
          <span className="ast-actions">
            <Button
              size="sm"
              kind="navy"
              disabled={busy || !changed || !!problem}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : 'Save'}
            </Button>
            <Button size="sm" kind="ghost" onClick={close} disabled={busy}>
              Cancel
            </Button>
          </span>
        ) : (
          <button
            type="button"
            className="aud-btn-quiet"
            onClick={() => {
              setTyped(String(data.values[k]))
              onOpen()
            }}
          >
            Change
          </button>
        )}
        {failed && <ErrorNote message={failed} />}
      </td>
    </tr>
  )
}
