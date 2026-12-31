/*
 * The engagement's final report (#187): what an auditor lands on, the owner's pick of the mockups ("the form, five
 * ways", number 2, 2026-12-12). The form as a grid of months by lines; a number opens what makes it up in a panel pinned
 * under the form, with each item's proof in the viewer. Built from the submitted months only. Owners and bookkeepers
 * open the same report, read only, as a preview of what the auditor sees.
 */
import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  DOCUMENT_KIND_LABELS,
  personalRolesFor,
  type AuditPackagePartsDto,
  type DocumentDto,
  type DocumentKind,
  type ExportPartDto,
  type Role,
  type FinalReport,
  type FinalReportMonth,
  type FinalReportPackageFile,
  type SharedLinkDto,
  type ReportLine,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { useSystemValues } from '@/hooks/useSystemValues'
import { useMemberships } from '@/auth/memberships'
import { auditsIn, roleIn } from '@/lib/auditor'
import { EngagementRetentionNote } from '@/components/Retention'
import { money, periodLabel, shortDate } from '@/lib/format'
import {
  allItems,
  awardToDate,
  cellItems,
  cellTotal,
  gridCsv,
  gridLines,
  itemsOf,
  monthFolders,
  monthTotal,
  proofLabel,
  proofDoc,
  proofSrc,
  quarterOf,
  quartersOf,
  searchCells,
  searchFigures,
  searchItems,
  transactions,
  transactionsCsv,
  yearsOf,
  zipTree,
  type MonthFile,
  type ReportItem,
  type ZipNode,
} from '@/lib/final-report'
import { Placeholder } from '@/components/Placeholder'
import { Button, Card, Empty, ErrorNote, Modal, Notice, inputClass } from '@/components/ui'
import { DocumentLink } from '@/components/DocumentLink'
import { HandCard } from '@/components/HandCard'
import { Icon } from '@/components/icons'
import { ShareModal, SharedLinksCard, linkWhat } from './ShareLinks'
import { SpotlightTip } from './SpotlightTip'
import {
  DocChips,
  Evidence,
  Payee,
  SEARCH_HINT,
  SearchHelp,
  TransactionView,
  pageOf,
  highlightOf,
  SHORT_MONTHS,
  short,
} from './TransactionView'
import '../workspace-payroll-summary.css'
import './final-report.css'

/** Kept in the browser once the tip on a shared link's What has been shown. */
const WHAT_TIP_KEY = 'ad.shared-links.what-tip'

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export function FinalReportPage() {
  const { id } = useParams()
  const { data: r, error } = useLoad<FinalReport>(`/engagements/${id}/final-report`)
  if (error) return <ErrorNote message={error} />
  if (!r) return <Placeholder />
  // Keyed by engagement: moving to another one's report starts its state (the retention shown) afresh.
  return <Report key={r.engagement.id} r={r} />
}

