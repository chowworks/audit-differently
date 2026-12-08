/*
 * The pieces of the interactive final report (#187): what an auditor sees of an engagement, built from its submitted
 * months only. Read only: no checks, no actions, nothing of the work before the report. Each proof is a chip that opens
 * the item's highlighted copy, as on the month page.
 */
import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  DOCUMENT_KIND_LABELS,
  isPayrollLine,
  type EngagementDetail,
  type ExpenseDto,
  type ReportDetail,
} from '@ad/types'
import { money, periodLabel, shortDate } from '@/lib/format'
import { Button } from '@/components/ui'
import { DocumentLink } from '@/components/DocumentLink'
import {
  ProofChips,
  missingOf,
  payFacts,
  payRowsOf,
  requiredPurposes,
} from '../report-layouts/proof-rows'

/** The funder's form numbers its lines (line 3 is a subtotal). */
export const LINE_NUMBER: Record<string, string> = {
  'staff-salaries': '1',
  'staff-fringe': '2',
  'program-costs': '4',
  'participant-wages': '5',
  'participant-fringes': '6',
  wex: '7',
  indirect: '8',
}

/** One item of a month, expense or payroll, as the report lists it. */
export interface Item {
  key: string
  month: ReportDetail
  date: string
  who: string
  what: string
  budgetLineId: string | null
  budgetLineName: string
  reportLine: string
  amount: number
  payroll: boolean
  complete: boolean
  proof: ReactNode
}

/** Every item the month's form counts: its expenses, its payroll lines and each participant paid. */
export function itemsOf(r: ReportDetail, e: EngagementDetail): Item[] {
  const participantLine = e.budgetLines.find((b) => b.payroll.includes('participant-pay'))
  const counted = r.expenses.filter((x) => x.counts && !isPayrollLine(x))
  const fromExpense = (x: ExpenseDto, payroll: boolean): Item => {
    const needed = requiredPurposes(x)
    return {
      key: x.id,
      month: r,
      date: x.date,
      who: x.vendor,
      what: x.memo ?? x.itemNumber,
      budgetLineId: x.budgetLineId,
      budgetLineName: x.budgetLineName ?? '(no budget line)',
      reportLine: x.reportLine,
      amount: x.allocatedAmount,
      payroll,
      complete: missingOf(needed, x.documents).length === 0,
      proof: (
        <ProofChips
          can={false}
          needed={needed}
          docs={x.documents}
          testId={x.id}
          onAdd={() => {}}
          proofOf={payroll || x.fromBooks ? { target: 'expense', id: x.id } : undefined}
        />
      ),
    }
  }
  return [
    ...counted.map((x) => fromExpense(x, false)),
    ...payRowsOf(r).map((row): Item => {
      if (row.kind === 'expense') return fromExpense(row.e, true)
      const f = payFacts(r, row)
      return {
        key: row.id,
        month: r,
        date: row.w.payPeriodEnd,
        who: `${row.w.participantName} (${row.w.participantNumber})`,
        what: `Participant pay${row.w.hours != null ? `, ${row.w.hours} hours` : ''}`,
        budgetLineId: participantLine?.id ?? null,
        budgetLineName: participantLine?.name ?? 'Participant pay',
        reportLine: participantLine?.reportLine ?? 'participant-wages',
        amount: row.w.grossAmount,
        payroll: true,
        complete: missingOf(f.needed, f.docs).length === 0,
        proof: (
          <ProofChips
            can={false}
            needed={f.needed}
            docs={f.docs}
            testId={row.id}
            onAdd={() => {}}
            proofOf={{ target: 'wex', id: row.id }}
          />
        ),
      }
    }),
  ]
}

/** Spent per budget line over the submitted months. */
export function spentByLine(months: ReportDetail[]) {
  const spent = new Map<string, number>()
  for (const r of months)
    for (const b of r.budgetLines) spent.set(b.id, (spent.get(b.id) ?? 0) + b.billedThisPeriod)
  return spent
}

