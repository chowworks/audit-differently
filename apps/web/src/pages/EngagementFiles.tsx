import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  DOCUMENT_KIND_LABELS,
  PAYROLL_DOCUMENT_KINDS,
  personalRolesFor,
  type DocumentDto,
  type DocumentKind,
  type EngagementDetail,
  type EngagementTrack,
  type Role,
  type WorkspaceDetail,
} from '@ad/types'
import { DocumentLink } from '@/components/DocumentLink'
import { Card } from '@/components/ui'
import { monthPath, workspacePath } from '@/nav/places'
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

/** File Management for one engagement: the same tree as the workspace's Files, over every file the engagement has. */
export function EngagementFiles({
  c,
  w,
  role,
  onAdd,
  onChange,
}: {
  c: EngagementDetail
  w: WorkspaceDetail
  role: Role | null
  onAdd: (what: DocumentKind | 'other', title: string) => void
  /** Replace or remove one of the award's own records. */
  onChange: (d: DocumentDto) => void
}) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const hidePayroll = role === 'bookkeeper' && w.bookkeepersSeeStaffPayroll === false
  const folders = engagementFolders(c, hidePayroll)
  const mayOpen = (d: DocumentDto) =>
    d.sensitivity !== 'personal' || (!!role && personalRolesFor(d.kind).has(role))
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was)
      if (!next.delete(key)) next.add(key)
      return next
    })
  return (
    <Card title="File Management">
      <div className="grid gap-3">
        <ul className="wpc-files wpc-tree" aria-label={`${c.name} files`}>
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
                  {f.add && c.canManage && (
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
                          <span
                            className="wpc-leaf-name"
                            title="Owners and auditors open this record"
                          >
                            {d.fileName}
                          </span>
                        )}
                        <span className="wpc-leaf-kind">{DOCUMENT_KIND_LABELS[d.kind]}</span>
                        <span className="wpc-leaf-date">{shortDate(d.uploadedAt)}</span>
                        {f.add && c.canManage && (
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
        {!hidePayroll && (
          <p className="text-sm text-soft">
            Payroll files matched for the whole workspace are not repeated here.{' '}
            {role === 'owner' ? (
              <Link to={workspacePath(c.workspaceId, 'files')} className="ad-linkbtn">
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
