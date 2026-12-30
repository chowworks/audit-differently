import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { useClerk, useUser } from '@clerk/clerk-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ENGAGEMENT_KIND_LABELS, ROLE_LABELS, type EngagementSummary, type Role } from '@ad/types'
import { useMemberships } from '@/auth/memberships'
import { Icon, type IconName } from '@/components/icons'
import { initials } from '@/lib/initials'
import { Mark } from '@/components/Mark'
import { Button, Chip, inputClass } from '@/components/ui'
import { useRole } from '@/hooks/useRole'
import { nextPeriod, periodLabel } from '@/lib/format'
import { FindAnything } from './FindAnything'
import { lastWorkspace, useNav } from './NavData'
import { roleIn } from '@/lib/auditor'
import {
  byWork,
  closingMonth,
  engagementPath,
  inMonth,
  landing,
  levelsFor,
  monthPath,
  monthsOf,
  monthState,
  prevPeriod,
  waitingOn,
  workspacePath,
  type EngagementTab,
  type WorkspaceTab,
} from './places'
import { useZoom } from './zoom'
import './header.css'

const LEVEL_NAMES = ['Your workspaces', 'Workspace', 'Engagement', 'Record']
/** The workspace pages that are one month's. Budgets is not: only its tracking by month is, with its own control. */
const JOBS: Partial<Record<WorkspaceTab, string>> = {
  close: 'Month End Close',
  files: 'Files',
}

type PopKey = 'workspaces' | 'engagements' | 'months' | 'me' | 'find'

/** One of the header's lists: closes on a press outside it, on Escape and when something in it is picked. */
export function Pop({
  onClose,
  children,
  className = '',
  label,
}: {
  onClose: () => void
  children: ReactNode
  className?: string
  label: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const down = (e: PointerEvent) => {
      // The button that opened it closes it itself.
      if (!ref.current?.parentElement?.contains(e.target as Node)) close.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        close.current()
        ref.current?.parentElement?.querySelector<HTMLElement>('[aria-expanded]')?.focus()
        return
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      if ((e.target as Element).closest?.('.nv-finder')) return
      const items = [
        ...(ref.current?.querySelectorAll<HTMLElement>('.nv-it, .nv-mc:not(:disabled)') ?? []),
      ]
      if (!items.length) return
      e.preventDefault()
      const at = items.indexOf(document.activeElement as HTMLElement)
      const d = e.key === 'ArrowDown' ? 1 : -1
      items[
        at < 0 ? (d > 0 ? 0 : items.length - 1) : (at + d + items.length) % items.length
      ]!.focus()
    }
    document.addEventListener('pointerdown', down)
    window.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down)
      window.removeEventListener('keydown', key, true)
    }
  }, [])
  // Kept inside the window, whatever it hangs from.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || window.innerWidth <= 760 || el.classList.contains('nv-pop-right')) return
    const over = el.getBoundingClientRect().right - window.innerWidth + 12
    if (over > 0) el.style.left = `${-over}px`
  }, [])
  return (
    <div ref={ref} className={`nv-pop ${className}`} role="group" aria-label={label}>
      {children}
    </div>
  )
}