export function ReportHead({
  e,
  months,
  onDownload,
  busy,
}: {
  e: EngagementDetail
  months: ReportDetail[]
  onDownload: () => void
  busy: boolean
}) {
  const billed = months.reduce((s, r) => s + r.lines.reduce((t, l) => t + l.billedThisPeriod, 0), 0)
  return (
    <>
      <nav className="ad-crumbs" aria-label="Breadcrumb">
        <Link to={`/workspaces/${e.workspaceId}`}>{e.workspaceName}</Link> /{' '}
        <Link to={`/engagements/${e.id}`}>{e.name}</Link> / Final report
      </nav>
      <div className="fr-head">
        <div className="min-w-0">
          <h1 className="ad-h1">Final report</h1>
          <p className="ad-sub !mt-1">
            {e.number && (
              <>
                <span className="ad-mono">{e.number}</span> ·{' '}
              </>
            )}
            {e.name}
          </p>
          <dl className="fr-facts">
            <div>
              <dt>Funder</dt>
              <dd>{e.funder ?? 'Not named'}</dd>
            </div>
            <div>
              <dt>Period</dt>
              <dd>
                {e.periodStart && e.periodEnd
                  ? `${shortDate(e.periodStart)} to ${shortDate(e.periodEnd)}`
                  : 'Not set'}
              </dd>
            </div>
            <div>
              <dt>Award</dt>
              <dd>{e.awardAmount != null ? money(e.awardAmount) : 'Not set'}</dd>
            </div>
            <div>
              <dt>Reported</dt>
              <dd>
                {money(billed)} over {months.length} submitted month{months.length === 1 ? '' : 's'}
              </dd>
            </div>
          </dl>
        </div>
        <div className="ad-actions">
          <Button kind="navy" onClick={onDownload} disabled={busy}>
            Download audit package
          </Button>
        </div>
      </div>
    </>
  )
}

/** The engagement's own records: proposal, award letter, narrative, contract, modifications. */
export function Records({ e }: { e: EngagementDetail }) {
  const docs = e.documents.filter((d) => !d.period && d.sensitivity === 'financial')
  if (!docs.length) return <p className="ad-sub">No contract records on file.</p>
  return (
    <ul className="fr-records">
      {docs.map((d) => (
        <li key={d.id}>
          <span className="fr-kind">{DOCUMENT_KIND_LABELS[d.kind]}</span>
          <DocumentLink doc={d}>{d.fileName}</DocumentLink>
        </li>
      ))}
    </ul>
  )
}

