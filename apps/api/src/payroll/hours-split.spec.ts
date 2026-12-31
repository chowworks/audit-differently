import { splitByHours, OTHER_WORK } from './hours-split'
import type { PayrollCharge } from './payroll-details'
import { payrollLinesOf, type LineMonth } from './payroll-lines'
import { splitNoteText } from './split-note'
import type { StaffRow } from './staff-match'

const charge = (over: Partial<PayrollCharge> = {}): PayrollCharge => ({
  name: 'Taylor Brooks',
  type: 'Salary',
  job: null,
  account: '6000 Salaries',
  amount: 4000,
  date: '2026-09-30',
  start: '2026-09-01',
  end: '2026-09-30',
  program: null,
  pay: true,
  wex: false,
  line: { page: 1, text: 'Taylor Brooks | Salary | 4000', x: 0, y: 0, width: 0, height: 0 },
  ...over,
})
const staff: StaffRow[] = [
  { id: 's-taylor', name: 'Taylor Brooks', engagementIds: ['e-ycp', 'e-ait'] },
  { id: 's-alex', name: 'Alex Rivera', engagementIds: ['e-ycp'] },
]
const people = staff.map((s) => ({ printed: s.name, engagements: s.engagementIds.length }))
// Taylor works 160 hours: 80 on Youth Coding, 40 on Adult IT, 40 on admin.
const hours = [
  { name: 'Taylor Brooks', program: 'Youth Coding Program', end: '2026-09-30', hours: 80 },
  { name: 'Taylor Brooks', program: 'Adult IT', end: '2026-09-30', hours: 40 },
  { name: 'Taylor Brooks', program: 'Admin', end: '2026-09-30', hours: 40 },
]
const month = (id: 'ycp' | 'ait'): LineMonth => ({
  reportId: `r-${id}`,
  engagementId: `e-${id}`,
  engagementName: id === 'ycp' ? 'Youth Coding' : 'Adult IT Training',
  names: [id === 'ycp' ? 'Youth Coding Program' : 'Adult IT'],
  lines: [
    { id: `${id}-salaries`, payroll: ['staff-pay'] },
    { id: `${id}-fringe`, payroll: ['staff-taxes'] },
  ],
  enteredStaffDates: [],
})