/** The page's header: where you are as a path, the page's tabs, and Zoom out at the end of them. */
export function Header({ hdr }: { hdr: RefObject<HTMLElement> }) {
  const { place, role, engagements, toFile } = useNav()
  const memberships = useMemberships()
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const zoom = useZoom()
  const [pop, setPop] = useState<PopKey | null>(null)
  const [compact, setCompact] = useState(false)
  const narrow = useNarrow()
  const shut = useCallback(() => setPop(null), [])
  useEffect(() => setPop(null), [pathname, search])

  const all = useMemo(() => engagements ?? [], [engagements])
  const mine = useMemo(
    () => all.filter((c) => c.workspaceId === place.workspaceId),
    [all, place.workspaceId]
  )
  const engagement = all.find((c) => c.id === place.engagementId) ?? null
  const workspace = memberships.find((m) => m.workspaceId === place.workspaceId) ?? null
  const auditor = role === 'auditor'
  // Auditors have no Find anything: the final report's own search finds their transactions.
  const finds = role ? !auditor : memberships.some((m) => m.role !== 'auditor')
  const job = place.level !== 2 && place.tab ? JOBS[place.tab as WorkspaceTab] : undefined
  const monthly = !!job || (place.tab === 'months' && !!engagement && !auditor)
  const month = monthly ? (place.period ?? (job ? closingMonth(mine) : null)) : null

  // The month before and after this one, where there is one to open.
  const toPeriod = useCallback(
    (p: string) => (engagement ? monthPath(engagement, p) : `${pathname}?period=${p}`),
    [engagement, pathname]
  )
  const step = useMemo(() => {
    if (!month) return { back: null, on: null }
    const now = new Date().toISOString().slice(0, 7)
    const span = engagement ? monthsOf(engagement) : workspaceMonths(mine, now)
    const last = span && engagement ? (span.to < now ? span.to : lastStarted(engagement, now)) : now
    const back = prevPeriod(month)
    const on = nextPeriod(month)
    return {
      back: span && back >= span.from ? toPeriod(back) : null,
      on: span && on <= last ? toPeriod(on) : null,
    }
  }, [engagement, mine, month, toPeriod])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as Element | null)?.closest?.(
        'input, select, textarea, [contenteditable]'
      )
      const dialog = document.querySelector('[role="dialog"], dialog[open]')
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!dialog && finds) setPop('find')
        return
      }
      if (typing || dialog || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/' && finds) {
        e.preventDefault()
        setPop('find')
      } else if (e.key === '[' && step.back) zoom.go(step.back)
      else if (e.key === ']' && step.on) zoom.go(step.on)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, zoom, finds])

  useEffect(() => {
    const onScroll = () => setCompact(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const tabs = tabsFor(
    role,
    place.level,
    engagement,
    mine,
    place.workspaceId,
    toFile,
    place.level === 1 ? place.period : null
  )
  const levels = levelsFor(memberships, place.workspaceId)
  // Outside a workspace (Admin tools, Your workspaces) the account menu keeps the last workspace's pages.
  const menuWorkspace =
    place.workspaceId ??
    memberships.find((m) => m.workspaceId === lastWorkspace.get())?.workspaceId ??
    memberships[0]?.workspaceId ??
    null
  const menuRole = roleIn(memberships, menuWorkspace ?? undefined)

  const row = useRef<HTMLDivElement>(null)
  useFit(hdr, row, [pathname, search, engagement, workspace, compact, tabs.length])

  const segments: Segment[] = []
  if (place.other && !place.workspaceId)
    segments.push({
      key: 'other',
      label: place.section ?? 'Page',
      name: place.other,
      // An admin tool's name goes back up: to Admin tools, or from a workspace to Manage workspaces.
      to: place.section
        ? pathname.split('/').length > 3
          ? pathname.split('/').slice(0, 3).join('/')
          : '/admin'
        : undefined,
    })
  else if (place.level === 0)
    segments.push({ key: 'top', label: 'Top level', name: 'Your workspaces' })
  else {
    if (workspace)
      segments.push({
        key: 'workspaces',
        label: 'Workspace',
        name: workspace.workspaceName,
        list: memberships.length > 1,
      })
    // Always Workspace / Engagement / Month, each only where the page has one (owner's rule, 2026-12-29).
    if (place.other) segments.push({ key: 'other', label: 'Engagement', name: place.other })
    if (engagement)
      segments.push({
        key: 'engagements',
        label: 'Engagement',
        name: engagement.name,
        // Always a menu, with one engagement too: it has "See all" (owner's decision, 2026-12-29).
        list: true,
      })
    // A budget line's spend plan (#233), one record over the engagement's Budget tab.
    if (engagement && place.level === 3 && !place.reportId)
      segments.push({ key: 'plan', label: 'Page', name: 'Spend plan' })
    // On a phone the month page has its own month and arrows, right under the header.
    if (month && !(narrow && engagement))
      segments.push({ key: 'months', label: 'Month', name: periodLabel(month), list: true })
  }

  const openSettings = (key: string) => {
    const q = new URLSearchParams(search)
    q.set('settings', key)
    navigate({ pathname, search: `?${q}` })
  }

  return (
    <header ref={hdr} className={`nv-hdr ${compact ? 'nv-compact' : ''}`}>
      <div className="nv-row" ref={row}>
        <Link to="/overview" className="nv-brand" aria-label="Audit Differently, home">
          <Mark size={32} />
          <span className="nv-word">
            audit<i>/</i>differently
          </span>
        </Link>
        <nav className="nv-path" aria-label="Where you are">
          {segments.map((s, i) => {
            const last = i === segments.length - 1
            const words = (
              <>
                <span className="nv-lv">{s.label}</span>
                <span className="nv-nm">
                  <span title={s.name}>{s.name}</span>
                  {s.list && (
                    <i className="nv-tri" aria-hidden="true">
                      ▾
                    </i>
                  )}
                </span>
              </>
            )
            const key = s.key as PopKey
            return (
              <Frag key={s.key} month={s.key === 'months'}>
                {i > 0 && last && <span className="nv-brk" />}
                {i > 0 && (
                  <span className={`nv-sep ${last ? 'nv-sep-last' : ''}`} aria-hidden="true">
                    /
                  </span>
                )}
                {s.key === 'months' && <Step to={step.back} words="Previous month" sign="◀" />}
                <div
                  className={`nv-ps ${last ? 'nv-here' : 'nv-anc'} ${s.key === 'months' ? 'nv-ps-month' : ''}`}
                >
                  {s.list ? (
                    <button
                      type="button"
                      className="nv-seg"
                      aria-expanded={pop === key}
                      onClick={() => setPop(pop === key ? null : key)}
                    >
                      {words}
                    </button>
                  ) : s.to ? (
                    <Link to={s.to} className="nv-seg">
                      {words}
                    </Link>
                  ) : (
                    <span className="nv-seg">{words}</span>
                  )}
                  {s.key === 'workspaces' && role && (
                    <span className="nv-role">{ROLE_LABELS[role]}</span>
                  )}
                  {pop === key && key === 'workspaces' && (
                    <WorkspacesPop onClose={shut} here={place.workspaceId} all={all} />
                  )}
                  {pop === key && key === 'engagements' && engagement && (
                    <EngagementsPop
                      onClose={shut}
                      here={engagement}
                      list={mine}
                      role={role}
                      tab={place.tab as EngagementTab}
                      month={month}
                    />
                  )}
                  {pop === key && key === 'months' && month && (
                    <MonthsPop
                      onClose={shut}
                      title={engagement?.name ?? job ?? ''}
                      engagement={engagement}
                      list={mine}
                      month={month}
                      to={toPeriod}
                    />
                  )}
                </div>
                {s.key === 'months' && <Step to={step.on} words="Next month" sign="▶" />}
              </Frag>
            )
          })}
        </nav>
        <div className="nv-right">
          {finds && (
            <div className="nv-rel nv-find">
              <button
                type="button"
                className="nv-find-open"
                aria-label="Find anything"
                aria-expanded={pop === 'find'}
                onClick={() => setPop('find')}
              >
                <span aria-hidden="true">🔍</span>
                <span className="nv-find-words">Find anything</span>
                <kbd>⌘K</kbd>
              </button>
              {pop === 'find' && (
                <FindAnything
                  onClose={shut}
                  onSettings={openSettings}
                  workspace={
                    workspace ? { id: workspace.workspaceId, name: workspace.workspaceName } : null
                  }
                  role={role}
                />
              )}
            </div>
          )}
          {workspace && !auditor && (
            <button
              type="button"
              className="nv-ib"
              aria-label="Settings and Configuration Data"
              title="Settings and Configuration Data"
              onClick={() => openSettings('open')}
            >
              <Icon name="gear" />
            </button>
          )}
          <AccountButton
            open={pop === 'me'}
            toggle={() => setPop(pop === 'me' ? null : 'me')}
            onClose={shut}
            role={menuRole}
            workspaceId={menuWorkspace}
            engagements={
              menuWorkspace === place.workspaceId
                ? mine
                : all.filter((c) => c.workspaceId === menuWorkspace)
            }
            tab={place.level === 1 ? (place.tab as WorkspaceTab) : null}
            onSettings={
              place.workspaceId
                ? () => {
                    shut()
                    openSettings('open')
                  }
                : undefined
            }
          />
        </div>
      </div>
      <div className="nv-tabrow">
        {tabs.length > 0 && <Tabs tabs={tabs} current={place.tab} />}
        {levels.length > 1 && (
          <div className="nv-zctl">
            <button
              type="button"
              className="nv-zout"
              disabled={!zoom.canGoOut}
              onClick={zoom.out}
              aria-label="Zoom out one level"
            >
              <i aria-hidden="true">−</i>
              <span>Zoom out</span>
              <kbd>Esc</kbd>
            </button>
            <Gauge levels={levels} at={place.level} auditor={auditor} job={job} />
          </div>
        )}
      </div>
    </header>
  )
}

interface Segment {
  key: string
  label: string
  name: string
  list?: boolean
  /** A plain link instead of a menu (an admin tool goes back up to Admin tools). */
  to?: string
}

/** The month and its two arrows stay on one line; everything else in the path may wrap on a phone. */
function Frag({ month, children }: { month: boolean; children: ReactNode }) {
  return month ? <span className="nv-month">{children}</span> : <>{children}</>
}

function Step({ to, words, sign }: { to: string | null; words: string; sign: string }) {
  if (!to) return null
  return (
    <Link to={to} className="nv-ms" aria-label={words}>
      {sign}
    </Link>
  )
}

const workspaceMonths = (list: EngagementSummary[], now: string) => {
  const from = list
    .map((c) => monthsOf(c)?.from)
    .filter((p): p is string => !!p)
    .sort()[0]
  return { from: from && from < now ? from : now, to: now }
}
/** The last month to step to: the one running now, or a later one that was started already. */
const lastStarted = (c: EngagementSummary, now: string) =>
  c.reports.reduce((a, r) => (r.period > a ? r.period : a), now)

interface Tab {
  key: string
  to: string
  label: string
  n?: number
  /** An action waiting on this person: the red circle. */
  act?: boolean
  why?: string
}

function tabsFor(
  role: Role | null,
  level: number,
  c: EngagementSummary | null,
  mine: EngagementSummary[],
  workspaceId: string | null,
  toFile: number,
  /** The month Month End Close, Budgets and Files are on, kept between the three. */
  period: string | null
): Tab[] {
  if (!role || !workspaceId) return []
  if (level >= 2 && c) {
    const report: Tab = { key: 'report', to: engagementPath(c.id, 'report'), label: 'Final report' }
    if (role === 'auditor') return []
    const waits = waitingOn(c, role)
    const gaps = c.participantCount - c.participantsComplete
    return [
      { key: 'ready', to: engagementPath(c.id), label: 'Audit readiness' },
      { key: 'files', to: engagementPath(c.id, 'files'), label: 'Files' },
      { key: 'budget', to: engagementPath(c.id, 'budget'), label: 'Budget' },
      {
        key: 'participants',
        to: engagementPath(c.id, 'participants'),
        label: 'Participants',
        n: gaps,
        why: `${gaps} eligibility ${gaps === 1 ? 'file' : 'files'} to complete`,
      },
      {
        key: 'months',
        to: engagementPath(c.id, 'months'),
        label: 'Monthly Monitoring',
        n: waits,
        act: true,
        why: waitWords(waits, role),
      },
      report,
    ]
  }
  if (level < 1) return []
  if (role === 'auditor')
    return [{ key: 'home', to: workspacePath(workspaceId), label: 'Final reports' }]
  const file = `${toFile} emailed ${toFile === 1 ? 'document' : 'documents'} to file`
  if (role === 'bookkeeper')
    return [
      { key: 'engagements', to: workspacePath(workspaceId, 'engagements'), label: 'Engagements' },
      { key: 'budgets', to: workspacePath(workspaceId, 'budgets'), label: 'Budgets' },
      {
        key: 'emailed',
        to: workspacePath(workspaceId, 'emailed'),
        label: 'Emailed documents',
        n: toFile,
        act: true,
        why: file,
      },
    ]
  const waits = mine.reduce((n, e) => n + waitingOn(e, role), 0)
  const on = period ? `?period=${period}` : ''
  return [
    {
      key: 'home',
      to: workspacePath(workspaceId),
      label: 'Home',
      n: waits,
      act: true,
      why: waitWords(waits, role),
    },
    { key: 'engagements', to: workspacePath(workspaceId, 'engagements'), label: 'Engagements' },
    { key: 'close', to: workspacePath(workspaceId, 'close') + on, label: 'Month End Close' },
    { key: 'budgets', to: workspacePath(workspaceId, 'budgets'), label: 'Budgets' },
    {
      key: 'files',
      to: workspacePath(workspaceId, 'files') + on,
      label: 'Files',
      n: toFile,
      act: true,
      why: file,
    },
    { key: 'people', to: workspacePath(workspaceId, 'people'), label: 'People' },
  ]
}

/** What the red circle counts, said on hover and to a screen reader. */
export const waitWords = (n: number, role: Role | null) =>
  role === 'owner'
    ? `${n} ${n === 1 ? 'month' : 'months'} waiting for you to approve or sign`
    : `${n} ${n === 1 ? 'thing' : 'things'} for you to fix`

/** The page's tabs, the green line under them sliding to the one opened. */
function Tabs({ tabs, current }: { tabs: Tab[]; current: string | null }) {
  const nav = useRef<HTMLElement>(null)
  const [line, setLine] = useState<{ x: number; w: number } | null>(null)
  const measure = useCallback(() => {
    const t = nav.current?.querySelector<HTMLElement>('[aria-current="page"]')
    setLine(t ? { x: t.offsetLeft, w: t.offsetWidth } : null)
    const n = nav.current
    if (
      t &&
      n &&
      (t.offsetLeft < n.scrollLeft || t.offsetLeft + t.offsetWidth > n.scrollLeft + n.clientWidth)
    )
      n.scrollLeft = t.offsetLeft - 20
  }, [])
  const counts = tabs.map((t) => t.n ?? 0).join()
  useLayoutEffect(measure, [measure, current, counts, tabs.length])
  useEffect(() => {
    window.addEventListener('resize', measure)
    void document.fonts?.ready.then(measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure])
  return (
    <nav className="nv-tabs" aria-label="Pages" ref={nav}>
      {tabs.map((t) => (
        <Link
          key={t.key}
          to={t.to}
          className="nv-tab"
          aria-current={t.key === current ? 'page' : undefined}
          title={t.n ? t.why : undefined}
        >
          {t.label}
          {!!t.n && (
            <span className={`nv-n ${t.act ? 'nv-n-act' : ''}`}>
              <span aria-hidden="true">{t.n}</span>
              <span className="sr-only">, {t.why}</span>
            </span>
          )}
        </Link>
      ))}
      <span
        className="nv-sweep"
        aria-hidden="true"
        style={line ? { transform: `translateX(${line.x}px)`, width: line.w } : { width: 0 }}
      />
    </nav>
  )
}

/** One square per level, outermost first; the one you are on is green. */
function Gauge({
  levels,
  at,
  auditor,
  job,
}: {
  levels: number[]
  at: number
  auditor: boolean
  job?: string
}) {
  const i = levels.indexOf(at)
  const name =
    at === 2 && auditor ? 'Final report' : at === 3 && job ? 'Payroll match' : LEVEL_NAMES[at]
  const words = i > 0 ? `Level ${i} of ${levels.length - 1}: ${name}` : name
  return (
    <span className="nv-gauge" role="img" title={words} aria-label={words}>
      {levels.map((l, k) => (
        <i
          key={l}
          style={{ '--i': k } as React.CSSProperties}
          className={l === at ? 'nv-cur' : l > at ? 'nv-deep' : ''}
        />
      ))}
    </span>
  )
}

/**
 * Gives the path the room it needs, in this order: drop the wordmark, fold the finder, hide the role, then shorten long
 * names with "…"; the month is never cut.
 */
function useFit(
  hdr: RefObject<HTMLElement>,
  row: RefObject<HTMLDivElement>,
  deps: React.DependencyList
) {
  const fit = useCallback(() => {
    const h = hdr.current
    const path = row.current?.querySelector<HTMLElement>('.nv-path')
    if (!h || !path) return
    const steps = ['nv-f1', 'nv-f2', 'nv-f3', 'nv-f4']
    h.classList.add('nv-still')
    h.classList.remove(...steps, 'nv-t1')
    if (window.innerWidth > 760)
      for (const s of steps) {
        if (path.scrollWidth <= path.clientWidth + 1) break
        h.classList.add(s)
      }
    const tabs = h.querySelector<HTMLElement>('.nv-tabs')
    if (tabs && tabs.scrollWidth > tabs.clientWidth + 1) h.classList.add('nv-t1')
    void h.offsetWidth
    h.classList.remove('nv-still')
    document.documentElement.style.setProperty('--nv-h', `${h.offsetHeight}px`)
    // Its place on the page keeps the full height, so shrinking it moves nothing below.
    if (!h.classList.contains('nv-compact') && h.parentElement)
      h.parentElement.style.height = `${h.offsetHeight}px`
  }, [hdr, row])
  useLayoutEffect(fit, [fit, ...deps])
  useEffect(() => {
    window.addEventListener('resize', fit)
    void document.fonts?.ready.then(fit)
    return () => window.removeEventListener('resize', fit)
  }, [fit])
}

const PHONE = '(max-width: 760px)'
export function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => {
    const q = window.matchMedia(PHONE)
    const on = () => setNarrow(q.matches)
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
  }, [])
  return narrow
}

function WorkspacesPop({
  onClose,
  here,
  all,
}: {
  onClose: () => void
  here: string | null
  all: EngagementSummary[]
}) {
  const memberships = useMemberships()
  return (
    <Pop onClose={onClose} label="Your workspaces">
      <h4>Your workspaces</h4>
      <div className="nv-list">
        {memberships.map((m) => {
          const lands =
            m.role === 'owner'
              ? `Close ${periodLabel(closingMonth(all.filter((c) => c.workspaceId === m.workspaceId)))}`
              : m.role === 'bookkeeper'
                ? 'your engagements'
                : 'Final reports'
          return (
            <Link
              key={m.workspaceId}
              to={landing(m.workspaceId, m.role, all)}
              className="nv-it"
              aria-current={m.workspaceId === here || undefined}
              onClick={onClose}
            >
              <i className="nv-ini" aria-hidden="true">
                {initials(m.workspaceName)}
              </i>
              <span>
                <b>{m.workspaceName}</b>
                <small>Opens on {lands}</small>
              </span>
              <Chip tone="muted">{ROLE_LABELS[m.role]}</Chip>
            </Link>
          )
        })}
      </div>
      <div className="nv-foot">
        <Link to="/workspaces" onClick={onClose}>
          See all {memberships.length} →
        </Link>
      </div>
    </Pop>
  )
}

const DOT = {
  none: '',
  later: '',
  start: '',
  draft: 'nv-dot-warn',
  closed: 'nv-dot-ok',
  submitted: 'nv-dot-navy',
} as const

/** Another engagement: it stays on the same tab, and on the same month where its contract has it. */
function EngagementsPop({
  onClose,
  here,
  list,
  role,
  tab,
  month,
}: {
  onClose: () => void
  here: EngagementSummary
  list: EngagementSummary[]
  role: Role | null
  tab: EngagementTab
  month: string | null
}) {
  const [typed, setTyped] = useState('')
  const auditor = role === 'auditor'
  const q = typed.trim().toLowerCase()
  const shown = byWork(list, role).filter((c) =>
    `${c.name} ${c.number ?? ''} ${ENGAGEMENT_KIND_LABELS[c.kind]}`.toLowerCase().includes(q)
  )
  const to = (c: EngagementSummary) => {
    if (auditor) return engagementPath(c.id, 'report')
    if (!month) return engagementPath(c.id, tab)
    const span = monthsOf(c)
    if (!span) return engagementPath(c.id, 'months')
    return monthPath(c, month < span.from ? span.from : month > span.to ? span.to : month)
  }
  return (
    <Pop onClose={onClose} label="Engagements">
      <h4>
        {auditor
          ? 'Final reports'
          : month
            ? `Engagements · stays on ${periodLabel(month)}`
            : 'Engagements'}
      </h4>
      {list.length > 7 && (
        <input
          className={inputClass}
          autoFocus={window.matchMedia('(hover:hover)').matches}
          placeholder="Type part of a name"
          aria-label="Type part of an engagement name"
          autoComplete="off"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      )}
      <div className="nv-list">
        {shown.map((c) => {
          const state = !auditor && month ? monthState(c, month) : null
          return (
            <Link
              key={c.id}
              to={to(c)}
              className="nv-it"
              aria-current={c.id === here.id || undefined}
              onClick={onClose}
            >
              <span>
                <b>{c.name}</b>
                <small>{ENGAGEMENT_KIND_LABELS[c.kind]}</small>
              </span>
              {state && state.key !== 'none' && (
                <Chip tone="muted">
                  <i className={`nv-dot ${state.late ? 'nv-dot-bad' : DOT[state.key]}`} />
                  {state.words}
                </Chip>
              )}
            </Link>
          )
        })}
        {shown.length === 0 && <p className="nv-none">No engagement has that in its name.</p>}
      </div>
      <div className="nv-foot">
        <span>
          {list.length} in {here.workspaceName}
        </span>
        <Link
          to={workspacePath(here.workspaceId, auditor ? 'home' : 'engagements')}
          onClick={onClose}
        >
          See all →
        </Link>
      </div>
    </Pop>
  )
}

/** One year of months at a time, for an engagement or for the whole workspace. Also the month page's "All months". */
export function MonthGrid({
  engagement,
  list,
  month,
  to,
  onPick,
}: {
  engagement: EngagementSummary | null
  list: EngagementSummary[]
  month: string
  to: (period: string) => string
  onPick: (to: string) => void
}) {
  const now = new Date().toISOString().slice(0, 7)
  const span = engagement ? monthsOf(engagement) : workspaceMonths(list, now)
  const [year, setYear] = useState(Number((month || now).slice(0, 4)))
  if (!span) return null
  const first = Number(span.from.slice(0, 4))
  const last = Number(span.to.slice(0, 4))
  const cell = (p: string) => {
    if (p < span.from || p > span.to) return null
    if (engagement) {
      const s = monthState(engagement, p)
      return {
        words: s.words,
        dot: s.late ? 'nv-dot-bad' : DOT[s.key],
        ok: s.key !== 'later' && s.key !== 'none',
      }
    }
    const open = inMonth(list, p).filter(
      (c) => !c.reports.some((r) => r.period === p && r.status === 'submitted')
    )
    const late = open.some((c) => monthState(c, p).late)
    return open.length
      ? {
          words: late ? 'Overdue' : 'In progress',
          dot: late ? 'nv-dot-bad' : 'nv-dot-warn',
          ok: true,
        }
      : { words: 'Closed', dot: 'nv-dot-ok', ok: true }
  }
  return (
    <>
      <div className="nv-years" role="group" aria-label="Year">
        {Array.from({ length: last - first + 1 }, (_, i) => first + i).map((y) => (
          <button
            key={y}
            type="button"
            aria-current={y === year || undefined}
            onClick={() => setYear(y)}
          >
            {y}
          </button>
        ))}
      </div>
      <div className="nv-mg">
        {Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).map(
          (p) => {
            const c = cell(p)
            return (
              <button
                key={p}
                type="button"
                className="nv-mc"
                disabled={!c?.ok}
                aria-current={p === month || undefined}
                aria-label={`${periodLabel(p)}, ${c?.words ?? 'not in the contract'}`}
                onClick={() => onPick(to(p))}
              >
                {periodLabel(p).slice(0, 3)}
                <small>
                  {c ? (
                    <>
                      <i className={`nv-dot ${c.dot}`} />
                      {c.words.replace(' to close', '')}
                    </>
                  ) : (
                    '–'
                  )}
                </small>
              </button>
            )
          }
        )}
      </div>
    </>
  )
}

