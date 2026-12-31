import { Link } from 'react-router-dom'
import { Fold } from '@/components/Fold'
import type { WorkspaceDetail, WorkspaceSetupItem } from '@ad/types'

/** Each item of the setup list: its sign, where it is kept and what to do there. */
const ITEMS: Record<WorkspaceSetupItem, { icon: string; title: string; what: string; at: string }> =
  {
    'payroll-rollup': {
      icon: '💵',
      title: 'Map Payroll Budget Line Items',
      what: 'Say which budget line items hold staff pay, staff taxes, participant pay and participant taxes.',
      at: 'payroll-rollup',
    },
    'financial-categories': {
      icon: '🗂️',
      title: 'Map Financial Categories',
      what: 'Match your QuickBooks accounts to budget line items.',
      at: 'financial-categories',
    },
    'program-names': {
      icon: '🏷️',
      title: 'Map Payroll Project Names',
      what: "Add each program's names in the books and at the payroll company.",
      at: 'program-names',
    },
    'receipts-address': {
      icon: '📬',
      title: 'Set Up Document Email Address',
      what: 'Choose the address your team emails receipts and documents to.',
      at: 'workspace',
    },
    tags: {
      icon: '🔖',
      title: 'Define Funding Sources & Reporting Labels (Tags)',
      what: 'Replace the sample funding sources with your own.',
      at: 'tags',
    },
    staff: {
      icon: '👥',
      title: 'Assign Staff to Engagements',
      what: 'Add your staff and tag each person to the engagements they work on.',
      at: 'staff',
    },
  }

/** What a workspace is, in the setup card while it shows and in its own card after (owner's words, 2026-11-28). */
export const WORKSPACE_ABOUT =
  "Your workspace is your organization's own private, secured space in Audit Differently. Every engagement and program record lives here, walled off from every other organization, and only the people you invite can see it."

/**
 * Setting up a new workspace (#143): one folded line on an owner's Home until every item is set, never a blocker.
 * Nothing is filled in for them (owner's decision, 2026-11-29); each step goes to where it is set.
 */
export function WorkspaceSetup({ w }: { w: Pick<WorkspaceDetail, 'id' | 'setup'> }) {
  const total = w.setup.length
  const done = w.setup.filter((s) => s.done).length
  if (!total || done === total) return null
  const pct = Math.round((done / total) * 100)
  const next = w.setup.find((s) => !s.done)?.key
  return (
    <section className="aud-setup" aria-label="Set up your new workspace">
      <Fold
        head={
          <span className="aud-setup-head">
            <span className="aud-setup-ring" style={{ '--pct': pct } as React.CSSProperties}>
              <span>
                <span>
                  <b>{done}</b>/{total}
                </span>
              </span>
            </span>
            <span>
              <b>Set up your new workspace</b>
              <small>
                {done} of {total} done{next && ` · next up: ${ITEMS[next].title}`}
              </small>
            </span>
          </span>
        }
      >
        <p className="aud-setup-about">{WORKSPACE_ABOUT}</p>
        <ol className="aud-setup-steps">
          {w.setup.map((s, i) => {
            const item = ITEMS[s.key]
            const isNext = s.key === next
            const body = (
              <>
                <span className="aud-setup-sign" aria-hidden="true">
                  {s.done ? '✓' : item.icon}
                </span>
                <span className="aud-setup-text">
                  <span className="aud-setup-num">
                    Step {i + 1}
                    {isNext && <span className="aud-setup-next">Next up</span>}
                    {s.done && <span className="aud-setup-done">Done</span>}
                  </span>
                  <b>{item.title}</b>
                  <span>{item.what}</span>
                </span>
                {!s.done && (
                  <span className="aud-setup-go" aria-hidden="true">
                    →
                  </span>
                )}
              </>
            )
            const cls = `aud-setup-step${s.done ? ' is-done' : ''}${isNext ? ' is-next' : ''}`
            return (
              <li key={s.key}>
                <Link
                  to={
                    item.at === 'staff'
                      ? `/workspaces/${w.id}/people#staff`
                      : `/workspaces/${w.id}?settings=${item.at}`
                  }
                  className={cls}
                >
                  {body}
                </Link>
              </li>
            )
          })}
        </ol>
      </Fold>
    </section>
  )
}