describe('splitByHours', () => {
  it('splits pay that names no program by the time report: 50%, 25%, and the rest on no engagement', () => {
    const out = splitByHours([charge()], { staff: people, hours })
    expect(out.map((c) => [c.program, c.amount, c.byHours])).toEqual([
      ['Youth Coding Program', 2000, { hours: 80, allHours: 160, typed: false }],
      ['Adult IT', 1000, { hours: 40, allHours: 160, typed: false }],
      ['Admin', 1000, { hours: 40, allHours: 160, typed: false }],
    ])
  })

  it('leaves a charge that names its program, a person on one engagement, and one with no hours as they are', () => {
    const named = charge({ job: 'Adult IT' })
    const alex = charge({ name: 'Alex Rivera' })
    expect(splitByHours([named, alex], { staff: people, hours })).toEqual([named, alex])
    const none = charge()
    expect(splitByHours([none], { staff: people, hours: [] })).toEqual([none])
    // Another run's hours are not this run's.
    expect(
      splitByHours([none], {
        staff: people,
        hours: hours.map((h) => ({ ...h, end: '2026-09-15' })),
      })
    ).toEqual([none])
  })

  it('uses the hours the owner typed for the month when the time report shows none, the rest as other work', () => {
    const typed = [
      {
        name: 'Taylor Brooks',
        period: '2026-09',
        engagements: [
          { name: 'Youth Coding', hours: 80 },
          { name: 'Adult IT Training', hours: 40 },
        ],
        allHours: 160,
      },
    ]
    const out = splitByHours([charge({ amount: 1000.01 })], { staff: people, hours: [], typed })
    expect(out.map((c) => [c.program, c.amount, c.byHours?.typed])).toEqual([
      ['Youth Coding', 500.01, true],
      ['Adult IT Training', 250, true],
      [OTHER_WORK, 250, true],
    ])
    // The time report wins when it has the run's hours.
    expect(splitByHours([charge()], { staff: people, hours, typed })[0]!.byHours?.typed).toBe(false)
    // Unless a row of it may be a total or hours of its own: then the typed hours split it, and with none it waits.
    const unclear = [
      { name: 'Taylor Brooks', program: '', end: '2026-09-30', hours: 80, unclear: true as const },
      { name: 'Taylor Brooks', program: 'Youth Coding Program', end: '2026-09-30', hours: 80 },
    ]
    expect(
      splitByHours([charge()], { staff: people, hours: unclear, typed })[0]!.byHours?.typed
    ).toBe(true)
    expect(splitByHours([charge()], { staff: people, hours: unclear })[0]!.byHours).toBeUndefined()
  })

  it('counts hours on no program in all the hours, so a program gets only its share', () => {
    const out = splitByHours([charge()], {
      staff: people,
      hours: [
        { name: 'Taylor Brooks', program: 'Youth Coding Program', end: '2026-09-30', hours: 80 },
        { name: 'Taylor Brooks', program: '', end: '2026-09-30', hours: 80 },
      ],
    })
    expect(out.map((c) => [c.program, c.amount])).toEqual([
      ['Youth Coding Program', 2000],
      [OTHER_WORK, 2000],
    ])
  })

  it("splits nothing from time reports when one couldn't be read, and never guesses between two staff", () => {
    const c = charge()
    expect(splitByHours([c], { staff: people, hours, hoursUnread: true })).toEqual([c])
    // Morgan Lee and Morgan J Lee: Morgan Lee's pay takes Morgan Lee's hours only.
    const two = [
      { printed: 'Morgan Lee', engagements: 2 },
      { printed: 'Morgan J Lee', engagements: 2 },
    ]
    const morgan = charge({ name: 'Morgan Lee' })
    const out = splitByHours([morgan], {
      staff: two,
      hours: [
        { name: 'Morgan Lee', program: 'Adult IT', end: '2026-09-30', hours: 40 },
        { name: 'Morgan J Lee', program: 'Youth Coding Program', end: '2026-09-30', hours: 120 },
      ],
    })
    expect(out.map((x) => [x.program, x.amount])).toEqual([['Adult IT', 4000]])
    // A name that could be either is left unallocated.
    const either = charge({ name: 'Lee, Morgan' })
    expect(
      splitByHours([either], {
        staff: [...two, { printed: 'Morgan K Lee', engagements: 2 }],
        hours,
      })
    ).toEqual([either])
  })

  it("uses the owner's typed hours when the time report shows hours on no program only", () => {
    const out = splitByHours([charge()], {
      staff: people,
      hours: [{ name: 'Taylor Brooks', program: '', end: '2026-09-30', hours: 160 }],
      typed: [
        {
          name: 'Taylor Brooks',
          period: '2026-09',
          allHours: 160,
          engagements: [{ name: 'Youth Coding Program', hours: 80 }],
        },
      ],
    })
    expect(out.map((c) => [c.program, c.amount, c.byHours?.typed])).toEqual([
      ['Youth Coding Program', 2000, true],
      [OTHER_WORK, 2000, true],
    ])
  })

  it('never makes a share below zero, and the shares add up to the charge', () => {
    const out = splitByHours([charge({ amount: 0.02 })], {
      staff: people,
      hours: ['A', 'B', 'C', 'D'].map((p) => ({
        name: 'Taylor Brooks',
        program: `Program ${p}`,
        end: '2026-09-30',
        hours: 10,
      })),
    })
    expect(out.every((c) => c.amount >= 0)).toBe(true)
    expect(Math.round(out.reduce((t, c) => t + c.amount, 0) * 100)).toBe(2)
  })

  it('keeps typed shares apart by engagement, even when two engagements share a name', () => {
    const out = splitByHours([charge()], {
      staff: people,
      hours: [],
      typed: [
        {
          name: 'Taylor Brooks',
          period: '2026-09',
          allHours: 160,
          engagements: [
            { name: 'Youth Coding', hours: 80, engagementId: 'e-1' },
            { name: 'Youth Coding', hours: 40, engagementId: 'e-2' },
          ],
        },
      ],
    })
    expect(out.map((c) => [c.engagementId, c.amount])).toEqual([
      ['e-1', 2000],
      ['e-2', 1000],
      [undefined, 1000],
    ])
  })

  it('charges no grant when the owner excluded the pay', () => {
    const typed = [
      { name: 'Taylor Brooks', period: '2026-09', engagements: [], allHours: 0, excluded: true },
    ]
    const out = splitByHours([charge({ amount: 800 })], { staff: people, hours: [], typed })
    expect(out.map((c) => [c.program, c.amount, c.byHours?.excluded])).toEqual([
      [OTHER_WORK, 800, true],
    ])
  })
})

describe('a split by hours on the payroll lines', () => {
  it("writes each engagement its share, charges no grant the rest, and says so on the pay stub's note", () => {
    const charges = splitByHours([charge()], { staff: people, hours })
    const { writes } = payrollLinesOf({
      charges,
      staff,
      participants: [],
      months: [month('ycp'), month('ait')],
      hours,
    })
    expect(writes.map((w) => [w.engagementId, w.amount])).toEqual([
      ['e-ait', 1000],
      ['e-ycp', 2000],
    ])
    const ycp = writes.find((w) => w.engagementId === 'e-ycp')!
    expect(ycp.split).toEqual(
      expect.objectContaining({
        byHours: 'time-report',
        rows: [
          { program: 'Youth Coding Program', hours: 80, amount: 2000, mine: true },
          { program: 'Adult IT', hours: 40, amount: 1000, mine: false },
          { program: 'Admin', hours: 40, amount: 1000, mine: false },
        ],
      })
    )
    const note = splitNoteText(ycp.split!)
    expect(note.body).toContain('split by the hours the time report shows on each')
    expect(note.rows.map((r) => r.share)).toEqual(['50.00%', '25.00%', '25.00%'])
  })
})
