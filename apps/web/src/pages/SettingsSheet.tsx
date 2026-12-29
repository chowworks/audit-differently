import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import type { WorkspaceDetail } from '@ad/types'
import { ActionRow, DangerZone } from '@/components/DangerZone'
import { HandCard } from '@/components/HandCard'
import { ReceiptsAddress } from '@/components/ReceiptsInbox'
import { WorkspaceRetention } from '@/components/Retention'
import {
  Button,
  Card,
  Chip,
  DialogPanel,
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
import { WorkspaceRuleSetsCard } from '@/pages/WorkspaceRuleSetsCard'
import { Tags } from '@/pages/WorkspacePage'
import './settings-sheet.css'

/** What `?settings=` names: the part of the sheet that is open. */
export type SettingsKey =
  | 'workspace'
  | 'tags'
  | 'payroll-rollup'
  | 'financial-categories'
  | 'rule-sets'
  | 'program-names'
  | 'custom-fields'
  | 'suggest'

/**
 * A workspace's settings and lists, over whatever page is open (`?settings=open`, or a part's key): the workspace's
 * own settings (General), then each list of its Configuration Data, one at a time beside a menu. An auditor has neither (#186).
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
  const pick = (part: SettingsKey) => {
    query.set('settings', part)
    navigate({ pathname, search: `?${query}` }, { replace: true })
  }
  return (
    <Sheet
      key={place.workspaceId}
      workspaceId={place.workspaceId}
      at={key}
      onPick={pick}
      onClose={close}
    />
  )
}

/** The menu's lists, in its order. Program names are the owners' (#185). */
const LISTS: { key: SettingsKey; name: string; owner?: boolean }[] = [
  { key: 'tags', name: 'Define Funding Sources & Reporting Labels (Tags)' },
  { key: 'custom-fields', name: 'Define Custom Workspace Fields' },
  { key: 'program-names', name: 'Map Payroll Project Names', owner: true },
  { key: 'payroll-rollup', name: 'Map Payroll Budget Line Items' },
  { key: 'financial-categories', name: 'Map Financial Categories' },
  // The rule sets every engagement follows (#116): owners change them, bookkeepers read them.
  { key: 'rule-sets', name: 'Rule Sets for Every Engagement' },
]

function Sheet({
  workspaceId,
  at,
  onPick,
  onClose,
}: {
  workspaceId: string
  at: string
  onPick: (part: SettingsKey) => void
  onClose: () => void
}) {
  const { data: w, error, reload, setData } = useLoad<WorkspaceDetail>(`/workspaces/${workspaceId}`)
  const { engagements } = useNav()
  // Pressing the open part's name goes back to it from a form it opened.
  const [visit, setVisit] = useState(0)
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const owner = w?.myRole === 'owner'
  const mine = engagements?.filter((c) => c.workspaceId === workspaceId) ?? null
  const lists = LISTS.filter((l) => owner || !l.owner)
  // Anything else an address names (`open`, a list this role has not) opens on General.
  const part: SettingsKey =
    at === 'suggest' ? at : (lists.find((l) => l.key === at)?.key ?? 'workspace')
  const item = (key: SettingsKey, name: string) => (
    <button
      key={key}
      type="button"
      aria-current={part === key || undefined}
      onClick={() => {
        setVisit(visit + 1)
        onPick(key)
      }}
    >
      {name}
    </button>
  )
  return (
    <Modal title="Workspace Settings" onClose={onClose} full className="set-sheet">
      <ErrorNote message={error} />
      {!w && !error && <Empty>Loading…</Empty>}
      {w && (
        <div className="set-layout">
          <nav className="set-menu" aria-label="Workspace Settings">
            {item('workspace', 'General')}
            <h3 className="ad-eyebrow">Configuration data</h3>
            {lists.map((l) => item(l.key, l.name))}
            <h3 className="ad-eyebrow">Suggestions</h3>
            {item('suggest', 'Missing something?')}
          </nav>
          <div>
            <div ref={setPanel} className="set-panel" />
            <DialogPanel.Provider value={panel}>
              <div className="set-part" key={`${part} ${visit}`}>
                {part === 'workspace' && (
                  <General
                    w={w}
                    engagementsLeft={mine?.length ?? null}
                    reload={reload}
                    onSaved={setData}
                  />
                )}
                {part === 'tags' && <Tags w={w} onChange={reload} />}
                {part === 'custom-fields' && (
                  <CustomFieldsCard
                    workspaceId={w.id}
                    fields={w.customFields ?? []}
                    engagements={mine}
                    canManage={owner}
                    onChange={reload}
                  />
                )}
                {part === 'program-names' && (
                  <ProgramNamesCard workspaceId={w.id} canManage onChanged={reload} />
                )}
                {part === 'payroll-rollup' && (
                  <PayrollRollupCard workspaceId={w.id} onChanged={reload} />
                )}
                {part === 'financial-categories' && (
                  <QuickBooksNamesCard workspaceId={w.id} onChanged={reload} />
                )}
                {part === 'rule-sets' && <WorkspaceRuleSetsCard workspaceId={w.id} />}
                {part === 'suggest' && <MoreLists w={w} onChange={reload} />}
              </div>
            </DialogPanel.Provider>
          </div>
        </div>
      )}
    </Modal>
  )
}

/** The workspace's own settings: each a name and a line about it, with its control at the end. */
function General({
  w,
  engagementsLeft,
  reload,
  onSaved,
}: {
  w: WorkspaceDetail
  /** Null until the engagements are read. */
  engagementsLeft: number | null
  reload: () => Promise<void>
  onSaved: (w: WorkspaceDetail) => void
}) {
  const [deleting, setDeleting] = useState(false)
  const owner = w.myRole === 'owner'
  return (
    <>
      <Card title="General">
        {w.canManage && <NameField w={w} onChange={reload} />}
        <ReceiptsAddress w={w} onChange={onSaved} />
        {owner && <BookkeeperPayroll w={w} onChange={reload} />}
        {owner && <WorkspaceRetention workspace={w} onSaved={onSaved} />}
      </Card>
      {/* Here too, since a person's only workspace has no list of workspaces to delete it from. */}
      {owner && engagementsLeft !== null && (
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
      {deleting && engagementsLeft !== null && (
        <DeleteModal
          target={{ kind: 'workspace', id: w.id, name: w.name }}
          engagementsLeft={engagementsLeft}
          onClose={() => setDeleting(false)}
          // Nothing on screen is left to show: start again from what the person still has.
          onDeleted={() => window.location.assign('/overview')}
        />
      )}
    </>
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
    <ActionRow
      title="Workspace name"
      action={
        <Field label="" error={error} className="set-name">
          <input
            className={inputClass}
            aria-label="Workspace name"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void save()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        </Field>
      }
    >
      Shown to everyone in the workspace. <SavedMark at={saved}>Saved</SavedMark>
    </ActionRow>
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
    <>
      <ErrorNote message={error} />
      <ActionRow
        title="Bookkeepers see and process payroll"
        action={
          <input
            type="checkbox"
            aria-label="Bookkeepers see and process payroll"
            checked={on}
            disabled={busy}
            onChange={(e) => void set(e.target.checked)}
          />
        }
      >
        {on ? (
          <>
            Bookkeepers match each engagement&apos;s payroll on its month. You can also do the whole
            workspace at once in <Link to={`/workspaces/${w.id}/close`}>Month End Close</Link>.
          </>
        ) : (
          "Bookkeepers see the month's payroll, but not the files behind it. Month end waits on you."
        )}{' '}
        <SavedMark at={saved}>Saved</SavedMark>
      </ActionRow>
    </>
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
