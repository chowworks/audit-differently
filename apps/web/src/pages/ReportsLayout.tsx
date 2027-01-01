import type { ReactNode } from 'react'
import { HandCard } from '@/components/HandCard'
import { Card } from '@/components/ui'

/**
 * A reader's list of engagements and their submitted months: an auditor's final reports and a funder's monitor's home
 * (#237). Each passes its own heading and table.
 */
export function ReportsLayout({
  eyebrow,
  title,
  sub,
  children,
}: {
  eyebrow?: ReactNode
  title: string
  sub: string
  children: ReactNode
}) {
  return (
    <>
      <div className="aud-head">
        <div>
          {eyebrow && <p className="aud-eyebrow">{eyebrow}</p>}
          <h1 className="aud-h1">{title}</h1>
          <p className="aud-sub">{sub}</p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <Card title="Engagements">{children}</Card>
        </div>
        <HandCard title="What you see here" icon="🗄️" lead="Each engagement's submitted months.">
          <p>
            The report the team submitted to the funder, its expenses and payroll, and the proof
            behind them. A month the team reopens to correct shows again once it is submitted.
          </p>
        </HandCard>
      </div>
    </>
  )
}
