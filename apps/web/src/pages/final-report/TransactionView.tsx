import { useState } from 'react'
import {
  copyOpensWithNote,
  PAYROLL_DOCUMENT_KINDS,
  type AttachedDocument,
  type DocumentDto,
  type ReportLine,
} from '@ad/types'
import { money, shortDate } from '@/lib/format'
import { proofLabel, type ReportItem } from '@/lib/final-report'
import { Button, Modal, inputClass } from '@/components/ui'
import { DocumentViewer } from '@/components/DocumentViewer'
import { Icon } from '@/components/icons'
import './final-report.css'

/**
 * The final report's Transaction view (#214), in one place for every page that shows report transactions: the final
 * report itself, and a shared link's page (#236; Chow, 2026-12-22: "the exact same component"). The search and
 * filters, the table, and the drawer that rises from the bottom with a transaction's documents.
 */

export const SEARCH_HINT = 'An amount, a date, a month, a payee or a file name'

/** Month names, short. */
export const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
/** "Aug 2026". */
export const short = (period: string) =>
  `${SHORT_MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`

/**
 * The page a proof opens at: its highlight's. A proof whose copy opens with a note (a split staff line's pay stub, a
 * shared cost's receipt or payment) opens at its first page, the note the API puts before it (as the month page's
 * `firstPage`).
 */
/** What a payroll proof was matched to, for a screen reader: its first saved box's words, else the found line's. */
export const highlightOf = (d: AttachedDocument): string | undefined => {
  // Only a payroll proof opens as its own copy, drawn from its saved boxes (the found line when it has none).
  if (!(PAYROLL_DOCUMENT_KINDS as readonly string[]).includes(d.document.kind)) return undefined
  return (d.marks?.length ? d.marks[0]!.text : d.mark?.text) || undefined
}

export const pageOf = (
  d: AttachedDocument,
  item: Pick<ReportItem, 'noteFirst' | 'allocationType'>
) =>
  copyOpensWithNote(d.document.kind, d.purpose, {
    allocationType: item.allocationType,
    payrollSplit: item.noteFirst || null,
  })
    ? undefined
    : (d.mark?.page ?? d.marks?.[0]?.page)

const cents = (n: number) => Math.round(n * 100) / 100

/** The date, line and search filters; null hides the dates and line (a shared link's view in the final report). */
export interface TxFilters {
  from: string
  setFrom: (v: string) => void
  to: string
  setTo: (v: string) => void
  line: ReportLine | ''
  setLine: (v: ReportLine | '') => void
}

