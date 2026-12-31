import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  MEMBER_ROLES,
  ROLES,
  ROLE_HELP,
  ROLE_LABELS,
  TAG_TARGETS,
  TAG_TARGET_LABELS,
  type EngagementSummary,
  type MonitorChoice,
  type Role,
  type TagTarget,
  type TagType,
  type TagUses,
  type WorkspaceDetail,
  type WorkspaceMemberDto,
} from '@ad/types'
import { HandCard } from '@/components/HandCard'
import { Icon, type IconName } from '@/components/icons'
import { Placeholder } from '@/components/Placeholder'
import { EmailInBox, ReceiptsInbox } from '@/components/ReceiptsInbox'
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorNote,
  Field,
  FullDemoChip,
  Modal,
  SavedMark,
  inputClass,
} from '@/components/ui'
import { useApi, useLoad } from '@/hooks/useApi'
import { useDataChanged } from '@/hooks/useChanged'
import { usePeopleSearch } from '@/hooks/usePeopleSearch'
import { useEngagementsOf, useNav } from '@/nav/NavData'
import { EngagementsTable } from '@/pages/EngagementsTable'
import { OwnerHome, useWatch } from '@/pages/OwnerHome'
import { AccessLog } from '@/components/AccessLog'
import { EngagementStaffing } from '@/pages/staffing/EngagementStaffing'
import {
  MonitorEngagementsModal,
  MonitorFields,
  monitorProblems,
  type MonitorDraft,
} from '@/pages/MonitorEngagements'
import { TagsTable } from '@/pages/TagsTable'

const ROLE_ICON: Record<Role, IconName> = {
  owner: 'key',
  bookkeeper: 'pencil',
  auditor: 'shield',
  monitor: 'chart',
}
/** A workspace's own pages, one per tab of the header (nav/places.ts). */
export type WorkspaceView = 'home' | 'engagements' | 'people' | 'emailed'

/** One workspace: an owner's Home, its engagements, its people, a bookkeeper's emailed documents. */
export function WorkspacePage({ view }: { view: WorkspaceView }) {
  const { id } = useParams()
  const { data: w, error, reload } = useLoad<WorkspaceDetail>(id ? `/workspaces/${id}` : null)
  const engagements = useEngagementsOf(id)
  const { error: listError } = useNav()
  useDataChanged(() => void reload())
  if (error ?? listError) return <ErrorNote message={error ?? listError} />
  if (!w || w.id !== id || !engagements) return <Placeholder />
  if (view === 'people') return <PeoplePage w={w} onChange={reload} />
  if (view === 'emailed') return <EmailedPage w={w} engagements={engagements} />
  if (w.myRole === 'auditor') return <FinalReports w={w} engagements={engagements} />
  if (view === 'engagements') return <EngagementsPage w={w} engagements={engagements} />
  return <OwnerHome w={w} engagements={engagements} />
}

/** Add an engagement: owners and bookkeepers. */
export const AddEngagement = ({ workspaceId }: { workspaceId: string }) => (
  <Link to={`/engagements/new?workspace=${workspaceId}`} className="aud-btn aud-btn-sm">
    + Add Engagement
  </Link>
)

function EngagementsPage({
  w,
  engagements,
}: {
  w: WorkspaceDetail
  engagements: EngagementSummary[]
}) {
  const watch = useWatch(w.id)
  const active = engagements.filter((c) => c.status === 'active').length
  return (
    <>
      <div className="aud-head">
        <div>
          <h1 className="aud-h1">Engagements</h1>
          <p className="aud-sub">
            {active} active of {engagements.length}. Click any engagement to zoom in for details.
          </p>
        </div>
      </div>
      <Card title="This workspace" aside={<AddEngagement workspaceId={w.id} />}>
        <EngagementsTable
          key={w.id}
          workspaceId={w.id}
          role={w.myRole}
          engagements={engagements}
          fields={w.customFields ?? []}
          watch={watch}
        />
      </Card>
    </>
  )
}

