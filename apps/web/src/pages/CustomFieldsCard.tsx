import { useState } from 'react'
import {
  CUSTOM_FIELD_TYPES,
  CUSTOM_FIELD_TYPE_LABELS,
  ENGAGEMENT_KINDS,
  ENGAGEMENT_KIND_LABELS,
  hasCustomValue,
  unusedBlueprints,
  type CustomField,
  type CustomFieldType,
  type EngagementSummary,
  type CustomFieldBlueprint,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, Card, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { MultiSelect } from '@/components/MultiSelect'

/** A field being edited: a new one has no key yet, and neither do its new values. */
type Draft = Omit<CustomField, 'key' | 'options'> & {
  key?: string
  options: { key?: string; label: string }[]
}

const blank = (): Draft => ({
  label: '',
  type: 'text',
  kinds: [...ENGAGEMENT_KINDS],
  required: false,
  options: [],
})

/** A blueprint as a new field in the dialog, for the owner to change before saving. */
const fromBlueprint = (s: CustomFieldBlueprint): Draft => ({
  ...blank(),
  label: s.label,
  type: s.type,
  options: s.options.map((label) => ({ label })),
})

const UNCOUNTED =
  "The engagements haven't loaded, so we can't say yet what a removal clears. Wait a moment, or reload the page."

/**
 * Custom Fields (GitHub issue #95): the workspace's own fields for its engagements, each with a name, a type, the kinds
 * of engagement that show it and whether it is required. Owners add, edit and remove them; everyone else reads the
 * list. A removed field, or a removed value of a list, comes off every engagement that has it, after a warning that
 * says how many.
 */
export function CustomFieldsCard({
  workspaceId,
  fields,
  engagements,
  canManage,
  onChange,
}: {
  workspaceId: string
  fields: CustomField[]
  /** The workspace's engagements, to count what a removal clears; null until they are read. */
  engagements: EngagementSummary[] | null
  canManage: boolean
  onChange: () => Promise<void>
}) {
  const api = useApi()
  // The blueprints this workspace has no field of the same name for (#112), and the one the dialog was filled from.
  const blueprints = canManage ? unusedBlueprints(fields) : []
  const [picked, setPicked] = useState<string | null>(null)
  const pick = (s: CustomFieldBlueprint | null) => {
    setPicked(s?.label ?? null)
    setEditing({ at: null, draft: s ? fromBlueprint(s) : blank() })
  }
  // The field open in the dialog, and where it sits in the list (null for a new one).
  const [editing, setEditing] = useState<{ at: number | null; draft: Draft } | null>(null)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // What a save would clear, waiting for the owner's yes; `name` when it is one field removed from its row.
  const [confirming, setConfirming] = useState<{
    next: Draft[]
    name?: string
  } | null>(null)

  const uses = (key: string, option?: string) =>
    (engagements ?? []).filter((e) => {
      const v = e.customValues[key]
      if (!option) return hasCustomValue(v)
      // A pick-several value is a list of the values chosen.
      return Array.isArray(v) ? v.includes(option) : v === option
    }).length
  /** What saving `next` takes off engagements, one line each; only what some engagement has. */
  const removals = (next: Draft[]): string[] =>
    fields.flatMap((f) => {
      const kept = next.find((d) => d.key === f.key)
      if (!kept) {
        const n = uses(f.key)
        return n ? [`${f.label}, filled in on ${n} engagement${n === 1 ? '' : 's'}`] : []
      }
      return f.options
        .filter((o) => !kept.options.some((k) => k.key === o.key))
        .flatMap((o) => {
          const n = uses(f.key, o.key)
          return n
            ? [`${o.label} (${f.label}), chosen on ${n} engagement${n === 1 ? '' : 's'}`]
            : []
        })
    })

  /** How many values saving `next` clears, as this page counts them. */
  const cleared = (next: Draft[]) =>
    fields.reduce((n, f) => {
      const kept = next.find((d) => d.key === f.key)
      if (!kept) return n + uses(f.key)
      return (
        n +
        f.options
          .filter((o) => !kept.options.some((k) => k.key === o.key))
          .reduce((m, o) => m + uses(f.key, o.key), 0)
      )
    }, 0)
  /** Whether saving `next` takes a field or a list value away, whatever has it. */
  const removes = (next: Draft[]) =>
    fields.some((f) => {
      const kept = next.find((d) => d.key === f.key)
      return !kept || f.options.some((o) => !kept.options.some((k) => k.key === o.key))
    })

  const save = async (next: Draft[], confirmed = false) => {
    // Until the engagements are read, the warning can't say what a removal clears: nothing is removed unwarned.
    if (engagements === null && removes(next)) {
      setError(UNCOUNTED)
      return
    }
    // Every removal is confirmed, even one this page counts on no engagement: another person may have just chosen it.
    if (removes(next) && !confirmed) {
      setConfirming({ next })
      return
    }
    setBusy(true)
    setError(null)
    try {
      // The list as this page read it: a save over another owner's newer change is refused, not applied.
      await api.patch(`/workspaces/${workspaceId}/lists`, {
        customFields: next,
        customFieldsBase: fields,
        // How many values the owner agreed to clear: the server counts again and refuses a save that would clear more.
        customFieldsClears: cleared(next),
      })
      await onChange()
      setConfirming(null)
      setEditing(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const d = editing?.draft
  const change = (patch: Partial<Draft>) =>
    setEditing((e) => (e ? { ...e, draft: { ...e.draft, ...patch } } : e))
  const addValue = () => {
    const v = value.trim()
    if (d && v && !d.options.some((o) => o.label.toLowerCase() === v.toLowerCase()))
      change({ options: [...d.options, { label: v }] })
    setValue('')
  }
  const taken =
    !!d &&
    fields.some(
      (f, i) => i !== editing?.at && f.label.toLowerCase() === d.label.trim().toLowerCase()
    )
  // Every problem at once, beside its field, before Save.
  const problems = d
    ? {
        label: !d.label.trim()
          ? 'Give the field a name'
          : d.label.trim().length > 60
            ? 'Keep the name under 60 characters'
            : taken
              ? 'This workspace already has a field of that name'
              : d.label.trim().toLowerCase() === 'award type'
                ? 'The engagements search uses this name already; choose another'
                : null,
        kinds: d.kinds.length === 0 ? 'Choose at least one award type' : null,
        // As the server checks them: a name each, under 60 characters, each once, up to 50.
        options: !(d.type === 'list' || d.type === 'multi')
          ? null
          : d.options.length === 0
            ? 'Add at least one value'
            : d.options.length > 50
              ? 'Up to 50 values'
              : d.options.some((o) => !o.label.trim())
                ? 'Give each value a name'
                : d.options.some((o) => o.label.trim().length > 60)
                  ? 'Keep each value under 60 characters'
                  : new Set(d.options.map((o) => o.label.trim().toLowerCase())).size <
                      d.options.length
                    ? 'Each value once: two have the same name'
                    : null,
      }
    : null
  const blocked = !!problems && Object.values(problems).some(Boolean)
  const submit = () => {
    if (!d || !editing || blocked) return
    const draft = { ...d, label: d.label.trim(), required: d.type !== 'checkbox' && d.required }
    const next: Draft[] =
      editing.at === null
        ? [...fields, draft]
        : fields.map((f, i) => (i === editing.at ? draft : f))
    void save(next)
  }
  const close = () => {
    setEditing(null)
    setError(null)
    setValue('')
  }

  return (
    <Card
      title="Define Custom Workspace Fields"
      aside={
        canManage && (
          <Button kind="primary" size="sm" onClick={() => pick(null)}>
            + Add Custom Workspace Field
          </Button>
        )
      }
    >
      <p className="mb-3 text-sm text-soft">
        Your own fields on engagements, such as a program officer or the counties served. Each field
        applies to the award types you choose, and a required one must be filled in before the
        engagement is saved.
      </p>
      {!editing && !confirming && <ErrorNote message={error} />}
      {fields.length === 0 ? (
        <p className="text-sm text-soft">No custom workspace fields yet.</p>
      ) : (
        <div className="ad-tablewrap">
          <table className="ad-table">
            <thead>
              <tr>
                <th>Custom Workspace Field</th>
                <th>Type</th>
                <th>Applies to Award Types</th>
                <th>Required</th>
                {canManage && <th aria-label="Edit or remove" />}
              </tr>
            </thead>
            <tbody>
              {fields.map((f, at) => (
                <tr key={f.key}>
                  <td className="font-semibold">{f.label}</td>
                  <td className="text-sm">
                    {CUSTOM_FIELD_TYPE_LABELS[f.type]}
                    {(f.type === 'list' || f.type === 'multi') && (
                      <span className="ad-table-sub">
                        {f.options.map((o) => o.label).join(', ')}
                      </span>
                    )}
                  </td>
                  <td className="text-sm">
                    {f.kinds.length === ENGAGEMENT_KINDS.length
                      ? 'Every award type'
                      : f.kinds.map((k) => ENGAGEMENT_KIND_LABELS[k]).join(', ')}
                  </td>
                  <td className="text-sm">
                    {f.required ? 'Required' : 'Optional'}
                    {f.onOverview && <span className="ad-table-sub">On overview cards</span>}
                  </td>
                  {canManage && (
                    <td className="ad-num">
                      <Button
                        size="sm"
                        kind="navy"
                        onClick={() => setEditing({ at, draft: { ...f, options: [...f.options] } })}
                        aria-label={`Edit ${f.label}`}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        kind="ghost"
                        className="text-danger"
                        disabled={engagements === null}
                        title={engagements === null ? UNCOUNTED : undefined}
                        onClick={() => {
                          setError(null)
                          setConfirming({
                            name: f.label,
                            next: fields.filter((_, i) => i !== at),
                          })
                        }}
                        aria-label={`Remove ${f.label}`}
                      >
                        Remove
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!canManage && (
        <p className="mt-3 text-xs text-soft">Owners add and change the custom workspace fields.</p>
      )}

      {d && editing && problems && !confirming && (
        <Modal
          title={
            editing.at === null ? 'Add a custom workspace field' : `Edit ${d.label || 'field'}`
          }
          onClose={close}
        >
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <ErrorNote message={error} />
            {editing.at === null && blueprints.length > 0 && (
              <div className="ad-field border-b border-[var(--line)] pb-4">
                <span>Ready-made Custom Field blueprints</span>
                <div className="flex flex-wrap gap-2">
                  {[null, ...blueprints].map((b) => {
                    const on = picked === (b?.label ?? null)
                    return (
                      <button
                        key={b?.label ?? 'blank'}
                        type="button"
                        aria-pressed={on}
                        onClick={() => pick(b)}
                        className={`rounded-full border px-3 py-1 text-sm font-semibold ${
                          on
                            ? 'border-[var(--navy)] bg-[var(--navy)] text-white'
                            : 'border-[var(--line)] bg-[var(--surface-alt)]'
                        }`}
                      >
                        {b?.label ?? 'A blank field'}
                      </button>
                    )
                  })}
                </div>
                <small className="text-soft">
                  {blueprints.find((b) => b.label === picked)?.about ??
                    'A blueprint fills in the form below; change anything before you save.'}
                </small>
              </div>
            )}
            <Field
              label="Name"
              required
              error={d.label ? problems.label : null}
              hint="For example Program officer"
            >
              <input
                className={inputClass}
                value={d.label}
                autoFocus
                maxLength={60}
                onChange={(e) => change({ label: e.target.value })}
              />
            </Field>
            <Field
              label="Type"
              required
              hint={
                editing.at === null
                  ? undefined
                  : 'A saved field keeps its type; add a new field for another type'
              }
            >
              <select
                className={inputClass}
                value={d.type}
                disabled={editing.at !== null}
                onChange={(e) => change({ type: e.target.value as CustomFieldType })}
              >
                {CUSTOM_FIELD_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {CUSTOM_FIELD_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </Field>
            {(d.type === 'list' || d.type === 'multi') && (
              <div className="ad-field">
                <span>
                  Values<i className="ad-req">*</i>
                </span>
                <ul className="ad-taglist">
                  {d.options.map((o, n) => (
                    <li key={o.key ?? `new-${n}`}>
                      <input
                        aria-label={`Name of ${o.label || 'this value'}`}
                        value={o.label}
                        size={Math.max(4, o.label.length)}
                        onChange={(e) =>
                          change({
                            options: d.options.map((x, i) =>
                              i === n ? { ...x, label: e.target.value } : x
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        aria-label={`Remove ${o.label}`}
                        onClick={() => change({ options: d.options.filter((_, i) => i !== n) })}
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                  {d.options.length === 0 && <li className="text-soft">No values yet.</li>}
                </ul>
                <div className="mt-2 flex gap-2">
                  <input
                    className={`${inputClass} ad-input-sm`}
                    placeholder="Add a value, e.g. State"
                    aria-label="Add a value"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addValue()
                      }
                    }}
                  />
                  <Button size="sm" kind="navy" onClick={addValue} disabled={!value.trim()}>
                    Add Value
                  </Button>
                </div>
                {problems.options && (
                  <small className="ad-field-error" role="alert">
                    {problems.options}
                  </small>
                )}
              </div>
            )}
            {/* Laid out as the financial categories' Applies to: "every one" beside the standard picker. */}
            <fieldset className="ad-field">
              <legend className="mb-1 font-bold">
                Applies to Award Types<i className="ad-req">*</i>
              </legend>
              <div className="grid gap-2 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={d.kinds.length === ENGAGEMENT_KINDS.length}
                    onChange={(e) =>
                      change({ kinds: e.target.checked ? [...ENGAGEMENT_KINDS] : [] })
                    }
                  />
                  Every award type
                </label>
                {d.kinds.length < ENGAGEMENT_KINDS.length && (
                  <MultiSelect
                    label="Types of engagement"
                    placeholder="Choose the types of engagement"
                    options={ENGAGEMENT_KINDS.map((k) => ({
                      value: k,
                      label: ENGAGEMENT_KIND_LABELS[k],
                    }))}
                    value={d.kinds}
                    onChange={(v) =>
                      change({ kinds: ENGAGEMENT_KINDS.filter((k) => v.includes(k)) })
                    }
                  />
                )}
              </div>
              {problems.kinds && (
                <small className="ad-field-error" role="alert">
                  {problems.kinds}
                </small>
              )}
            </fieldset>
            {d.type !== 'checkbox' && (
              <div className="ad-field">
                <span>Required for new engagements?</span>
                <div className="grid gap-1 text-sm">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="radio"
                      name="required"
                      checked={d.required}
                      onChange={() => change({ required: true })}
                    />
                    Yes: a new engagement can't be set up without it, and an existing one is asked
                    for it the next time its details are saved
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="radio"
                      name="required"
                      checked={!d.required}
                      onChange={() => change({ required: false })}
                    />
                    No: optional, fill it in when you have it
                  </label>
                </div>
              </div>
            )}
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={d.onOverview === true}
                onChange={(e) => change({ onOverview: e.target.checked })}
              />
              Show on the engagement cards of the overview and the workspace page
            </label>
            <div className="mt-1 flex justify-end gap-2">
              <Button kind="ghost" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" kind="navy" disabled={busy || blocked}>
                Save
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {confirming && (
        <Modal
          title={confirming.name ? 'Remove this custom workspace field?' : 'Clear these values?'}
          onClose={() => setConfirming(null)}
        >
          <ErrorNote message={error} />
          <div className="grid gap-3 text-sm">
            <p className="font-bold">
              <span aria-hidden="true">⚠️</span>{' '}
              {confirming.name
                ? `${confirming.name} will come off every engagement.`
                : 'Saving clears these values from the engagements that have them.'}
            </p>
            {/* Counted as it shows, so engagements read after it opened are counted too. */}
            {engagements === null ? (
              <p>{UNCOUNTED}</p>
            ) : removals(confirming.next).length > 0 ? (
              <ul className="ml-5 list-disc">
                {removals(confirming.next).map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            ) : (
              <p>No engagement has a value for it yet.</p>
            )}
            <p>The removal is permanent and is recorded in the workspace history.</p>
            <div className="flex justify-end gap-2">
              <Button kind="ghost" onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button
                kind="danger"
                onClick={() => void save(confirming.next, true)}
                disabled={busy || engagements === null}
              >
                {confirming.name ? 'Remove' : 'Clear and save'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Card>
  )
}
