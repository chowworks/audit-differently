import { programKey, type PayrollHoursShareDto, type ProgramNames } from '@ad/types'
import { programIn } from '../payroll/payroll-details'
import type { ProgramHours } from '../payroll/payroll-split'

/**
 * "Shared, by payroll hours", worked out from the month's time reports (owner's decision, 2026-12-29): the hours the
 * reports show on this engagement's program over every hour they show, everyone's, on every program. Only a time report
 * with a program column has hours by program (`hoursOf`); a PDF has none. The bookkeeper checks the figure and may change
 * it. Pure.
 */

const cents = (n: number) => Math.round(n * 100) / 100

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const monthWords = (period: string) =>
  `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`
const hoursWords = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })

export function hoursShare(input: {
  period: string
  engagement: { id: string; name: string }
  programs: ProgramNames[]
  files: { fileName: string; hours: ProgramHours[] }[]
}): PayrollHoursShareDto {
  const { period, engagement } = input
  const groups = input.programs.map((g, id) => ({ id, names: g.names }))
  // The engagement's program: the one linked to it, else the one named as it is (as the books and payroll read it).
  const linked = input.programs.findIndex((g) => g.engagementId === engagement.id)
  const own =
    linked >= 0
      ? linked
      : input.programs.findIndex(
          (g) =>
            !g.engagementId && g.names.some((n) => programKey(n) === programKey(engagement.name))
        )
  const ours = (program: string) =>
    own >= 0
      ? programIn(program, groups) === own
      : programKey(program) === programKey(engagement.name)
  const read = input.files.filter((f) => f.hours.length)
  const rows = read.flatMap((f) => f.hours)
  const none = (why: string): PayrollHoursShareDto => ({
    period,
    hours: null,
    allHours: null,
    percent: null,
    people: 0,
    files: read.map((f) => f.fileName),
    note: null,
    why,
  })
  if (!rows.length)
    return none(
      input.files.length
        ? `None of ${monthWords(period)}'s time reports shows hours by program. Only a time report with a program column (CSV or Excel) has them.`
        : `${monthWords(period)} has no time report saved yet. Match the month's payroll first.`
    )
  const allHours = cents(rows.reduce((t, r) => t + r.hours, 0))
  const hours = cents(rows.filter((r) => ours(r.program)).reduce((t, r) => t + r.hours, 0))
  if (allHours <= 0) return none(`${monthWords(period)}'s time reports show no hours.`)
  const percent = cents((hours / allHours) * 100)
  const people = new Set(rows.map((r) => programKey(r.name))).size
  return {
    period,
    hours,
    allHours,
    percent,
    people,
    files: read.map((f) => f.fileName),
    note: `${percent.toFixed(2)}% of ${monthWords(period)} payroll hours: ${hoursWords(hours)} of ${hoursWords(allHours)} hours on the time report`,
    why: null,
  }
}
