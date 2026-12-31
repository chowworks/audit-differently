import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  customValueText,
  ENGAGEMENT_KIND_LABELS,
  ENGAGEMENT_KINDS,
  type CustomField,
  type EngagementSummary,
  type ForecastWatch,
  type Role,
} from '@ad/types'
import { fieldText, liveValues } from '@/components/CustomFields'
import { ForecastChip } from '@/components/ForecastChip'
import { Icon } from '@/components/icons'
import { Button, Chip, Empty, Modal } from '@/components/ui'
import { lastSubmitted } from '@/lib/auditor'
import { chipMoney } from '@/lib/forecast'
import { money, periodLabel, shortDate, titleCase } from '@/lib/format'
import { daysUntil, nextDue, workflow } from '@/lib/workflow'
import { engagementPath } from '@/nav/places'
import { useZoom } from '@/nav/zoom'
import {
  FilterBar,
  searchOf,
  type FieldChoices,
  type FilterToken,
} from '@/pages/report-layouts/FilterBar'
import '@/pages/report-layouts/report-layouts.css'

/** More is charged than the budget holds, whatever the forecast says. */
export const overNow = (w: ForecastWatch) => w.total.budget > 0 && w.total.spent > w.total.budget

/**
 * Charged against approved as one thin bar, in the forecast's colour: red runs out or is over already, yellow leaves
 * money, green is on track.
 */
export function ForecastBar({ w }: { w: ForecastWatch }) {
  const { budget, status } = w.total
  const pct = budget > 0 ? Math.min(100, (w.total.spent / budget) * 100) : 0
  const tone = overNow(w)
    ? 'is-over'
    : w.notReady
      ? ''
      : status === 'over'
        ? 'is-over'
        : status === 'under'
          ? 'is-under'
          : ''
  return (
    <span className={`aud-progress aud-fbar ${tone}`}>
      <i style={{ width: `${pct}%` }} />
    </span>
  )
}

export function budgetWords(w: ForecastWatch) {
  return `${chipMoney(w.total.spent)} of ${chipMoney(w.total.budget)}`
}

/** The forecast's chip, or that the budget is gone already; nothing while there is too little to project. */
export function BudgetChip({ w }: { w: ForecastWatch }) {
  if (overNow(w)) return <Chip tone="danger">Over budget now</Chip>
  return w.notReady ? null : <ForecastChip f={w.total} />
}

/** The eight steps as eight short bars: green is done, yellow is the one it is on. */
export function StepBars({ at, done }: { at: number; done: boolean[] }) {
  return (
    <span className="aud-steps8" aria-hidden="true">
      {done.map((d, i) => (
        <i key={i} className={i === at - 1 ? 'is-now' : d ? 'is-done' : ''} />
      ))}
    </span>
  )
}

/** Each workspace's search, kept until the tab closes: zooming into an engagement and back out finds it as it was. */
const kept = new Map<string, { filter: string; tokens: FilterToken[] }>()

/**
 * A workspace's engagements as one table: searched and filtered by award type or any custom field, with the columns
 * this viewer keeps. An owner's Home, the Engagements tab and an auditor's Final reports all show this one.
 */
