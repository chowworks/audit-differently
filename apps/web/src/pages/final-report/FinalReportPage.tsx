/*
 * The engagement's final report (#187): what an auditor lands on, the owner's pick of the mockups ("the form, five
 * ways", number 2, 2026-12-12). The form as a grid of months by lines; a number opens what makes it up in a panel pinned
 * under the form, with each item's proof in the viewer. Built from the submitted months only. Owners and bookkeepers
 * open the same report, read only, as a preview of what the auditor sees.
 */
import { Fragment, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  DOCUMENT_KIND_LABELS,
  type AttachedDocument,
  type AuditPackagePartsDto,
  type DocumentDto,
  type ExportPartDto,
  type FinalReport,
  type FinalReportMonth,
  type ReportLine,
} from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { useMemberships } from '@/auth/memberships'
import { auditsIn } from '@/lib/auditor'
import { money, periodLabel, shortDate } from '@/lib/format'
import {
  allItems,
  budgetVsActual,
  cellItems,
  cellTotal,
  gridCsv,
  gridLines,
  itemsOf,
  monthTotal,
  proofLabel,
  proofSrc,
  searchCells,
  searchFigures,
  searchItems,
  yearsOf,
  type ReportItem,
} from '@/lib/final-report'
import { Button, Card, Empty, ErrorNote, Modal, Notice, inputClass } from '@/components/ui'
import { DocumentLink } from '@/components/DocumentLink'
import { DocumentViewer } from '@/components/DocumentViewer'
import { HandCard } from '@/components/HandCard'
import './final-report.css'

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const short = (period: string) => `${SHORT[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`

/**
 * The page a proof opens at: its highlight's. A split staff line's pay stub opens at its first page, the note of the
 * split the API puts before the stub (as the month page's `firstPage`).
 */
const pageOf = (d: AttachedDocument, noteFirst: boolean) =>
  noteFirst && d.document.kind === 'paystub' ? undefined : (d.mark?.page ?? d.marks?.[0]?.page)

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
  if (!r) return <Empty>Loading…</Empty>
  return <Report r={r} />
}

