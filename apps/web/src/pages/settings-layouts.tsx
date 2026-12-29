/*
 * DESIGN EXPERIMENT, review only (CLAUDE.md, "Design experiments"): three layouts for System settings behind
 * ?layout=a|b|c. Delete this file, settings-layouts.css and the ReviewSwitch once Chow picks one.
 */
import type { ReactNode } from 'react'
import { Card } from '@/components/ui'
import './settings-layouts.css'

export type SettingRow = {
  key: string
  group: string
  label: string
  hint: string
  range: string
  last: string
  input: ReactNode
  unit: string
  problem?: string | null
}

const groupsOf = (rows: SettingRow[]) => [...new Set(rows.map((r) => r.group))]

/** The number and its unit, with the problem in red under it. */
function Value({ r }: { r: SettingRow }) {
  return (
    <div className="sl-value">
      <div className="sl-input">
        {r.input}
        <span>{r.unit}</span>
      </div>
      {r.problem && <p className="sl-problem">{r.problem}</p>}
    </div>
  )
}

/** One setting as Workspace Settings lays one out: name and a line on the left, the control at the end. */
function Row({ r }: { r: SettingRow }) {
  return (
    <div className="ad-action-row sl-row">
      <div className="min-w-0">
        <label htmlFor={`setting-${r.key}`}>
          <b>{r.label}</b>
        </label>
        <div className="text-sm text-soft">{r.hint}</div>
        <div className="sl-meta">
          {r.range} · {r.last}
        </div>
      </div>
      <Value r={r} />
    </div>
  )
}

/** A: one card per group, full width, each setting a row with its number at the right end. */
export function LayoutA({ rows }: { rows: SettingRow[] }) {
  return (
    <>
      {groupsOf(rows).map((g) => (
        <Card key={g} title={g}>
          <div className="sl-rows">
            {rows
              .filter((r) => r.group === g)
              .map((r) => (
                <Row key={r.key} r={r} />
              ))}
          </div>
        </Card>
      ))}
    </>
  )
}

/** B: the same rows, the group cards two to a line. */
export function LayoutB({ rows }: { rows: SettingRow[] }) {
  return (
    <div className="sl-two">
      {groupsOf(rows).map((g) => (
        <Card key={g} title={g}>
          <div className="sl-rows">
            {rows
              .filter((r) => r.group === g)
              .map((r) => (
                <Row key={r.key} r={r} />
              ))}
          </div>
        </Card>
      ))}
    </div>
  )
}

/** C: every setting in one table, a heading row per group. */
export function LayoutC({ rows }: { rows: SettingRow[] }) {
  return (
    <Card>
      <div className="ad-tablewrap">
        <table className="ad-table sl-table">
          <thead>
            <tr>
              <th>Setting</th>
              <th>Value</th>
              <th>Allowed</th>
              <th>Last change</th>
            </tr>
          </thead>
          <tbody>
            {groupsOf(rows).map((g) => [
              <tr key={g} className="sl-group">
                <td colSpan={4}>{g}</td>
              </tr>,
              ...rows
                .filter((r) => r.group === g)
                .map((r) => (
                  <tr key={r.key}>
                    <td>
                      <label htmlFor={`setting-${r.key}`}>
                        <b>{r.label}</b>
                      </label>
                      <span className="block text-sm text-soft">{r.hint}</span>
                    </td>
                    <td>
                      <Value r={r} />
                    </td>
                    <td className="whitespace-nowrap text-sm">{r.range.replace(/^From /, '')}</td>
                    <td className="text-sm text-soft">{r.last}</td>
                  </tr>
                )),
            ])}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
