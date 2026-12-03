import { Link } from 'react-router-dom'
import type { WorkspaceDetail, WorkspaceSetupItem } from '@ad/types'

/** Each item of the setup list: its sign, where it is kept and what to do there. */
const ITEMS: Record<WorkspaceSetupItem, { icon: string; title: string; what: string; at: string }> =
  {
    'payroll-rollup': {
      icon: '💵',
      title: 'Map Payroll Budget Line Items',
      what: 'Say which budget line items hold staff pay, staff taxes, participant pay and participant taxes.',
      at: '#payroll-rollup',
    },
    'financial-categories': {
      icon: '🗂️',
      title: 'Map Financial Categories',
      what: 'Match your QuickBooks accounts to budget line items.',
      at: '#financial-categories',
    },
    'program-names': {
      icon: '🏷️',
      title: 'Map Payroll Project Names',
      what: "Add each program's names in the books and at the payroll company.",
      at: '#program-names',
    },
    'receipts-address': {
      icon: '📬',
      title: 'Set Up Document Email Address',
      what: 'Choose the address your team emails receipts and documents to.',
      at: '#receipts-address',
    },
    tags: {
      icon: '🔖',
      title: 'Define Funding Sources & Reporting Labels (Tags)',
      what: 'Replace the sample funding sources with your own.',
      at: '#tags',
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
 * Setting up a new workspace (#143): shown to owners until every item is set, never a blocker.
 * Nothing is filled in for them (owner's decision, 2026-11-29); each step goes to where it is set.
 */
export function WorkspaceSetup({ w }: { w: Pick<WorkspaceDetail, 'id' | 'setup'> }) {
  const total = w.setup.length
  const done = w.setup.filter((s) => s.done).length
  if (!total || done === total) return null
  const pct = Math.round((done / total) * 100)
  const next = w.setup.find((s) => !s.done)?.key
  return (
    <section className="ad-setup" aria-labelledby="ad-setup-title">
      <div className="ad-setup-head">
        <div className="ad-setup-ring" style={{ '--pct': pct } as React.CSSProperties}>
          <span>
            <span>
              <b>{done}</b>/{total}
            </span>
          </span>
        </div>
        <div>
          <p className="ad-setup-eyebrow">
            <span aria-hidden="true">🚀</span> Getting started
          </p>
          <h2 id="ad-setup-title">Set up your new workspace</h2>
          <p className="ad-setup-about">{WORKSPACE_ABOUT}</p>
          <p className="ad-setup-lead">
            {done === 0
              ? `${total} quick steps and your team is ready for its first month-end.`
              : `${total - done} to go. Your team is ready for its first month-end once these are done.`}
          </p>
        </div>
      </div>
      <div
        className="ad-setup-bar"
        role="progressbar"
        aria-valuenow={done}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-label="Setup steps done"
      >
        <span style={{ width: `${Math.max(pct, 4)}%` }} />
      </div>
      <ol className="ad-setup-steps">
        {w.setup.map((s, i) => {
          const item = ITEMS[s.key]
          const isNext = s.key === next
          const body = (
            <>
              <span className="ad-setup-sign" aria-hidden="true">
                {s.done ? '✓' : item.icon}
              </span>
              <span className="ad-setup-text">
                <span className="ad-setup-num">
                  Step {i + 1}
                  {isNext && <span className="ad-setup-next">Next up</span>}
                  {s.done && <span className="ad-setup-done">Done</span>}
                </span>
                <b>{item.title}</b>
                <span>{item.what}</span>
              </span>
              {!s.done && (
                <span className="ad-setup-go" aria-hidden="true">
                  →
                </span>
              )}
            </>
          )
          const cls = `ad-setup-step${s.done ? ' is-done' : ''}${isNext ? ' is-next' : ''}`
          return (
            <li key={s.key}>
              {item.at === 'staff' ? (
                <Link to={`/workspaces/${w.id}/staff`} className={cls}>
                  {body}
                </Link>
              ) : (
                <a href={item.at} className={cls}>
                  {body}
                </a>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
