/*
 * The interactive final report (#187): an engagement's submitted months, the records they cite and their proof, read
 * only. The page an auditor lands on.
 */
import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import type { AuditPackagePartsDto, EngagementDetail, ReportDetail } from '@ad/types'
import { useApi, useLoad } from '@/hooks/useApi'
import { Empty, ErrorNote, Notice } from '@/components/ui'
import { ReviewSwitch } from '@/ReviewSwitch'
import { ReportHead } from './parts'
import { LayoutA, LayoutB, LayoutC } from './layouts'
import './final-report.css'

// Design experiment (#187): delete with the layouts not chosen.
const LAYOUTS = [
  { key: 'a', label: 'One long report' },
  { key: 'b', label: 'Months in a side rail' },
  { key: 'c', label: 'By budget line' },
]

export function FinalReportPage() {
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const layout = LAYOUTS.some((l) => l.key === params.get('layout')) ? params.get('layout')! : 'a'
  const api = useApi()
  const { data: e, error } = useLoad<EngagementDetail>(`/engagements/${id}`)
  const [months, setMonths] = useState<ReportDetail[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    if (!e) return
    const submitted = e.reports
      .filter((r) => r.status === 'submitted')
      .sort((a, b) => a.period.localeCompare(b.period))
    Promise.all(submitted.map((r) => api.get<ReportDetail>(`/reports/${r.id}`)))
      .then(setMonths)
      .catch((x: unknown) =>
        setFailed(x instanceof Error ? x.message : 'The months could not be read.')
      )
  }, [e, api])

  const download = async () => {
    if (!e) return
    setBusy(true)
    try {
      const listing = await api.download<AuditPackagePartsDto>(
        `/engagements/${e.id}/audit-package`,
        `${e.name} - audit package.zip`
      )
      setDone(
        listing
          ? `The package is in ${listing.parts.length} parts; download them from the engagement page.`
          : 'Audit package downloaded.'
      )
    } catch (x) {
      setFailed(x instanceof Error ? x.message : 'The package could not be downloaded.')
    } finally {
      setBusy(false)
    }
  }

  if (error) return <ErrorNote message={error} />
  if (!e || (!months && !failed)) return <p className="ad-sub">Loading…</p>
  const Layout = layout === 'b' ? LayoutB : layout === 'c' ? LayoutC : LayoutA
  return (
    <div className="fr">
      <ReportHead e={e} months={months ?? []} onDownload={download} busy={busy} />
      <ErrorNote message={failed} />
      {done && (
        <Notice tone="ok" fade>
          {done}
        </Notice>
      )}
      {months && months.length === 0 ? (
        <Empty>No month has been submitted yet. The final report starts with the first one.</Empty>
      ) : (
        months && <Layout e={e} months={months} />
      )}
      <ReviewSwitch param="layout" options={LAYOUTS} current={layout} />
    </div>
  )
}
