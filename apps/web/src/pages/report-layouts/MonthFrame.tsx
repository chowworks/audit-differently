/*
 * What is around an engagement's month on its page: the engagements being worked as folder tabs, the months before and
 * after at its sides, and its name with All months. A month not started yet has the same frame with a Start button.
 */
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ENGAGEMENT_KIND_LABELS,
  type EngagementSummary,
  type ReportSummary,
  type Role,
} from '@ad/types'
import { useApi } from '@/hooks/useApi'
import { nextPeriod, periodLabel, shortDate } from '@/lib/format'
import { Button, Chip, ErrorNote } from '@/components/ui'
import { ImportTransactionsModal } from '@/components/ImportTransactionsModal'
import { MonthGrid, Pop, waitWords } from '@/nav/Header'
import { useEngagementsOf, useNav } from '@/nav/NavData'
import {
  activeIn,
  byWork,
  currentMonth,
  dueOf,
  monthPath,
  monthsOf,
  monthState,
  prevPeriod,
  readyToClose,
  waitingOn,
} from '@/nav/places'
import { useZoom } from '@/nav/zoom'
import './month-view.css'

/** How many engagements the tabs show; the rest are under "N more". */
const TABS = 5

export function MonthFrame({
  engagement: c,
  name,
  about,
  period,
  alone = false,
  pill,
  links,
  facts,
  children,
}: {
  engagement: EngagementSummary | null
  name: string
  /** What follows the engagement's name: its kind and number. */
  about: (string | null)[]
  period: string
  /** In a dialog: the month alone, with no tabs and no way to other months. */
  alone?: boolean
  pill: ReactNode
  links?: ReactNode
  facts?: ReactNode
  children: ReactNode
}) {
  const [all, setAll] = useState(false)
  const zoom = useZoom()
  const span = c && monthsOf(c)
  const panel = (
    <section className="mf-panel">
      <div className="mf-head">
        {c && !alone && <SideArrow c={c} period={prevPeriod(period)} way={-1} />}
        <h1 className="ad-h1">{periodLabel(period)}</h1>
        {c && !alone && <SideArrow c={c} period={nextPeriod(period)} way={1} />}
        {pill}
        {c && span && !alone && (
          <span className="mf-all">
            <Button
              size="sm"
              aria-haspopup="true"
              aria-expanded={all}
              onClick={() => setAll((on) => !on)}
            >
              All months ▾
            </Button>
            {all && (
              <Pop onClose={() => setAll(false)} label="All months" className="nv-pop-months">
                <MonthGrid
                  engagement={c}
                  list={[]}
                  month={period}
                  to={(p) => monthPath(c, p)}
                  onPick={(to) => {
                    setAll(false)
                    zoom.go(to)
                  }}
                />
              </Pop>
            )}
          </span>
        )}
        {links && <span className="mf-links">{links}</span>}
      </div>
      <p className="mf-sub">{[!alone && name, ...about].filter(Boolean).join(' · ')}</p>
      {facts}
      {children}
    </section>
  )
  if (alone) return <div className="mf-alone">{panel}</div>
  return (
    <>
      <WorkLine />
      <div className="mf">
        {c ? <Side c={c} period={prevPeriod(period)} way={-1} /> : <span />}
        <div className="mf-mid" data-zoom={c ? `eng:${c.id}` : undefined}>
          {c && <FolderTabs c={c} />}
          {panel}
        </div>
        {c ? <Side c={c} period={nextPeriod(period)} way={1} /> : <span />}
      </div>
    </>
  )
}

/** Whether a month beside this one opens, and what it says: outside the contract and future months do not. */
function beside(c: EngagementSummary, period: string) {
  const span = monthsOf(c)
  const s = monthState(c, period)
  const words =
    !span || period < span.from
      ? 'First month'
      : period > span.to
        ? 'Contract ends'
        : s.key === 'later'
          ? 'Not open yet'
          : s.key === 'start'
            ? 'Can be started'
            : s.late
              ? 'Overdue'
              : s.words
  return { words, open: s.key !== 'later' && s.key !== 'none' }
}

/** The month before or after, at the side of this one. */
function Side({ c, period, way }: { c: EngagementSummary; period: string; way: 1 | -1 }) {
  const { words, open } = beside(c, period)
  if (!open)
    return (
      <span className="mf-side">
        <span>{words}</span>
      </span>
    )
  return (
    <Link className="mf-side" to={monthPath(c, period)}>
      {way < 0 && <em aria-hidden="true">‹</em>}
      <span>
        <small>{words}</small> <b>{periodLabel(period)}</b>
      </span>
      {way > 0 && <em aria-hidden="true">›</em>}
    </Link>
  )
}

/** The same on a phone, where there is no room at the sides. */
function SideArrow({ c, period, way }: { c: EngagementSummary; period: string; way: 1 | -1 }) {
  if (!beside(c, period).open) return null
  return (
    <Link
      className={`mf-arrow ${way > 0 ? 'mf-arrow-on' : ''}`}
      to={monthPath(c, period)}
      aria-label={periodLabel(period)}
    >
      {way < 0 ? '‹' : '›'}
    </Link>
  )
}