/** An auditor's workspace: the final report of each engagement, and nothing before it (#186). */
function FinalReports({
  w,
  engagements,
}: {
  w: WorkspaceDetail
  engagements: EngagementSummary[]
}) {
  return (
    <>
      <div className="aud-head">
        <div>
          <p className="aud-eyebrow">
            {w.name} {w.featuredDemo && <FullDemoChip />}
          </p>
          <h1 className="aud-h1">Final reports</h1>
          <p className="aud-sub">The months the team has submitted, and the records they cite.</p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <Card title="Engagements">
            <EngagementsTable
              key={w.id}
              workspaceId={w.id}
              role="auditor"
              engagements={engagements}
              fields={w.customFields ?? []}
              watch={null}
            />
          </Card>
        </div>
        <HandCard title="What you see here" icon="🗄️" lead="Each engagement's submitted months.">
          <p>
            The report the team submitted to the funder, its expenses and payroll, and the proof
            behind them. A month the team reopens to correct shows again once it is submitted.
          </p>
        </HandCard>
      </div>
    </>
  )
}

/**
 * Who can sign in and in which role, then the engagement staffing (an instructor may be on one and never sign in), then
 * what they did: the access log.
 */
function PeoplePage({ w, onChange }: { w: WorkspaceDetail; onChange: () => Promise<void> }) {
  return (
    <>
      <div className="aud-head">
        <div>
          <h1 className="aud-h1">People</h1>
          <p className="aud-sub">
            Who can sign in to {w.name}, who works on each engagement, and what they did.
          </p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <People w={w} onChange={onChange} />
        </div>
        <Card eyebrow="Four roles" title="What each role can do">
          <ul className="aud-roles-compact">
            {ROLES.map((r) => (
              <li key={r}>
                <span className="aud-role-icon">
                  <Icon name={ROLE_ICON[r]} size={14} />
                </span>
                <b>{ROLE_LABELS[r]}</b>
                <span>{ROLE_HELP[r]}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <EngagementStaffing workspaceId={w.id} />
      <AccessLog workspaceId={w.id} workspaceName={w.name} />
    </>
  )
}

/** A bookkeeper's emailed documents: how to send them, then the ones that still need filing. */
function EmailedPage({ w, engagements }: { w: WorkspaceDetail; engagements: EngagementSummary[] }) {
  return (
    <>
      <div className="aud-head">
        <h1 className="aud-h1">Emailed documents</h1>
      </div>
      <div className="grid gap-4">
        <EmailInBox address={w.receiptsEmail} steps />
        <ReceiptsInbox workspaceId={w.id} address={w.receiptsEmail} engagements={engagements} />
      </div>
    </>
  )
}

/** What People and Lists need of a workspace; the admin view (AdminWorkspacePage) passes its own. */
type Managed = {
  id: string
  name: string
  canManage: boolean
  members: WorkspaceMemberDto[]
  tagTypes: TagType[]
  /** How many records hold each tag, for the warning before a removal; the admin view has none. */
  tagUses?: TagUses
}

/** The people of a workspace; `base` is where their routes are (`/admin/workspaces` for the platform admin). */
export function People({
  w,
  onChange,
  base = '/workspaces',
  findPeople = false,
}: {
  w: Managed
  onChange: () => Promise<void>
  base?: string
  /** Platform admins only (Admin tools): find the person among everyone who has signed in, instead of typing. */
  findPeople?: boolean
}) {
  const api = useApi()
  const [open, setOpen] = useState(false)
  const [monitor, setMonitor] = useState<WorkspaceMemberDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await onChange()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card
      icon="key"
      title="Who can sign in"
      aside={
        w.canManage && (
          <Button
            kind="primary"
            size="sm"
            onClick={() => {
              setError(null)
              setOpen(true)
            }}
          >
            + Invite someone
          </Button>
        )
      }
    >
      {!open && <ErrorNote message={error} />}
      <table className="aud-table aud-people-table">
        <thead>
          <tr>
            <th>Person</th>
            <th>Role</th>
            {w.canManage && (
              <th>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {w.members.map((m) => (
            <tr key={m.userId}>
              <td>
                <span className="font-semibold">{m.displayName}</span>{' '}
                {m.pending && <Chip tone="warn">invited</Chip>}
                {m.email && <span className="aud-table-sub">{m.email}</span>}
              </td>
              <td>
                <span className="aud-role-chip">
                  <span className="aud-role-icon">
                    <Icon name={ROLE_ICON[m.role]} size={14} />
                  </span>
                  {w.canManage && m.role !== 'monitor' ? (
                    <select
                      className="aud-input aud-input-sm"
                      aria-label={`Role of ${m.displayName}`}
                      value={m.role}
                      disabled={busy}
                      onChange={(e) =>
                        run(() =>
                          api.patch(`${base}/${w.id}/members/${m.userId}`, {
                            role: e.target.value,
                          })
                        )
                      }
                    >
                      {MEMBER_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    ROLE_LABELS[m.role]
                  )}
                </span>
                {m.role === 'monitor' && m.engagements && (
                  <span className="aud-table-sub">
                    {m.engagements.map((e) => e.name).join(', ') || 'No engagement'}
                  </span>
                )}
              </td>
              {w.canManage && (
                <td className="aud-num">
                  {m.role === 'monitor' && m.engagements && (
                    <Button
                      kind="ghost"
                      disabled={busy}
                      aria-label={`Change engagements ${m.displayName} monitors`}
                      onClick={() => setMonitor(m)}
                    >
                      Change engagements
                    </Button>
                  )}
                  <Button
                    kind="ghost"
                    className="text-danger"
                    disabled={busy}
                    onClick={() => {
                      if (confirm(`Remove ${m.displayName} from ${w.name}?`))
                        void run(() => api.del(`${base}/${w.id}/members/${m.userId}`))
                    }}
                  >
                    remove
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {monitor && (
        <MonitorEngagementsModal
          workspaceId={w.id}
          member={monitor}
          onClose={() => setMonitor(null)}
          onSaved={onChange}
        />
      )}
      {open && (
        <InviteModal
          w={w}
          findPeople={findPeople}
          error={error}
          onClose={() => {
            setError(null)
            setOpen(false)
          }}
          onInvite={async (body) => {
            const ok = await run(() => api.post(`${base}/${w.id}/members`, body))
            if (ok) setOpen(false)
            return ok
          }}
        />
      )}
    </Card>
  )
}

function InviteModal({
  w,
  findPeople,
  error,
  onClose,
  onInvite,
}: {
  w: Managed
  findPeople: boolean
  /** Why the invitation was refused: shown here, over the page it would otherwise be behind. */
  error: string | null
  onClose: () => void
  onInvite: (body: {
    email: string
    displayName: string
    role: Role
    engagementIds?: string[]
  }) => Promise<boolean>
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  // A platform admin finds the person first; an owner types the address (no search across workspaces).
  const [query, setQuery] = useState('')
  const { found, error: searchError } = usePeopleSearch(findPeople ? query : '')
  const memberEmails = new Set(w.members.map((m) => m.email?.toLowerCase()).filter(Boolean))
  const [role, setRole] = useState<Role>('bookkeeper')
  // A funder's monitor (#237) is an owner's to invite, never the platform admin's, and needs their engagements.
  const monitoring = role === 'monitor'
  const { data: choices, error: choicesError } = useLoad<MonitorChoice[]>(
    monitoring ? `/workspaces/${w.id}/monitor-choices` : null
  )
  const [draft, setDraft] = useState<MonitorDraft>({ engagementIds: [], confirmed: false })
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setTried(true)
    if (monitoring && Object.values(monitorProblems(draft)).some(Boolean)) return
    setBusy(true)
    const ok = await onInvite({
      email,
      displayName: name,
      role,
      ...(monitoring && { engagementIds: draft.engagementIds }),
    })
    if (!ok) setBusy(false)
  }
  return (
    <Modal title={`Invite someone to ${w.name}`} onClose={onClose}>
      <form onSubmit={submit} className="grid gap-4">
        <ErrorNote message={error} />
        {findPeople && (
          <div>
            <Field
              label="Find a person"
              hint="Type part of a name or email; * is a wildcard. Only people who have signed in at least once are found: for anyone else, type their email below."
              error={searchError}
            >
              <input
                type="search"
                className={inputClass}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoFocus
              />
            </Field>
            {found?.length === 0 && <Empty>Nobody matches.</Empty>}
            {!!found?.length && (
              <table className="aud-table mt-2">
                <tbody>
                  {found.slice(0, 8).map((u) => {
                    const member = !!u.email && memberEmails.has(u.email.toLowerCase())
                    return (
                      <tr key={u.id}>
                        <td>
                          <span className="font-semibold">{u.displayName ?? u.email ?? u.id}</span>
                          {u.email && <span className="aud-table-sub">{u.email}</span>}
                          {!u.displayName && (
                            <span className="aud-table-sub">No name on their account</span>
                          )}
                        </td>
                        <td className="aud-num">
                          {member ? (
                            <Chip tone="muted">already here</Chip>
                          ) : (
                            <Button
                              type="button"
                              kind="navy"
                              size="sm"
                              disabled={!u.email}
                              onClick={() => {
                                setEmail(u.email ?? '')
                                setName(u.displayName ?? '')
                                setQuery('')
                              }}
                            >
                              Choose
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
        <Field label="Name">
          <input
            className={inputClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus={!findPeople}
          />
        </Field>
        <Field
          label="Email"
          required
          hint="They sign in with this address and the invitation is waiting"
        >
          <input
            type="email"
            className={inputClass}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              // The owner confirmed for the address that was here.
              setDraft((d) => ({ ...d, confirmed: false }))
            }}
            required
          />
        </Field>
        <fieldset className="aud-field">
          <span>
            Role<i className="aud-req">*</i>
          </span>
          <div className="grid gap-2">
            {(findPeople ? MEMBER_ROLES : ROLES).map((r) => (
              <label key={r} className="aud-role-row">
                <input
                  type="radio"
                  name="role"
                  value={r}
                  checked={role === r}
                  onChange={() => setRole(r)}
                />
                <span className="aud-role-icon">
                  <Icon name={ROLE_ICON[r]} size={14} />
                </span>
                <span>
                  <b>{ROLE_LABELS[r]}</b>
                  <br />
                  {ROLE_HELP[r]}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {monitoring && <ErrorNote message={choicesError} />}
        {monitoring && !choices && !choicesError && <Empty>Loading…</Empty>}
        {monitoring && choices && (
          <MonitorFields
            choices={choices}
            email={email}
            value={draft}
            onChange={setDraft}
            tried={tried}
          />
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            kind="primary"
            disabled={busy || !email || (monitoring && !choices)}
          >
            Send invite
          </Button>
        </div>
      </form>
    </Modal>
  )
}

/** The workspace's name, for its owners and, from Admin tools, the platform admin. Up to 120 characters. */
export function Rename({
  w,
  onChange,
  base = '/workspaces',
}: {
  w: Managed
  onChange: () => Promise<void>
  base?: string
}) {
  const api = useApi()
  const [name, setName] = useState(w.name)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setName(w.name), [w.name])
  const clean = name.trim()
  const dirty = clean !== w.name
  const save = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      await api.patch(`${base}/${w.id}`, { name: clean })
      await onChange()
      setSaved(Date.now())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="Workspace name">
      <ErrorNote message={error} />
      <form onSubmit={save} className="flex items-center gap-2">
        <input
          className={inputClass}
          aria-label="Workspace name"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" kind="navy" disabled={busy || !clean || !dirty}>
          Rename
        </Button>
        <SavedMark at={saved}>Renamed</SavedMark>
      </form>
    </Card>
  )
}

/** An item being edited: one without a key is new, and the API gives it one when the list is saved. */
/** A tag type being edited: one without a key (or a value without one) is new; the API keys it on save. */
export type DraftType = {
  key?: string
  label: string
  appliesTo: TagTarget[]
  values: { key?: string; label: string }[]
}

const USE_WORDS: Record<TagTarget, [string, string]> = {
  expense: ['expense', 'expenses'],
  payroll: ['payroll item', 'payroll items'],
  participant: ['participant', 'participants'],
  engagement: ['engagement', 'engagements'],
}

/** "3 expenses, 1 participant and 2 engagements", or "no record". */
export function usesWords(uses: Partial<Record<TagTarget, number>> = {}): string {
  const parts = (Object.keys(USE_WORDS) as TagTarget[])
    .filter((k) => (uses[k] ?? 0) > 0)
    .map((k) => `${uses[k]} ${USE_WORDS[k][uses[k] === 1 ? 0 : 1]}`)
  if (!parts.length) return 'no record'
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

/**
 * What saving `after` over `before` removes, one line per value: "Old Fund (Funding source), on 3 expenses and
 * 1 participant", or just "Old Fund (Funding source)" when it is on no record or the counts are unknown (the admin
 * view).
 */
export function tagRemovals(before: TagType[], after: DraftType[], uses?: TagUses): string[] {
  const kept = new Set(
    after.flatMap((t) =>
      t.key ? t.values.filter((v) => v.key).map((v) => `${t.key}:${v.key}`) : []
    )
  )
  return before.flatMap((t) =>
    t.values
      .filter((v) => !kept.has(`${t.key}:${v.key}`))
      .map((v) => {
        const on = uses?.[`${t.key}:${v.key}`]
        const used = on && Object.values(on).some((n) => (n ?? 0) > 0)
        return `${v.label} (${t.label})${used ? `, on ${usesWords(on)}` : ''}`
      })
  )
}

/**
 * The workspace's tags: each type ("Funding source" is one like any other) with the records it applies to and its
 * values. Owners add, rename and remove values and types; a removed one comes off every record that has it, after a
 * warning that says how many. On an admin tool it takes the tools' solid look, and removes nothing saved (the tagged
 * records are the owners').
 */
export function Tags({
  w,
  onChange,
  base = '/workspaces',
}: {
  w: Managed
  onChange: () => Promise<void>
  base?: string
}) {
  const api = useApi()
  const [types, setTypes] = useState<DraftType[]>(w.tagTypes)
  const [label, setLabel] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // What saving would take off records, and the list that would be saved, waiting for the owner's yes.
  const [confirming, setConfirming] = useState<{ removals: string[]; next: DraftType[] } | null>(
    null
  )
  useEffect(() => setTypes(w.tagTypes), [w.tagTypes])
  const admin = base.startsWith('/admin')
  const solid = admin ? 'navy' : 'primary'
  const change = (at: number, next: Partial<DraftType>) =>
    setTypes(types.map((t, n) => (n === at ? { ...t, ...next } : t)))
  const taken = types.some((t) => t.label.toLowerCase() === label.trim().toLowerCase())
  const addValue = (at: number) => {
    const v = (drafts[at] ?? '').trim()
    const t = types[at]!
    if (v && !t.values.some((x) => x.label.toLowerCase() === v.toLowerCase()))
      change(at, { values: [...t.values, { label: v }] })
    setDrafts({ ...drafts, [at]: '' })
  }
  /**
   * Saves `next` as the workspace's tags. A save that takes a value off records waits for the owner's yes first (the
   * confirm dialog), then runs again with `confirmed`. True once saved.
   */
  const save = async (next: DraftType[], confirmed = false): Promise<boolean> => {
    const removals = tagRemovals(w.tagTypes, next, w.tagUses)
    if (removals.length && !confirmed) {
      setConfirming({ removals, next })
      return false
    }
    setConfirming(null)
    setBusy(true)
    setError(null)
    try {
      await api.patch(`${base}/${w.id}/lists`, { tagTypes: next })
      await onChange()
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  const closeEdit = () => {
    setTypes(w.tagTypes)
    setDrafts({})
    setError(null)
    setEditing(null)
  }
  const closeAdd = () => {
    setAdding(false)
    setLabel('')
    setError(null)
  }
  // A new group is saved at once, then opens in Edit so its values go in next.
  const addType = async () => {
    const v = label.trim()
    if (!v || taken) return
    const next = [...types, { label: v, appliesTo: [...TAG_TARGETS], values: [] }]
    if (await save(next)) {
      closeAdd()
      setEditing(next.length - 1)
    }
  }
  const saveEdit = async () => {
    if (await save(types)) setEditing(null)
  }
  const removeType = async (at: number) => {
    if (await save(types.filter((_, n) => n !== at))) setEditing(null)
  }
  // One tag group's editor in the Edit dialog: its name, what it applies to, its values.
  const editor = (t: DraftType, at: number) => (
    <>
      <Field label="Tag Group" required>
        <input
          className={inputClass}
          value={t.label}
          onChange={(e) => change(at, { label: e.target.value })}
        />
      </Field>
      {/* A group of checkboxes: the field's look without a <label> around them. */}
      <div className="aud-field mt-2">
        <span>Applies To</span>
        <div className="flex flex-wrap gap-3 text-sm">
          {TAG_TARGETS.map((x) => (
            <label key={x} className="inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={t.appliesTo.includes(x)}
                onChange={(e) =>
                  change(at, {
                    appliesTo: TAG_TARGETS.filter((y) =>
                      y === x ? e.target.checked : t.appliesTo.includes(y)
                    ),
                  })
                }
              />
              {TAG_TARGET_LABELS[x]}
            </label>
          ))}
        </div>
      </div>
      {/* A group of controls, not one: the field's look without a <label> around them. */}
      <div className="aud-field mt-2">
        <span>Tag Values</span>
        <ul className={`aud-taglist ${admin ? 'aud-taglist-solid' : ''}`}>
          {t.values.map((v, n) => (
            <li key={v.key ?? `new-${n}`} className={!(admin && v.key) ? undefined : 'pr-3'}>
              {/* Renaming keeps the value's key, so every record that has it shows the new name. */}
              <input
                aria-label={`Name of ${v.label || 'this value'} in ${t.label}`}
                value={v.label}
                size={Math.max(4, v.label.length)}
                onChange={(e) =>
                  change(at, {
                    values: t.values.map((x, i) => (i === n ? { ...x, label: e.target.value } : x)),
                  })
                }
              />
              {!(admin && v.key) && (
                <button
                  type="button"
                  aria-label={`Remove ${v.label}`}
                  onClick={() => change(at, { values: t.values.filter((_, x) => x !== n) })}
                >
                  ✕
                </button>
              )}
            </li>
          ))}
          {t.values.length === 0 && <li className="text-soft">No values yet.</li>}
        </ul>
        <div className="mt-2 flex gap-2">
          <input
            className={`${inputClass} aud-input-sm`}
            placeholder="Add a value, e.g. Under 18"
            aria-label={`Add a value to ${t.label || 'this tag group'}`}
            value={drafts[at] ?? ''}
            onChange={(e) => setDrafts({ ...drafts, [at]: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addValue(at)
              }
            }}
          />
          <Button size="sm" kind="navy" onClick={() => addValue(at)} disabled={!drafts[at]?.trim()}>
            Add Value
          </Button>
        </div>
      </div>
    </>
  )
  const t = editing == null ? undefined : types[editing]
  return (
    <Card
      title="Define Funding Sources & Reporting Labels (Tags)"
      aside={
        w.canManage && (
          <Button kind={solid} size="sm" onClick={() => setAdding(true)}>
            + Add Tag Group
          </Button>
        )
      }
    >
      <p className="mb-3 text-sm text-soft">
        Labels you put on engagements, expenses, payroll items and participants, such as a source of
        funds or an age group. A new engagement picks its sources of funds from this list, and the
        monthly report form prints them. The month's ledger and the participants list can be
        filtered by a tag. Owners keep the list; a participant's tags are personal, and the access
        log names the field, never the tag.
      </p>
      {!adding && editing == null && <ErrorNote message={error} />}
      <TagsTable types={types} canManage={w.canManage} onEdit={setEditing} />
      {!w.canManage && (
        <p className="mt-3 text-xs text-soft">
          Need another tag? Suggest it under Missing something?
        </p>
      )}
      {w.canManage && admin && (
        <p className="mt-2 text-xs text-soft">
          Only the workspace's owners remove a saved tag: it comes off their records.
        </p>
      )}
      {t && editing != null && (
        <Modal title={`Edit ${t.label || 'tag group'}`} onClose={closeEdit}>
          <div className="grid gap-3">
            <ErrorNote message={error} />
            {editor(t, editing)}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                {!(admin && t.key) && (
                  <Button
                    kind="ghost"
                    className="text-danger"
                    onClick={() => void removeType(editing)}
                    disabled={busy}
                  >
                    Remove tag group
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button kind="ghost" onClick={closeEdit} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  kind="navy"
                  onClick={() => void saveEdit()}
                  disabled={busy || !t.label.trim()}
                >
                  Save
                </Button>
              </div>
            </div>
          </div>
        </Modal>
      )}
      {adding && (
        <Modal title="Add a tag group" onClose={closeAdd}>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void addType()
            }}
          >
            <ErrorNote message={error} />
            <Field
              label="Name"
              required
              hint="For example Age group. Its values go in next."
              error={taken ? 'This workspace already has a tag group of that name' : null}
            >
              <input
                className={inputClass}
                value={label}
                autoFocus
                onChange={(e) => setLabel(e.target.value)}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" kind="ghost" onClick={closeAdd} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" kind="navy" disabled={busy || !label.trim() || taken}>
                Add
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {confirming && (
        <Modal title="Remove these tags?" onClose={() => setConfirming(null)}>
          <div className="grid gap-3 text-sm">
            <p className="font-bold">
              <span aria-hidden="true">⚠️</span> Removing a tag value removes it from every record
              that has it today. This is a permanent action and is recorded in the workspace
              history.
            </p>
            <p>Removing the following tags:</p>
            <ul className="list-disc pl-5">
              {confirming.removals.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <Button kind="ghost" onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button
                kind="danger"
                onClick={() =>
                  void save(confirming.next, true).then((ok) => ok && setEditing(null))
                }
                disabled={busy}
              >
                Remove and save
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </Card>
  )
}
