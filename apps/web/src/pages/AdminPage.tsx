import { Link } from 'react-router-dom'
import { Icon, type IconName } from '@/components/icons'
import { adminToolTitle } from '@/nav/places'

/**
 * The tools, in the order the landing page shows them. Each tool's page reads its header from here (AdminToolHead):
 * the tile's icon, its title (ADMIN_TOOLS in nav/places.ts, which the app's header shows as "Admin tools: <title>"),
 * `sub` (one line: what to do here) and `how` (the longer explanation, behind "How this works"; none where the page
 * says enough). A new tool adds an entry here and in ADMIN_TOOLS, and uses AdminToolHead (docs/ui-design-rules.md,
 * "Admin tools"). Rule sets shows the page everyone reads (/rule-sets) in this frame.
 */
const TOOLS: {
  to: string
  icon: IconName
  text: string
  sub: string
  how?: string
}[] = [
  {
    to: '/admin/admins',
    icon: 'shield',
    text: 'Find a person and make them a platform admin, or take that away. Every change is kept.',
    sub: 'Make a person a platform admin, or take that away.',
    how: "Platform admins set up workspaces and their people; they never read a workspace's records. Nobody changes their own role, so the platform always keeps an admin, and there are at most as many as System settings allows. Every attempt is kept in the Admin change history.",
  },
  {
    to: '/admin/workspaces',
    icon: 'building',
    text: 'Create a workspace for a customer with its first owner, and keep its people and lists.',
    sub: 'Set up a workspace for each customer, and keep its people and lists.',
    how: 'A new workspace names its first owner by email; they get it when they sign in. Open a workspace to rename it or change its people and lists. What a workspace records (its engagements, documents and access log) stays its own: nothing here opens it.',
  },
  {
    to: '/admin/email',
    icon: 'mail',
    text: 'See emailed documents that went nowhere or were refused or failed, run them again, and release old documents addresses.',
    sub: "Emails that didn't get filed, and every documents address used. Fix the cause, then run one again.",
    how: "An email shows here when it reached no workspace (an unknown address, a sender who couldn't be verified, or a failure before anyone knew whose it was), or when a workspace's email was refused or failed. You see who sent it, to which address and its subject, never its attachments. Run again puts it back in the queue; the page checks what became of it for a minute. Emails are removed after the days set under Unfiled emails, below. Mail sent to a previously used documents address isn't listed here: it's counted on that address under Previously used addresses.",
  },
  {
    to: '/admin/matching',
    icon: 'chart',
    text: 'See how the payroll and receipt matchers run, and set how payroll files are read and what is highlighted on their proof.',
    sub: 'How the matchers run, and how payroll files are read, for every workspace.',
    how: 'Statistics count every payroll and receipt match. The configuration holds for every workspace, and every change is kept in the Admin change history.',
  },
  {
    to: '/admin/rule-sets',
    icon: 'clipboard',
    text: 'Read the shared regulations every workspace picks from: each rule, its outcome and its source.',
    sub: 'Read the shared regulations every workspace picks from, and review changes at their sources.',
    how: 'The rule sets are part of the app: a new set or a new version comes with a release, never typed here. Each set keeps its earlier versions for charges dated under them, and shows "Due for update" when its review date has passed. Every week the app compares each official source with its saved copy and lists the ones that changed; it never changes a rule, and Mark reviewed saves the new text as the copy to compare with. Owners and bookkeepers ask for a new set from this page in their workspace; their requests are kept with the workspace’s suggestions.',
  },
  {
    to: '/admin/history',
    icon: 'history',
    text: 'Every change a platform admin made, in one list: admins, File Matching, system settings and email.',
    sub: "Every change a platform admin made. What an admin changes inside a workspace stays in that workspace's access log.",
  },
  {
    to: '/admin/settings',
    icon: 'sliders',
    text: 'Set the numbers every workspace works within: funders on an award, how long a shared link lasts, and more.',
    sub: 'The numbers every workspace works within. Lowering a limit removes nothing that is already saved.',
  },
]

const tool = (to: string) => ({ ...TOOLS.find((t) => t.to === to)!, title: adminToolTitle(to) })

/**
 * Admin tools, for the platform admin (Clerk publicMetadata.role = admin): one tile per tool. Workspace level only:
 * no tool opens an engagement, a record or an access log.
 */
export function AdminPage() {
  return (
    <>
      <div className="aud-head">
        <div>
          <p className="aud-eyebrow">Platform admin</p>
          <h1 className="aud-h1">Admin tools</h1>
          <p className="aud-sub">
            Tools for running the platform. What a workspace records stays its own.
          </p>
        </div>
      </div>
      <div className="aud-tools">
        {TOOLS.map(({ to }) => tool(to)).map((t) => (
          <Link key={t.to} to={t.to} className="aud-tool">
            <span className="aud-tool-icon">
              <Icon name={t.icon} size={28} />
            </span>
            <span className="aud-tool-title">{t.title}</span>
            <span className="aud-tool-text">{t.text}</span>
            <span className="aud-tool-open">Open tool →</span>
          </Link>
        ))}
        <div className="aud-tool aud-tool-more">
          <span className="aud-tool-title">More tools coming</span>
          <span className="aud-tool-text">New platform tools will appear here.</span>
        </div>
      </div>
    </>
  )
}

/**
 * A tool page's header: the tile's icon, the title and one line. No breadcrumb: the app's header names the tool
 * ("Admin tools: Rule sets") and goes back to Admin tools (Chow, 2026-12-29).
 */
export function AdminToolHead({ to }: { to: string }) {
  const t = tool(to)
  return (
    <>
      <div className="aud-toolhead">
        <span className="aud-tool-icon">
          <Icon name={t.icon} size={28} />
        </span>
        <div>
          <h1 className="aud-h1">{t.title}</h1>
          <p className="aud-sub">{t.sub}</p>
        </div>
      </div>
    </>
  )
}

/**
 * The longer explanation of a tool, closed until asked for; it goes at the end of the tool's main card. A tool with a
 * second section (Email administration's receipts addresses) gives that section's own `text`.
 */
export function AdminHow({ to, text }: { to: string; text?: React.ReactNode }) {
  return (
    <details className="aud-toolhow">
      <summary>How this works</summary>
      {/* A string is one paragraph; anything else (a bold line and a list) is shown as it is. */}
      {text && typeof text !== 'string' ? text : <p>{text ?? tool(to).how}</p>}
    </details>
  )
}