/** The engagements being worked, as folder tabs: another one opens on its own month. */
function FolderTabs({ c }: { c: EngagementSummary }) {
  const { role } = useNav()
  const [more, setMore] = useState(false)
  const list = byWork(activeIn(useEngagementsOf(c.workspaceId) ?? [], c.workspaceId), role)
  const top = list.slice(0, TABS)
  if (!top.some((x) => x.id === c.id)) top.splice(TABS - 1, 1, c)
  const rest = list.filter((x) => !top.includes(x))
  const to = (x: EngagementSummary) => monthPath(x, currentMonth(x) ?? '')
  return (
    <nav className="mf-tabs" aria-label="My Engagements">
      <i>My Engagements</i>
      {top.map((x) => (
        <Link
          key={x.id}
          to={x.id === c.id ? '#' : to(x)}
          onClick={(e) => x.id === c.id && e.preventDefault()}
          aria-current={x.id === c.id ? 'page' : undefined}
          title={x.name}
        >
          <span>{x.name}</span>
          <Waiting c={x} role={role} />
        </Link>
      ))}
      {rest.length > 0 && (
        <span className="mf-more">
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={more}
            onClick={() => setMore((on) => !on)}
          >
            {rest.length} more ▾
          </button>
          {more && (
            <Pop onClose={() => setMore(false)} label="More engagements" className="nv-pop-right">
              {rest.map((x) => (
                <Link key={x.id} to={to(x)} className="nv-it" onClick={() => setMore(false)}>
                  <span>
                    <b>{x.name}</b>
                    <small>{ENGAGEMENT_KIND_LABELS[x.kind]}</small>
                  </span>
                  <Waiting c={x} role={role} />
                </Link>
              ))}
            </Pop>
          )}
        </span>
      )}
    </nav>
  )
}

/** What waits on the person looking, as the red circle; nothing when it is with someone else. */
function Waiting({ c, role }: { c: EngagementSummary; role: Role | null }) {
  const n = waitingOn(c, role)
  if (!n) return null
  return (
    <span className="nv-n nv-n-act" title={waitWords(n, role)}>
      <span aria-hidden="true">{n}</span>
      <span className="sr-only">, {waitWords(n, role)}</span>
    </span>
  )
}

/** A bookkeeper's first line: how many engagements still need work, over the month they work in. */
function WorkLine() {
  const { role, place } = useNav()
  const list = activeIn(useEngagementsOf(place.workspaceId) ?? [], place.workspaceId ?? '')
  if (role !== 'bookkeeper') return null
  const need = list.filter((c) => waitingOn(c, role)).length
  const open = list.flatMap((c) => c.reports.filter((r) => r.status !== 'submitted'))
  const approve = open.filter(readyToClose)
  const sign = open.filter((r) => r.status === 'closed')
  const withOwner = [
    approve.length && `${approve.length} with the owner to approve`,
    sign.length && `${sign.length} approved, to sign and submit`,
  ].filter(Boolean)
  const due = open.map((r) => r.dueDate.slice(0, 10)).sort()[0]
  return (
    <div className="mf-work">
      <b>
        {need
          ? `${need} ${need === 1 ? 'engagement still needs' : 'engagements still need'} work`
          : 'Nothing needs you right now'}
      </b>
      <span>{withOwner.join(', ')}</span>
      {due && (
        <span className="mf-due">
          {due < new Date().toISOString().slice(0, 10)
            ? 'Oldest report overdue since'
            : 'Next report due'}{' '}
          {shortDate(due)}
        </span>
      )}
    </div>
  )
}

/** A month of the contract nobody has started: when its report is due, and Start. */
export function MonthToStart({ c, period }: { c: EngagementSummary; period: string }) {
  const api = useApi()
  const { role, refresh } = useNav()
  const zoom = useZoom()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const s = monthState(c, period)
  const month = periodLabel(period).split(' ')[0]!
  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      const report = await api.post<ReportSummary>(`/engagements/${c.id}/reports`, { period })
      // The header and the zoom know the month by the engagements' list.
      await refresh()
      zoom.go(`/reports/${report.id}`)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <MonthFrame
      engagement={c}
      name={c.name}
      about={[ENGAGEMENT_KIND_LABELS[c.kind], c.number]}
      period={period}
      pill={<Chip tone="muted">Not started</Chip>}
    >
      <ErrorNote message={error} />
      <div className="mf-start">
        {s.key === 'none' ? (
          <p>{periodLabel(period)} is outside the contract, so it has no report.</p>
        ) : s.key === 'later' ? (
          <p>
            <b>{periodLabel(period)} has not begun yet.</b> Its report is due{' '}
            {shortDate(dueOf(c, period))}.
          </p>
        ) : (
          <>
            <p>
              <b>{periodLabel(period)} can be started.</b> Its report is due{' '}
              {shortDate(dueOf(c, period))}.
            </p>
            {role !== 'auditor' && (
              <span className="mf-start-acts">
                <Button kind="navy" onClick={() => void start()} disabled={busy}>
                  Start {month}
                </Button>
                {/* An export from the books starts every month it has rows for. */}
                <button type="button" className="ad-linkbtn" onClick={() => setImporting(true)}>
                  Import transactions
                </button>
              </span>
            )}
          </>
        )}
      </div>
      {importing && (
        <ImportTransactionsModal
          engagementId={c.id}
          onClose={() => {
            setImporting(false)
            // The months it started are known by the engagements' list; read after the dialog's last step is seen.
            void refresh().catch(() => undefined)
          }}
          onImported={() => undefined}
        />
      )}
    </MonthFrame>
  )
}