export function EngagementsTable({
  workspaceId,
  role,
  engagements: all,
  fields,
  watch,
}: {
  workspaceId: string
  role: Role | null
  engagements: EngagementSummary[]
  /** The workspace's custom fields. */
  fields: CustomField[]
  /** Each open engagement's budget and forecast; null while it loads, or for an auditor. */
  watch: ForecastWatch[] | null
}) {
  const zoom = useZoom()
  const [filter, setFilter] = useState(() => kept.get(workspaceId)?.filter ?? '')
  // The filters, as the month grids' search makes them ("award type: Grant", a custom field's value).
  const [tokens, setTokens] = useState<FilterToken[]>(() => kept.get(workspaceId)?.tokens ?? [])
  useEffect(() => void kept.set(workspaceId, { filter, tokens }), [workspaceId, filter, tokens])
  // The custom fields this viewer hid (Columns), kept in this browser only.
  const [hidden, setHidden] = useState<string[]>(() => readHidden(workspaceId))
  const [columnsOpen, setColumnsOpen] = useState(false)
  const today = new Date()
  // Values of a field or list value removed since the list was read are gone on the server too: dropped here.
  const engagements = useMemo(
    () => all.map((c) => ({ ...c, customValues: liveValues(fields, c.customValues) })),
    [all, fields]
  )
  const audit = role === 'auditor'
  // Every custom field the viewer didn't hide is a column. Each list or checkbox field is a filter, beside the award
  // type, and the search finds any field's value.
  const columns = fields.filter((f) => !hidden.includes(f.key))
  const choices: FieldChoices[] = [
    {
      field: 'kind',
      word: 'award type',
      hint: 'grant, contract or other',
      options: ENGAGEMENT_KINDS.map((k) => ({ value: k, label: ENGAGEMENT_KIND_LABELS[k] })),
    },
    ...fields
      .filter((f) => f.type === 'list' || f.type === 'multi' || f.type === 'checkbox')
      .map((f) => ({
        field: f.key,
        word: f.label.toLowerCase(),
        hint: `its ${f.label.toLowerCase()}`,
        options:
          f.type === 'checkbox'
            ? [
                { value: 'yes', label: 'Yes' },
                { value: 'no', label: 'No' },
              ]
            : f.options.map((o) => ({ value: o.key, label: o.label })),
      })),
  ]
  const q = searchOf(filter, choices).toLowerCase()
  // Values of one field are alternatives; different fields must all match.
  // A field counts only on the award types it applies to: a value kept from an earlier type is not shown, so it does
  // not match either.
  const applies = (c: EngagementSummary) => fields.filter((f) => f.kinds.includes(c.kind))
  const matches = (c: EngagementSummary, field: string, want: string) => {
    if (field === 'kind') return c.kind === want
    const f = fields.find((x) => x.key === field)
    if (!f || !f.kinds.includes(c.kind)) return false
    const v = c.customValues[field]
    if (f.type === 'checkbox') return (v === true) === (want === 'yes')
    return Array.isArray(v) ? v.includes(want) : v === want
  }
  const byField = new Map<string, string[]>()
  // A filter on a field or value removed since it was chosen no longer narrows anything.
  const live = tokens.filter(
    (t) =>
      t.field === 'kind' ||
      choices.some((c) => c.field === t.field && c.options.some((o) => o.value === t.value))
  )
  for (const t of live) byField.set(t.field, [...(byField.get(t.field) ?? []), t.value])
  const shown = engagements.filter(
    (c) =>
      (!q ||
        `${c.name} ${c.number ?? ''} ${c.funder ?? ''} ${ENGAGEMENT_KIND_LABELS[c.kind]} ${applies(
          c
        )
          // As stored and as the column shows it ("2026-10-14" and "Oct 14", a checkbox's "No").
          .map(
            (f) =>
              // A number also as stored ("12000" finds 12,000).
              `${customValueText(f, c.customValues[f.key])} ${fieldText(f, c.customValues[f.key])} ${f.type === 'number' ? String(c.customValues[f.key] ?? '') : ''}`
          )
          .join(' ')}`
          .toLowerCase()
          .includes(q)) &&
      [...byField].every(([field, wants]) => wants.some((v) => matches(c, field, v)))
  )
  const budgets = new Map((watch ?? []).map((w) => [w.engagementId, w]))
  if (!engagements.length)
    return (
      <Empty>
        {audit ? 'Nothing submitted yet.' : 'Nothing tracked yet. Add the first engagement.'}
      </Empty>
    )
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <FilterBar
            fields={choices}
            // The filters that still apply, each named as the list names its value now (a rename shows).
            tokens={live.map((t) => ({
              ...t,
              label:
                choices.find((c) => c.field === t.field)?.options.find((o) => o.value === t.value)
                  ?.label ?? t.label,
            }))}
            onTokens={setTokens}
            text={filter}
            onText={setFilter}
            placeholder={`Search name, number, funder or any field · type award type:${choices.length > 1 ? ' or a field name:' : ''}`}
          />
        </div>
        {fields.length > 0 && (
          <Button size="sm" kind="ghost" onClick={() => setColumnsOpen(true)}>
            <Icon name="sliders" size={14} /> Columns
          </Button>
        )}
      </div>
      {(q || live.length > 0) && shown.length > 0 && (
        <p className="mb-2 text-sm text-soft">
          {shown.length} of {engagements.length} shown
        </p>
      )}
      {shown.length === 0 && (
        <Empty>
          {q && !tokens.length
            ? `Nothing matches “${filter.trim()}”.`
            : 'No engagement matches these filters.'}
        </Empty>
      )}
      {shown.length > 0 && (
        <div className="aud-tablewrap">
          <table className="aud-table">
            <thead>
              <tr>
                <th className="min-w-[200px]">Engagement</th>
                {audit ? (
                  <th>Last submitted</th>
                ) : (
                  <>
                    <th>Next report</th>
                    <th>Budget</th>
                    <th>Audit readiness</th>
                  </>
                )}
                {columns.map((f) => (
                  <th key={f.key} className={f.type === 'number' ? 'aud-num' : undefined}>
                    {f.label}
                  </th>
                ))}
                {audit ? <th className="aud-num">Award</th> : <th>Status</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                // The whole row opens on a click; the keyboard and a screen reader use the name's link.
                <tr
                  key={c.id}
                  data-zoom={`eng:${c.id}`}
                  className="aud-row-go"
                  onClick={(e) => {
                    if ((e.target as Element).closest('a') || window.getSelection()?.toString())
                      return
                    const to = engagementPath(c.id, audit ? 'report' : 'ready')
                    if (e.metaKey || e.ctrlKey) window.open(to, '_blank', 'noopener')
                    else zoom.go(to, e.currentTarget)
                  }}
                >
                  <td>
                    {/* An auditor's row opens the final report (#214). */}
                    <Link
                      to={engagementPath(c.id, audit ? 'report' : 'ready')}
                      className="aud-name2 font-bold text-navy no-underline hover:underline"
                      title={c.name}
                    >
                      {c.name}
                    </Link>
                    <span className="aud-table-sub">
                      {ENGAGEMENT_KIND_LABELS[c.kind]}
                      {c.number && (
                        <>
                          {' · '}
                          <span className="aud-mono">{c.number}</span>
                        </>
                      )}
                    </span>
                  </td>
                  {audit ? (
                    <Submitted c={c} />
                  ) : (
                    <Working c={c} w={budgets.get(c.id)} today={today} />
                  )}
                  {columns.map((f) => {
                    const text = f.kinds.includes(c.kind) ? fieldText(f, c.customValues[f.key]) : ''
                    return (
                      <td
                        key={f.key}
                        className={f.type === 'number' ? 'aud-num' : 'whitespace-nowrap'}
                      >
                        {text || <span className="text-soft">—</span>}
                      </td>
                    )
                  })}
                  {audit ? (
                    <td className="aud-num">
                      {c.awardAmount != null ? (
                        money(c.awardAmount)
                      ) : (
                        <span className="text-soft">—</span>
                      )}
                    </td>
                  ) : (
                    <td>
                      <Chip tone={c.status === 'active' ? 'ok' : 'muted'}>
                        {titleCase(c.status)}
                      </Chip>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {columnsOpen && (
        <Modal title="Columns" onClose={() => setColumnsOpen(false)}>
          <div className="grid gap-3 text-sm">
            <p className="font-bold">
              Which custom workspace fields show as columns beside the engagements.
            </p>
            {fields.map((f) => (
              <label key={f.key} className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!hidden.includes(f.key)}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? hidden.filter((k) => k !== f.key)
                      : [...hidden, f.key]
                    setHidden(next)
                    keepHidden(workspaceId, next)
                  }}
                />
                {f.label}
              </label>
            ))}
            <p className="text-xs text-soft">
              Only for you, in this browser. Hidden fields still work in the search.
            </p>
            <div className="flex justify-end">
              <Button kind="navy" onClick={() => setColumnsOpen(false)}>
                Done
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

function Submitted({ c }: { c: EngagementSummary }) {
  const r = lastSubmitted(c.reports)
  return (
    <td>
      {r ? (
        <>
          {periodLabel(r.period)}
          <div className="text-xs text-soft">submitted {shortDate(r.submittedAt)}</div>
        </>
      ) : (
        <span className="text-soft">None yet</span>
      )}
    </td>
  )
}

/** What the team is on: the next report, the budget at the pace so far, and the step of the eight. */
function Working({
  c,
  w,
  today,
}: {
  c: EngagementSummary
  w: ForecastWatch | undefined
  today: Date
}) {
  const f = workflow(c, null, today)
  const d = nextDue(c, today)
  const late = d && daysUntil(d.dueDate, today) < 0
  return (
    <>
      <td className="whitespace-nowrap">
        {d ? (
          <>
            {periodLabel(d.period)}
            <span className={`aud-table-sub ${late ? '!text-danger' : ''}`}>
              {late ? 'overdue since' : 'due'} {shortDate(d.dueDate)}
            </span>
          </>
        ) : (
          <span className="text-soft">
            {c.status !== 'lost' && !(c.periodStart && c.periodEnd)
              ? 'No dates yet'
              : c.status !== 'lost' &&
                  c.periodStart!.slice(0, 10) > today.toISOString().slice(0, 10)
                ? `Starts ${shortDate(c.periodStart!)}`
                : 'None left'}
          </span>
        )}
      </td>
      <td className="min-w-[210px]">
        {w && w.total.budget > 0 ? (
          <>
            <span className="mb-1 flex flex-wrap items-center justify-between gap-x-2 text-sm">
              {budgetWords(w)}
              <BudgetChip w={w} />
            </span>
            <ForecastBar w={w} />
          </>
        ) : (
          <span className="text-soft">{c.budgetLineCount ? '—' : 'No approved budget yet'}</span>
        )}
      </td>
      <td className="whitespace-nowrap">
        <StepBars at={f.current.n} done={f.steps.map((s) => s.state === 'done')} />
        <span className="aud-table-sub">
          step {f.current.n} of {f.steps.length}
        </span>
      </td>
    </>
  )
}

/** Where this browser keeps the custom fields a viewer hid from a workspace's table. */
const hiddenKey = (workspaceId: string) => `ad:portfolio-hidden-columns:${workspaceId}`

/** The custom fields hidden from the table in this browser; none when storage can't be read. */
function readHidden(workspaceId: string): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(hiddenKey(workspaceId)) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function keepHidden(workspaceId: string, keys: string[]) {
  try {
    localStorage.setItem(hiddenKey(workspaceId), JSON.stringify(keys))
  } catch {
    // A private window or blocked storage: the choice lasts until the page closes.
  }
}
