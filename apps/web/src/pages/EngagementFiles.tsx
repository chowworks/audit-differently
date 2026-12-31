import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  DOCUMENT_KIND_LABELS,
  PAYROLL_DOCUMENT_KINDS,
  personalRolesFor,
  type DocumentDto,
  type DocumentKind,
  type EngagementDetail,
  type EngagementSummary,
  type EngagementTrack,
  type Role,
  type WorkspaceDetail,
} from '@ad/types'
import { DocumentLink } from '@/components/DocumentLink'
import { Card, Empty, ErrorNote } from '@/components/ui'
import { useApi, useLoad } from '@/hooks/useApi'
import { useDataChanged } from '@/hooks/useChanged'
import { engagementPath, monthPath, workspacePath } from '@/nav/places'
import { periodLabel, shortDate } from '@/lib/format'
import { FileMenu } from '@/pages/WorkspacePayrollFiles'
import '@/pages/workspace-payroll-summary.css'

/** The award's own folders, in the order of its steps. Every other record is in Other records. */
const AWARD_FOLDERS: { name: string; kinds: DocumentKind[]; track?: EngagementTrack }[] = [
  { name: 'Proposal', kinds: ['proposal'], track: 'proposal' },
  { name: 'Award letter', kinds: ['award-letter'], track: 'award-letter' },
  { name: 'Budget narrative', kinds: ['budget-narrative'] },
  {
    name: 'Contract',
    kinds: ['contract', 'contract-modification', 'budget-approval'],
    track: 'contract',
  },
]

export interface FileFolder {
  key: string
  name: string
  docs: DocumentDto[]
  /** What "+ Add" files here; none where a file is added from its own page (a month, a participant). */
  add?: DocumentKind | 'other'
  /** The month these files belong to. */
  period?: string
}

const byName = (a: DocumentDto, b: DocumentDto) =>
  a.fileName.localeCompare(b.fileName, 'en', { numeric: true, sensitivity: 'base' })

/**
 * An engagement's files as folders: the award's records, the participants' files, then a folder for each month, the
 * latest first. A step's folder shows while it is kept here or holds a file.
 */
export function engagementFolders(
  c: Pick<EngagementDetail, 'documents' | 'tracks'>,
  hidePayroll = false
): FileFolder[] {
  const docs = c.documents.filter(
    (d) => !hidePayroll || !(PAYROLL_DOCUMENT_KINDS as readonly string[]).includes(d.kind)
  )
  const loose = docs.filter((d) => !d.period)
  const own = loose.filter((d) => d.sensitivity !== 'personal')
  const stepKinds = AWARD_FOLDERS.flatMap((f) => f.kinds)
  const people = loose.filter((d) => d.sensitivity === 'personal')
  const periods = [...new Set(docs.flatMap((d) => (d.period ? [d.period] : [])))].sort().reverse()
  return [
    ...AWARD_FOLDERS.map((f) => ({
      key: f.kinds[0]!,
      name: f.name,
      docs: own.filter((d) => f.kinds.includes(d.kind)).sort(byName),
      add: f.kinds[0],
    })).filter((f, i) => {
      const track = AWARD_FOLDERS[i]!.track
      return f.docs.length > 0 || !track || c.tracks.includes(track)
    }),
    {
      key: 'other',
      name: 'Other records',
      docs: own.filter((d) => !stepKinds.includes(d.kind)).sort(byName),
      add: 'other' as const,
    },
    ...(people.length
      ? [{ key: 'people', name: 'Participant files', docs: people.sort(byName) }]
      : []),
    ...periods.map((p) => ({
      key: p,
      name: periodLabel(p),
      docs: docs.filter((d) => d.period === p).sort(byName),
      period: p,
    })),
  ]
}

const hidesPayroll = (role: Role | null, w: WorkspaceDetail) =>
  role === 'bookkeeper' && w.bookkeepersSeeStaffPayroll === false