/** The search, the filters and the table of transactions, newest first. `items` are those the filters leave. */
export function TransactionView({
  items,
  lines,
  q,
  setQ,
  filters,
  sel,
  onPick,
  tick,
  banner,
  animate = false,
  className,
}: {
  items: ReportItem[]
  lines: { line: ReportLine; label: string }[]
  q: string
  setQ: (v: string) => void
  filters: TxFilters | null
  sel: string | null
  onPick: (i: ReportItem, at?: number) => void
  /** Owners' ticks to share (#236). */
  tick?: { ticked: Set<string>; all: boolean; onTick: (key: string) => void; onTickAll: () => void }
  banner?: React.ReactNode
  /** Rows slide in, one after another. */
  animate?: boolean
  className?: string
}) {
  const label = (l: ReportLine) => lines.find((x) => x.line === l)?.label ?? l
  return (
    <div className={className}>
      {banner}
      <div className="fr-tx-tools">
        <input
          className={`${inputClass} fr-tx-search`}
          placeholder={SEARCH_HINT}
          value={q}
          onChange={(ev) => setQ(ev.target.value)}
          aria-label="Search the transactions"
        />
        {filters && (
          <>
            <label className="fr-tx-date">
              From
              <input
                type="date"
                className={inputClass}
                value={filters.from}
                onChange={(ev) => filters.setFrom(ev.target.value)}
              />
            </label>
            <label className="fr-tx-date">
              To
              <input
                type="date"
                className={inputClass}
                value={filters.to}
                onChange={(ev) => filters.setTo(ev.target.value)}
              />
            </label>
            <select
              className={`${inputClass} aud-select`}
              value={filters.line}
              onChange={(ev) => filters.setLine(ev.target.value as ReportLine | '')}
              aria-label="Line of the form"
            >
              <option value="">Every line</option>
              {lines.map((l) => (
                <option key={l.line} value={l.line}>
                  {l.label}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
      <SearchHelp />
      <div className="fr-tx">
        <table className="aud-table">
          <thead>
            <tr>
              {tick && (
                <th className="fr-tick">
                  <input
                    type="checkbox"
                    checked={tick.all}
                    onChange={tick.onTickAll}
                    aria-label="Tick every transaction shown"
                  />
                </th>
              )}
              <th>No.</th>
              <th>Date</th>
              <th>Paid to</th>
              <th>Line</th>
              <th>Month reported</th>
              <th>Documentation</th>
              <th className="aud-num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i, n) => (
              <tr
                key={animate ? `in:${i.key}` : i.key}
                className={`fr-row ${sel === i.key ? 'on' : ''} ${animate ? 'fr-row-in' : ''}`}
                style={animate ? { animationDelay: `${0.15 + n * 0.08}s` } : undefined}
                onClick={() => onPick(i)}
              >
                {tick && (
                  <td className="fr-tick" onClick={(ev) => ev.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={tick.ticked.has(i.key)}
                      onChange={() => tick.onTick(i.key)}
                      aria-label={`Tick ${i.payee}, ${shortDate(i.date)}, ${money(i.amount)} to share`}
                    />
                  </td>
                )}
                <td className="whitespace-nowrap text-soft">{i.ref}</td>
                <td className="whitespace-nowrap">{shortDate(i.date)}</td>
                <td className="whitespace-nowrap">
                  <Payee i={i} onPick={onPick} />
                </td>
                <td className="whitespace-nowrap">{label(i.line)}</td>
                <td className="whitespace-nowrap">{short(i.period)}</td>
                <td>
                  <DocChips i={i} onPick={onPick} />
                </td>
                <td className="aud-num font-semibold">{money(i.amount)}</td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={tick ? 8 : 7} className="text-soft">
                  Nothing matches these dates and words.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={tick ? 7 : 6}>
                {items.length} transaction{items.length === 1 ? '' : 's'}
              </th>
              <td className="aud-num">{money(cents(items.reduce((t, i) => t + i.amount, 0)))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

/** "How to search?" under each search box (#214): what the search understands, closed until asked for. */
export function SearchHelp() {
  return (
    <details className="ss-help fr-search-help">
      <summary>
        <span className="ss-help-i">
          <Icon name="info" size={20} />
        </span>
        How to search?
      </summary>
      <ul>
        <li>
          <b>An amount</b> finds every figure within $1 of it:{' '}
          <span className="aud-mono">1240.50</span> or <span className="aud-mono">$1,240</span>.
        </li>
        <li>
          <b>A date</b> finds what is dated that day: <span className="aud-mono">9/12/26</span>.
        </li>
        <li>
          <b>A month or a year</b> narrows to it: <span className="aud-mono">Sep 2026</span>,{' '}
          <span className="aud-mono">2026</span>.
        </li>
        <li>
          <b>Words</b> find a payee or a file name: <span className="aud-mono">northwind</span>.
        </li>
        <li>
          Put them together to narrow further: <span className="aud-mono">northwind Sep 2026</span>.
        </li>
      </ul>
    </details>
  )
}

/** The payee, as a button too, so the keyboard opens the item as a click on its row does. */
export function Payee({ i, onPick }: { i: ReportItem; onPick: (i: ReportItem) => void }) {
  return (
    <button
      type="button"
      className="fr-ref"
      onClick={(ev) => {
        ev.stopPropagation()
        onPick(i)
      }}
      aria-label={`Open ${i.payee}, ${shortDate(i.date)}, ${money(i.amount)}`}
    >
      {i.payee}
    </button>
  )
}

/** An item's documents, each opening the drawer at that document (#214). */
export function DocChips({
  i,
  onPick,
}: {
  i: ReportItem
  onPick: (i: ReportItem, at?: number) => void
}) {
  if (!i.documents.length) return <span className="text-sm text-soft">None</span>
  return (
    <span className="fr-docs">
      {i.documents.map((d, k) => (
        <button
          key={`${d.document.id}-${k}`}
          type="button"
          className="fr-doc"
          onClick={(ev) => {
            ev.stopPropagation()
            onPick(i, k + 1)
          }}
          title={d.document.fileName}
        >
          <Icon name="file" size={14} />
          {proofLabel(d)}
        </button>
      ))}
    </span>
  )
}

/** One step of the drawer: a document on the viewer. */
export interface EvidenceStep {
  title: string
  doc: DocumentDto | null
  /** The document as stored, when `doc` is its own copy's type and name: Download falls back to it by name. */
  original?: DocumentDto
  src: string | null
  page?: number
  /** The highlight drawn into the file, told to a screen reader. */
  said?: string
}

/**
 * The drawer under the table (#214): the transactions around the one opened, its facts, and its documents as tabs over
 * the viewer. The final report puts the month's signed report first (`reportFirst`); a shared link shows the
 * transaction's own documents.
 */
export function Evidence({
  head,
  list,
  tie,
  item,
  facts,
  steps,
  step,
  onStep,
  onPick,
  onClose,
  reportFirst = false,
}: {
  head: React.ReactNode
  list: ReportItem[]
  tie?: React.ReactNode
  item: ReportItem
  facts: [string, React.ReactNode][]
  steps: EvidenceStep[]
  step: number
  onStep: (n: number) => void
  onPick: (i: ReportItem) => void
  onClose: () => void
  reportFirst?: boolean
}) {
  const shown = Math.max(Math.min(step, steps.length - 1), 0)
  const at = steps[shown]
  // The document opened full screen, in a dialog over the page (the drawer is too short to read a page well).
  const [big, setBig] = useState(false)
  return (
    <>
      <div className="fr-pin" role="region" aria-label="The evidence">
        <div className="fr-pin-wrap">
          <div className="fr-pin-head">
            <b>{head}</b>
            <button
              type="button"
              className="fr-x"
              onClick={onClose}
              aria-label="Close the evidence"
            >
              ×
            </button>
          </div>
          <div className="fr-split">
            <div className="fr-split-list">
              <table className="aud-table">
                <tbody>
                  {list.map((x) => (
                    <tr
                      key={x.key}
                      className={`fr-row ${x.key === item.key ? 'on' : ''}`}
                      onClick={() => onPick(x)}
                    >
                      <td>
                        <button
                          type="button"
                          className="fr-ref"
                          aria-pressed={x.key === item.key}
                          onClick={(ev) => {
                            ev.stopPropagation()
                            onPick(x)
                          }}
                          aria-label={`Show ${x.payee}, ${shortDate(x.date)}, ${money(x.amount)}`}
                        >
                          {x.payee}
                        </button>
                      </td>
                      <td className="aud-num">{money(x.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {tie && <p className="fr-tie">{tie}</p>}
              <dl className="fr-facts">
                {facts.map(([k, v]) => (
                  <Fact key={k} name={k} value={v} />
                ))}
              </dl>
            </div>
            <div className="fr-split-view">
              {/* The documents as tabs over the viewer, with Previous and Next (#214, option D of the mock). */}
              {/* The tabs take the focus, not the list (WAI-ARIA tabs pattern). */}
              {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
              <div
                className="fr-tabs"
                role="tablist"
                aria-label="The documents"
                onKeyDown={(ev) => {
                  // The arrow keys move along the tabs, focus following, as a tab list does.
                  const k =
                    ev.key === 'ArrowRight' ? shown + 1 : ev.key === 'ArrowLeft' ? shown - 1 : -1
                  if (k < 0 || k >= steps.length) return
                  onStep(k)
                  ;(ev.currentTarget.children[k] as HTMLElement | undefined)?.focus()
                }}
              >
                {steps.map((s, k) => (
                  <button
                    key={`${s.title}-${k}`}
                    type="button"
                    role="tab"
                    aria-selected={k === shown}
                    tabIndex={k === shown ? 0 : -1}
                    className={`${k === shown ? 'on' : ''} ${reportFirst && k === 0 ? 'fr-tab-report' : ''}`}
                    onClick={() => onStep(k)}
                  >
                    {s.title}
                  </button>
                ))}
              </div>
              <div className="fr-tabs-bar">
                <span className="fr-tabs-count">
                  {shown + 1} of {steps.length}
                </span>
                <Button
                  size="sm"
                  kind="ghost"
                  onClick={() => onStep(shown - 1)}
                  disabled={shown === 0}
                  aria-label="Previous document"
                >
                  ‹ Previous
                </Button>
                <Button
                  size="sm"
                  kind="ghost"
                  onClick={() => onStep(shown + 1)}
                  disabled={shown === steps.length - 1}
                  aria-label="Next document"
                >
                  Next ›
                </Button>
                {at?.doc && <span className="fr-tabs-file">{at.doc.fileName}</span>}
              </div>
              <div className="fr-viewer">
                {at?.doc && at.src ? (
                  <>
                    <DocumentViewer
                      key={at.src}
                      file={at.doc}
                      doc={at.original ?? at.doc}
                      src={at.src}
                      page={at.page}
                      said={at.said}
                    />
                    <button
                      type="button"
                      className="fr-full"
                      onClick={() => setBig(true)}
                      aria-label={`View ${at.doc.fileName} full screen`}
                      title="Full screen"
                    >
                      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                        <path
                          d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  </>
                ) : (
                  <p className="text-sm text-soft">No file for this step.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
      {/* Beside the drawer, not in it: the drawer's transform would hold a fixed dialog inside its own box. */}
      {big && at?.doc && at.src && (
        <Modal
          title={`${at.title}: ${at.doc.fileName}`}
          onClose={() => setBig(false)}
          full
          className="fr-doc-modal"
        >
          <DocumentViewer
            key={at.src}
            file={at.doc}
            doc={at.original ?? at.doc}
            src={at.src}
            page={at.page}
            said={at.said}
          />
        </Modal>
      )}
    </>
  )
}

function Fact({ name, value }: { name: string; value: React.ReactNode }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </>
  )
}
