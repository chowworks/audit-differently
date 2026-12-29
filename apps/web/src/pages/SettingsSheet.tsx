import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import type { WorkspaceDetail } from '@ad/types'
import { ActivityModal } from '@/components/ActivityModal'
import { ActionRow, DangerZone } from '@/components/DangerZone'
import { Fold } from '@/components/Fold'
import { HandCard } from '@/components/HandCard'
import { ReceiptsAddress } from '@/components/ReceiptsInbox'
import { WorkspaceRetention } from '@/components/Retention'
import {
  Button,
  Chip,
  Empty,
  ErrorNote,
  Field,
  Modal,
  Notice,
  SavedMark,
  inputClass,
} from '@/components/ui'
import { DeleteModal } from '@/components/DeleteModal'
import { useApi, useLoad } from '@/hooks/useApi'
import { ME_CHANGED_EVENT } from '@/services/api'
import { shortDate } from '@/lib/format'
import { useNav } from '@/nav/NavData'
import { CustomFieldsCard } from '@/pages/CustomFieldsCard'
import { PayrollRollupCard } from '@/pages/PayrollRollupCard'
import { ProgramNamesCard } from '@/pages/ProgramNamesCard'
import { QuickBooksNamesCard } from '@/pages/QuickBooksNamesCard'
import { Tags } from '@/pages/WorkspacePage'
import './settings-sheet.css'

/** What `?settings=` names: one part of the sheet, open and in view. */
export type SettingsKey =
  | 'workspace'
  | 'tags'
  | 'payroll-rollup'
  | 'financial-categories'
  | 'program-names'
  | 'custom-fields'

/**
 * A workspace's settings and lists, over whatever page is open (`?settings=open`, or a part's key): the workspace's
 * own settings for its owners, then its Configuration Data. An auditor has neither (#186).
 */
export function SettingsSheet() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const { place, role } = useNav()
  const query = new URLSearchParams(search)
  const named = query.get('settings')
  // How long documents are kept is one of the workspace's own settings.
  const key = named === 'retention' ? 'workspace' : named
  if (!key || !place.workspaceId || !role || role === 'auditor') return null
  const close = () => {
    query.delete('settings')
    const rest = query.toString()
    navigate({ pathname, search: rest ? `?${rest}` : '' }, { replace: true })
  }
  return <Sheet key={place.workspaceId} workspaceId={place.workspaceId} at={key} onClose={close} />
}

