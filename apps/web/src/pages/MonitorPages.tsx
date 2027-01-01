import { useState } from 'react'
import { useParams } from 'react-router-dom'
import type { MonitoredEngagement, SharedReport } from '@ad/types'
import { Placeholder } from '@/components/Placeholder'
import { ErrorNote } from '@/components/ui'
import { useApi, useLoad } from '@/hooks/useApi'
import { EngagementList, SubmittedCell, type EngagementListView } from './EngagementsTable'
import { plural } from './report-layouts/shared'
import { ReportsLayout } from './ReportsLayout'
import { FunderReport } from './shared/FunderReport'

/** A funder's monitor's home (#237): every engagement an owner opened to them, whichever workspace invited them. */
export function MonitorHome() {
  const { data, error } = useLoad<MonitoredEngagement[]>('/monitor/engagements')
  if (error) return <ErrorNote message={error} />
  if (!data) return <Placeholder />
  return <MonitoredList list={data} />
}

/** A monitor's columns: which team reports it, in place of an auditor's award amount. */
const MONITOR_VIEW: EngagementListView<MonitoredEngagement> = {
  href: (e) => `/monitor/${e.id}`,
  heads: (
    <>
      <th>Reported by</th>
      <th>Last submitted</th>
    </>
  ),
  cells: (e) => (
    <>
      <td>{e.workspaceName}</td>
      <SubmittedCell period={e.lastMonth} note={plural(e.submittedMonths, 'month')} />
    </>
  ),
  search: (e) => e.workspaceName,
  searchHint: 'Search name, number, funder or team',
  empty: 'No engagement is open to you right now. Ask the team that reports to you to add one.',
}

/** The auditor's final reports list, with a monitor's columns. */
export function MonitoredList({ list }: { list: MonitoredEngagement[] }) {
  return (
    <ReportsLayout
      title="Engagements you monitor"
      sub="Each opens its submitted monthly reports, with the transactions and proof behind them."
    >
      <EngagementList listKey="monitor" engagements={list} fields={[]} view={MONITOR_VIEW} />
    </ReportsLayout>
  )
}

/** One engagement as its monitor reads it: the page a funder link shows, with every submitted month. */
export function MonitorReport() {
  const { id } = useParams()
  const api = useApi()
  const base = `/monitor/engagements/${id}`
  const { data: r, error, status } = useLoad<SharedReport>(`${base}/report`)
  const [failed, setFailed] = useState<string | null>(null)
  if (error)
    return (
      <ErrorNote
        message={
          status === 404
            ? 'This engagement is not open to you. Ask the team that reports on it.'
            : error
        }
      />
    )
  if (!r?.funder) return <Placeholder />
  return (
    <FunderReport
      base={base}
      download={api.download}
      r={r}
      funder={r.funder}
      failed={failed}
      onError={(e) => setFailed((e as Error).message)}
      onRetry={() => setFailed(null)}
    />
  )
}
