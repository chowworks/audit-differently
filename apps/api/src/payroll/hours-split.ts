import { programKey } from '@ad/types'
import { personIn } from './match-proof'
import { payMonthOf } from './pay-runs'
import type { PayrollCharge } from './payroll-details'
import type { ProgramHours } from './payroll-split'

/**
 * A person on several engagements whose pay names no program (owner's decision, 2026-12-30): each program gets their pay
 * by the hours they worked on it, over all the hours they worked. The hours come from the time report (its rows of that
 * run), else from the hours the owner typed for the month. Hours on no program here (admin, professional development)
 * keep their share off every engagement here (other funding is not ours to say). The shares need not add up to 100%.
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

export type HoursCharge = PayrollCharge & { byHours?: ByHours }

/** Hours the owner typed for a person and a month: on each engagement (by its name), and all they worked. */
export interface TypedHours {
  name: string
  /** yyyy-mm */
  period: string
  engagements: { name: string; hours: number }[]
  allHours: number
  /** Charged to no grant (owner's decision, 2026-12-30): `engagements` is empty and `allHours` 0. */
  excluded?: boolean
}

/** The rest of the hours the owner typed: work on no engagement here. */
export const OTHER_WORK = 'Other work (on no engagement here)'

const cents = (n: number) => Math.round(n * 100) / 100
const names = (c: PayrollCharge) => !!programKey(c.job ?? '') || !!programKey(c.program ?? '')

export function splitByHours<C extends PayrollCharge>(
  charges: C[],
  input: {
    /** Each staff member as payroll prints them, with how many engagements they are tagged to. */
    staff: { printed: string; engagements: number }[]
    hours: ProgramHours[]
    typed?: TypedHours[]
  }
): (C & { byHours?: ByHours })[] {
  return charges.flatMap((c) => {
    if (c.wex || names(c) || !c.amount) return [c]
    const person = input.staff.find((s) => personIn(c.name, s.printed))
    if (!person || person.engagements < 2) return [c]
    const reported = input.hours.filter(
      (h) => h.end === c.end && h.hours > 0 && personIn(h.name, person.printed)
    )
    const month = payMonthOf({ payDate: c.date, end: c.end })
    const typed = reported.length
      ? undefined
      : input.typed?.find((t) => t.period === month && personIn(t.name, person.printed))
    // Excluded by the owner: the whole pay on no engagement here, so no grant is charged.
    if (typed?.excluded)
      return [
        {
          ...c,
          job: null,
          program: OTHER_WORK,
          byHours: { hours: 0, allHours: 0, typed: true, excluded: true },
        },
      ]
    const rows = reported.length
      ? reported.map((h) => ({ program: h.program, hours: h.hours }))
      : typed
        ? [
            ...typed.engagements.filter((e) => e.hours > 0),
            // The rest of what they worked: on no engagement here.
            {
              name: OTHER_WORK,
              hours: cents(typed.allHours - typed.engagements.reduce((t, e) => t + e.hours, 0)),
            },
          ]
            .filter((e) => e.hours > 0)
            .map((e) => ({ program: e.name, hours: e.hours }))
        : []
    // One row per program, whatever rows the time report has for it.
    const byProgram = new Map<string, { program: string; hours: number }>()
    for (const r of rows) {
      const key = programKey(r.program) || ''
      const had = byProgram.get(key)
      if (had) had.hours = cents(had.hours + r.hours)
      else byProgram.set(key, { program: r.program, hours: r.hours })
    }
    const groups = [...byProgram.values()]
    const allHours = cents(groups.reduce((t, g) => t + g.hours, 0))
    if (!(allHours > 0)) return [c]
    let left = c.amount
    return groups.map((g, i) => {
      const amount = i === groups.length - 1 ? cents(left) : cents((c.amount * g.hours) / allHours)
      left -= amount
      return {
        ...c,
        job: null,
        program: g.program,
        amount,
        byHours: { hours: g.hours, allHours, typed: !reported.length },
      }
    })
  })
}
