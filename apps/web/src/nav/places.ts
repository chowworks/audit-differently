// Where a page is in the app: its workspace, its engagement, its month, and how deep it is. Pure, so the header, the
// zoom and their tests read the same map of addresses.
import type { EngagementSummary, ReportSummary, Role } from '@ad/types'
import type { Memberships } from '@/lib/auditor'
import { nextPeriod } from '@/lib/format'
import { recordedIn } from '@/lib/workflow'

export type WorkspaceTab =
  'home' | 'engagements' | 'close' | 'budgets' | 'files' | 'people' | 'emailed'
export type EngagementTab = 'ready' | 'files' | 'budget' | 'participants' | 'months' | 'report'

/** How deep a page is: your workspaces, a workspace, an engagement (its months included), one record of it. */
export type Level = 0 | 1 | 2 | 3

export interface Place {
  level: Level
  workspaceId: string | null
  engagementId: string | null
  /** The month open (YYYY-MM): an engagement's, or the one a workspace page is on. */
  period: string | null
  reportId: string | null
  tab: WorkspaceTab | EngagementTab | null
  /** A page outside any workspace (rule sets, Admin tools), by its name. */
  other: string | null
  /** What `other` is a part of: "Admin tools" on each tool's page (Chow, 2026-12-29: "Admin tools: Rule sets"). */
  section: string | null
  /** The page a page outside any workspace is inside, where Zoom out goes: a monitor's list (#237). */
  under: string | null
}

const NOWHERE: Place = {
  level: 0,
  workspaceId: null,
  engagementId: null,
  period: null,
  reportId: null,
  tab: null,
  other: null,
  section: null,
  under: null,
}

const WORKSPACE_TABS: Record<string, WorkspaceTab> = {
  '': 'home',
  engagements: 'engagements',
  close: 'close',
  budgets: 'budgets',
  files: 'files',
  people: 'people',
  emailed: 'emailed',
}
const ENGAGEMENT_TABS: Record<string, EngagementTab> = {
  '': 'ready',
  files: 'files',
  budget: 'budget',
  participants: 'participants',
  months: 'months',
  report: 'report',
}
/** Admin tools' pages by address, each with the name the header and its tile give it. */
export const ADMIN_TOOLS: [string, string][] = [
  ['/admin/admins', 'Manage admins'],
  ['/admin/workspaces', 'Manage workspaces'],
  ['/admin/email', 'Email administration'],
  ['/admin/matching', 'File Matching'],
  ['/admin/settings', 'System settings'],
  ['/admin/history', 'Admin change history'],
  ['/admin/rule-sets', 'Rule sets'],
]
export const adminToolTitle = (to: string) => ADMIN_TOOLS.find(([p]) => p === to)?.[1] ?? to

const OTHERS: [string, string][] = [
  ['/rule-sets', 'Rule sets'],
  ['/admin', 'Admin tools'],
  ['/contact', 'Contact'],
  ['/monitor', 'Engagements you monitor'],
]

export const engagementPath = (id: string, tab: EngagementTab = 'ready') =>
  tab === 'ready' ? `/engagements/${id}` : `/engagements/${id}/${tab}`
export const workspacePath = (id: string, tab: WorkspaceTab = 'home') =>
  tab === 'home' ? `/workspaces/${id}` : `/workspaces/${id}/${tab}`
/** A month's own page once it is started; before that, the engagement's months at that month. */
export const monthPath = (c: Pick<EngagementSummary, 'id' | 'reports'>, period: string) => {
  const r = c.reports.find((x) => x.period === period)
  return r ? `/reports/${r.id}` : `/engagements/${c.id}/months?period=${period}`
}

/** The place an address names. A month's address names its report alone, so its engagement is looked up. */
export function placeOf(pathname: string, search: string, engagements: EngagementSummary[]): Place {
  const [, root, id, sub = ''] = pathname.split('/')
  const query = new URLSearchParams(search)
  if (root === 'workspaces')
    return id
      ? {
          ...NOWHERE,
          level: query.get('view') ? 3 : 1,
          workspaceId: id,
          tab: WORKSPACE_TABS[sub] ?? null,
          period: query.get('period'),
        }
      : NOWHERE
  if (root === 'engagements' && id === 'new')
    return { ...NOWHERE, level: 2, workspaceId: query.get('workspace'), other: 'New engagement' }
  if (root === 'engagements' && id) {
    const c = engagements.find((e) => e.id === id)
    return {
      ...NOWHERE,
      level: 2,
      workspaceId: c?.workspaceId ?? null,
      engagementId: id,
      tab: ENGAGEMENT_TABS[sub] ?? null,
      period: sub === 'months' ? query.get('period') : null,
    }
  }
  if (root === 'reports' && id) {
    const c = engagements.find((e) => e.reports.some((r) => r.id === id))
    return {
      ...NOWHERE,
      level: sub === 'form' ? 3 : 2,
      workspaceId: c?.workspaceId ?? null,
      engagementId: c?.id ?? null,
      period: c?.reports.find((r) => r.id === id)?.period ?? null,
      reportId: id,
      tab: 'months',
    }
  }
  const tool = ADMIN_TOOLS.find(([p]) => pathname === p || pathname.startsWith(`${p}/`))
  if (tool) return { ...NOWHERE, other: tool[1], section: 'Admin tools' }
  return {
    ...NOWHERE,
    other: OTHERS.find(([p]) => pathname.startsWith(p))?.[1] ?? null,
    under: root === 'monitor' && id ? '/monitor' : null,
  }
}