function Report({ r }: { r: FinalReport }) {
  const api = useApi()
  const memberships = useMemberships()
  const linkDays = useSystemValues()['shared-link-days']
  const audit = auditsIn(memberships, r.engagement.workspaceId)
  // How long its documents are kept (#238), as the owner last saved it on this page.
  const [retention, setRetention] = useState(r.engagement.retention)
  const years = yearsOf(r.months)
  // The years shown, one or more, the latest when the page opens (#214).
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(years.length ? [years[years.length - 1]] : [])
  )
  const [view, setView] = useState<'budget' | 'transactions'>('budget')
  const [q, setQ] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [onLine, setOnLine] = useState<ReportLine | ''>('')
  // The quarters opened to their months, as "2026-Q3"; every one closed when the page opens (#214).
  const [openQ, setOpenQ] = useState<Set<string>>(new Set())
  const [cell, setCell] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const [month, setMonth] = useState<FinalReportMonth | null>(null)
  const [parts, setParts] = useState<ExportPartDto[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  // Shared links (#236), owners only: the transactions ticked to share, the dialog, and links made on this page.
  const owner = roleIn(memberships, r.engagement.workspaceId) === 'owner'
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  // A shared link's transactions, shown in the table from Shared links' What (Chow, 2026-12-22): what its person sees.
  const [onlyLink, setOnlyLink] = useState<{
    id: string
    name: string
    what: string
    funder: boolean
    keys: Set<string>
  } | null>(null)
  // The first time someone clicks a link's What, a tip says where its transactions went (Chow, 2026-12-22): once per
  // browser.
  const [whatTip, setWhatTip] = useState(false)
  const [sharing, setSharing] = useState<'transactions' | 'funder' | null>(null)
  const [shared, setShared] = useState<SharedLinkDto[]>([])

  const e = r.engagement
  const items = useMemo(() => allItems(r), [r])
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items])
  const stored = r.package.files.filter((f) => f.document).length
  const lines = gridLines(r.months)
  const shown = r.months.filter((m) => picked.has(m.period.slice(0, 4)))
  const many = picked.size > 1
  const pickedLabel = [...picked].sort().join(', ')
  const last = shown[shown.length - 1]
  const quarters = quartersOf(shown)
  const found = useMemo(() => searchItems(items, q), [items, q])
  const figures = useMemo(() => searchFigures(r, q), [r, q])
  const lit = useMemo(() => searchCells(r, q), [r, q])
  const listed = useMemo(
    () =>
      transactions(items, { from, to, line: onLine, q }).filter(
        (i) => !onlyLink || onlyLink.keys.has(i.key)
      ),
    [items, from, to, onLine, q, onlyLink]
  )
  // Only what is on screen can be ticked: a change to the dates, line or search clears the ticks, so nothing hidden is
  // shared.
  useEffect(() => setTicked(new Set()), [from, to, onLine, q, onlyLink])
  const linkItems = onlyLink ? items.filter((i) => onlyLink.keys.has(i.key)) : []
  const tickedItems = listed.filter((i) => ticked.has(i.key))
  const allTicked = listed.length > 0 && listed.every((i) => ticked.has(i.key))
  const tick = (key: string) =>
    setTicked((was) => {
      const next = new Set(was)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const tickAll = () =>
    setTicked((was) => {
      const next = new Set(was)
      for (const i of listed) {
        if (allTicked) next.delete(i.key)
        else next.add(i.key)
      }
      return next
    })
  // The link's dates: the view's own when every ticked transaction is inside them, else the first and last ticked.
  const tickedDates = tickedItems.map((i) => i.date).sort()
  const first = tickedDates[0] ?? ''
  const lastTicked = tickedDates[tickedDates.length - 1] ?? ''
  const shareFrom = from && from <= first ? from : first
  const shareTo = to && to >= lastTicked ? to : lastTicked
  const hits = (y: string) => [...lit].filter((c) => c.startsWith(y)).length
  const item = sel ? byKey.get(sel) : undefined
  const isOpen = (key: string) => openQ.has(key)
  const toggle = (key: string) =>
    setOpenQ((was) => {
      const next = new Set(was)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  // A year is ticked on or off; the last one shown stays.
  const pickYear = (y: string) =>
    setPicked((was) => {
      const next = new Set(was)
      if (!next.has(y)) next.add(y)
      else if (next.size > 1) next.delete(y)
      return next
    })
  // With several years shown, a quarter carries its year: "2026 Q3".
  const qName = (key: string, quarter: string) => (many ? `${key.slice(0, 4)} ${quarter}` : quarter)

  /** Opens an item in the drawer, at its first proof or the step given, its quarter opened to show its cell. */
  const openItem = (i: ReportItem, at?: number) => {
    const y = i.period.slice(0, 4)
    setPicked((was) => (was.has(y) ? was : new Set(was).add(y)))
    setOpenQ((was) => new Set(was).add(`${y}-${quarterOf(i.period)}`))
    setCell(`${i.period}|${i.line}`)
    setSel(i.key)
    setStep(at ?? (i.documents.length ? 1 : 0))
  }
  const openCell = (m: FinalReportMonth, line: ReportLine) => {
    const first = cellItems(m, line)[0]
    if (first) openItem(first)
  }
  const close = () => {
    setCell(null)
    setSel(null)
  }

  /** Brings the transactions into view, once they are drawn. */
  const toTable = (block: ScrollLogicalPosition = 'start') =>
    setTimeout(
      () =>
        document
          .querySelector(block === 'start' ? '#fr-breakdown' : '.fr-tx')
          ?.scrollIntoView({ behavior: 'smooth', block }),
      50
    )

  const downloadPackage = async () => {
    setBusy(true)
    setFailed(null)
    try {
      const listing = await api.download<AuditPackagePartsDto>(
        `/engagements/${e.id}/audit-package?final=1`,
        `${e.name} - audit package.zip`
      )
      if (listing) setParts(listing.parts)
      else setNotice('Downloaded. The download is in the access log.')
    } catch (err) {
      setFailed((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const downloadPart = async (n: number, fileName: string) => {
    setBusy(true)
    try {
      await api.download(`/engagements/${e.id}/audit-package?final=1&part=${n}`, fileName)
      setNotice(`Part ${n} downloaded.`)
    } catch (err) {
      setFailed((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const facts = [
    e.funder && `Funded by ${e.funder}`,
    e.periodStart && e.periodEnd && `${shortDate(e.periodStart)} – ${shortDate(e.periodEnd)}`,
    e.awardAmount != null && money(e.awardAmount),
  ].filter(Boolean)

  return (
    <div className={item ? 'fr-room' : undefined}>
      <p className="aud-eyebrow">
        Final report{e.number && <span className="aud-mono"> · {e.number}</span>}
      </p>
      <h1 className="aud-h1">{e.name}</h1>
      <p className="aud-sub">{facts.join(' · ')}</p>
      {!audit && (
        <p className="aud-sub">
          A preview: your auditor sees this page as it is here, read only, with the submitted months
          only.
        </p>
      )}

      {/* The download beside what it holds (#214): the zip's own folders, every one closed. */}
      <section className="fr-dl my-5">
        <HandCard
          title="Option 1: Download all the artifacts"
          icon="📦"
          lead="Drive your own analysis: one zip of everything this report rests on."
        >
          <p>
            The signed report of each submitted month, every transaction with its proof, and the
            engagement's records, laid out as shown here.
          </p>
          {/* What the zip holds, counted from the report itself (#214). */}
          <ul className="fr-dl-stats" aria-label="What the zip holds">
            <li>
              <b>{r.months.length}</b>
              {r.months.length === 1 ? 'month submitted' : 'months submitted'}
            </li>
            <li>
              <b>{items.length}</b>
              {items.length === 1 ? 'transaction' : 'transactions'}
            </li>
            <li>
              <b>{stored}</b>
              {stored === 1 ? 'document' : 'documents'}
            </li>
            <li>
              <b>{r.records.length}</b>
              {r.records.length === 1 ? 'engagement record' : 'engagement records'}
            </li>
          </ul>
          <ol className="aud-hand-steps">
            <li>Open any file on the right to read it here first.</li>
            <li>Download the zip: README.txt and Index.csv explain its folders.</li>
            <li>Every download is written to the access log.</li>
          </ol>
        </HandCard>
        <div className="fr-dl-files">
          <div className="fr-dl-head">
            <b className="aud-mono">{r.package.fileName}</b>
            <Button kind="navy" onClick={downloadPackage} disabled={busy}>
              ⬇ Download zip
            </Button>
          </div>
          <ZipTree files={r.package.files} />
          {parts && (
            <div className="fr-parts">
              <p className="text-sm">Too big for one zip: download each part.</p>
              {parts.map((p) => (
                <Button
                  key={p.n}
                  size="sm"
                  kind="navy"
                  onClick={() => downloadPart(p.n, p.fileName)}
                  disabled={busy}
                >
                  {p.fileName}
                </Button>
              ))}
            </div>
          )}
        </div>
      </section>
      <div className={owner ? 'fr-options my-5' : 'my-5'}>
        <HandCard
          title="Option 2: Inspect specific transactions"
          icon="🔍"
          lead="Read the report here: two ways into the numbers, each leading to its documents."
        >
          <ol className="aud-hand-steps">
            <li>
              <b>Budget view:</b> each line by quarter, beside the award to date and the approved
              budget. Click a quarter for its months, a number for what makes it up.
            </li>
            <li>
              <b>Transaction view:</b> every transaction, newest first, like a bank statement;
              narrow it by dates or by line.
            </li>
            <li>
              <b>Either way,</b> a click opens the details and each document, from the signed report
              to the proof.
            </li>
          </ol>
        </HandCard>
        {owner && (
          <HandCard
            title="Option 3: Share with someone"
            icon="🔗"
            lead="Send a funder or auditor a link: no account needed."
          >
            <ol className="aud-hand-steps">
              <li>
                <b>For a funder:</b> share whole submitted months, with each month&apos;s form,
                transactions, proof and the budget.
              </li>
              <li>
                <b>For an auditor:</b> tick specific transactions below, then press Share with
                someone.
              </li>
              <li>
                They get a link by email, and a code each time they open it. It lasts {linkDays}{' '}
                days; extend it or turn it off under Shared links.
              </li>
            </ol>
            {r.months.length > 0 ? (
              <p className="flex flex-wrap gap-2">
                <Button kind="primary" onClick={() => setSharing('funder')}>
                  Share with the funder
                </Button>
                <Button
                  kind="secondary"
                  onClick={() => {
                    setOnlyLink(null)
                    setView('transactions')
                    toTable()
                  }}
                >
                  Choose transactions to share
                </Button>
              </p>
            ) : (
              <p>You can share once a month has been submitted.</p>
            )}
          </HandCard>
        )}
      </div>
      <ErrorNote message={failed} />
      {notice && (
        <Notice tone="ok" fade>
          {notice}
        </Notice>
      )}

      {r.months.length === 0 ? (
        <Empty>No month has been submitted yet. The report fills in as each month is.</Empty>
      ) : (
        <>
          <Card
            id="fr-breakdown"
            title="Budget Breakdown by Year"
            aside={
              <div className="flex flex-wrap items-center gap-2">
                <div className="fr-views" role="tablist" aria-label="View">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'budget'}
                    className={view === 'budget' ? 'on' : ''}
                    onClick={() => setView('budget')}
                  >
                    <Icon name="clipboard" />
                    Budget view
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'transactions'}
                    className={view === 'transactions' ? 'on' : ''}
                    onClick={() => setView('transactions')}
                  >
                    <Icon name="search" />
                    Transaction view
                  </button>
                </div>
                {owner && (
                  <Button kind="navy" size="sm" onClick={() => setSharing('funder')}>
                    Share with the funder
                  </Button>
                )}
                {/* The export stays in both views, each exporting what it shows (#214). */}
                {view === 'budget' ? (
                  <details className="fr-menu">
                    <summary className="aud-btn-secondary aud-btn-sm">Export this table ▾</summary>
                    <div className="fr-menu-list">
                      <button
                        type="button"
                        onClick={() => download(`${e.name} - ${pickedLabel}.csv`, gridCsv(shown))}
                      >
                        <b>{pickedLabel}, every month</b>
                        <small>CSV, opens in Excel or Google Sheets</small>
                      </button>
                      <button
                        type="button"
                        onClick={() => download(`${e.name} - all months.csv`, gridCsv(r.months))}
                      >
                        <b>
                          All {years.length} year{years.length === 1 ? '' : 's'}
                        </b>
                        <small>Every submitted month in one CSV</small>
                      </button>
                    </div>
                  </details>
                ) : (
                  <>
                    {owner && (
                      <Button
                        kind="navy"
                        size="sm"
                        disabled={tickedItems.length === 0}
                        onClick={() => setSharing('transactions')}
                        title={
                          tickedItems.length ? undefined : 'Tick the transactions to share first'
                        }
                      >
                        Share {tickedItems.length || ''} with someone
                      </Button>
                    )}
                    <details className="fr-menu">
                      <summary className="aud-btn-secondary aud-btn-sm">
                        Export this table ▾
                      </summary>
                      <div className="fr-menu-list">
                        <button
                          type="button"
                          onClick={() =>
                            download(
                              `${e.name} - transactions.csv`,
                              transactionsCsv(
                                listed,
                                (l) => lines.find((x) => x.line === l)?.label ?? l
                              )
                            )
                          }
                        >
                          <b>
                            {listed.length} transaction{listed.length === 1 ? '' : 's'}, as shown
                          </b>
                          <small>CSV, opens in Excel or Google Sheets</small>
                        </button>
                      </div>
                    </details>
                  </>
                )}
              </div>
            }
          >
            {view === 'budget' ? (
              <>
                <input
                  className={`${inputClass} w-full`}
                  placeholder={SEARCH_HINT}
                  value={q}
                  onChange={(ev) => setQ(ev.target.value)}
                  aria-label="Search the report"
                />
                <SearchHelp />
                <div className="fr-years" role="group" aria-label="Years shown">
                  {years.map((y) => (
                    <button
                      key={y}
                      type="button"
                      aria-pressed={picked.has(y)}
                      className={picked.has(y) ? 'on' : ''}
                      onClick={() => pickYear(y)}
                    >
                      {y}
                      {hits(y) > 0 && <span className="fr-pill">{hits(y)}</span>}
                    </button>
                  ))}
                  {years.length > 1 && <span className="fr-years-hint">pick one or more</span>}
                </div>
                <div className="fr-gwrap">
                  <table className="fr-grid">
                    <thead>
                      <tr>
                        <th className="fr-stick">Line</th>
                        {quarters.map(({ key: qk, q: quarter, months }) =>
                          isOpen(qk) ? (
                            months.map((m, k) => (
                              <th
                                key={m.id}
                                className={`aud-num fr-qm ${k === 0 ? 'fr-qfirst' : ''}`}
                              >
                                {k === 0 && (
                                  <button
                                    type="button"
                                    className="fr-q"
                                    aria-expanded
                                    onClick={() => toggle(qk)}
                                    title={`Close ${qName(qk, quarter)}`}
                                  >
                                    ▾ {qName(qk, quarter)}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="fr-mon"
                                  onClick={() => setMonth(m)}
                                  title={`${periodLabel(m.period)}: signed report and every item`}
                                >
                                  {short(m.period)}
                                </button>
                              </th>
                            ))
                          ) : (
                            <th key={qk} className="aud-num">
                              <button
                                type="button"
                                className="fr-q"
                                aria-expanded={false}
                                onClick={() => toggle(qk)}
                                title={`Open ${qName(qk, quarter)} to its months`}
                              >
                                ▸ {qName(qk, quarter)}
                              </button>
                              <span className="fr-qsub">
                                {months.length === 1
                                  ? SHORT_MONTHS[Number(months[0].period.slice(5, 7)) - 1]
                                  : `${SHORT_MONTHS[Number(months[0].period.slice(5, 7)) - 1]}–${SHORT_MONTHS[Number(months[months.length - 1].period.slice(5, 7)) - 1]}`}
                              </span>
                            </th>
                          )
                        )}
                        <th className="aud-num">Award-to-Date Total</th>
                        <th className="aud-num">Approved budget</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l) => (
                        <tr key={l.line}>
                          <th className="fr-stick">{l.label}</th>
                          {quarters.map(({ key: qk, q: quarter, months }) =>
                            isOpen(qk) ? (
                              months.map((m, k) => {
                                const key = `${m.period}|${l.line}`
                                const n = cellItems(m, l.line).length
                                return (
                                  <td
                                    key={key}
                                    className={`aud-num fr-qm ${k === 0 ? 'fr-qfirst' : ''}`}
                                  >
                                    <button
                                      type="button"
                                      className={`fr-cell ${lit.has(key) ? 'lit' : ''} ${cell === key ? 'sel' : ''}`}
                                      disabled={!n}
                                      onClick={() => openCell(m, l.line)}
                                      title={`${periodLabel(m.period)} · ${l.label}: ${n} item${n === 1 ? '' : 's'}`}
                                    >
                                      {money(cellTotal(m, l.line))}
                                    </button>
                                  </td>
                                )
                              })
                            ) : (
                              <td key={qk} className="aud-num">
                                <button
                                  type="button"
                                  className={`fr-cell ${months.some((m) => lit.has(`${m.period}|${l.line}`)) ? 'lit' : ''}`}
                                  onClick={() => toggle(qk)}
                                  title={`${qName(qk, quarter)} · ${l.label}: open the quarter to its months`}
                                >
                                  {money(
                                    cents(months.reduce((t, m) => t + cellTotal(m, l.line), 0))
                                  )}
                                </button>
                              </td>
                            )
                          )}
                          <td className="aud-num font-semibold">
                            {money(awardToDate(last, l.line))}
                          </td>
                          <td className="aud-num text-soft">{money(l.approved)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <th className="fr-stick">Total</th>
                        {quarters.map(({ key: qk, months }) =>
                          isOpen(qk) ? (
                            months.map((m, k) => (
                              <td
                                key={m.id}
                                className={`aud-num fr-qm ${k === 0 ? 'fr-qfirst' : ''}`}
                              >
                                {money(monthTotal(m))}
                              </td>
                            ))
                          ) : (
                            <td key={qk} className="aud-num">
                              {money(cents(months.reduce((t, m) => t + monthTotal(m), 0)))}
                            </td>
                          )
                        )}
                        <td className="aud-num">
                          {money(cents(lines.reduce((t, l) => t + awardToDate(last, l.line), 0)))}
                        </td>
                        <td className="aud-num">
                          {money(cents(lines.reduce((t, l) => t + l.approved, 0)))}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <p className="fr-legend">
                  <span>
                    <i className="lit" />
                    Your search lands in this cell or quarter
                  </span>
                  <span>
                    <i className="sel" />
                    The cell you opened
                  </span>
                  <span>
                    Click a quarter to see its months; a month's name for its signed report
                  </span>
                </p>
              </>
            ) : (
              <>
                <TransactionView
                  className={onlyLink ? 'fr-shared-view' : undefined}
                  banner={
                    onlyLink && (
                      <div className="fr-shared-line">
                        <span className="fr-shared-icon" aria-hidden="true">
                          🔗
                        </span>
                        <span className="fr-shared-text">
                          <small>Shared link: {onlyLink.what}</small>
                          <b>
                            {onlyLink.funder
                              ? `What ${onlyLink.name} sees, besides the forms and budget`
                              : `What ${onlyLink.name} sees`}
                          </b>
                        </span>
                        <span className="fr-shared-count">
                          {linkItems.length} transaction{linkItems.length === 1 ? '' : 's'} ·{' '}
                          {money(linkItems.reduce((t, i) => t + i.amount, 0))}
                        </span>
                        <button
                          type="button"
                          className="fr-shared-all"
                          onClick={() => setOnlyLink(null)}
                        >
                          Show all ✕
                        </button>
                      </div>
                    )
                  }
                  items={listed}
                  lines={lines}
                  q={q}
                  setQ={setQ}
                  filters={
                    onlyLink ? null : { from, setFrom, to, setTo, line: onLine, setLine: setOnLine }
                  }
                  sel={sel}
                  onPick={openItem}
                  tick={
                    owner ? { ticked, all: allTicked, onTick: tick, onTickAll: tickAll } : undefined
                  }
                  animate={!!onlyLink}
                />
                <p className="fr-legend">
                  <span>
                    Every submitted transaction, newest first. Click one for its documents.
                    {owner && ' Tick some to share them with someone outside the team.'}
                  </span>
                </p>
              </>
            )}
          </Card>
          {owner && (
            <div className="mt-4">
              <SharedLinksCard
                engagementId={e.id}
                added={shared}
                shownId={onlyLink?.id ?? null}
                // A funder link holds whole months, so what is on them today counts, not what was when it was sent.
                personalOf={(l) =>
                  l.kind === 'funder'
                    ? new Set(
                        items
                          .filter((i) => l.months.includes(i.period))
                          .flatMap((i) => i.documents)
                          .filter((d) => d.document.sensitivity === 'personal')
                          .map((d) => d.document.id)
                      ).size
                    : l.personalDocuments
                }
                onShow={(l) => {
                  close()
                  setView('transactions')
                  setFrom('')
                  setTo('')
                  setOnLine('')
                  setQ('')
                  setOnlyLink({
                    id: l.id,
                    name: l.recipientName,
                    what: linkWhat(l),
                    funder: l.kind === 'funder',
                    keys: new Set(
                      l.kind === 'funder'
                        ? items.filter((i) => l.months.includes(i.period)).map((i) => i.key)
                        : l.items.map((x) => x.key)
                    ),
                  })
                  if (!localStorage.getItem(WHAT_TIP_KEY)) {
                    localStorage.setItem(WHAT_TIP_KEY, '1')
                    setTimeout(() => setWhatTip(true), 600)
                  }
                  toTable('center')
                }}
              />
            </div>
          )}
          {whatTip && onlyLink && (
            <SpotlightTip
              target=".fr-shared-view"
              title={
                onlyLink.funder
                  ? `The transactions ${onlyLink.name} sees`
                  : `This is what ${onlyLink.name} sees`
              }
              onDone={() => setWhatTip(false)}
            >
              <p>
                The table now lists only the transactions shared with them, with the same documents.
                Click a row to open its proof as they would.
                {onlyLink.funder &&
                  " Their page also has the months' forms, signed copies, budget and forecast."}
              </p>
              <p className="mt-2">
                <b>Show all</b> brings back every transaction.
              </p>
            </SpotlightTip>
          )}
          {sharing && (
            <ShareModal
              engagementId={e.id}
              items={tickedItems}
              funder={
                sharing === 'funder' ? { months: r.months, contact: e.funderContact } : undefined
              }
              from={shareFrom}
              to={shareTo}
              onClose={() => setSharing(null)}
              onShared={(l) => {
                setShared((was) => [l, ...was])
                // Where the link is kept: Shared links is under the transactions.
                setView('transactions')
                if (sharing === 'transactions') setTicked(new Set())
              }}
            />
          )}

          {view === 'budget' && q.trim() && (
            <Card
              title={`What matches “${q.trim()}”`}
              aside={<span>Click a row to follow it to its proof</span>}
            >
              {found.length === 0 && figures.length === 0 && (
                <p className="text-sm text-soft">Nothing on the report matches.</p>
              )}
              {/* A month's line total can match when no single item does: it is listed so the lit cell is explained. */}
              {figures.length > 0 && (
                <table className="aud-table">
                  <thead>
                    <tr>
                      <th>On the form</th>
                      <th>Month</th>
                      <th className="aud-num">Line total</th>
                      <th>Made of</th>
                    </tr>
                  </thead>
                  <tbody>
                    {figures.map((f) => {
                      const m = r.months.find((x) => x.period === f.period)!
                      const open = () => openCell(m, f.line)
                      return (
                        <tr key={`${f.period}|${f.line}`} className="fr-row" onClick={open}>
                          <td>
                            <button
                              type="button"
                              className="fr-ref"
                              onClick={(ev) => {
                                ev.stopPropagation()
                                open()
                              }}
                              aria-label={`Open ${f.label}, ${periodLabel(f.period)}, ${money(f.amount)}`}
                            >
                              {f.label}
                            </button>
                          </td>
                          <td>{periodLabel(f.period)}</td>
                          <td className="aud-num">{money(f.amount)}</td>
                          <td>{f.items === 1 ? '1 item' : `${f.items} items`}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
              {found.length > 0 && (
                <div className={figures.length ? 'mt-3' : ''}>
                  <ItemTable items={found.slice(0, 60)} on={sel} onPick={openItem} month />
                </div>
              )}
              {found.length > 60 && (
                <p className="mt-2 text-sm text-soft">
                  Showing 60 of {found.length}. Narrow the search or pick a month.
                </p>
              )}
            </Card>
          )}
        </>
      )}
      {/* The engagement's own records stand on their own: they show before any month is submitted, too. */}
      <div className="mt-4">
        <Card
          title="Engagement Documentation"
          aside={<span>Every document on file, folder by folder</span>}
        >
          {!audit && (
            <EngagementRetentionNote
              engagementId={e.id}
              retention={retention}
              owner={roleIn(memberships, e.workspaceId) === 'owner'}
              onSaved={setRetention}
            />
          )}
          <DocTree r={r} onItem={openItem} role={roleIn(memberships, e.workspaceId)} />
        </Card>
      </div>

      {item && (
        <ReportEvidence
          r={r}
          item={item}
          only={onlyLink ? linkItems : undefined}
          step={step}
          onStep={setStep}
          onPick={(i) => {
            setSel(i.key)
            setStep(i.documents.length ? 1 : 0)
          }}
          onClose={close}
        />
      )}
      {month && (
        <MonthModal
          m={month}
          onClose={() => setMonth(null)}
          onPick={(i, at) => (setMonth(null), openItem(i, at))}
        />
      )}
    </div>
  )
}

const cents = (n: number) => Math.round(n * 100) / 100

/** One folder of a tree, closed until opened (#214), as File Management's on Month End Close. */
function Folder({
  name,
  count,
  children,
}: {
  name: string
  count: string
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <li className="wpc-folder">
      <div className="wpc-folder-row">
        <button
          type="button"
          className="wpc-folder-name"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="wpc-caret" aria-hidden>
            {open ? '▾' : '▸'}
          </span>
          <span className="wpc-folder-icon" aria-hidden />
          {name}
          <span className="wpc-count">{count}</span>
        </button>
      </div>
      {open && <ul className="wpc-leaves">{children}</ul>}
    </li>
  )
}

const filesWord = (n: number, unit = 'file') => `${n} ${unit}${n === 1 ? '' : 's'}`

/**
 * What the zip holds, as the package lays it out (#214): every folder closed until opened, every stored file opening as
 * the zip has it (an item's highlighted copy as that copy). The README, Index and the CSVs are written into the zip by
 * the download, so they have nothing to open here.
 */
function ZipTree({ files }: { files: FinalReportPackageFile[] }) {
  const nodes = useMemo(() => zipTree(files), [files])
  const draw = (n: ZipNode): React.ReactNode =>
    n.children ? (
      <Folder key={n.path} name={n.name} count={filesWord(n.count)}>
        {n.children.map(draw)}
      </Folder>
    ) : (
      <li key={n.path} className="wpc-leaf">
        {n.file?.document ? (
          <DocumentLink
            doc={n.file.document}
            // A file the zip holds as an item's own copy opens as that copy.
            proofOf={n.file.proofOf ? { ...n.file.proofOf, own: true } : undefined}
            className="wpc-leaf-name"
          >
            {n.name}
          </DocumentLink>
        ) : (
          <span className="wpc-leaf-name">{n.name}</span>
        )}
        {n.file?.proofOf && <span className="fr-tkind">highlighted copy</span>}
        {!n.file?.document && <span className="fr-tkind">written by the download</span>}
      </li>
    )
  return (
    <ul className="wpc-tree" aria-label="What the zip holds">
      {nodes.map(draw)}
    </ul>
  )
}

/**
 * Engagement Documentation (#214): every document on file, as the package files them, each folder closed until
 * opened. A record opens in the viewer; an item's proof opens the drawer on that item, at that file.
 */
function DocTree({
  r,
  onItem,
  role,
}: {
  r: FinalReport
  onItem: (i: ReportItem, step: number) => void
  role: Role | null
}) {
  // A personal record the reader may not open (a bookkeeper's preview of an eligibility record) is named, not linked.
  const mayOpen = (d: DocumentDto) =>
    d.sensitivity !== 'personal' || (!!role && personalRolesFor(d.kind).has(role))
  const waived = Object.entries(r.waivers) as [DocumentKind, string][]
  const record = (d: DocumentDto, label: string) => (
    <li key={d.id} className="wpc-leaf">
      {mayOpen(d) ? (
        <DocumentLink doc={d} className="wpc-leaf-name">
          {d.fileName}
        </DocumentLink>
      ) : (
        <span className="wpc-leaf-name" title="Owners and auditors open this record">
          {d.fileName}
        </span>
      )}
      <span className="fr-tkind">{label}</span>
      <span className="wpc-leaf-date">{shortDate(d.uploadedAt)}</span>
    </li>
  )
  const proof = (f: MonthFile) => (
    <li key={f.document.id} className="wpc-leaf">
      <button
        type="button"
        className="wpc-leaf-name fr-tlink"
        onClick={() => onItem(f.item, f.index + 1)}
      >
        {f.document.fileName}
      </button>
      <span className="fr-tkind">{DOCUMENT_KIND_LABELS[f.document.kind]}</span>
      <span className="wpc-leaf-date">{shortDate(f.item.date)}</span>
    </li>
  )
  const kindLabel = (k: DocumentKind) =>
    DOCUMENT_KIND_LABELS[k].replace(/^./, (c) => c.toUpperCase())
  return (
    <ul className="wpc-tree">
      <Folder name="Engagement records" count={filesWord(r.records.length + waived.length)}>
        {r.records.map((d) => record(d, kindLabel(d.kind)))}
        {waived.map(([kind, reason]) => (
          <li key={kind} className="wpc-leaf">
            <span className="wpc-leaf-name">
              {kindLabel(kind)}: not issued. “{reason}”
            </span>
          </li>
        ))}
      </Folder>
      <Folder name="Months" count={filesWord(r.months.length, 'folder')}>
        {[...r.months].reverse().map((m) => {
          const f = monthFolders(m)
          const earlier = m.reopenings.flatMap((o) => (o.signedDocument ? [o.signedDocument] : []))
          const n =
            (m.signedCopy ? 1 : 0) +
            earlier.length +
            f.programCosts.length +
            f.payroll.length +
            f.payrollUnlinked.length +
            f.participantPay.length
          return (
            <Folder key={m.id} name={periodLabel(m.period)} count={filesWord(n)}>
              {m.signedCopy && record(m.signedCopy, 'Signed report')}
              {earlier.length > 0 && (
                <Folder name="Earlier submissions" count={filesWord(earlier.length)}>
                  {earlier.map((d) => record(d, 'Signed report, an earlier submission'))}
                </Folder>
              )}
              {f.programCosts.length > 0 && (
                <Folder name="Program costs" count={filesWord(f.programCosts.length)}>
                  {f.programCosts.map(proof)}
                </Folder>
              )}
              {f.payroll.length + f.payrollUnlinked.length > 0 && (
                <Folder
                  name="Payroll"
                  count={filesWord(f.payroll.length + f.payrollUnlinked.length)}
                >
                  {f.payroll.map(proof)}
                  {f.payrollUnlinked.map((d) => record(d, DOCUMENT_KIND_LABELS[d.kind]))}
                </Folder>
              )}
              {f.participantPay.length > 0 && (
                <Folder name="Participants' pay" count={filesWord(f.participantPay.length)}>
                  {f.participantPay.map(proof)}
                </Folder>
              )}
            </Folder>
          )
        })}
      </Folder>
      {r.participants.length > 0 && (
        <Folder name="Participants" count={filesWord(r.participants.length, 'folder')}>
          {r.participants.map((p) => (
            <Folder
              key={p.id}
              name={`${p.displayName} (${p.participantId})`}
              count={filesWord(p.documents.length)}
            >
              {p.documents.map((d) => record(d.document, d.label))}
            </Folder>
          ))}
        </Folder>
      )}
    </ul>
  )
}

/** Items, one row each, a click following one to its proof. */
function ItemTable({
  items,
  on,
  onPick,
  month = false,
}: {
  items: ReportItem[]
  on: string | null
  onPick: (i: ReportItem, at?: number) => void
  month?: boolean
}) {
  return (
    <table className="aud-table">
      <thead>
        <tr>
          {month && <th>Month</th>}
          <th>Date</th>
          <th>Paid to</th>
          <th className="aud-num">Charged</th>
          <th>Documentation</th>
        </tr>
      </thead>
      <tbody>
        {items.map((i) => (
          <tr
            key={i.key}
            className={`fr-row ${on === i.key ? 'on' : ''}`}
            onClick={() => onPick(i)}
          >
            {month && <td>{short(i.period)}</td>}
            <td>{shortDate(i.date)}</td>
            <td>
              <Payee i={i} onPick={onPick} />
            </td>
            <td className="aud-num">{money(i.amount)}</td>
            <td>
              <DocChips i={i} onPick={onPick} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * The drawer under the form (#214): what makes up the number opened, and the steps from the signed report to each
 * proof of the item chosen, on the viewer they switch.
 */
function ReportEvidence({
  r,
  item,
  step,
  onStep,
  onPick,
  onClose,
  only,
}: {
  r: FinalReport
  item: ReportItem
  /** What a shared link's person sees: only its transactions and their own documents, no signed report. */
  only?: ReportItem[]
  step: number
  onStep: (n: number) => void
  onPick: (i: ReportItem) => void
  onClose: () => void
}) {
  const m = r.months.find((x) => x.period === item.period)!
  const label = gridLines(r.months).find((l) => l.line === item.line)?.label ?? item.line
  const its = cellItems(m, item.line)
  const proofs = item.documents.map((d) => ({
    title: proofLabel(d),
    doc: proofDoc(item, d),
    original: d.document,
    src: proofSrc(item, d),
    page: pageOf(d, item),
    said: highlightOf(d),
  }))
  if (only)
    return (
      <Evidence
        head={`${item.payee}, ${shortDate(item.date)}: ${money(item.amount)}`}
        list={only}
        item={item}
        facts={[
          ['Date', shortDate(item.date)],
          ['Paid to', item.payee],
          ['Line', label],
          ['Month reported', periodLabel(m.period)],
          ['Charged to the grant', money(item.amount)],
          ['What', item.what],
        ]}
        steps={proofs}
        step={Math.max(step - 1, 0)}
        onStep={(n) => onStep(n + 1)}
        onPick={onPick}
        onClose={onClose}
      />
    )
  return (
    <Evidence
      head={`${periodLabel(m.period)} · ${label}: ${money(cellTotal(m, item.line))}`}
      list={its}
      tie={`These ${its.length} total ${money(its.reduce((t, x) => t + x.amount, 0))} · ${label} on the signed report: ${money(cellTotal(m, item.line))}`}
      item={item}
      facts={[
        ['Date', shortDate(item.date)],
        ['Paid to', item.payee],
        ['Charged to the grant', money(item.amount)],
        ['What', item.what],
      ]}
      steps={[
        {
          title: 'Signed report',
          doc: m.signedCopy,
          src: m.signedCopy ? `/documents/${m.signedCopy.id}/file` : null,
        },
        ...proofs,
      ]}
      step={step}
      onStep={onStep}
      onPick={onPick}
      onClose={onClose}
      reportFirst
    />
  )
}

/** One submitted month: its signed copy, its lines and items, and, only here, what each reopening undid. */
function MonthModal({
  m,
  onClose,
  onPick,
}: {
  m: FinalReportMonth
  onClose: () => void
  onPick: (i: ReportItem, at?: number) => void
}) {
  const items = itemsOf(m)
  return (
    <Modal title={periodLabel(m.period)} onClose={onClose} wide>
      <p className="mb-3 text-sm">
        <b>Submitted {shortDate(m.submittedAt)}</b>
        {m.authorizedByName && <> · authorized by {m.authorizedByName}</>}
        {m.signedCopy && (
          <>
            {' · '}
            <DocumentLink doc={m.signedCopy}>Signed report</DocumentLink>
          </>
        )}
      </p>
      <table className="aud-table mb-4">
        <thead>
          <tr>
            <th>Line</th>
            <th className="aud-num">This month</th>
            <th className="aud-num">Cumulative</th>
          </tr>
        </thead>
        <tbody>
          {m.lines.map((l) => (
            <tr key={l.line}>
              <td>{l.label}</td>
              <td className="aud-num">{money(l.billedThisPeriod)}</td>
              <td className="aud-num">{money(l.cumulative)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="aud-eyebrow">Every item ({items.length})</p>
      {items.length ? (
        <ItemTable items={items} on={null} onPick={onPick} />
      ) : (
        <p className="text-sm text-soft">No items.</p>
      )}
      {m.reopenings.length > 0 && (
        <details className="ss-help mt-4">
          <summary>
            Reopened {m.reopenings.length} time{m.reopenings.length === 1 ? '' : 's'} before this
            submission
          </summary>
          <ul className="mt-2 grid gap-2 text-sm">
            {m.reopenings.map((o) => (
              <li key={o.id}>
                Submitted {shortDate(o.submittedAt)}, reopened {shortDate(o.reopenedAt)} by{' '}
                {o.reopenedBy}: “{o.reason}”
                {o.signedDocument && (
                  <>
                    {' · '}
                    <DocumentLink doc={o.signedDocument}>signed copy as submitted</DocumentLink>
                  </>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Modal>
  )
}
