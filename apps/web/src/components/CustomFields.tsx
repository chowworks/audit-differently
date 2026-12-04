import {
  hasCustomValue,
  customFieldsFor,
  customValueText,
  type CustomField,
  type CustomValue,
  type CustomValues,
  type EngagementKind,
} from '@ad/types'
import { Field, inputClass } from '@/components/ui'
import { MultiSelect } from '@/components/MultiSelect'
import { shortDate } from '@/lib/format'

/**
 * The workspace's custom fields of one kind of engagement, one input each (GitHub issue #95). `showMissing` marks each
 * required field left empty in red beside it, once the person tried to go on.
 */
export function CustomFieldInputs({
  fields,
  kind,
  values,
  onChange,
  showMissing,
}: {
  fields: CustomField[]
  kind: EngagementKind
  values: CustomValues
  onChange: (next: CustomValues) => void
  showMissing?: boolean
}) {
  const set = (key: string, v: CustomValue | null) => {
    const next = { ...values }
    if (v === null || !hasCustomValue(v)) delete next[key]
    else next[key] = v
    onChange(next)
  }
  return (
    <>
      {customFieldsFor(fields, kind).map((f) => {
        const v = values[f.key]
        // A value the server would refuse shows at once; an empty required one once the person tried to go on.
        const error =
          customValueProblem(f, v) ??
          (showMissing && f.required && !hasCustomValue(v) ? `Fill in ${f.label}` : null)
        if (f.type === 'checkbox')
          return (
            <label key={f.key} className="inline-flex items-center gap-2 self-end pb-2 text-sm">
              <input
                type="checkbox"
                checked={v === true}
                onChange={(e) => set(f.key, e.target.checked)}
              />
              {f.label}
            </label>
          )
        return (
          <Field key={f.key} label={f.label} required={f.required} error={error}>
            {f.type === 'multi' ? (
              <MultiSelect
                label={f.label}
                options={f.options.map((o) => ({ value: o.key, label: o.label }))}
                value={Array.isArray(v) ? v : []}
                onChange={(keys) =>
                  set(
                    f.key,
                    f.options.map((o) => o.key).filter((k) => keys.includes(k))
                  )
                }
              />
            ) : f.type === 'list' ? (
              <select
                className={inputClass}
                value={typeof v === 'string' ? v : ''}
                onChange={(e) => set(f.key, e.target.value || null)}
              >
                <option value="">Choose…</option>
                {f.options.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className={inputClass}
                type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                step={f.type === 'number' ? 'any' : undefined}
                value={v === undefined ? '' : String(v)}
                // The text as typed ("1.0" on the way to "1.05"); the server reads a number from it on Save.
                onChange={(e) => set(f.key, e.target.value)}
              />
            )}
          </Field>
        )
      })}
    </>
  )
}

/** The values that still have their field (and, on a list, their value), as the server keeps them after a removal. */
export function liveValues(fields: CustomField[], values: CustomValues): CustomValues {
  const out: CustomValues = {}
  for (const f of fields) {
    const v = values[f.key]
    if (!hasCustomValue(v)) continue
    const known = (k: string) => f.options.some((o) => o.key === k)
    if (f.type === 'list') {
      if (typeof v === 'string' && known(v)) out[f.key] = v
    } else if (f.type === 'multi') {
      const kept = Array.isArray(v) ? v.filter(known) : []
      if (kept.length) out[f.key] = kept
    } else out[f.key] = v
  }
  return out
}

/** What the server would refuse in one value (as `valueOf` in the API checks it), or null. */
export function customValueProblem(f: CustomField, v: CustomValue | undefined): string | null {
  if (f.type === 'text' && typeof v === 'string' && v.trim().length > 500)
    return `Keep ${f.label} under 500 characters`
  if (f.type === 'number' && v !== undefined && !(typeof v === 'string' && v.trim() === '')) {
    const n = Number(v)
    if (!Number.isFinite(n) || Math.abs(n) >= 1e12)
      return `${f.label} must be a number under 1,000,000,000,000`
  }
  return null
}

/**
 * The values to send: a value of a field `kind` doesn't show (kept for when the kind changes back) is dropped when the
 * server would refuse it, since nobody can see it here to fix it.
 */
export function sendableValues(fields: CustomField[], kind: EngagementKind, v: CustomValues) {
  const shown = new Set(customFieldsFor(fields, kind).map((f) => f.key))
  return Object.fromEntries(
    Object.entries(v).filter(([key, value]) => {
      const f = fields.find((x) => x.key === key)
      return !f || shown.has(key) || !customValueProblem(f, value)
    })
  ) as CustomValues
}

/** The fields of `kind` still to fix before going on, by name: a required one left empty, or a value refused. */
export const missingFieldNames = (fields: CustomField[], kind: EngagementKind, v: CustomValues) =>
  customFieldsFor(fields, kind)
    .filter((f) => (f.required && !hasCustomValue(v[f.key])) || customValueProblem(f, v[f.key]))
    .map((f) => f.label)

/** A value as the screens show it: a date as Oct 14, 2026, a checkbox as Yes or No; '' for none. */
export function fieldText(f: CustomField, v: CustomValue | undefined): string {
  if (f.type === 'checkbox') return v === true ? 'Yes' : 'No'
  if (f.type === 'date' && typeof v === 'string') return shortDate(`${v}T00:00:00.000Z`)
  return customValueText(f, v)
}

/**
 * An engagement's filled-in custom workspace fields, each a pill ("Program officer Dana Reyes"), under the funder
 * line at the top of its page; nothing when none is filled in. An unticked checkbox is not shown (#112).
 */
export function CustomFieldPills({
  fields,
  kind,
  values,
}: {
  fields: CustomField[]
  kind: EngagementKind
  values: CustomValues
}) {
  const shown = customFieldsFor(fields, kind)
    .filter((f) => hasCustomValue(values[f.key]))
    .map((f) => ({ key: f.key, label: f.label, text: fieldText(f, values[f.key]) }))
    .filter((f) => f.text)
  if (!shown.length) return null
  return (
    <ul className="mt-3 flex flex-wrap gap-2 text-sm" aria-label="Custom workspace fields">
      {shown.map((f) => (
        <li
          key={f.key}
          className="rounded-full border border-[var(--line)] bg-[var(--surface-alt)] px-3 py-1"
        >
          <span className="text-soft">{f.label}</span> <strong className="ml-1">{f.text}</strong>
        </li>
      ))}
    </ul>
  )
}
