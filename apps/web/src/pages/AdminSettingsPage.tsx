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
import './admin-highlights.css'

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
      {groups.map((g) => (
        <Card key={g} title={g}>
          <div className="grid gap-3">
            {keys
              .filter((k) => SYSTEM_SETTINGS[k].group === g)
              .map((k) => {
                const s = SYSTEM_SETTINGS[k]
                const last = data.lastChange[k]
                return (
                  <div key={k} className="ad-pr-row">
                    <div className="ad-hl-head">
                      <label htmlFor={`setting-${k}`}>
                        <b>{s.label}</b>
                      </label>
                      <span className="text-xs text-soft">
                        {s.hint} From {s.min} to {s.max}.
                      </span>
                      <span className="text-xs text-soft">
                        {last
                          ? `Changed by ${last.changedByEmail ?? 'an admin'}, ${shortDate(last.changedAt)}`
                          : `As the app ships it (${s.initial})`}
                      </span>
                    </div>
                    <div className="grid gap-1">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="ad-pr-days">
                          <input
                            id={`setting-${k}`}
                            type="number"
                            required
                            min={s.min}
                            max={s.max}
                            step={1}
                            inputMode="numeric"
                            className={inputClass}
                            value={shown(k)}
                            aria-invalid={!!problems[k]}
                            onChange={(e) => setTyped((t) => ({ ...t, [k]: e.target.value }))}
                          />
                        </span>
                        {s.unit}
                      </div>
                      {problems[k] && (
                        <p className="text-sm font-semibold text-danger">{problems[k]}</p>
                      )}
                    </div>
                  </div>
                )
              })}
          </div>
        </Card>
      ))}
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