/** "All months", or the one chosen: for a page that is not one month's but can show one (Budgets). */
export function AllMonths({
  list,
  month,
  onPick,
}: {
  list: EngagementSummary[]
  /** Null: every month together. */
  month: string | null
  onPick: (period: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <span className="mf-all">
      <Button
        size="sm"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((on) => !on)}
      >
        {month ? periodLabel(month) : 'All months'} ▾
      </Button>
      {open && (
        <Pop onClose={() => setOpen(false)} label="Months" className="nv-pop-months">
          <button
            type="button"
            className="nv-it"
            aria-current={month ? undefined : true}
            onClick={() => {
              setOpen(false)
              onPick(null)
            }}
          >
            <b>All months</b>
          </button>
          <MonthGrid
            engagement={null}
            list={list}
            month={month ?? ''}
            to={(p) => p}
            onPick={(p) => {
              setOpen(false)
              onPick(p)
            }}
          />
        </Pop>
      )}
    </span>
  )
}

function MonthsPop({
  onClose,
  title,
  engagement,
  list,
  month,
  to,
}: {
  onClose: () => void
  title: string
  engagement: EngagementSummary | null
  list: EngagementSummary[]
  month: string
  to: (period: string) => string
}) {
  const zoom = useZoom()
  return (
    <Pop onClose={onClose} label="Months" className="nv-pop-months">
      <h4>{title}</h4>
      <MonthGrid
        engagement={engagement}
        list={list}
        month={month}
        to={to}
        onPick={(t) => {
          onClose()
          zoom.go(t)
        }}
      />
      <div className="nv-foot">
        <span>Keys: [ previous · ] next</span>
      </div>
    </Pop>
  )
}

