import { programKey } from '@ad/types'
import { personIn } from './match-proof'
import { payMonthOf } from './pay-runs'
import type { PayrollCharge } from './payroll-details'
import type { ProgramHours } from './payroll-split'

/**
 * A person on several engagements whose pay names no program (owner's decision, 2026-12-30): each program gets their pay
 * by the hours they worked on it, over all the hours they worked. The hours come from the time report (its rows of that
 * run), else from the hours the owner typed for the month. Hours on no program here (admin, professional development)
 * keep their share off every engagement: not grant-funded. The shares need not add up to 100%.
 *
 * Example: Taylor works 160 hours, 80 on Youth Coding and 40 on Adult IT. Youth Coding gets 50% of the pay and Adult IT
 * 25%; the other 25% is on no engagement.
 *
 * Each such charge becomes one charge per program, its amount that program's share (the last takes the cents left, so
 * they add up to the charge), naming the program, so it lands as a charge that names its program does. Pure.
 */

/** Where a charge's split by hours came from, and the hours behind it. */
export interface ByHours {
  hours: number
  allHours: number
  /** The hours the owner typed for the month, not a time report's. */
  typed: boolean
  /** The owner excluded this pay: it is charged to no grant, and no hours are kept. */
  excluded?: boolean
}

/** A share of typed hours carries its engagement's id: two engagements may share a name. */
export type HoursCharge = PayrollCharge & {
  byHours?: ByHours
  engagementId?: string
  otherWork?: true
}

/** Hours the owner typed for a person and a month: on each engagement (by its name), and all they worked. */
export interface TypedHours {
  name: string
  /** yyyy-mm */
  period: string
  /** By name, with the engagement's id when known (two may share a name). */
  engagements: { name: string; hours: number; engagementId?: string }[]
  allHours: number
  /** Charged to no grant (owner's decision, 2026-12-30): `engagements` is empty and `allHours` 0. */
  excluded?: boolean
}

/** The rest of the hours the owner typed: work on no engagement here. */
export const OTHER_WORK = 'Other work (not grant-funded)'

const cents = (n: number) => Math.round(n * 100) / 100
const plain = (n: string) =>
  n
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/**
 * The one staff member a printed name is: the one whose name it is exactly, else the only one it could be. Null when
 * two could be (Morgan Lee and Morgan J Lee for "Morgan Lee" both match loosely): nothing is guessed.
 */
export function staffOf<S extends { printed: string }>(name: string, staff: S[]): S | null {
  const exact = staff.filter((s) => plain(s.printed) === plain(name))
  if (exact.length) return exact.length === 1 ? exact[0]! : null
  const loose = staff.filter((s) => personIn(name, s.printed))
  return loose.length === 1 ? loose[0]! : null
}

const names = (c: PayrollCharge) => !!programKey(c.job ?? '') || !!programKey(c.program ?? '')

export function splitByHours<C extends PayrollCharge>(
  charges: C[],
  input: {
    /** Each staff member as payroll prints them, with how many engagements they are tagged to. */
    staff: { printed: string; engagements: number }[]
    hours: ProgramHours[]
    typed?: TypedHours[]
    /** A time report of the set could not be read: its hours are unknown, so no split is taken from time reports. */
    hoursUnread?: boolean
  }
): (C & { byHours?: ByHours; engagementId?: string; otherWork?: true })[] {
  return charges.flatMap((c) => {
    if (c.wex || names(c) || !c.amount) return [c]
    // Ambiguous between two staff members: left unallocated, never guessed.
    const person = staffOf(c.name, input.staff)
    if (!person || person.engagements < 2) return [c]
    const rowsOfRun = input.hoursUnread
      ? []
      : input.hours.filter(
          (h) => h.end === c.end && h.hours > 0 && staffOf(h.name, input.staff) === person
        )
    // The time report splits the pay only when it shows hours on a program: hours on none alone say nothing.
    // A row that may be a total or hours of its own leaves the split to the hours the owner types.
    const reported =
      rowsOfRun.some((h) => !!h.program.trim()) && !rowsOfRun.some((h) => h.unclear)
        ? rowsOfRun
        : []
    const month = payMonthOf({ payDate: c.date, end: c.end })
    const typed = reported.length
      ? undefined
      : input.typed?.find((t) => t.period === month && staffOf(t.name, input.staff) === person)
    // Excluded by the owner: the whole pay on no engagement here, so no grant is charged.
    if (typed?.excluded)
      return [
        {
          ...c,
          staff: person.printed,
          job: null,
          program: OTHER_WORK,
          otherWork: true as const,
          byHours: { hours: 0, allHours: 0, typed: true, excluded: true },
        },
      ]
    type Row = { program: string; hours: number; engagementId?: string; otherWork?: true }
    const rows: Row[] = reported.length
      ? // A row with no program: hours worked on no program here, counted in all the hours.
        reported.map((h) =>
          h.program.trim()
            ? { program: h.program.trim(), hours: h.hours }
            : { program: OTHER_WORK, hours: h.hours, otherWork: true as const }
        )
      : typed
        ? [
            ...typed.engagements.map((e) => ({
              program: e.name,
              hours: e.hours,
              ...(e.engagementId ? { engagementId: e.engagementId } : {}),
            })),
            // The rest of what they worked: on no engagement here.
            {
              program: OTHER_WORK,
              hours: cents(typed.allHours - typed.engagements.reduce((t, e) => t + e.hours, 0)),
              otherWork: true as const,
            },
          ].filter((e) => e.hours > 0)
        : []
    // One row per program (per engagement, for typed hours), whatever rows the time report has for it.
    const byProgram = new Map<string, Row>()
    for (const r of rows) {
      // Work on no engagement has a key of its own, so no program's name can ever claim it.
      const key = r.otherWork ? '\u0000other' : (r.engagementId ?? (programKey(r.program) || ''))
      const had = byProgram.get(key)
      if (had) had.hours = cents(had.hours + r.hours)
      else byProgram.set(key, { ...r })
    }
    const groups = [...byProgram.values()]
    const allHours = cents(groups.reduce((t, g) => t + g.hours, 0))
    if (!(allHours > 0)) return [c]
    // Each share is its running total rounded less the one before: never below zero, and they add up to the charge.
    let before = 0
    let hoursSoFar = 0
    return groups.map((g) => {
      hoursSoFar = cents(hoursSoFar + g.hours)
      const upTo = cents((c.amount * hoursSoFar) / allHours)
      const amount = cents(upTo - before)
      before = upTo
      return {
        ...c,
        staff: person.printed,
        job: null,
        program: g.program,
        amount,
        ...(g.engagementId ? { engagementId: g.engagementId } : {}),
        ...(g.otherWork ? { otherWork: true as const } : {}),
        byHours: { hours: g.hours, allHours, typed: !reported.length },
      }
    })
  })
}
