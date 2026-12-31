import { PAYROLL_BUDGET_KINDS, type PayrollBudgetKind, type PayrollSplitDto } from '@ad/types'
import { staffOf, type HoursCharge } from './hours-split'
import { personIn } from './match-proof'
import { payMonthOf } from './pay-runs'
import { engagementOfCharge, type PayrollCharge } from './payroll-details'
import { splitOf, type ProgramHours } from './payroll-split'

export { engagementOfCharge }
import { printedName, type ParticipantRow, type StaffRow } from './staff-match'

/**
 * The payroll lines Save puts on each engagement's month from payroll details (owner's decision, 2026-10-20, #22): the
 * pay the match proves is the engagement's payroll on its budget. Each staff member's pay in each run is one line on the
 * budget line ticked "Staff pay", their employer taxes and benefits one on "Staff taxes and benefits"; the participants'
 * employer taxes in each run one line on "Participant taxes" (their pay counts from their payments, not from a line). A
 * line carries its key, so saving again changes it rather than adding a second. Pure: Save reads the rows and writes.
 */

/** An engagement month the lines may land on, with its budget lines' ticks and the staff lines a person entered. */
export interface LineMonth {
  reportId: string
  engagementId: string
  engagementName: string
  /**
   * Every name the engagement goes by in payroll and accounting files: its own, and the program names (the workspace's
   * list, `programNamesOf`) of its program. Its name alone when left out.
   */
  names?: string[]
  /** Its budget lines: the payroll each holds. */
  lines: { id: string; payroll: string[] }[]
  /** The pay dates (yyyy-mm-dd) of the staff payroll lines already on the month that the match did not write. */
  enteredStaffDates: string[]
}

export interface PayrollLineWrite {
  /** `staff:<staffId>:<run end>:pay|taxes` or `participants:<run end>:taxes`: unique on its month. */
  key: string
  kind: PayrollBudgetKind
  reportId: string
  engagementId: string
  budgetLineId: string
  /** The run's pay date (yyyy-mm-dd), the line's date. */
  date: string
  start: string | null
  end: string
  amount: number
  /** Whose pay: the staff member's id, or null for a run's participants together. */
  staffId: string | null
  /** As the line's description says it: the person's name, or "Participants". */
  who: string
  account: string
  /** A staff line's run split by program, when the person's pay is charged to several; else null. */
  split?: PayrollSplitDto | null
}

/** Why a charge reached no line, said once per person and run on the plan. */
export interface PayrollLineSkip {
  who: string
  end: string
  why: 'no-engagement' | 'other-program' | 'other-month' | 'no-month' | 'no-line' | 'entered'
}

/** Payroll an engagement's month is charged that no budget line takes: none is ticked for its kind. Never saved. */
export interface PayrollLineUnbudgeted {
  reportId: string
  engagementId: string
  kind: PayrollBudgetKind
  amount: number
}

const cents = (n: number) => Math.round(n * 100) / 100

/**
 * Each month's kinds of payroll the match charged but wrote no line for, as Save keeps them on the month
 * (`MonthlyReport.payrollLeftOff`, #146): once a line holds one, the month is matched again. A month with none is [].
 */
export function leftOffByMonth(
  unbudgeted: Pick<PayrollLineUnbudgeted, 'reportId' | 'kind'>[],
  reportIds: string[]
): Map<string, PayrollBudgetKind[]> {
  return new Map(
    reportIds.map((id) => [
      id,
      PAYROLL_BUDGET_KINDS.filter((k) => unbudgeted.some((u) => u.reportId === id && u.kind === k)),
    ])
  )
}

/** The line ticked for a kind on an engagement's month; null when no line holds it. */
const lineFor = (m: LineMonth, kind: PayrollBudgetKind) =>
  m.lines.find((l) => l.payroll.includes(kind))?.id ?? null

