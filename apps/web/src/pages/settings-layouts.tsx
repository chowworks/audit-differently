/*
 * DESIGN EXPERIMENT, review only (CLAUDE.md, "Design experiments"): more layouts for System settings behind
 * ?layout=d|e|f (c, the default, is the table in AdminSettingsPage). Delete this file, settings-layouts.css and the
 * ReviewSwitch once Chow picks one.
 */
import { useState } from 'react'
import { Card, inputClass } from '@/components/ui'
import './settings-layouts.css'

export type SettingItem = {
  key: string
  group: string
  label: string
  hint: string
  min: number
  max: number
  unit: string
  last: string
  value: string
  saved: number
  problem?: string | null
  onChange: (v: string) => void
}

const groupsOf = (items: SettingItem[]) => [...new Set(items.map((r) => r.group))]
const changed = (r: SettingItem) => r.value.trim() !== String(r.saved)

function NumberBox({ r }: { r: SettingItem }) {
  return (
    <span className="sl-box">
      <input
        id={`setting-${r.key}`}
        type="number"
        required
        min={r.min}
        max={r.max}
        step={1}
        inputMode="numeric"
        className={`${inputClass} ad-input-sm`}
        value={r.value}
        aria-invalid={!!r.problem}
        onChange={(e) => r.onChange(e.target.value)}
      />
      {r.unit}
    </span>
  )
}
const Problem = ({ r }: { r: SettingItem }) =>
  r.problem ? <p className="sl-problem">{r.problem}</p> : null

/** D: one compact table; the group is its own column, spanning its settings, so no heading rows. */
export function LayoutD({ items }: { items: SettingItem[] }) {
  return (
    <Card>
      <div className="ad-tablewrap">
        <table className="ad-table sl-d">
          <thead>
            <tr>
              <th>Area</th>
              <th>Setting</th>
              <th>Value</th>
              <th>Last change</th>
            </tr>
          </thead>
          <tbody>
            {groupsOf(items).flatMap((g) => {
              const rows = items.filter((r) => r.group === g)
              return rows.map((r, i) => (
                <tr key={r.key} className={i === 0 ? 'sl-d-first' : undefined}>
                  {i === 0 && (
                    <th scope="rowgroup" rowSpan={rows.length} className="sl-d-area">
                      {g}
                    </th>
                  )}
                  <td>
                    <label htmlFor={`setting-${r.key}`}>
                      <b>{r.label}</b>
                    </label>
                    <span className="block text-xs text-soft">
                      {r.hint} From {r.min} to {r.max}.
                    </span>
                  </td>
                  <td>
                    <NumberBox r={r} />
                    <Problem r={r} />
                  </td>
                  <td className="text-xs text-soft">{r.last}</td>
                </tr>
              ))
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

/** E: tiles, three to a line, under a small heading per group; a changed tile is marked until saved. */
export function LayoutE({ items }: { items: SettingItem[] }) {
  return (
    <Card>
      {groupsOf(items).map((g) => (
        <section key={g} className="sl-e-group">
          <h3 className="sl-e-head">{g}</h3>
          <div className="sl-e-grid">
            {items
              .filter((r) => r.group === g)
              .map((r) => (
                <div key={r.key} className={`sl-e-tile ${changed(r) ? 'sl-changed' : ''}`}>
                  <label htmlFor={`setting-${r.key}`}>
                    <b>{r.label}</b>
                  </label>
                  <span className="text-sm text-soft">{r.hint}</span>
                  <NumberBox r={r} />
                  <Problem r={r} />
                  <span className="sl-e-meta">
                    {r.min} to {r.max} · {r.last}
                  </span>
                </div>
              ))}
          </div>
        </section>
      ))}
    </Card>
  )
}

/** F: the table reads as plain values; Change opens the number in place, and a changed row shows what it was. */
export function LayoutF({ items }: { items: SettingItem[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  return (
    <Card>
      <div className="ad-tablewrap">
        <table className="ad-table sl-f">
          <thead>
            <tr>
              <th>Setting</th>
              <th>Value</th>
              <th>Last change</th>
              <th />
            </tr>
          </thead>
          {groupsOf(items).map((g) => (
            <tbody key={g}>
              <tr className="ad-table-group">
                <th colSpan={4} scope="colgroup">
                  {g}
                </th>
              </tr>
              {items
                .filter((r) => r.group === g)
                .map((r) => {
                  const editing = open.has(r.key) || changed(r)
                  return (
                    <tr key={r.key} className={changed(r) ? 'sl-changed' : undefined}>
                      <td>
                        <label htmlFor={`setting-${r.key}`}>
                          <b>{r.label}</b>
                        </label>
                        <span className="block text-sm text-soft">{r.hint}</span>
                      </td>
                      <td className="whitespace-nowrap">
                        {editing ? (
                          <>
                            <NumberBox r={r} />
                            <span className="block text-xs text-soft">
                              {changed(r) ? `Was ${r.saved}. ` : ''}
                              {r.min} to {r.max}
                            </span>
                            <Problem r={r} />
                          </>
                        ) : (
                          <span className="sl-f-value">
                            {r.saved} {r.unit}
                          </span>
                        )}
                      </td>
                      <td className="text-sm text-soft">{r.last}</td>
                      <td className="text-right">
                        {!editing && (
                          <button
                            type="button"
                            className="ad-btn-quiet"
                            onClick={() => setOpen(new Set(open).add(r.key))}
                          >
                            Change
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          ))}
        </table>
      </div>
    </Card>
  )
}
