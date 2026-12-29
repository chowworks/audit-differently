import { programKey, type PayrollHoursShareDto, type ProgramNames } from '@ad/types'
import { programIn } from '../payroll/payroll-details'
import { personIn } from '../payroll/match-proof'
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
  /** Saved time reports that could not be read: no share is proposed without them, as theirs may be most of the hours. */
  unread?: string[]
  /**
   * The staff list's reserved time (owner's decision, 2026-12-29): a person's program hours count less that percent,
   * their time kept for work no program pays for. Their hours on all programs (the whole) stay as the report shows.
   */
  staff?: { name: string; reservedPercent: number }[]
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
  // A row of another month's pay period (its file prints one) is that month's work, as the payroll match files it.
  const all = read.flatMap((f) => f.hours)
  const rows = all.filter((r) => !r.end || r.end.slice(0, 7) === period)
  const none = (why: string): PayrollHoursShareDto => ({
    period,
    hours: null,
    allHours: null,
    percent: null,
    people: 0,
    reserved: [],
    files: read.map((f) => f.fileName),
    note: null,
    why,
  })
  if (input.unread?.length)
    return none(
      `${input.unread.join(', ')} could not be read, so no share is proposed: its hours would be missing. Replace it in File Management.`
    )
  if (all.length && !rows.length)
    return none(
      `${monthWords(period)}'s time reports are of another month's pay period, so their hours are not this month's.`
    )
  if (!rows.length)
    return none(
      input.files.length
        ? `None of ${monthWords(period)}'s time reports shows hours by program. Only a time report with a program column (CSV or Excel) has them.`
        : `${monthWords(period)} has no time report saved yet. Match the month's payroll first.`
    )
  const allHours = cents(rows.reduce((t, r) => t + r.hours, 0))
  const mine = rows.filter((x) => ours(x.program))
  if (!mine.length) {
    const names = own >= 0 ? input.programs[own]!.names : [engagement.name]
    return none(
      `None of the time report's hours are on this engagement's program (${names.join(', ')}). Check the project names on the time report against the program names in Workspace Settings.`
    )
  }
  const staff = input.staff ?? []
  // Whose reserved time a row is: the staff member of exactly that name, else the one person its name can be. Two who
  // could be the row's person (Morgan Lee, Morgan J Lee) propose nothing, as either reserve could be the wrong one.
  const personOf = (name: string) => {
    const exact = staff.filter((x) => programKey(x.name) === programKey(name))
    if (exact.length) return exact.length === 1 ? exact[0]! : 'unclear'
    const like = staff.filter((x) => personIn(name, x.name))
    return like.length > 1 ? 'unclear' : (like[0] ?? null)
  }
  const reservedBy = new Map<string, { name: string; percent: number; hours: number }>()
  let hours = 0
  for (const r of mine) {
    const who = personOf(r.name)
    if (who === 'unclear')
      return none(
        `${r.name} on the time report could be more than one person on the staff list, so no share is proposed. Make their names on the staff list tell them apart.`
      )
    const p = who && who.reservedPercent > 0 ? who : null
    const off = p ? (r.hours * p.reservedPercent) / 100 : 0
    hours += r.hours - off
    if (p) {
      const seen = reservedBy.get(p.name) ?? { name: p.name, percent: p.reservedPercent, hours: 0 }
      seen.hours = cents(seen.hours + off)
      reservedBy.set(p.name, seen)
    }
  }
  hours = cents(hours)
  const reserved = [...reservedBy.values()]
  if (allHours <= 0) return none(`${monthWords(period)}'s time reports show no hours.`)
  const percent = cents((hours / allHours) * 100)
  const people = new Set(rows.map((r) => programKey(r.name))).size
  return {
    period,
    hours,
    allHours,
    percent,
    people,
    reserved,
    files: read.map((f) => f.fileName),
    note: `${percent.toFixed(2)}% of ${monthWords(period)} payroll hours: ${hoursWords(hours)} of ${hoursWords(allHours)} hours on the time report${reserved.length ? `, less reserved time (${reserved.map((x) => `${x.name} ${x.percent}%`).join(', ')})` : ''}`,
    why: null,
  }
}
