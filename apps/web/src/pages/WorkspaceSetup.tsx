import { Link } from 'react-router-dom'
import type { WorkspaceDetail, WorkspaceSetupItem } from '@ad/types'
import { HandCard } from '@/components/HandCard'

/** Each item of the setup list: where it is kept and what to do there. */
const ITEMS: Record<WorkspaceSetupItem, { title: string; what: string; at: string }> = {
  'payroll-rollup': {
    title: 'Map Payroll Budget Line Items',
    what: 'say which budget line items hold staff pay, staff taxes, participant pay and participant taxes.',
    at: '#payroll-rollup',
  },
  'financial-categories': {
    title: 'Map Financial Categories',
    what: 'match your QuickBooks accounts to budget line items.',
    at: '#financial-categories',
  },
  'program-names': {
    title: 'Map Payroll Project Names',
    what: "add each program's names in the books and at the payroll company.",
    at: '#program-names',
  },
  'receipts-address': {
    title: 'Receipts address',
    what: 'choose the address your team emails receipts to.',
    at: '#receipts-address',
  },
  tags: {
    title: 'Tags',
    what: 'replace the sample funding sources with your own.',
    at: '#tags',
  },
  staff: {
    title: 'Staff list',
    what: 'add your staff and tag each person to the engagements they work on.',
    at: 'staff',
  },
}

/**
 * What a new workspace's first month-end needs (#143): shown to owners until every item is set, never a blocker.
 * Nothing is filled in for them (owner's decision, 2026-11-29); each line goes to where it is set.
 */
export function WorkspaceSetup({ w }: { w: Pick<WorkspaceDetail, 'id' | 'setup'> }) {
  const left = w.setup.filter((s) => !s.done).length
  if (!w.setup.length || !left) return null
  return (
    <HandCard
      title="Set up your first month-end"
      icon="🧭"
      lead={`${w.setup.length - left} of ${w.setup.length} set. Finish these before your first month-end.`}
    >
      <ol className="ad-hand-steps ad-setup-list">
        {w.setup.map((s) => {
          const item = ITEMS[s.key]
          const title =
            item.at === 'staff' ? (
              <Link to={`/workspaces/${w.id}/staff`}>{item.title}</Link>
            ) : (
              <a href={item.at}>{item.title}</a>
            )
          return (
            <li key={s.key} className={s.done ? 'is-done' : undefined}>
              {s.done ? <span aria-label="Done">✓ </span> : null}
              <b>{title}</b>: {item.what}
            </li>
          )
        })}
      </ol>
    </HandCard>
  )
}