/**
 * Whether Zoom out may come back to this page as where the person was at its level. Not a page outside any workspace
 * but the top ones: coming back to a monitor's or an admin's page sent Zoom out back and forth.
 */
export const remembers = (p: Place) =>
  (!!p.workspaceId || p.level === 0) && (!p.other || !!p.workspaceId)

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const monthOf = (iso: string) => iso.slice(0, 7)
export const prevPeriod = (p: string) => {
  const [y, m] = p.split('-').map(Number) as [number, number]
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

/** An engagement's first and last month: its contract's, widened by a month started outside it. Null without dates. */
export function monthsOf(
  c: Pick<EngagementSummary, 'periodStart' | 'periodEnd' | 'reports'>
): { from: string; to: string } | null {
  const periods = c.reports.map((r) => r.period)
  const from = [...(c.periodStart ? [monthOf(c.periodStart)] : []), ...periods].sort()[0]
  const to = [...(c.periodEnd ? [monthOf(c.periodEnd)] : []), ...periods].sort().pop()
  return from && to ? { from, to } : null
}

/** Every month from `from` to `to`, in order. */
export function periodsBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let p = from; p <= to && out.length < 240; p = nextPeriod(p)) out.push(p)
  return out
}

/**
 * The month an engagement's Monthly Monitoring opens on: the oldest one still open, else the next to start, else its
 * last. Null when no month can exist (no contract dates).
 */
export function currentMonth(c: EngagementSummary, today = new Date()): string | null {
  const span = monthsOf(c)
  if (!span) return null
  const open = c.reports
    .filter((r) => r.status !== 'submitted')
    .map((r) => r.period)
    .sort()[0]
  if (open) return open
  const started = new Set(c.reports.map((r) => r.period))
  const now = ymd(today).slice(0, 7)
  // The months that have ended come first; the one running now can be started too.
  const next = periodsBetween(span.from, span.to).find((p) => p <= now && !started.has(p))
  return (
    next ??
    c.reports
      .map((r) => r.period)
      .sort()
      .pop() ??
    span.from
  )
}

/** Whether the engagement has work this month: it is awarded or active, and its contract covers the month. */
export const runsIn = (c: EngagementSummary, period: string) => {
  const span = monthsOf(c)
  return !!span && c.status !== 'lost' && period >= span.from && period <= span.to
}

/** When a month's report is due: its own date once started, else the engagement's day of the next month. */
export const dueOf = (c: EngagementSummary, period: string): string =>
  c.reports.find((r) => r.period === period)?.dueDate.slice(0, 10) ??
  `${nextPeriod(period)}-${String(c.reportDueDay ?? 12).padStart(2, '0')}`

/**
 * The month a workspace is closing: it stays on a month until every report for it is submitted or its due date has
 * passed, then moves to the next one, never past the month running now.
 */
export function closingMonth(engagements: EngagementSummary[], today = new Date()): string {
  const day = ymd(today)
  const now = day.slice(0, 7)
  const last = prevPeriod(now)
  const open = engagements.some(
    (c) => works(c) && runsIn(c, last) && !submittedIn(c, last) && dueOf(c, last) >= day
  )
  return open ? last : now
}
const works = (c: EngagementSummary) => c.status === 'active' || c.status === 'awarded'
const submittedIn = (c: EngagementSummary, period: string) =>
  c.reports.some((r) => r.period === period && r.status === 'submitted')

/** Its started months not submitted yet. */
const unsubmittedOf = (c: EngagementSummary) =>
  c.reports.filter((r) => r.status !== 'submitted').map((r) => r.period)

/** Whether a month of it is open, or could be started by now. */
const hasWork = (c: EngagementSummary, today: Date) => {
  const span = monthsOf(c)
  const now = ymd(today).slice(0, 7)
  return (
    unsubmittedOf(c).length > 0 ||
    (!!span && periodsBetween(span.from, span.to).some((p) => p <= now && !submittedIn(c, p)))
  )
}

/** Every engagement with work in this month: its contract covers it, or the month was started. */
export const inMonth = (engagements: EngagementSummary[], period: string) =>
  engagements.filter(
    (c) => c.reports.some((r) => r.period === period) || (works(c) && runsIn(c, period))
  )

/** The other months still open beside the one being closed: earlier ones not all submitted, later ones already begun. */
export function otherOpenMonths(
  engagements: EngagementSummary[],
  period: string,
  today = new Date()
): string[] {
  const now = ymd(today).slice(0, 7)
  // A month reopened after its engagement ended is still to submit; only an awarded or active one has months to start.
  const first = engagements
    .flatMap((c) => [works(c) ? monthsOf(c)?.from : undefined, ...unsubmittedOf(c)])
    .filter((p): p is string => !!p)
    .sort()[0]
  if (!first) return []
  return periodsBetween(first, now).filter(
    (p) =>
      p !== period &&
      engagements.some(
        (c) => unsubmittedOf(c).includes(p) || (works(c) && runsIn(c, p) && !submittedIn(c, p))
      )
  )
}