export function payrollLinesOf(input: {
  charges: PayrollCharge[]
  staff: StaffRow[]
  participants: ParticipantRow[]
  months: LineMonth[]
  /** The month matched, yyyy-mm: a charge of a run of another month (`payMonthOf`) is that month's, never this one's. */
  period?: string
  /** Hours by person and program from the time reports (`hoursOf`): each program's hours on a line's split. */
  hours?: ProgramHours[]
  /** The workspace's programs by every name each goes by, for a line's split. */
  programs?: string[][]
}): {
  writes: PayrollLineWrite[]
  skipped: PayrollLineSkip[]
  unbudgeted: PayrollLineUnbudgeted[]
} {
  const names = new Map(
    input.months.map((m) => [m.engagementId, [m.engagementName, ...(m.names ?? [])]])
  )
  const monthOf = new Map(input.months.map((m) => [m.engagementId, m]))
  const writes = new Map<string, PayrollLineWrite>()
  const skipped: PayrollLineSkip[] = []
  const unbudgeted = new Map<string, PayrollLineUnbudgeted>()
  const noLine = (m: LineMonth, kind: PayrollBudgetKind, amount: number) => {
    const key = `${m.reportId}|${kind}`
    const had = unbudgeted.get(key)
    if (had) had.amount = cents(had.amount + amount)
    else
      unbudgeted.set(key, {
        reportId: m.reportId,
        engagementId: m.engagementId,
        kind,
        amount: cents(amount),
      })
  }
  const skip = (s: PayrollLineSkip) => {
    if (!skipped.some((x) => x.who === s.who && x.end === s.end && x.why === s.why)) skipped.push(s)
  }
  // The charges each line is made of, for its split.
  const madeOf = new Map<string, Set<PayrollCharge>>()
  const printedOf = new Map<string, string>()
  const add = (w: Omit<PayrollLineWrite, 'amount'>, amount: number, c?: PayrollCharge) => {
    if (c)
      madeOf.set(
        `${w.reportId}|${w.key}`,
        (madeOf.get(`${w.reportId}|${w.key}`) ?? new Set()).add(c)
      )
    const had = writes.get(`${w.reportId}|${w.key}`)
    if (had) had.amount = cents(had.amount + amount)
    else writes.set(`${w.reportId}|${w.key}`, { ...w, amount: cents(amount) })
  }

  const printedStaff = input.staff.map((row) => ({ row, printed: printedName(row.name) }))
  for (const c of input.charges) {
    if (!c.end || !c.amount) continue
    const date = c.date ?? c.end
    const otherMonth =
      !!input.period && payMonthOf({ payDate: c.date, end: c.end }) !== input.period
    if (!c.wex) {
      // The person the split read (`staffOf`: exactly, else the only one it could be), else the first it could be.
      // A share split by hours is only ever the person the split read.
      const person =
        staffOf(c.name, printedStaff)?.row ??
        ((c as HoursCharge).byHours
          ? undefined
          : input.staff.find((s) => personIn(c.name, printedName(s.name))))
      if (!person) continue
      const { id, why } = engagementOfCharge(c, person.engagementIds, names)
      if (!id) {
        skip({ who: person.name, end: c.end, why: why ?? 'no-engagement' })
        continue
      }
      if (otherMonth) {
        skip({ who: person.name, end: c.end, why: 'other-month' })
        continue
      }
      const m = monthOf.get(id)
      if (!m) {
        skip({ who: person.name, end: c.end, why: 'no-month' })
        continue
      }
      // A run whose staff pay a person already entered on the month is proved as it is, never counted twice.
      if (m.enteredStaffDates.includes(date)) {
        skip({ who: person.name, end: c.end, why: 'entered' })
        continue
      }
      const kind: PayrollBudgetKind = c.pay ? 'staff-pay' : 'staff-taxes'
      const budgetLineId = lineFor(m, kind)
      if (!budgetLineId) {
        skip({ who: person.name, end: c.end, why: 'no-line' })
        noLine(m, kind, c.amount)
        continue
      }
      add(
        {
          key: `staff:${person.id}:${c.end}:${c.pay ? 'pay' : 'taxes'}`,
          kind,
          reportId: m.reportId,
          engagementId: m.engagementId,
          budgetLineId,
          date,
          start: c.start,
          end: c.end,
          staffId: person.id,
          who: person.name,
          account: c.account,
        },
        c.amount,
        c
      )
      printedOf.set(person.id, printedName(person.name))
      continue
    }
    // A participant's pay counts from their payment; their employer taxes, the run's together, are a line.
    if (c.pay) continue
    // A name on several engagements goes by the charge's job, as a staff member's does; never the first row found.
    const rows = input.participants.filter((x) => personIn(c.name, printedName(x.displayName)))
    if (!rows.length) continue
    const { id, why } = engagementOfCharge(c, [...new Set(rows.map((x) => x.engagementId))], names)
    if (!id) {
      skip({ who: rows[0]!.displayName, end: c.end, why: why ?? 'no-engagement' })
      continue
    }
    if (otherMonth) {
      skip({ who: 'Participants', end: c.end, why: 'other-month' })
      continue
    }
    const m = monthOf.get(id)
    if (!m) continue
    const budgetLineId = lineFor(m, 'participant-taxes')
    if (!budgetLineId) {
      skip({ who: 'Participants', end: c.end, why: 'no-line' })
      noLine(m, 'participant-taxes', c.amount)
      continue
    }
    add(
      {
        key: `participants:${c.end}:taxes`,
        kind: 'participant-taxes',
        reportId: m.reportId,
        engagementId: m.engagementId,
        budgetLineId,
        date,
        start: c.start,
        end: c.end,
        staffId: null,
        who: 'Participants',
        account: c.account,
      },
      c.amount
    )
  }
  for (const [k, w] of writes) {
    if (!w.staffId) continue
    w.split = splitOf({
      who: w.who,
      printed: printedOf.get(w.staffId) ?? w.who,
      end: w.end,
      start: w.start,
      pay: w.kind === 'staff-pay',
      charges: input.charges,
      mine: madeOf.get(k) ?? new Set(),
      hours: input.hours ?? [],
      programs: input.programs ?? [],
    })
  }
  return {
    // A run booked and reversed in the same file (an accrual and its reversal) nets to nothing: no line of $0.00.
    writes: [...writes.values()]
      .filter((w) => w.amount !== 0)
      .sort((a, b) => a.reportId.localeCompare(b.reportId) || a.key.localeCompare(b.key)),
    skipped,
    // A run booked and reversed nets to nothing: nothing is missing for it.
    unbudgeted: [...unbudgeted.values()].filter((u) => u.amount !== 0),
  }
}

/**
 * The line's item number, short and unique on its engagement: PR-<run end>-<whose>, with T for taxes. By the run's
 * end, the line's key, never its date: one journal entry may book two runs on one day.
 */
export function payrollItemNumber(w: PayrollLineWrite): string {
  const whose = w.staffId ? w.staffId.replace(/-/g, '').slice(0, 6).toUpperCase() : 'PART'
  return `PR-${w.end.replace(/-/g, '')}-${whose}${w.kind.endsWith('taxes') ? '-T' : ''}`
}
