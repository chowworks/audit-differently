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
import { Button, Card, ErrorNote, SavedMark, inputClass } from '@/components/ui'
import { AdminToolHead } from '@/pages/AdminPage'
import './admin-settings.css'

/**
 * Admin tools → System settings (#96; Chow, 2026-12-29): the numbers that hold for every workspace, grouped, with one
 * Save for the page. Every change goes to the Admin change history. Email administration keeps its own on its page.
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
 * The settings `keys` names, one card per group, and one Save under them that sends every changed value at once (the
 * API saves them together or not at all). Off until a value changes; each value is checked beside its field first.
 */
export function SettingsForm({ keys }: { keys: SystemSettingKey[] }) {
  const api = useApi()
  const { data, error, setData } = useLoad<SystemSettingsDto>('/admin/settings')
  const [typed, setTyped] = useState<Partial<Record<SystemSettingKey, string>>>({})
  const [busy, setBusy] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  if (error) return <ErrorNote message={error} />
  if (!data) return <Placeholder />

  const shown = (k: SystemSettingKey) => typed[k] ?? String(data.values[k])
  const next = { ...data.values }
  for (const k of keys) next[k] = shown(k).trim() === '' ? NaN : Number(shown(k))
  const changed = keys.filter((k) => next[k] !== data.values[k])
  const problems = Object.fromEntries(
    changed.map((k) => [k, systemSettingProblem(k, next[k], next)])
  ) as Partial<Record<SystemSettingKey, string | null>>
  const blocked = changed.some((k) => problems[k])

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!changed.length || blocked) return
    setBusy(true)
    setFailed(null)
    try {
      const values = Object.fromEntries(changed.map((k) => [k, next[k]]))
      setData(await api.put<SystemSettingsDto>('/admin/settings', { values }))
      setTyped({})
      setSavedAt(Date.now())
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const groups = [...new Set(keys.map((k) => SYSTEM_SETTINGS[k].group))]
  return (
    <form className="grid gap-4" onSubmit={save}>
      <Card>
        <div className="ad-tablewrap">
          <table className="ad-table ast-table">
            <thead>
              <tr>
                <th>Setting</th>
                <th>Value</th>
                <th>Allowed</th>
                <th>Last change</th>
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g}>
                <tr className="ast-group">
                  <th colSpan={4} scope="colgroup">
                    {g}
                  </th>
                </tr>
                {keys
                  .filter((k) => SYSTEM_SETTINGS[k].group === g)
                  .map((k) => {
                    const s = SYSTEM_SETTINGS[k]
                    const last = data.lastChange[k]
                    return (
                      <tr key={k}>
                        <td>
                          <label htmlFor={`setting-${k}`}>
                            <b>{s.label}</b>
                          </label>
                          <span className="block text-sm text-soft">{s.hint}</span>
                        </td>
                        <td>
                          <span className="ast-value">
                            <input
                              id={`setting-${k}`}
                              type="number"
                              required
                              min={s.min}
                              max={s.max}
                              step={1}
                              inputMode="numeric"
                              className={`${inputClass} ad-input-sm`}
                              value={shown(k)}
                              aria-invalid={!!problems[k]}
                              onChange={(e) => setTyped((t) => ({ ...t, [k]: e.target.value }))}
                            />
                            {s.unit}
                          </span>
                          {problems[k] && <p className="ast-problem">{problems[k]}</p>}
                        </td>
                        <td className="whitespace-nowrap">
                          {s.min} to {s.max}
                        </td>
                        <td className="text-soft">
                          {last
                            ? `${last.changedByEmail ?? 'An admin'}, ${shortDate(last.changedAt)}`
                            : 'Not changed yet'}
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            ))}
          </table>
        </div>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" kind="navy" disabled={busy || !changed.length || blocked}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
        {changed.length > 0 && !busy && (
          <span className="text-sm text-soft">
            {changed.length === 1 ? '1 change' : `${changed.length} changes`} not saved yet
          </span>
        )}
        <SavedMark at={savedAt}>Saved</SavedMark>
      </div>
      <ErrorNote message={failed} />
    </form>
  )
}
