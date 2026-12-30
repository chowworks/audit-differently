import { PAYROLL_DOCUMENT_KINDS, type ReportItem, type SharedReport } from '@ad/types'
import { proofLabel } from '@/lib/final-report'
import { money, periodLabel, shortDate } from '@/lib/format'
import { Evidence, highlightOf, pageOf } from '../final-report/TransactionView'

/** The transaction open in the drawer, and which of its documents. */
export interface OpenItem {
  item: ReportItem
  at: number
}

/** The drawer on a shared link's page, for chosen transactions (#236) and a funder's months (#237) alike. */
export function SharedEvidence({
  token,
  list,
  lines,
  open,
  setOpen,
}: {
  token: string
  list: ReportItem[]
  lines: SharedReport['lineLabels']
  open: OpenItem
  setOpen: (o: OpenItem | null) => void
}) {
  const { item, at } = open
  return (
    <Evidence
      head={`${item.payee}, ${shortDate(item.date)}: ${money(item.amount)}`}
      list={list}
      item={item}
      facts={[
        ['Date', shortDate(item.date)],
        ['Paid to', item.payee],
        ['Line', lines.find((l) => l.line === item.line)?.label ?? item.line],
        ['Month reported', periodLabel(item.period)],
        ['Charged to the grant', money(item.amount)],
        ['What', item.what],
      ]}
      steps={item.documents.map((d) => ({
        title: proofLabel(d),
        doc: d.document,
        src: (PAYROLL_DOCUMENT_KINDS as readonly string[]).includes(d.document.kind)
          ? `/shared/${token}/proof/${item.target}/${item.id}/${d.document.id}`
          : `/shared/${token}/documents/${d.document.id}/file`,
        page: pageOf(d, item.noteFirst),
        said: highlightOf(d),
      }))}
      step={at}
      onStep={(n) => setOpen({ item, at: n })}
      onPick={(i) => setOpen({ item: i, at: 0 })}
      onClose={() => setOpen(null)}
    />
  )
}