function Report({ r }: { r: FinalReport }) {
  const api = useApi()
  const audit = auditsIn(useMemberships(), r.engagement.workspaceId)
  const years = yearsOf(r.months)
  const [year, setYear] = useState(years[years.length - 1] ?? '')
  const [q, setQ] = useState('')
  const [cell, setCell] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const [month, setMonth] = useState<FinalReportMonth | null>(null)
  const [parts, setParts] = useState<ExportPartDto[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const e = r.engagement
  const items = useMemo(() => allItems(r), [r])
  const byKey = useMemo(() => new Map(items.map((i) => [i.key, i])), [items])
  const lines = gridLines(r.months)
  const shown = r.months.filter((m) => m.period.startsWith(year))
  const found = useMemo(() => searchItems(items, q), [items, q])
  const figures = useMemo(() => searchFigures(r, q), [r, q])
  const lit = useMemo(() => searchCells(r, q), [r, q])
  const hits = (y: string) => [...lit].filter((c) => c.startsWith(y)).length
  const item = sel ? byKey.get(sel) : undefined

  const openItem = (i: ReportItem) => {
    setYear(i.period.slice(0, 4))
    setCell(`${i.period}|${i.line}`)
    setSel(i.key)
    setStep(i.documents.length ? 1 : 0)
  }
  const openCell = (m: FinalReportMonth, line: ReportLine) => {
    const first = cellItems(m, line)[0]
    if (first) openItem(first)
  }
  const close = () => {
    setCell(null)
    setSel(null)
  }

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
      <nav className="ad-crumbs" aria-label="Breadcrumb">
        <Link to="/workspaces">Workspace Manager</Link> /{' '}
        <Link to={`/workspaces/${e.workspaceId}`}>{e.workspaceName}</Link> /{' '}
        <Link to={`/engagements/${e.id}`}>{e.name}</Link> / Final report
      </nav>
      <p className="ad-eyebrow">
        Final report{e.number && <span className="ad-mono"> · {e.number}</span>}
      </p>
      <h1 className="ad-h1">{e.name}</h1>
      <p className="ad-sub">{facts.join(' · ')}</p>
      {!audit && (
        <p className="ad-sub">
          A preview: your auditor sees this page as it is here, read only, with the submitted months
          only.
        </p>
      )}

      <div className="my-5">
        <HandCard
          title="Download all artifacts"
          icon="⬇"
          lead="One zip of everything this report rests on."
        >
          <ol>
            <li>The signed report of each submitted month.</li>
            <li>
              Every expense and payment, with its proof, each highlighted copy beside the original.
            </li>
            <li>Budget vs actual, and the contract and its records.</li>
          </ol>
          <p className="mt-3">
            <Button kind="navy" onClick={downloadPackage} disabled={busy}>
              Download all artifacts
            </Button>
          </p>
          {parts && (
            <ul className="mt-2">
              {parts.map((p) => (
                <li key={p.n}>
                  <Button
                    size="sm"
                    kind="navy"
                    onClick={() => downloadPart(p.n, p.fileName)}
                    disabled={busy}
                  >
                    {p.fileName}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </HandCard>
        <ErrorNote message={failed} />
        {notice && (
          <Notice tone="ok" fade>
            {notice}
          </Notice>
        )}
      </div>

      {r.months.length === 0 ? (
        <Empty>No month has been submitted yet. The report fills in as each month is.</Empty>
      ) : (
        <>
          <Card
            title="The form, month by month"
            aside={
              <details className="fr-menu">
                <summary className="ad-btn-secondary ad-btn-sm">Export this table ▾</summary>
                <div className="fr-menu-list">
                  <button
                    type="button"
                    onClick={() => download(`${e.name} - ${year}.csv`, gridCsv(shown))}
                  >
                    <b>{year}, as shown</b>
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
            }
          >
            <input
              className={`${inputClass} w-full`}
              placeholder="An amount, a date, a month, a payee or a reference: 1240.50 · 9/12/26 · Sep 2026"
              value={q}
              onChange={(ev) => setQ(ev.target.value)}
              aria-label="Search the report"
            />
            <div className="fr-years" role="tablist">
              {years.map((y) => (
                <button
                  key={y}
                  type="button"
                  role="tab"
                  aria-selected={y === year}
                  className={y === year ? 'on' : ''}
                  onClick={() => setYear(y)}
                >
                  {y}
                  {hits(y) > 0 && <span className="fr-pill">{hits(y)}</span>}
                </button>
              ))}
            </div>
            <div className="fr-gwrap">
              <table className="fr-grid">
                <thead>
                  <tr>
                    <th className="fr-stick">Line</th>
                    {shown.map((m) => (
                      <th key={m.id} className="ad-num">
                        <button
                          type="button"
                          className="fr-mon"
                          onClick={() => setMonth(m)}
                          title={`${periodLabel(m.period)}: signed report and every item`}
                        >
                          {short(m.period)}
                        </button>
                      </th>
                    ))}
                    <th className="ad-num">Total</th>
                    <th className="ad-num">Approved</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.line}>
                      <th className="fr-stick">{l.label}</th>
                      {shown.map((m) => {
                        const key = `${m.period}|${l.line}`
                        const n = cellItems(m, l.line).length
                        return (
                          <td key={key} className="ad-num">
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
                      })}
                      <td className="ad-num font-semibold">
                        {money(shown.reduce((t, m) => t + cellTotal(m, l.line), 0))}
                      </td>
                      <td className="ad-num text-soft">{money(l.approved)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th className="fr-stick">Month total</th>
                    {shown.map((m) => (
                      <td key={m.id} className="ad-num">
                        {money(monthTotal(m))}
                      </td>
                    ))}
                    <td className="ad-num">
                      {money(shown.reduce((t, m) => t + monthTotal(m), 0))}
                    </td>
                    <td className="ad-num">{money(lines.reduce((t, l) => t + l.approved, 0))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="fr-legend">
              <span>
                <i className="lit" />
                Your search lands in this cell
              </span>
              <span>
                <i className="sel" />
                The cell you opened
              </span>
              <span>Click a month's name for its signed report and every item</span>
            </p>
          </Card>

          {q.trim() && (
            <Card
              title={`What matches “${q.trim()}”`}
              aside={<span>Click a row to follow it to its proof</span>}
            >
              {found.length === 0 && figures.length === 0 && (
                <p className="text-sm text-soft">Nothing on the report matches.</p>
              )}
              {/* A month's line total can match when no single item does: it is listed so the lit cell is explained. */}
              {figures.length > 0 && (
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th>On the form</th>
                      <th>Month</th>
                      <th className="ad-num">Line total</th>
                      <th>Made of</th>
                    </tr>
                  </thead>
                  <tbody>
                    {figures.map((f) => {
                      const m = r.months.find((x) => x.period === f.period)!
                      const open = () => {
                        setYear(f.period.slice(0, 4))
                        openCell(m, f.line)
                      }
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
                          <td className="ad-num">{money(f.amount)}</td>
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

          <div className="mt-4">
            <Card title="Budget vs actual">
              <BudgetTable months={r.months} />
            </Card>
          </div>
        </>
      )}
      {/* The engagement's own records stand on their own: they show before any month is submitted, too. */}
      <div className="mt-4">
        <Card title="Contract records">
          <Records records={r.records} />
        </Card>
      </div>

      {item && (
        <Evidence
          r={r}
          item={item}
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
          onPick={(i) => (setMonth(null), openItem(i))}
        />
      )}
    </div>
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
  onPick: (i: ReportItem) => void
  month?: boolean
}) {
  return (
    <table className="ad-table">
      <thead>
        <tr>
          <th>Ref</th>
          {month && <th>Month</th>}
          <th>Date</th>
          <th>Paid to</th>
          <th className="ad-num">Charged</th>
          <th>Proof</th>
        </tr>
      </thead>
      <tbody>
        {items.map((i) => (
          <tr
            key={i.key}
            className={`fr-row ${on === i.key ? 'on' : ''}`}
            onClick={() => onPick(i)}
          >
            <td>
              {/* A button too, so the keyboard opens it as a click does. */}
              <button
                type="button"
                className="fr-ref ad-mono"
                onClick={(ev) => {
                  ev.stopPropagation()
                  onPick(i)
                }}
                aria-label={`Open ${i.ref}, ${i.payee}, ${money(i.amount)}`}
              >
                {i.ref}
              </button>
            </td>
            {month && <td>{short(i.period)}</td>}
            <td>{shortDate(i.date)}</td>
            <td>{i.payee}</td>
            <td className="ad-num">{money(i.amount)}</td>
            <td className="text-sm text-soft">{i.documents.map(proofLabel).join(' · ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * The panel pinned under the form: what makes up the number opened, and the trail from the signed report to each
 * proof of the item chosen, the step's document in the viewer.
 */
function Evidence({
  r,
  item,
  step,
  onStep,
  onPick,
  onClose,
}: {
  r: FinalReport
  item: ReportItem
  step: number
  onStep: (n: number) => void
  onPick: (i: ReportItem) => void
  onClose: () => void
}) {
  const m = r.months.find((x) => x.period === item.period)!
  const label = gridLines(r.months).find((l) => l.line === item.line)?.label ?? item.line
  const its = cellItems(m, item.line)
  const steps: { title: string; doc: DocumentDto | null; src: string | null; page?: number }[] = [
    {
      title: 'Signed report',
      doc: m.signedCopy,
      src: m.signedCopy ? `/documents/${m.signedCopy.id}/file` : null,
    },
    ...item.documents.map((d) => ({
      title: proofLabel(d),
      doc: d.document,
      src: proofSrc(item, d),
      page: pageOf(d, item.noteFirst),
    })),
  ]
  const at = steps[Math.min(step, steps.length - 1)]
  return (
    <div className="fr-pin" role="region" aria-label="The evidence">
      <div className="fr-pin-wrap">
        <div className="fr-pin-head">
          <b>
            {periodLabel(m.period)} · {label}: {money(cellTotal(m, item.line))}
          </b>
          <span className="ad-mono text-sm text-soft">{item.ref}</span>
          <button type="button" className="fr-x" onClick={onClose} aria-label="Close the evidence">
            ×
          </button>
        </div>
        <div className="fr-trail">
          {steps.map((s, k) => (
            <Fragment key={`${s.title}-${k}`}>
              {k > 0 && <i aria-hidden="true">→</i>}
              <button type="button" className={k === step ? 'on' : ''} onClick={() => onStep(k)}>
                {s.title}
              </button>
            </Fragment>
          ))}
        </div>
        <div className="fr-split">
          <div className="fr-split-list">
            <table className="ad-table">
              <tbody>
                {its.map((x) => (
                  <tr
                    key={x.key}
                    className={`fr-row ${x.key === item.key ? 'on' : ''}`}
                    onClick={() => onPick(x)}
                  >
                    <td>
                      <button
                        type="button"
                        className="fr-ref ad-mono"
                        aria-pressed={x.key === item.key}
                        onClick={(ev) => {
                          ev.stopPropagation()
                          onPick(x)
                        }}
                        aria-label={`Show ${x.ref}, ${x.payee}, ${money(x.amount)}`}
                      >
                        {x.ref}
                      </button>
                    </td>
                    <td>{x.payee}</td>
                    <td className="ad-num">{money(x.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="fr-tie">
              These {its.length} total {money(its.reduce((t, x) => t + x.amount, 0))} · {label} on
              the signed report: {money(cellTotal(m, item.line))}
            </p>
            <dl className="fr-facts">
              <dt>Date</dt>
              <dd>{shortDate(item.date)}</dd>
              <dt>Paid to</dt>
              <dd>{item.payee}</dd>
              <dt>Charged to the grant</dt>
              <dd>{money(item.amount)}</dd>
              <dt>What</dt>
              <dd>{item.what}</dd>
            </dl>
          </div>
          <div className="fr-split-view">
            {at?.doc && at.src ? (
              <DocumentViewer key={at.src} file={at.doc} doc={at.doc} src={at.src} page={at.page} />
            ) : (
              <p className="text-sm text-soft">No file for this step.</p>
            )}
          </div>
        </div>
      </div>
    </div>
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
  onPick: (i: ReportItem) => void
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
      <table className="ad-table mb-4">
        <thead>
          <tr>
            <th>Line</th>
            <th className="ad-num">This month</th>
            <th className="ad-num">Cumulative</th>
          </tr>
        </thead>
        <tbody>
          {m.lines.map((l) => (
            <tr key={l.line}>
              <td>{l.label}</td>
              <td className="ad-num">{money(l.billedThisPeriod)}</td>
              <td className="ad-num">{money(l.cumulative)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="ad-eyebrow">Every item ({items.length})</p>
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

function BudgetTable({ months }: { months: FinalReportMonth[] }) {
  const rows = budgetVsActual(months)
  if (!rows.length) return <p className="text-sm text-soft">No approved budget lines.</p>
  return (
    <table className="ad-table">
      <thead>
        <tr>
          <th>Budget line</th>
          <th className="ad-num">Approved</th>
          <th className="ad-num">Reported</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((b) => (
          <tr key={b.id}>
            <td>{b.name}</td>
            <td className="ad-num">{money(b.approved)}</td>
            <td className="ad-num">{money(b.reported)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th>Total</th>
          <td className="ad-num font-bold">{money(rows.reduce((t, b) => t + b.approved, 0))}</td>
          <td className="ad-num font-bold">{money(rows.reduce((t, b) => t + b.reported, 0))}</td>
        </tr>
      </tfoot>
    </table>
  )
}

function Records({ records }: { records: DocumentDto[] }) {
  if (!records.length) return <p className="text-sm text-soft">No contract records on file.</p>
  return (
    <ul className="grid gap-2">
      {records.map((d) => (
        <li key={d.id} className="flex items-baseline justify-between gap-3">
          <DocumentLink doc={d}>
            {DOCUMENT_KIND_LABELS[d.kind].replace(/^./, (c) => c.toUpperCase())}
          </DocumentLink>
          <span className="text-sm text-soft">
            {d.fileName} · {shortDate(d.uploadedAt)}
          </span>
        </li>
      ))}
    </ul>
  )
}
