import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { MonitoredEngagement, SharedReport } from '@ad/types'
import { Placeholder } from '@/components/Placeholder'
import { Card, Empty, ErrorNote } from '@/components/ui'
import { useApi, useLoad } from '@/hooks/useApi'
import { periodLabel } from '@/lib/format'
import { FunderReport } from './shared/FunderReport'

/** A funder's monitor's home (#237): every engagement an owner opened to them, whichever workspace invited them. */
export function MonitorHome() {
  const { data, error } = useLoad<MonitoredEngagement[]>('/monitor/engagements')
  if (error) return <ErrorNote message={error} />
  if (!data) return <Placeholder />
  return (
    <>
      <div className="aud-head">
        <div>
          <h1 className="aud-h1">Engagements you monitor</h1>
          <p className="aud-sub">
            Each opens its submitted monthly reports, with the transactions and proof behind them.
          </p>
        </div>
      </div>
      <Card title="Engagements">
        <MonitoredTable list={data} />
      </Card>
    </>
  )
}

export function MonitoredTable({ list }: { list: MonitoredEngagement[] }) {
  if (!list.length)
    return (
      <Empty>
        No engagement is open to you right now. Ask the team that reports to you to add one.
      </Empty>
    )
  return (
    <div className="overflow-x-auto">
      <table className="aud-table">
        <thead>
          <tr>
            <th>Engagement</th>
            <th>Reported by</th>
            <th>Submitted</th>
          </tr>
        </thead>
        <tbody>
          {list.map((e) => (
            <tr key={e.id}>
              <td>
                <Link to={`/monitor/${e.id}`} className="font-semibold">
                  {e.name}
                </Link>
                <span className="aud-table-sub">
                  {[e.funder, e.number].filter(Boolean).join(' · ')}
                </span>
              </td>
              <td>{e.workspaceName}</td>
              <td>
                {e.lastMonth ? (
                  <>
                    {`${e.submittedMonths} month${e.submittedMonths === 1 ? '' : 's'}`}
                    <span className="aud-table-sub">{`Latest: ${periodLabel(e.lastMonth)}`}</span>
                  </>
                ) : (
                  'Nothing yet'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** One engagement as its monitor reads it: the page a funder link shows, with every submitted month. */
export function MonitorReport() {
  const { id } = useParams()
  const api = useApi()
  const base = `/monitor/engagements/${id}`
  const { data: r, error, status } = useLoad<SharedReport>(`${base}/report`)
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <>
      <p className="mb-3 text-sm">
        <Link to="/monitor">Engagements you monitor</Link>
      </p>
      {error ? (
        <ErrorNote
          message={
            status === 404
              ? 'This engagement is not open to you. Ask the team that reports on it.'
              : error
          }
        />
      ) : !r?.funder ? (
        <Placeholder />
      ) : (
        <FunderReport
          base={base}
          download={api.download}
          r={r}
          funder={r.funder}
          failed={failed}
          onError={(e) => setFailed((e as Error).message)}
          onRetry={() => setFailed(null)}
        />
      )}
    </>
  )
}
