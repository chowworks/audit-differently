import { useEffect, useState } from 'react'
import {
  REPORT_STATUS_LABELS,
  SPENDING_KINDS,
  SPENDING_KIND_LABELS,
  aliasKey,
  kindFromName,
  type SpendingKind,
  type SpendingKindPreview,
  type SpendingKindsDto,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { Button, ErrorNote, Field, Modal, inputClass } from '@/components/ui'
import { periodLabel, shortDate } from '@/lib/format'

/**
 * The kind of spending of each QuickBooks name (#116), on Map Financial Categories: read from the name where it says
 * one, chosen where it does not, or where it was read wrong. The cost rules are matched to an expense through it.
 */

/** A name's kind, and how it is known: chosen (by whom, when), read from the name, or not known. */
export function kindOfName(
  name: string,
  kinds: SpendingKindsDto | null
):
  /** `exact`: chosen for this name itself; false: for its own part, written without its parents (6000 Ops:Travel → Travel). */
  | { kind: SpendingKind; by: 'chosen'; who: string | null; at: string; exact: boolean }
  | { kind: SpendingKind; by: 'name' }
  | null {
  const key = aliasKey(name)
  const own = name.includes(':') ? aliasKey(name.split(':').pop()!) : ''
  const chosen = kinds?.chosen ?? []
  const whole = chosen.find((c) => aliasKey(c.name) === key)
  const hit =
    whole ?? (own && own !== key ? chosen.find((c) => aliasKey(c.name) === own) : undefined)
  if (hit)
    return { kind: hit.kind as SpendingKind, by: 'chosen', who: hit.by, at: hit.at, exact: !!whole }
  const read = kindFromName(name)
  return read ? { kind: read, by: 'name' } : null
}

/** The table cell: the kind, how it is known, and the way to change it. */
export function KindCell({
  name,
  kinds,
  onChange,
}: {
  name: string
  kinds: SpendingKindsDto | null
  onChange: () => void
}) {
  const k = kindOfName(name, kinds)
  return (
    <>
      {k ? (
        <span className="font-semibold">{SPENDING_KIND_LABELS[k.kind]}</span>
      ) : (
        <span className="text-soft">Not known</span>
      )}
      <span className="ad-table-sub">
        {k?.by === 'chosen'
          ? `Chosen${k.who ? ` by ${k.who}` : ''}, ${shortDate(k.at)}`
          : k
            ? 'From the name'
            : 'The name doesn’t say, so we won’t guess'}
      </span>
      <Button
        kind="navy"
        size="sm"
        onClick={onChange}
        aria-label={`Change the kind of spending of ${name}`}
      >
        {k ? 'Change' : 'Choose'}
      </Button>
    </>
  )
}

/** The accounts on expenses whose kind is not known: their expenses get a check until someone chooses. */
export function UnknownKinds({
  kinds,
  onChoose,
}: {
  kinds: SpendingKindsDto | null
  onChoose: (name: string) => void
}) {
  const unknown = kinds?.unknown ?? []
  if (!unknown.length) return null
  return (
    <div className="mt-4">
      <p className="text-sm font-bold">
        <span aria-hidden="true">⚠️</span> We don’t know the kind of spending of{' '}
        {unknown.length === 1 ? 'this account' : `these ${unknown.length} accounts`}
      </p>
      <p className="text-sm text-soft">
        Their expenses get a Needs attention check on the month until you choose.
      </p>
      <ul className="mt-2 grid gap-1 text-sm">
        {unknown.map((u) => (
          <li key={u.name} className="flex flex-wrap items-center gap-2">
            <span className="ad-mono">{u.name}</span>
            <span className="text-soft">
              {u.expenses} {u.expenses === 1 ? 'expense' : 'expenses'}
            </span>
            <Button kind="navy" size="sm" onClick={() => onChoose(u.name)}>
              Choose
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

const FROM_NAME = '__from_name__'

/**
 * After a save that checked months again: the months that couldn't be (they keep their old checks until their next
 * change), or null when all were. Shown as a standing warning, never faded.
 */
export function recheckProblem(r?: { months: number; failed: number }): string | null {
  if (!r?.failed) return null
  return `${r.failed} of ${r.months} ${r.months === 1 ? 'month' : 'months'} couldn’t be checked again just now. ${
    r.failed === 1 ? 'It keeps its' : 'They keep their'
  } old checks until the next change to ${r.failed === 1 ? 'it' : 'them'}.`
}

/**
 * Choosing a name's kind: the kind, then the months it checks again (worked out by the server's own code, as Save will
 * do it), then Save. Clearing a choice reads the name again, where the name says a kind.
 */
export function KindModal({
  workspaceId,
  name,
  kinds,
  onClose,
  onSaved,
}: {
  workspaceId: string
  name: string
  kinds: SpendingKindsDto | null
  onClose: () => void
  onSaved: (out: SpendingKindsDto, said: string) => void
}) {
  const api = useApi()
  const path = `/workspaces/${workspaceId}/spending-kinds`
  const now = kindOfName(name, kinds)
  const read = kindFromName(name)
  const [pick, setPick] = useState<string>(now?.by === 'chosen' ? now.kind : '')
  const [preview, setPreview] = useState<SpendingKindPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  // Each "Try again" asks for the preview once more.
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let live = true
    api
      .post<SpendingKindPreview>(`${path}/preview`, { name, kind: null })
      .then((p) => live && setPreview(p))
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [api, path, name, tries])

  const kind: SpendingKind | null =
    pick === FROM_NAME || pick === '' ? null : (pick as SpendingKind)
  const unchanged =
    pick === FROM_NAME ? now?.by !== 'chosen' : now?.by === 'chosen' && now.kind === kind
  const missing = !pick
  const save = async () => {
    setTried(true)
    if (missing || unchanged) return
    setBusy(true)
    setError(null)
    try {
      const out = await api.put<SpendingKindsDto>(path, { name, kind })
      onSaved(
        out,
        `${name}: ${kind ? SPENDING_KIND_LABELS[kind] : 'read from the name'}. ${
          preview?.months.length ? 'Its months were checked again.' : ''
        }`.trim()
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Kind of spending" onClose={onClose} wide>
      <ErrorNote message={error} />
      {!preview && error && (
        <Button
          kind="navy"
          size="sm"
          onClick={() => {
            setError(null)
            setTries((n) => n + 1)
          }}
        >
          Try again
        </Button>
      )}
      <div className="grid gap-4">
        <p className="text-sm">
          <span className="ad-mono font-semibold">{name}</span>
          <span className="text-soft">
            {' · '}
            {now
              ? now.by === 'chosen'
                ? `now ${SPENDING_KIND_LABELS[now.kind]}, chosen`
                : `now ${SPENDING_KIND_LABELS[now.kind]}, read from the name`
              : 'the name doesn’t say a kind'}
          </span>
        </p>
        <Field
          label="Kind of spending"
          required
          hint="The cost rules use it. The same for every engagement."
          error={
            tried && missing
              ? 'Choose a kind of spending.'
              : tried && unchanged
                ? 'That is the kind it has now.'
                : null
          }
        >
          <select className={inputClass} value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Choose…</option>
            {/* Only a choice made for this very name can be taken back here; one made for its own part is overridden by
                choosing a kind. */}
            {now?.by === 'chosen' && now.exact && read && (
              <option value={FROM_NAME}>
                Read it from the name ({SPENDING_KIND_LABELS[read]})
              </option>
            )}
            {SPENDING_KINDS.map((k) => (
              <option key={k} value={k}>
                {SPENDING_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </Field>
        {preview &&
          (preview.months.length ? (
            <div className="text-sm">
              <p className="font-semibold">
                <span aria-hidden="true">⚠️</span> {preview.expenses}{' '}
                {preview.expenses === 1 ? 'expense' : 'expenses'} on this account, so{' '}
                {preview.months.length === 1 ? 'this month is' : 'these months are'} checked again:
              </p>
              <ul className="ml-5 mt-1 list-disc">
                {preview.months.map((m) => (
                  <li key={`${m.engagementId}-${m.period}`}>
                    {m.engagement}: <b>{periodLabel(m.period)}</b> (
                    {REPORT_STATUS_LABELS[m.status as keyof typeof REPORT_STATUS_LABELS] ??
                      m.status}
                    ), {m.expenses} {m.expenses === 1 ? 'expense' : 'expenses'}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-soft">
                Their cost rule checks change to the new kind’s. A decision made for the old kind is
                asked again.
              </p>
            </div>
          ) : (
            <p className="text-sm text-soft">No expense uses this account yet.</p>
          ))}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>
          Cancel
        </Button>
        {/* The months it checks again show before anything is saved: Save waits for them (a change to many months). */}
        <Button kind="navy" onClick={() => void save()} disabled={busy || !preview}>
          Save
        </Button>
      </div>
    </Modal>
  )
}