/** One engagement's folders, each closed until opened. With no `onAdd` and `onChange` its files are only read. */
function FolderTree({
  c,
  w,
  role,
  onAdd,
  onChange,
  inside = false,
}: {
  c: EngagementDetail
  w: WorkspaceDetail
  role: Role | null
  onAdd?: (what: DocumentKind | 'other', title: string) => void
  /** Replace or remove one of the award's own records. */
  onChange?: (d: DocumentDto) => void
  /** The tree is inside its engagement's own folder. */
  inside?: boolean
}) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const folders = engagementFolders(c, hidesPayroll(role, w))
  const mayOpen = (d: DocumentDto) =>
    d.sensitivity !== 'personal' || (!!role && personalRolesFor(d.kind).has(role))
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was)
      if (!next.delete(key)) next.add(key)
      return next
    })
  return (
    <ul className={inside ? 'wpc-leaves' : 'wpc-files wpc-tree'} aria-label={`${c.name} files`}>
      {folders.map((f) => {
        const n = f.docs.length
        const shown = open.has(f.key) && n > 0
        return (
          <li key={f.key} className="wpc-folder">
            <div className="wpc-folder-row">
              <button
                type="button"
                className="wpc-folder-name"
                aria-expanded={shown}
                disabled={!n}
                onClick={() => toggle(f.key)}
              >
                <span className="wpc-caret" aria-hidden>
                  {n ? (shown ? '▾' : '▸') : ''}
                </span>
                <span className="wpc-folder-icon" aria-hidden />
                {f.name}
                <span className="wpc-count">
                  {n ? `${n} ${n === 1 ? 'file' : 'files'}` : 'empty'}
                </span>
              </button>
              {f.add && c.canManage && onAdd && (
                <button
                  type="button"
                  className="wpc-add"
                  aria-label={`Add files to ${f.name}`}
                  onClick={() => onAdd(f.add!, f.name)}
                >
                  + Add
                </button>
              )}
              {f.period && (
                <Link to={monthPath(c, f.period)} className="wpc-add">
                  Open the month
                </Link>
              )}
            </div>
            {shown && (
              <ul className="wpc-leaves">
                {f.docs.map((d) => (
                  <li key={d.id} className="wpc-leaf">
                    {mayOpen(d) ? (
                      <DocumentLink doc={d} className="wpc-leaf-name">
                        {d.fileName}
                      </DocumentLink>
                    ) : (
                      <span className="wpc-leaf-name" title="Owners and auditors open this record">
                        {d.fileName}
                      </span>
                    )}
                    <span className="wpc-leaf-kind">{DOCUMENT_KIND_LABELS[d.kind]}</span>
                    <span className="wpc-leaf-date">{shortDate(d.uploadedAt)}</span>
                    {f.add && c.canManage && onChange && (
                      <FileMenu
                        label={`More for ${d.fileName}`}
                        items={[{ label: 'Replace or remove…', onClick: () => onChange(d) }]}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** File Management for one engagement: the same tree as the workspace's Files, over every file the engagement has. */
export function EngagementFiles(props: {
  c: EngagementDetail
  w: WorkspaceDetail
  role: Role | null
  onAdd: (what: DocumentKind | 'other', title: string) => void
  onChange: (d: DocumentDto) => void
}) {
  const { c, w, role } = props
  return (
    <Card title="File Management">
      <div className="grid gap-3">
        <FolderTree {...props} />
        {!hidesPayroll(role, w) && (
          <p className="text-sm text-soft">
            Payroll files matched for the whole workspace are not repeated here.{' '}
            {role === 'owner' ? (
              <Link to={workspacePath(c.workspaceId, 'files')} className="aud-linkbtn">
                See the workspace&apos;s files
              </Link>
            ) : (
              'Open the month to see them.'
            )}
          </p>
        )}
      </div>
    </Card>
  )
}

/**
 * File Management for the workspace: a folder for each engagement, over the same folders as the engagement's own Files.
 * An engagement's files are read when its folder is opened; adding and replacing them stays on its Files.
 */
export function WorkspaceEngagementFiles({
  w,
  engagements,
  retention,
}: {
  w: WorkspaceDetail
  engagements: EngagementSummary[]
  /** How long documents are kept (#238): owners only. */
  retention?: ReactNode
}) {
  return (
    <Card title="Files by engagement">
      <div className="grid gap-4">
        {retention}
        {engagements.length ? (
          <ul className="wpc-files wpc-tree is-open" aria-label="Files by engagement">
            {[...engagements]
              .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
              .map((c) => (
                <EngagementFolder key={c.id} c={c} w={w} />
              ))}
          </ul>
        ) : (
          <Empty>No engagement yet.</Empty>
        )}
      </div>
    </Card>
  )
}

function EngagementFolder({ c, w }: { c: EngagementSummary; w: WorkspaceDetail }) {
  const [open, setOpen] = useState(false)
  // Kept once read: closing and opening the folder is not another read.
  const [asked, setAsked] = useState(false)
  const { data, error, setData } = useLoad<EngagementDetail>(asked ? `/engagements/${c.id}` : null)
  const api = useApi()
  // Filing, renaming or removing a document on this page can change what is in here: not another read for the log.
  useDataChanged(() => {
    if (data)
      void api
        .get<EngagementDetail>(`/engagements/${c.id}?again=1`)
        .then(setData)
        .catch(() => undefined)
  })
  return (
    <li className="wpc-folder">
      <div className="wpc-folder-row">
        <button
          type="button"
          className="wpc-folder-name"
          aria-expanded={open}
          onClick={() => {
            setAsked(true)
            setOpen(!open)
          }}
        >
          <span className="wpc-caret" aria-hidden>
            {open ? '▾' : '▸'}
          </span>
          <span className="wpc-folder-icon" aria-hidden />
          <span className="aud-name2">{c.name}</span>
        </button>
        <Link to={engagementPath(c.id, 'files')} className="wpc-add">
          Open its Files
        </Link>
      </div>
      {open &&
        (error ? (
          <ErrorNote message={error} />
        ) : data ? (
          <FolderTree c={data} w={w} role={w.myRole} inside />
        ) : (
          <Empty>Loading the files…</Empty>
        ))}
    </li>
  )
}