function Sheet({
  workspaceId,
  at,
  onClose,
}: {
  workspaceId: string
  at: string
  onClose: () => void
}) {
  const { data: w, error, reload, setData } = useLoad<WorkspaceDetail>(`/workspaces/${workspaceId}`)
  const { engagements } = useNav()
  const [log, setLog] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  const loaded = !!w
  // The part an address names is opened and brought into view once the sheet has it.
  useEffect(() => {
    if (loaded && at !== 'open')
      body.current?.querySelector(`#set-${CSS.escape(at)}`)?.scrollIntoView({ block: 'start' })
  }, [at, loaded])
  const owner = w?.myRole === 'owner'
  const mine = engagements?.filter((c) => c.workspaceId === workspaceId) ?? null
  const part = (key: SettingsKey, title: string, note: string, children: React.ReactNode) => (
    <Fold
      key={`${key}-${at === key}`}
      id={`set-${key}`}
      open={at === key || (at === 'open' && key === (owner ? 'workspace' : 'tags'))}
      head={title}
      aside={note}
    >
      <div className="set-part">{children}</div>
    </Fold>
  )
  return (
    <Modal title="Workspace Settings" onClose={onClose} wide className="set-sheet">
      <ErrorNote message={error} />
      {!w && !error && <Empty>Loading…</Empty>}
      {w && (
        <div ref={body}>
          <h3 className="ad-eyebrow">{w.name}</h3>
          {part(
            'workspace',
            'General',
            owner ? 'Name, documents email, payroll' : 'Documents email',
            <div className="grid gap-5">
              {w.canManage && <NameField w={w} onChange={reload} />}
              <div className="set-keep">
                <ReceiptsAddress w={w} onChange={setData} />
              </div>
              {owner && <BookkeeperPayroll w={w} onChange={reload} />}
              {owner && <WorkspaceRetention workspace={w} onSaved={setData} />}
            </div>
          )}
          <h3 className="ad-eyebrow mt-6">Configuration Data</h3>
          {part(
            'tags',
            'Define Funding Sources & Reporting Labels (Tags)',
            `${w.tagTypes.length} ${w.tagTypes.length === 1 ? 'group' : 'groups'}`,
            <Tags w={w} onChange={reload} />
          )}
          {part(
            'custom-fields',
            'Custom fields',
            String((w.customFields ?? []).length || 'None yet'),
            <CustomFieldsCard
              workspaceId={w.id}
              fields={w.customFields ?? []}
              engagements={mine}
              canManage={owner}
              onChange={reload}
            />
          )}
          {/* Owners only: an auditor keeps the staff list, not the program names (#185, 2026-12-09). */}
          {owner &&
            part(
              'program-names',
              'Map Payroll Project Names',
              '',
              <ProgramNamesCard workspaceId={w.id} canManage onChanged={reload} />
            )}
          {part(
            'payroll-rollup',
            'Map Payroll Budget Line Items',
            '',
            <PayrollRollupCard workspaceId={w.id} onChanged={reload} />
          )}
          {part(
            'financial-categories',
            'Map Financial Categories',
            '',
            <QuickBooksNamesCard workspaceId={w.id} onChanged={reload} />
          )}
          <div className="mt-5">
            <MoreLists w={w} onChange={reload} />
          </div>
          {/* Here too, since a person's only workspace has no list of workspaces to delete it from. */}
          {owner && mine && (
            <DangerZone>
              <ActionRow
                title="Delete this workspace"
                action={
                  <Button kind="danger" size="sm" onClick={() => setDeleting(true)}>
                    Delete workspace…
                  </Button>
                }
              >
                Permanent, and only once it has no engagements. You download a full export first.
              </ActionRow>
            </DangerZone>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            {owner ? (
              <button type="button" className="ad-linkbtn" onClick={() => setLog(true)}>
                View Workspace Access Log →
              </button>
            ) : (
              <span />
            )}
            <Button kind="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
          {deleting && mine && (
            <DeleteModal
              target={{ kind: 'workspace', id: w.id, name: w.name }}
              engagementsLeft={mine.length}
              onClose={() => setDeleting(false)}
              // Nothing on screen is left to show: start again from what the person still has.
              onDeleted={() => window.location.assign('/overview')}
            />
          )}
          {log && (
            <ActivityModal
              workspaceId={w.id}
              workspaceName={w.name}
              onClose={() => setLog(false)}
            />
          )}
        </div>
      )}
    </Modal>
  )
}

/** The workspace's name, saved when the field is left or Enter is pressed: a setting saves itself (owner's decision). */
function NameField({ w, onChange }: { w: WorkspaceDetail; onChange: () => Promise<void> }) {
  const api = useApi()
  const [name, setName] = useState(w.name)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<number | null>(null)
  useEffect(() => setName(w.name), [w.name])
  const save = async () => {
    const clean = name.trim()
    if (clean === w.name) return
    if (!clean) {
      setName(w.name)
      return
    }
    setError(null)
    try {
      await api.patch(`/workspaces/${w.id}`, { name: clean })
      // The header and the workspace list name it from the person's memberships.
      window.dispatchEvent(new Event(ME_CHANGED_EVENT))
      await onChange()
      setSaved(Date.now())
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <div className="flex items-end gap-3">
      <Field label="Workspace name" error={error} className="max-w-md flex-1">
        <input
          className={inputClass}
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </Field>
      <SavedMark at={saved}>Saved</SavedMark>
    </div>
  )
}

/**
 * "Bookkeepers see staff payroll" (GitHub issue #22): on by default. Off, a bookkeeper's monthly report pages show the
 * payroll section with its proofs as labels, not links to the files. The screen only. Owners change it; the access log
 * says who.
 */
function BookkeeperPayroll({ w, onChange }: { w: WorkspaceDetail; onChange: () => Promise<void> }) {
  const api = useApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<number | null>(null)
  const on = w.bookkeepersSeeStaffPayroll !== false
  const set = async (value: boolean) => {
    setBusy(true)
    setError(null)
    try {
      await api.patch(`/workspaces/${w.id}/payroll`, { bookkeepersSeeStaffPayroll: value })
      await onChange()
      setSaved(Date.now())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <ErrorNote message={error} />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={on}
          disabled={busy}
          onChange={(e) => void set(e.target.checked)}
        />
        <b>Bookkeepers see and process payroll</b>
        <SavedMark at={saved}>Saved</SavedMark>
      </label>
      <small className="text-soft">
        {on ? (
          <>
            Bookkeepers match each engagement&apos;s payroll on its month. You can also do the whole
            workspace at once in <Link to={`/workspaces/${w.id}/close`}>Month End Close</Link>.
          </>
        ) : (
          "Bookkeepers see the month's payroll, but not the files behind it. Month end waits on you."
        )}
      </small>
    </div>
  )
}

function MoreLists({ w, onChange }: { w: WorkspaceDetail; onChange: () => Promise<void> }) {
  const api = useApi()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [thanks, setThanks] = useState(false)
  const suggest = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.post(`/workspaces/${w.id}/suggestions`, { text })
      await onChange()
      setText('')
      setThanks(true)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <HandCard
      title="Missing something?"
      icon="💡"
      lead="Tell us what your funder's forms need, and we'll add it."
    >
      <ErrorNote message={error} />
      {thanks && (
        <Notice tone="ok" fade>
          Noted. We keep these and will follow up.
        </Notice>
      )}
      <form onSubmit={suggest} className="mt-3 flex gap-2">
        <input
          className={`${inputClass} bg-white text-ink`}
          aria-label="Suggest configuration data"
          placeholder="e.g. the report lines of our funder's own form"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" kind="primary" disabled={busy || !text.trim()}>
          Suggest
        </Button>
      </form>
      {w.suggestions.length > 0 && (
        <ul className="mt-3 grid gap-1 text-sm">
          {w.suggestions.map((s) => (
            <li key={s.id}>
              {s.kind === 'rule-set' && (
                <>
                  <Chip tone="info">Rule set</Chip>{' '}
                </>
              )}
              <b>{s.text}</b>
              <span className="opacity-75">
                {' '}
                · {s.by} · {shortDate(s.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </HandCard>
  )
}
