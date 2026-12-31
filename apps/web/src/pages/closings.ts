// Where each engagement's month stands in the workspace's Month End Close: an owner's Home and the close page list the
// same months the same way.
import type { EngagementSummary, ReportDetail } from '@ad/types'
import { inMonth, monthState, readyToClose, type MonthState } from '@/nav/places'

export interface Closing {
  c: EngagementSummary
  s: MonthState
}
export interface Closings {
  /** Every engagement with work in the month. */
  all: Closing[]
  /** Nothing left to fix: an owner may approve them. */
  toApprove: Closing[]
  /** The same, but the month's payroll was never matched. */
  unmatched: Closing[]
  approved: Closing[]
  working: Closing[]
  submitted: Closing[]
  /** Every started month's payroll is matched; null while the months load. */
  matched: boolean | null
}

/** `months` null while they load: a month is then not said to wait on payroll. */
export function closingsOf(
  engagements: EngagementSummary[],
  period: string,
  months: Map<string, ReportDetail> | null,
  today = new Date()
): Closings {
  const all = inMonth(engagements, period).map((c) => ({ c, s: monthState(c, period, today) }))
  const started = all.filter((x) => x.s.report)
  const isMatched = (x: Closing) => !months || !!months.get(x.s.report!.id)?.payrollMatched
  const ready = started.filter((x) => readyToClose(x.s.report!))
  return {
    all,
    toApprove: ready.filter(isMatched),
    unmatched: ready.filter((x) => !isMatched(x)),
    approved: all.filter((x) => x.s.key === 'closed'),
    working: all.filter((x) => x.s.key === 'start' || (x.s.key === 'draft' && !ready.includes(x))),
    submitted: all.filter((x) => x.s.key === 'submitted'),
    matched: months && started.length > 0 && started.every(isMatched),
  }
}
