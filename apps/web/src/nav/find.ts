import type { EngagementSummary, Role } from '@ad/types'
import { ENGAGEMENT_KIND_LABELS } from '@ad/types'
import { periodLabel } from '@/lib/format'
import {
  byWork,
  closingMonth,
  engagementPath,
  inMonth,
  monthPath,
  monthState,
  workspacePath,
} from './places'

/** Something Find anything can open: what it is called, a second line, its address, and its group and sign. */
export interface Found {
  title: string
  sub: string
  /** An address, or a settings card to open over this page. */
  to?: string
  settings?: string
  group: string
  icon: string
}

/** Workspace settings and Configuration Data, by the key the sheet opens on; an owner's alone where it says so. */
export const SETTINGS: { key: string; title: string; sub: string; owner?: boolean }[] = [
  {
    key: 'workspace',
    title: 'Workspace Settings',
    sub: 'Name, documents address, payroll',
    owner: true,
  },
  {
    key: 'tags',
    title: 'Define Funding Sources & Reporting Labels (Tags)',
    sub: 'Configuration Data',
  },
  { key: 'payroll-rollup', title: 'Map Payroll Budget Line Items', sub: 'Configuration Data' },
  { key: 'financial-categories', title: 'Map Financial Categories', sub: 'Configuration Data' },
  {
    key: 'program-names',
    title: 'Map Payroll Project Names',
    sub: 'Configuration Data',
    owner: true,
  },
  { key: 'custom-fields', title: 'Custom fields', sub: 'Configuration Data' },
  {
    key: 'retention',
    title: 'How long documents are kept',
    sub: 'Workspace Settings',
    owner: true,
  },
]

/** Everything this person can open from here, in the order it is offered: only their role's, and only this workspace's. */
export function findable(
  workspace: { id: string; name: string } | null,
  role: Role | null,
  engagements: EngagementSummary[],
  workspaces: { id: string; name: string; role: string }[],
  toFile: number,
  today = new Date()
): Found[] {
  if (!workspace || !role)
    return workspaces.map((w) => ({
      title: w.name,
      sub: w.role,
      to: workspacePath(w.id),
      group: 'Workspaces',
      icon: '🗄️',
    }))
  const mine = engagements.filter((c) => c.workspaceId === workspace.id)
  if (role === 'auditor')
    return mine.map((c) => ({
      title: c.name,
      sub: `Final report · ${ENGAGEMENT_KIND_LABELS[c.kind]}`,
      to: engagementPath(c.id, 'report'),
      group: 'Final reports',
      icon: '📊',
    }))
  const owner = role === 'owner'
  const now = closingMonth(mine, today)
  const sorted = byWork(mine, role)
  const out: Found[] = []
  const add = (group: string, icon: string, title: string, sub: string, to: string) =>
    out.push({ group, icon, title, sub, to })
  const go = 'Go to'
  if (owner)
    add(
      go,
      '🗓',
      `Month End Close · ${periodLabel(now)}`,
      workspace.name,
      workspacePath(workspace.id, 'close')
    )
  for (const c of inMonth(sorted, now))
    add(
      go,
      '🗓',
      `${periodLabel(now)} · ${c.name}`,
      monthState(c, now, today).words,
      monthPath(c, now)
    )
  add(
    go,
    '📥',
    owner ? 'Files' : 'Emailed documents',
    `${toFile} emailed ${toFile === 1 ? 'document' : 'documents'} to file`,
    workspacePath(workspace.id, owner ? 'files' : 'emailed')
  )
  if (owner) add(go, '💰', 'Budgets', workspace.name, workspacePath(workspace.id, 'budgets'))
  if (owner) add(go, '👥', 'People', workspace.name, workspacePath(workspace.id, 'people'))
  add(
    go,
    '👥',
    'Engagement staffing',
    'Who works on which engagement',
    `/workspaces/${workspace.id}/staff`
  )
  add(go, '📁', 'Award list', 'Saved views and the Excel export', '/awards')
  add(go, '📈', 'Burn rate, every award', 'Spending against each budget', '/burn-rate')
  add(go, '📖', 'Rule sets', 'The regulations the checks read', '/rule-sets')
  for (const s of SETTINGS)
    if (owner || !s.owner)
      out.push({ group: 'Settings', icon: '⚙', title: s.title, sub: s.sub, settings: s.key })
  for (const c of sorted)
    add(
      'Engagements',
      '📁',
      c.name,
      [ENGAGEMENT_KIND_LABELS[c.kind], c.number].filter(Boolean).join(' · '),
      engagementPath(c.id)
    )
  for (const c of sorted) {
    add('Engagements', '💰', `${c.name} · Budget`, 'Engagement tab', engagementPath(c.id, 'budget'))
    add(
      'Engagements',
      '🎓',
      `${c.name} · Participants`,
      'Engagement tab',
      engagementPath(c.id, 'participants')
    )
    add('Engagements', '🗂', `${c.name} · Files`, 'Engagement tab', engagementPath(c.id, 'files'))
    add(
      'Engagements',
      '📊',
      `${c.name} · Final report`,
      'Engagement tab',
      engagementPath(c.id, 'report')
    )
  }
  for (const c of sorted)
    for (const r of [...c.reports].sort((a, b) => b.period.localeCompare(a.period)))
      if (r.period !== now)
        add(
          'Other months',
          '🗓',
          `${periodLabel(r.period)} · ${c.name}`,
          monthState(c, r.period, today).words,
          `/reports/${r.id}`
        )
  return out
}

/** Exact words only, as every search here: each word typed must be in the name or its second line. */
export function search(all: Found[], typed: string, most = 8): Found[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  return all
    .filter((f) => words.every((w) => `${f.title} ${f.sub}`.toLowerCase().includes(w)))
    .slice(0, most)
}