export type MonthState = {
  key: 'none' | 'later' | 'start' | 'draft' | 'closed' | 'submitted'
  words: string
  late: boolean
  report: ReportSummary | null
}

/** One month of an engagement in a word or two, as the pickers and the lists say it. */
export function monthState(c: EngagementSummary, period: string, today = new Date()): MonthState {
  const report = c.reports.find((r) => r.period === period) ?? null
  const day = ymd(today)
  if (!report) {
    if (!runsIn(c, period))
      return { key: 'none', words: 'Not in the contract', late: false, report }
    return period > day.slice(0, 7)
      ? { key: 'later', words: 'Not started', late: false, report }
      : { key: 'start', words: 'Not started', late: false, report }
  }
  if (report.status === 'submitted')
    return { key: 'submitted', words: 'Submitted', late: false, report }
  const late = report.dueDate.slice(0, 10) < day
  if (report.status === 'closed') return { key: 'closed', words: 'Approved', late, report }
  return {
    key: 'draft',
    words: report.openBlockers
      ? `${report.openBlockers} to fix`
      : recordedIn(report)
        ? 'Ready to close'
        : 'Nothing recorded',
    late,
    report,
  }
}

/** A draft month with something recorded and nothing that blocks it: an owner may approve its closing. */
export const readyToClose = (r: ReportSummary) =>
  r.status === 'draft' && recordedIn(r) > 0 && r.openBlockers === 0

/** What waits on this person in an engagement's months: an owner's approvals and signatures, a bookkeeper's fixes. */
export function waitingOn(c: EngagementSummary, role: Role | null): number {
  const open = c.reports.filter((r) => r.status !== 'submitted')
  if (role === 'owner') return open.filter((r) => readyToClose(r) || r.status === 'closed').length
  if (role === 'bookkeeper') return open.reduce((n, r) => n + r.openBlockers + r.openAttention, 0)
  return 0
}

/** Engagements in the order a person works them: what waits on them first, then by name. */
export const byWork = (list: EngagementSummary[], role: Role | null) =>
  [...list].sort(
    (a, b) => waitingOn(b, role) - waitingOn(a, role) || a.name.localeCompare(b.name, 'en')
  )

/** The engagements being worked now, for the tabs over a month and a bookkeeper's landing. */
export const activeIn = (list: EngagementSummary[], workspaceId: string) =>
  list.filter(
    (c) =>
      c.workspaceId === workspaceId &&
      (c.status === 'active' || c.status === 'awarded') &&
      monthsOf(c) !== null
  )

/**
 * Where a person lands in a workspace. An owner: its Home. A bookkeeper: the month of the first engagement that needs
 * work, or the engagements while there is none. An auditor: the final reports, or the one there is.
 */
export function landing(
  workspaceId: string,
  role: Role | null,
  engagements: EngagementSummary[],
  today = new Date()
): string {
  const mine = engagements.filter((c) => c.workspaceId === workspaceId)
  if (role === 'auditor' && mine.length === 1) return engagementPath(mine[0]!.id, 'report')
  if (role === 'bookkeeper') {
    const first = byWork(
      activeIn(mine, workspaceId).filter((c) => hasWork(c, today)),
      role
    )[0]
    const period = first && currentMonth(first, today)
    return first && period ? monthPath(first, period) : workspacePath(workspaceId, 'engagements')
  }
  return workspacePath(workspaceId)
}

/** The levels this person has, outermost first: one workspace has no list of workspaces. */
export function levelsFor(memberships: Memberships, workspaceId: string | null): Level[] {
  const role = memberships.find((m) => m.workspaceId === workspaceId)?.role
  return ([0, 1, 2, 3] as Level[]).filter(
    (l) => !(l === 0 && memberships.length === 1) && !(l === 3 && role === 'auditor')
  )
}

/** The page one level out from here, or null at the top. */
export function outOf(p: Place, memberships: Memberships): string | null {
  const levels = levelsFor(memberships, p.workspaceId)
  if (p.under) return p.under
  if (p.other && !p.workspaceId) return '/overview'
  // A match in Month End Close is over the workspace, not over a month.
  const up = levels.filter((l) => l < p.level && !(l === 2 && p.level === 3 && !p.reportId)).pop()
  if (up === undefined) return null
  if (up === 0) return '/workspaces'
  if (up === 2) return `/reports/${p.reportId}`
  if (!p.workspaceId) return '/workspaces'
  if (p.level === 3)
    return `${workspacePath(p.workspaceId, p.tab as WorkspaceTab)}${p.period ? `?period=${p.period}` : ''}`
  const role = memberships.find((m) => m.workspaceId === p.workspaceId)?.role
  return role === 'bookkeeper'
    ? workspacePath(p.workspaceId, 'engagements')
    : workspacePath(p.workspaceId)
}
