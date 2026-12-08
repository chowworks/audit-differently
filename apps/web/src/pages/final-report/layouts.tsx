/*
 * DESIGN EXPERIMENT (#187), review only: three layouts of the final report behind `?layout=a|b|c`. When the owner
 * picks one, keep it, delete the others, the ReviewSwitch and the parameter handling in FinalReportPage, and the
 * unused rules in final-report.css, in the same change.
 */
import { useState } from 'react'
import type { EngagementDetail, ReportDetail } from '@ad/types'
import { money, periodLabel, shortDate } from '@/lib/format'
import { Card } from '@/components/ui'
import {
  BudgetTable,
  FormLines,
  ItemsTable,
  Records,
  Submission,
  billedOf,
  itemsOf,
  proofWords,
} from './parts'

interface Props {
  e: EngagementDetail
  months: ReportDetail[]
}

/** A: one long report. Contract, budget vs actual, then each submitted month folded, opening in place. */
export function LayoutA({ e, months }: Props) {
  return (
    <>
      <Card title="Contract records">
        <Records e={e} />
      </Card>
      <Card title="Budget vs actual" aside={<span className="ad-sub">Submitted months only</span>}>
        <BudgetTable e={e} months={months} />
      </Card>
      <Card title="Submitted months">
        {months.map((r, n) => {
          const items = itemsOf(r, e)
          return (
            <details key={r.id} className="fr-month" open={n === months.length - 1}>
              <summary>
                <span className="fr-month-name">{periodLabel(r.period)}</span>
                <span>{money(billedOf(r))} reported</span>
                <span>{proofWords(items)}</span>
                <span>Submitted {shortDate(r.submittedAt)}</span>
                {r.reopenings.length > 0 && <span className="fr-tag">corrected</span>}
              </summary>
              <Submission r={r} />
              <h3 className="fr-h3">The form, line by line</h3>
              <FormLines r={r} />
              <h3 className="fr-h3">Items and their proof</h3>
              <ItemsTable items={items} />
            </details>
          )
        })}
      </Card>
    </>
  )
}

/** B: months down a side rail. The contract overview, or one month at a time; a form line filters the items. */
export function LayoutB({ e, months }: Props) {
  const [pick, setPick] = useState<string>('overview')
  const [line, setLine] = useState<string | null>(null)
  const r = months.find((m) => m.id === pick)
  const items = r ? itemsOf(r, e) : []
  const shown = line ? items.filter((i) => i.reportLine === line) : items
  return (
    <div className="fr-rail-layout">
      <nav className="fr-rail" aria-label="Report sections">
        <button
          type="button"
          className={pick === 'overview' ? 'fr-on' : ''}
          onClick={() => setPick('overview')}
        >
          <strong>Overview</strong>
          <span>Records and budget vs actual</span>
        </button>
        {months.map((m) => (
          <button
            key={m.id}
            type="button"
            className={pick === m.id ? 'fr-on' : ''}
            onClick={() => {
              setPick(m.id)
              setLine(null)
            }}
          >
            <strong>{periodLabel(m.period)}</strong>
            <span>
              {money(billedOf(m))}
              {m.reopenings.length > 0 && ' · corrected'}
            </span>
          </button>
        ))}
      </nav>
      <div className="fr-pane">
        {!r ? (
          <>
            <Card title="Contract records">
              <Records e={e} />
            </Card>
            <Card
              title="Budget vs actual"
              aside={<span className="ad-sub">Submitted months only</span>}
            >
              <BudgetTable e={e} months={months} />
            </Card>
          </>
        ) : (
          <>
            <Card title={periodLabel(r.period)}>
              <Submission r={r} />
            </Card>
            <Card
              title="The form, line by line"
              aside={<span className="ad-sub">Click a line to see its items</span>}
            >
              <FormLines r={r} selected={line} onSelect={setLine} />
            </Card>
            <Card
              title={
                line
                  ? `Items on ${r.lines.find((l) => l.line === line)?.label}`
                  : 'Items and their proof'
              }
              aside={<span className="ad-sub">{proofWords(shown)}</span>}
            >
              <ItemsTable items={shown} />
            </Card>
          </>
        )}
      </div>
    </div>
  )
}

/** C: by budget line. Each line opens to every item charged to it, month by month; the months are listed below. */
export function LayoutC({ e, months }: Props) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const items = months.flatMap((r) => itemsOf(r, e))
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  return (
    <>
      <Card title="Contract records">
        <Records e={e} />
      </Card>
      <Card
        title="Budget vs actual"
        aside={
          <span className="ad-sub">
            Click a line to see every item charged to it · {proofWords(items)}
          </span>
        }
      >
        <BudgetTable
          e={e}
          months={months}
          rowExtra={(id) => {
            const mine = items.filter((i) => i.budgetLineId === id)
            return {
              open: open.has(id),
              toggle: () => toggle(id),
              count: mine.length,
              body: <ItemsTable items={mine} showMonth />,
            }
          }}
        />
      </Card>
      <Card title="Submitted months">
        {months.map((r) => (
          <details key={r.id} className="fr-month">
            <summary>
              <span className="fr-month-name">{periodLabel(r.period)}</span>
              <span>{money(billedOf(r))} reported</span>
              <span>Submitted {shortDate(r.submittedAt)}</span>
              {r.reopenings.length > 0 && <span className="fr-tag">corrected</span>}
            </summary>
            <Submission r={r} />
            <FormLines r={r} />
          </details>
        ))}
      </Card>
    </>
  )
}
