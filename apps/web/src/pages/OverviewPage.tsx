import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ENGAGEMENT_KINDS,
  ENGAGEMENT_KIND_LABELS,
  type EngagementSummary,
  type ForecastWatch,
} from '@ad/types'
import { useMemberships } from '@/auth/memberships'
import { useSession } from '@/auth/session'
import { auditorOnly, auditsIn } from '@/lib/auditor'
import { useLoad } from '@/hooks/useApi'
import { money, periodLabel, shortDate } from '@/lib/format'
import { daysUntil, nextDue, workflow } from '@/lib/workflow'
import {
  DUE_DAYS,
  TILE_LABELS,
  filterPortfolio,
  missingOf,
  onTile,
  type PortfolioFilter,
  type TileKey,
} from '@/lib/portfolio'
import { Card, Chip, Empty, ErrorNote, Tile } from '@/components/ui'
import { EngagementCard } from '@/components/EngagementCard'
import { CheerCard, HandCard } from '@/components/HandCard'
import { ForecastChip } from '@/components/ForecastChip'
import { Icon, type IconName } from '@/components/icons'
import { burnRateTo } from '@/lib/funds'

/** By the clock on this person's machine. */
const greeting = (d: Date) => {
  const h = d.getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

/** The Overview's shortcuts, under the greeting. */
const SHORTCUTS: {
  to: string
  icon: IconName
  title: string
  text: string
  create?: boolean
}[] = [
  {
    to: '/awards',
    icon: 'clipboard',
    title: 'Award list',
    text: 'Every award, its status and dates',
  },
  {
    to: '/burn-rate',
    icon: 'chart',
    title: 'Burn rate and forecast',
    text: 'Spending against budget, every award',
  },
  {
    to: '/engagements/new',
    icon: 'plus',
    title: 'Add Engagement',
    text: 'Start a new award or proposal',
    create: true,
  },
]

/** Across every engagement: what is due, what is missing, and where each one stands in its eight steps. */
export function OverviewPage() {
  const { displayName, email } = useSession()
  const { data, error, loading, reload } = useLoad<EngagementSummary[]>('/engagements')
  const [filter, setFilter] = useState<PortfolioFilter>({ award: '', accountant: '' })
  const today = new Date()
  const engagements = data ?? []
  // An auditor sees the final report, never the work before it (#186): what is due, missing or blocking is the
  // team's, so it counts only the engagements of workspaces the person works in.
  const memberships = useMemberships()
  const onlyAudits = auditorOnly(memberships)
  const working = engagements.filter((c) => !auditsIn(memberships, c.workspaceId))
  const workspaces = new Set(engagements.map((c) => c.workspaceId)).size
  const flows = working.map((c) => ({ c, w: workflow(c, null, today) }))
  const active = engagements.filter(
    (c) => !c.periodEnd || c.periodEnd >= today.toISOString()
  ).length

  const due = working
    .map((c) => ({ c, d: nextDue(c, today) }))
    .filter((x): x is { c: EngagementSummary; d: NonNullable<ReturnType<typeof nextDue>> } => !!x.d)
    .sort((a, b) => a.d.dueDate.localeCompare(b.d.dueDate))
  // The portfolio tiles (#89): the team's awards, narrowed by the filters; each tile opens its list.
  const picked = filterPortfolio(working, filter)
  const ctx = { today, me: email, accountant: filter.accountant }
  const count = (k: TileKey) => picked.filter((c) => onTile(k, c, ctx)).length
  const tileTo = (k: TileKey) =>
    `/awards?${new URLSearchParams({ tile: k, ...(filter.award && { award: filter.award }), ...(filter.accountant && { accountant: filter.accountant }) })}`
  const pickedDue = due.filter(
    (x) => picked.includes(x.c) && daysUntil(x.d.dueDate, today) <= DUE_DAYS
  )
  const missing = picked.reduce((t, c) => t + missingOf(c, today), 0)
  const accountants = [
    ...new Map(
      working.flatMap((c) => (c.accountant ? [[c.accountant.id, c.accountant]] : []))
    ).values(),
  ].sort((a, b) => a.email.localeCompare(b.email))
  // Audit readiness of the awards the filters pick, as the tiles beside it count them.
  const pickedFlows = flows.filter((f) => picked.includes(f.c))
  const readiness = pickedFlows.length
    ? Math.round(pickedFlows.reduce((t, f) => t + f.w.readiness.pct, 0) / pickedFlows.length)
    : 0

  // Records to check: the first missing records of each engagement's current step, and months that block.
  const toCheck = flows.flatMap(({ c, w }) => {
    const items: { key: string; label: string; note: string; href: string; bad: boolean }[] = []
    const seen = new Set<string>()
    for (const r of w.current.records.filter((r) => !r.done).slice(0, 2)) {
      seen.add(r.key)
      items.push({
        key: `${c.id}:${r.key}`,
        label: r.task,
        note: `${c.name}${r.note ? ` · ${r.note}` : ''}`,
        href: r.href ?? `/engagements/${c.id}`,
        bad: !!r.note?.includes('blocking'),
      })
    }
    for (const r of c.reports.filter((r) => r.openBlockers > 0 && !seen.has(`ledger:${r.period}`)))
      items.push({
        key: `${c.id}:${r.id}`,
        label: `${periodLabel(r.period)} has ${r.openBlockers} blocking check${r.openBlockers === 1 ? '' : 's'}`,
        note: c.name,
        href: `/reports/${r.id}`,
        bad: true,
      })
    return items
  })

  return (
    <>
      <div className="ad-head">
        <div>
          <p className="ad-eyebrow">
            {today.toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric',
            })}
          </p>
          <h1 className="ad-h1">
            {greeting(today)}, {displayName.split(' ')[0]}
          </h1>
          <p className="ad-sub">
            {onlyAudits
              ? 'The months each team has submitted, and the records they cite.'
              : toCheck.length === 0
                ? 'Your records are in good shape. Nothing is waiting on you.'
                : `${toCheck.length} record${toCheck.length === 1 ? '' : 's'} to look at before the next report.`}
          </p>
        </div>
      </div>
      {!onlyAudits && (
        // Where to go from here (#90): the award list, the burn rate across awards, and a new engagement.
        <nav className="ad-shortcuts" aria-label="Shortcuts">
          {SHORTCUTS.map((s) => (
            <Link
              key={s.to}
              // The burn rate opens with the filters picked here (#90): the award's own, or every award.
              to={s.to === '/burn-rate' ? burnRateTo(filter.award, filter.accountant) : s.to}
              className={`ad-tile ad-tile-link ad-shortcut ${s.create ? 'ad-shortcut-create' : ''}`}
            >
              <span className="ad-shortcut-icon">
                <Icon name={s.icon} />
              </span>
              <span>
                <b>{s.title}</b>
                <span className="ad-shortcut-text">{s.text}</span>
              </span>
            </Link>
          ))}
        </nav>
      )}
      <ErrorNote message={error} />
      {loading && !data && <Empty>Loading…</Empty>}

      {onlyAudits ? (
        <div className="ad-tiles">
          <Tile
            label="Active engagements"
            value={active}
            note={workspaces > 1 ? `${workspaces} workspaces` : engagements[0]?.workspaceName}
          />
        </div>
      ) : (
        <>
          <p className="ad-eyebrow">Awards by state</p>
          {/* The filters narrow every tile and card below them. */}
          <div className="ad-filters mb-4">
            <label>
              Award Name
              <select
                className="ad-input ad-select"
                value={filter.award}
                onChange={(e) => setFilter({ ...filter, award: e.target.value })}
              >
                <option value="">Every award</option>
                {working.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.number ?? 'no ID'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Accountant
              <select
                className="ad-input ad-select"
                value={filter.accountant}
                onChange={(e) => setFilter({ ...filter, accountant: e.target.value })}
              >
                <option value="">Every Accountant</option>
                <option value="none">Unassigned</option>
                {accountants.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.email}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="ad-btn-quiet"
              onClick={reload}
              title="Count every tile again"
            >
              ↻ Refresh
            </button>
          </div>
          <div className="ad-tiles ad-tiles-5">
            <Tile
              label={TILE_LABELS.application}
              value={count('application')}
              note="Proposals sent"
              to={tileTo('application')}
            />
            <Tile
              label={TILE_LABELS.active}
              value={count('active')}
              note="Open for spending"
              to={tileTo('active')}
            />
            <Tile
              label={TILE_LABELS.expired}
              value={count('expired')}
              note="Past their end date"
              to={tileTo('expired')}
            />
            <Tile
              label={TILE_LABELS.lost}
              value={count('lost')}
              note="Not funded"
              to={tileTo('lost')}
            />
            <Tile
              label={TILE_LABELS.budgets}
              value={count('budgets')}
              note="Awarded, no approved budget yet"
              to={tileTo('budgets')}
            />
          </div>
          <p className="ad-eyebrow">Your work</p>
          <div className="ad-tiles ad-tiles-5">
            <Tile
              label={TILE_LABELS.managed}
              value={count('managed')}
              note={
                filter.accountant === 'none'
                  ? 'Unassigned'
                  : filter.accountant
                    ? accountants.find((a) => a.id === filter.accountant)?.email
                    : 'Yours, and unassigned ones'
              }
              to={tileTo('managed')}
            />
            <Tile
              label={TILE_LABELS.due}
              value={pickedDue.length}
              note={
                pickedDue[0]
                  ? `${periodLabel(pickedDue[0].d.period)} due ${shortDate(pickedDue[0].d.dueDate)}`
                  : `Nothing due in the next ${DUE_DAYS} days`
              }
              warn={pickedDue.some((x) => daysUntil(x.d.dueDate, today) < 0)}
              to={tileTo('due')}
            />
            <Tile
              label={TILE_LABELS.missing}
              value={count('missing')}
              note={`${missing} record${missing === 1 ? '' : 's'} not on file yet`}
              to={tileTo('missing')}
            />
            <Tile
              label="Audit readiness"
              value={`${readiness}%`}
              progress={readiness}
              note="Records on file over records the audit asks for"
            />
            <CheerCard lead="A little progress, a lot less stress.">
              Keep your records up to date as you go. Future you will thank you.
            </CheerCard>
          </div>
        </>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="grid content-start gap-4 lg:col-span-3">
          <p className="ad-eyebrow !mb-0">Your portfolio</p>
          {ENGAGEMENT_KINDS.filter((k) => engagements.some((c) => c.kind === k)).map((k) => {
            const group = engagements.filter((c) => c.kind === k)
            const live = group.filter(
              (c) => !c.periodEnd || c.periodEnd >= today.toISOString()
            ).length
            return (
              <div key={k} className="grid gap-4">
                <div className="ad-head !mb-0 !items-end">
                  <h2 className="ad-card-title">
                    {ENGAGEMENT_KIND_LABELS[k]}
                    {group.length === 1 ? '' : 's'}
                  </h2>
                  <span className="text-sm text-soft">
                    {live} active{group.length > live ? ` · ${group.length - live} ended` : ''}
                  </span>
                </div>
                {group.map((c) => (
                  <EngagementCard
                    key={c.id}
                    c={c}
                    showWorkspace
                    audit={auditsIn(memberships, c.workspaceId)}
                  />
                ))}
              </div>
            )
          })}
          {data?.length === 0 && (
            <Empty>Nothing tracked yet. Set up the first award from its letter.</Empty>
          )}
        </div>

        <div className="grid content-start gap-4 lg:col-span-2">
          {/* The same two header rows as "Your portfolio", kept but hidden, so the first cards start level. */}
          <p className="ad-eyebrow !mb-0 invisible hidden lg:block" aria-hidden="true">
            Don't miss a date
          </p>
          <div className="ad-head !mb-0 !items-end invisible hidden lg:flex" aria-hidden="true">
            <h2 className="ad-card-title">Coming up</h2>
          </div>
          {onlyAudits ? (
            <HandCard lead="What you see here.">
              <p>
                Each engagement's submitted months: the report the team sent the funder, its
                expenses and payroll, and the proof behind them. A month the team reopens to correct
                shows again once it is submitted.
              </p>
            </HandCard>
          ) : (
            <>
              <Card eyebrow="Don't miss a date" title="Coming up">
                {due.length === 0 && <Empty>Nothing due.</Empty>}
                <ul className="ad-rows">
                  {due.slice(0, 5).map(({ c, d }) => {
                    const days = daysUntil(d.dueDate, today)
                    const when = new Date(d.dueDate)
                    return (
                      <li key={`${c.id}:${d.period}`} className="ad-row">
                        <span className="ad-date">
                          <b>{when.getUTCDate()}</b>
                          <span>
                            {when.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}
                          </span>
                        </span>
                        <span className="ad-row-main">
                          <b>
                            <Link
                              to={d.report ? `/reports/${d.report.id}` : `/engagements/${c.id}`}
                            >
                              Monthly financial report · {periodLabel(d.period)}
                            </Link>
                          </b>
                          <span>
                            {c.name} ·{' '}
                            {days < 0
                              ? `${-days} days late`
                              : days === 0
                                ? 'due today'
                                : `due in ${days} day${days === 1 ? '' : 's'}`}
                            {d.report?.status === 'draft' && d.report.openBlockers > 0
                              ? ` · ${d.report.openBlockers} blocking`
                              : ''}
                          </span>
                        </span>
                        {days <= 7 && (
                          <Chip tone={days < 0 ? 'danger' : 'warn'}>
                            {days < 0 ? 'late' : 'soon'}
                          </Chip>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </Card>

              <Card
                eyebrow="Stay audit-ready"
                title="Records to check"
                aside={
                  toCheck.length > 0 && (
                    <Chip tone={toCheck.some((t) => t.bad) ? 'danger' : 'warn'}>
                      {toCheck.length}
                    </Chip>
                  )
                }
              >
                {toCheck.length === 0 && (
                  <Empty>Everything the audit asks for so far is on file.</Empty>
                )}
                <ul className="ad-rows">
                  {toCheck.slice(0, 6).map((t) => (
                    <li key={t.key} className="ad-row">
                      <span className={`ad-check-dot ${t.bad ? 'bad' : ''}`} aria-hidden="true">
                        !
                      </span>
                      <span className="ad-row-main">
                        <b>
                          <Link to={t.href}>{t.label}</Link>
                        </b>
                        <span>{t.note}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>

              <ForecastsToWatch />

              <HandCard lead="Your records, one step at a time.">
                <p>
                  Each engagement walks the same eight steps, from the proposal to the final audit.
                  The next step is always marked, and the audit package builds itself from what you
                  save along the way.
                </p>
              </HandCard>
            </>
          )}
        </div>
      </div>
    </>
  )
}

/**
 * Awards projected to run out or underspend (#97), each linking to its forecast page. Owners and bookkeepers only: the
 * list is empty for an auditor, and the card is not shown then.
 */
function ForecastsToWatch() {
  const { data } = useLoad<ForecastWatch[]>('/forecasts')
  if (!data?.length) return null
  const watch = data.filter(
    (w) =>
      !w.notReady &&
      (w.firstOut || w.firstUnder || w.total.status === 'over' || w.total.status === 'under')
  )
  const early = data.filter((w) => w.notReady === 'too-few')
  return (
    <Card
      title="Forecasts to watch"
      aside={
        watch.length > 0 && (
          <Chip tone={watch.some((w) => w.firstOut) ? 'danger' : 'warn'}>{watch.length}</Chip>
        )
      }
    >
      {watch.length === 0 && <Empty>No award is projected to run out or underspend.</Empty>}
      <ul className="ad-rows">
        {watch.map((w) => (
          <li key={w.engagementId} className="ad-row">
            <span className="ad-row-main">
              <b>
                <Link to={`/engagements/${w.engagementId}/forecast`}>{w.name}</Link>
              </b>
              <span>
                {w.firstOut
                  ? `${w.firstOut.name} runs out ${periodLabel(w.firstOut.runsOut)}`
                  : w.total.status === 'over'
                    ? `Projected ${money(-(w.total.left ?? 0))} over at the end`
                    : w.total.status === 'under'
                      ? `Projected ${money(w.total.left ?? 0)} left at the end`
                      : `${w.firstUnder!.name} underspends ${money(w.firstUnder!.left)}`}
              </span>
            </span>
            {/* An award on track as a whole is flagged by its underspending line, never shown "On track". */}
            {!w.firstOut && w.total.status === 'ok' && w.firstUnder ? (
              <Chip tone="warn">A line underspends</Chip>
            ) : (
              <ForecastChip f={w.total} />
            )}
          </li>
        ))}
        {early.map((w) => (
          <li key={w.engagementId} className="ad-row">
            <span className="ad-row-main">
              <b>
                <Link to={`/engagements/${w.engagementId}/forecast`}>{w.name}</Link>
              </b>
              <span>
                {w.counted} month{w.counted === 1 ? '' : 's'} counted so far
              </span>
            </span>
            <Chip tone="muted">Not enough data yet</Chip>
          </li>
        ))}
      </ul>
    </Card>
  )
}
