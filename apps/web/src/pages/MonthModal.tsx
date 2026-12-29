import { useSearchParams } from 'react-router-dom'
import { Modal } from '@/components/ui'
import { useNav } from '@/nav/NavData'
import { Month } from '@/pages/ReportPage'

/** A month over the list it was opened from: the same view as its own page, so closing it is back on the list. */
function MonthModal({ reportId, onClose }: { reportId: string; onClose: () => void }) {
  const { engagements } = useNav()
  const c = engagements?.find((e) => e.reports.some((r) => r.id === reportId)) ?? null
  return (
    <Modal title={c?.name ?? 'Month'} onClose={onClose} full>
      <Month id={reportId} engagement={c} onGone={onClose} />
    </Modal>
  )
}

/**
 * The month open over a list, kept in the address (`?open=`): the browser's Back closes it, and Close on the funder's
 * form opened from it comes back to it.
 */
export function useMonthModal() {
  const [params, setParams] = useSearchParams()
  const id = params.get('open')
  const put = (next: string | null) =>
    setParams(
      (was) => {
        const q = new URLSearchParams(was)
        if (next) q.set('open', next)
        else q.delete('open')
        return q
      },
      { replace: !next }
    )
  return {
    openMonth: (reportId: string) => put(reportId),
    monthModal: id && <MonthModal key={id} reportId={id} onClose={() => put(null)} />,
  }
}