export function BudgetTable({
  e,
  months,
  rowExtra,
}: {
  e: EngagementDetail
  months: ReportDetail[]
  /** Layout C: a row opens to its items. */
  rowExtra?: (lineId: string) => {
    open: boolean
    toggle: () => void
    body: ReactNode
    count: number
  }
}) {
  const spent = spentByLine(months)
  const total = e.budgetLines.reduce((s, b) => s + b.current, 0)
  const totalSpent = e.budgetLines.reduce((s, b) => s + (spent.get(b.id) ?? 0), 0)
  return (
    <div className="ad-tablewrap">
      <table className="ad-table fr-table">
        <thead>
          <tr>
            <th>Line</th>
            <th>Budget line</th>
            <th className="ad-num">Approved</th>
            <th className="ad-num">Reported</th>
            <th className="ad-num">Remaining</th>
            <th>Used</th>
          </tr>
        </thead>
        <tbody>
          {e.budgetLines.map((b) => {
            const s = spent.get(b.id) ?? 0
            const pct = b.current ? Math.min(100, (s / b.current) * 100) : 0
            const x = rowExtra?.(b.id)
            return (
              <Fragment key={b.id}>
                <tr
                  className={x ? 'fr-clickable' : undefined}
                  onClick={x?.toggle}
                  aria-expanded={x ? x.open : undefined}
                >
                  <td className="ad-mono">{LINE_NUMBER[b.reportLine] ?? ''}</td>
                  <td>
                    {x && <span className="fr-caret">{x.open ? '▾' : '▸'}</span>}
                    {b.name}
                    {x && <span className="fr-count"> · {x.count} items</span>}
                  </td>
                  <td className="ad-num">{money(b.current)}</td>
                  <td className="ad-num">{money(s)}</td>
                  <td className={`ad-num ${b.current - s < 0 ? 'fr-over' : ''}`}>
                    {money(b.current - s)}
                  </td>
                  <td>
                    <span className="ad-progress fr-bar">
                      <i style={{ width: `${pct}%` }} />
                    </span>
                  </td>
                </tr>
                {x?.open && (
                  <tr className="fr-subrow">
                    <td colSpan={6}>{x.body}</td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <td></td>
            <td>Total</td>
            <td className="ad-num">{money(total)}</td>
            <td className="ad-num">{money(totalSpent)}</td>
            <td className="ad-num">{money(total - totalSpent)}</td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

/** The month's totals, line by line, as the funder's form shows them. */
export function FormLines({
  r,
  selected,
  onSelect,
}: {
  r: ReportDetail
  selected?: string | null
  onSelect?: (line: string | null) => void
}) {
  return (
    <div className="ad-tablewrap">
      <table className="ad-table fr-table">
        <thead>
          <tr>
            <th>Line</th>
            <th>Category</th>
            <th className="ad-num">Budget</th>
            <th className="ad-num">Previously billed</th>
            <th className="ad-num">This month</th>
            <th className="ad-num">Cumulative</th>
            <th className="ad-num">Remaining</th>
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l) => (
            <tr
              key={l.line}
              className={`${onSelect ? 'fr-clickable' : ''} ${selected === l.line ? 'fr-selected' : ''}`}
              onClick={onSelect ? () => onSelect(selected === l.line ? null : l.line) : undefined}
            >
              <td className="ad-mono">{LINE_NUMBER[l.line] ?? ''}</td>
              <td>{l.label}</td>
              <td className="ad-num">{money(l.budget)}</td>
              <td className="ad-num">{money(l.previouslyBilled)}</td>
              <td className="ad-num">
                <strong>{money(l.billedThisPeriod)}</strong>
              </td>
              <td className="ad-num">{money(l.cumulative)}</td>
              <td className="ad-num">{money(l.remaining)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ItemsTable({ items, showMonth = false }: { items: Item[]; showMonth?: boolean }) {
  if (!items.length) return <p className="ad-sub">No items.</p>
  return (
    <div className="ad-tablewrap">
      <table className="ad-table fr-table">
        <thead>
          <tr>
            {showMonth && <th>Month</th>}
            <th>Date</th>
            <th>Paid to</th>
            <th>What</th>
            {!showMonth && <th>Budget line</th>}
            <th className="ad-num">Charged</th>
            <th>Proof</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.key}>
              {showMonth && <td>{periodLabel(i.month.period)}</td>}
              <td>{shortDate(i.date)}</td>
              <td>{i.who}</td>
              <td className="fr-what">
                {i.what}
                {i.payroll && <span className="fr-tag">payroll</span>}
              </td>
              {!showMonth && <td>{i.budgetLineName}</td>}
              <td className="ad-num">{money(i.amount)}</td>
              <td>{i.proof}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The signed copy that counts, who approved the closing, and every earlier submission a reopening undid. */
export function Submission({ r }: { r: ReportDetail }) {
  return (
    <div className="fr-submission">
      <p>
        <strong>Submitted {shortDate(r.submittedAt)}</strong>
        {r.authorizedByName && (
          <>
            {' '}
            · approved by {r.authorizedByName} on {shortDate(r.authorizedAt)}
          </>
        )}
        {' · '}
        {r.signedCopy ? (
          <DocumentLink doc={r.signedCopy}>Signed copy</DocumentLink>
        ) : (
          <span className="fr-over">No signed copy on file</span>
        )}
      </p>
      {r.reopenings.length > 0 && (
        <details className="fr-reopenings">
          <summary>
            Reopened {r.reopenings.length} time{r.reopenings.length === 1 ? '' : 's'}: see the
            earlier submission{r.reopenings.length === 1 ? '' : 's'}
          </summary>
          <ol>
            {r.reopenings.map((o) => (
              <li key={o.id}>
                First submitted {shortDate(o.submittedAt)}
                {o.approvedByName && <>, approved by {o.approvedByName}</>}. Reopened{' '}
                {shortDate(o.reopenedAt)} by {o.reopenedBy}: “{o.reason}”{' '}
                {o.signedDocument && (
                  <DocumentLink doc={o.signedDocument}>Signed copy as first submitted</DocumentLink>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  )
}

/** "12 of 14 items have every proof". */
export function proofWords(items: Item[]) {
  const done = items.filter((i) => i.complete).length
  return `${done} of ${items.length} item${items.length === 1 ? '' : 's'} with every proof`
}

export const billedOf = (r: ReportDetail) => r.lines.reduce((t, l) => t + l.billedThisPeriod, 0)