/** The avatar and its menu: who you are, this workspace's pages, the shared references and Sign out. */
export function AccountButton({
  open,
  toggle,
  onClose,
  role,
  workspaceId,
  engagements,
  tab,
  onSettings,
}: {
  open: boolean
  toggle: () => void
  onClose: () => void
  role?: Role | null
  workspaceId?: string | null
  engagements?: EngagementSummary[]
  tab?: WorkspaceTab | null
  onSettings?: () => void
}) {
  const { user } = useUser()
  const { signOut } = useClerk()
  const { isAdmin } = useRole()
  const email = user?.primaryEmailAddress?.emailAddress ?? ''
  const name = user?.fullName || email
  const item = (icon: IconName, words: string, to: string, current = false, small?: string) => (
    <Link to={to} className="nv-it" aria-current={current || undefined} onClick={onClose}>
      <span className="nv-mic" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <span>
        {words}
        {small && <em>{small}</em>}
      </span>
    </Link>
  )
  return (
    <div className="nv-rel">
      <button
        type="button"
        className="nv-av"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={toggle}
        data-testid="account"
      >
        {user?.hasImage ? <img src={user.imageUrl} alt="" /> : initials(name) || 'A'}
      </button>
      {open && (
        <Pop onClose={onClose} label="Account" className="nv-pop-right nv-pop-me">
          <div className="nv-who">
            <b>{name}</b>
            <small>
              {email}
              {role ? ` · ${ROLE_LABELS[role]}` : ''}
            </small>
          </div>
          {workspaceId &&
            role === 'auditor' &&
            item('chart', 'Final reports', workspacePath(workspaceId), tab === 'home')}
          {workspaceId && role && role !== 'auditor' && (
            <>
              {role === 'owner' &&
                item(
                  'home',
                  'Home',
                  workspacePath(workspaceId),
                  tab === 'home',
                  `Close ${periodLabel(closingMonth(engagements ?? []))}`
                )}
              {role === 'bookkeeper' &&
                item(
                  'home',
                  'Home',
                  landing(workspaceId, role, engagements ?? []),
                  false,
                  'My Engagements'
                )}
              {role === 'owner' &&
                item(
                  'calendar',
                  'Month End Close',
                  workspacePath(workspaceId, 'close'),
                  tab === 'close'
                )}
              {item(
                'briefcase',
                'Engagements',
                workspacePath(workspaceId, 'engagements'),
                tab === 'engagements'
              )}
              {item('dollar', 'Budgets', workspacePath(workspaceId, 'budgets'), tab === 'budgets')}
              {role === 'owner' &&
                item('folder', 'Files', workspacePath(workspaceId, 'files'), tab === 'files')}
              {role === 'owner' &&
                item('people', 'People', workspacePath(workspaceId, 'people'), tab === 'people')}
              {role === 'bookkeeper' &&
                item(
                  'mail',
                  'Emailed documents',
                  workspacePath(workspaceId, 'emailed'),
                  tab === 'emailed'
                )}
              {onSettings ? (
                <button type="button" className="nv-it" onClick={onSettings}>
                  <span className="nv-mic" aria-hidden="true">
                    <Icon name="gear" />
                  </span>
                  <span>Settings and Configuration Data</span>
                </button>
              ) : (
                item(
                  'gear',
                  'Settings and Configuration Data',
                  `${workspacePath(workspaceId)}?settings=open`
                )
              )}
            </>
          )}
          {isAdmin && <div className="nv-group">{item('wrench', 'Admin tools', '/admin')}</div>}
          <div className="nv-foot">
            <a href="/release-notes/">Release notes</a>
            <button type="button" className="nv-lk" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </Pop>
      )}
    </div>
  )
}
