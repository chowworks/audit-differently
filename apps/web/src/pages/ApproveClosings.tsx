import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { EngagementSummary, ReportDetail } from '@ad/types'
import { Card, Chip } from '@/components/ui'
import { shortDate } from '@/lib/format'
import { monthPath } from '@/nav/places'
import { closingsOf, type Closing } from '@/pages/closings'
import type { GridShow } from '@/pages/WorkspacePayrollSummary'
import './owner-home.css'

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/**
 * Month End Close's last steps, an engagement a row: what it still needs, then its closing to approve and its report to
 * sign. A row opens the month over the page, the same view as its own page; "Show what is left" filters the grids.
 */
export function ApproveClosings({
  engagements,
  period,
  months,
  onOpen,
  onShow,
}: {
  engagements: EngagementSummary[]
  period: string
  months: ReportDetail[] | null
  onOpen: (reportId: string) => void
  /** Filters the grids below; absent while there are none. */
  onShow?: (show: GridShow) => void
}) {
  const byId = months && new Map(months.map((r) => [r.id, r]))
  const s = closingsOf(engagements, period, byId)
  const press = (words: string) => <span className="aud-btn aud-btn-navy aud-btn-sm">{words}</span>
  const see = (words: string) => <span className="aud-linkbtn">{words}</span>
  const row = (x: Closing, note: string, action: ReactNode, go?: () => void) => {
    const r = x.s.report
    const cells = (
      <>
        <span className="oh-who">
          <b className="aud-name2">{x.c.name}</b>
          <small className={x.s.late ? 'text-danger' : ''}>{note}</small>
        </span>
        <span className="oh-act">{action}</span>
      </>
    )
    return (
      <li key={x.c.id} data-zoom={`eng:${x.c.id}${r ? ` report:${r.id}` : ''}`}>
        {r ? (
          <button type="button" className="oh-row oh-row2" onClick={go ?? (() => onOpen(r.id))}>
            {cells}
          </button>
        ) : (
          <Link to={monthPath(x.c, period)} className="oh-row oh-row2">
            {cells}
          </Link>
        )}
      </li>
    )
  }
  const checks = (x: Closing) =>
    x.s.report!.openAttention
      ? `${count(x.s.report!.openAttention, 'thing')} to check`
      : 'Nothing left to fix'
  if (!s.all.length) return null
  return (
    <Card title="Approve each closing" className="oh-rows">
      <ul>
        {s.toApprove.map((x) => row(x, checks(x), press('Review and approve')))}
        {s.approved.map((x) => {
          const m = byId?.get(x.s.report!.id)
          return row(
            x,
            m?.signedCopy
              ? `Signed ${shortDate(m.signedCopy.uploadedAt)}`
              : m?.authorizedAt
                ? `Approved ${shortDate(m.authorizedAt)}`
                : 'Approved',
            press(m?.signedCopy ? 'Submit' : 'Sign & Finalize')
          )
        })}
        {s.unmatched.map((x) =>
          row(x, 'Nothing else left to fix', <Chip tone="warn">Needs payroll</Chip>)
        )}
        {s.working.map((x) => {
          const n = x.s.report?.openBlockers ?? 0
          // The grids show charges and payments; a month held only by a check on the whole month is opened instead.
          const blocks = byId
            ?.get(x.s.report?.id ?? '')
            ?.checks.filter((k) => k.status === 'open' && k.severity === 'blocker')
          const rows = !blocks || blocks.some((k) => k.expenseId || k.wexPaymentId)
          const grids = n > 0 && rows && onShow
          return row(
            x,
            !x.s.report ? 'Not started' : n ? `${n} to fix` : 'Nothing recorded yet',
            see(
              !x.s.report
                ? 'Start the month'
                : grids
                  ? 'Show what is left ↓'
                  : n
                    ? `See ${n} to fix`
                    : 'Open'
            ),
            grids
              ? () =>
                  grids({
                    grid: 'expenses',
                    only: {
                      label: `${x.c.name} · to fix`,
                      has: (r) => r.group === x.c.id && r.tone === 'red',
                    },
                  })
              : undefined
          )
        })}
      </ul>
      {s.submitted.length > 0 && (
        <p className="oh-foot">
          {s.submitted.length === s.all.length ? 'All ' : ''}
          {count(s.submitted.length, 'report')} submitted to the funder
        </p>
      )}
    </Card>
  )
}
