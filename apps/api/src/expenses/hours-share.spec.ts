import { hoursShare } from './hours-share'

/** Fictional: December's job report, three people on three programs and the office. */
const hours = [
  { name: 'Jordan Sample', program: 'Youth Coding', end: null, hours: 60 },
  { name: 'Jordan Sample', program: 'Adult IT', end: null, hours: 20 },
  { name: 'Casey Demo', program: 'YCP', end: null, hours: 30 },
  { name: 'Casey Demo', program: 'Admin', end: null, hours: 50 },
  { name: 'Morgan Reyes', program: 'Adult IT', end: null, hours: 40 },
]
const programs = [
  { names: ['Youth Coding', 'YCP'], engagementId: 'e-ycp' },
  { names: ['Adult IT'], engagementId: null },
]

describe('hoursShare', () => {
  it("is the program's hours, by every name it goes by, over everyone's hours", () => {
    const got = hoursShare({
      period: '2026-12',
      engagement: { id: 'e-ycp', name: 'In-School Youth Coding Pathway' },
      programs,
      files: [{ fileName: 'job report dec.csv', hours }],
    })
    expect(got).toMatchObject({ hours: 90, allHours: 200, percent: 45, people: 3, why: null })
    expect(got.note).toBe(
      '45.00% of December 2026 payroll hours: 90 of 200 hours on the time report'
    )
  })

  it("takes a person's reserved time off their program hours, never off the whole", () => {
    const got = hoursShare({
      period: '2026-12',
      engagement: { id: 'e-ycp', name: 'In-School Youth Coding Pathway' },
      programs,
      files: [{ fileName: 'job report dec.csv', hours }],
      staff: [
        { name: 'Jordan Sample', reservedPercent: 10 },
        { name: 'Morgan Reyes', reservedPercent: 20 },
      ],
    })
    // Jordan's 60 program hours count 54; Casey's 30 count in full; Morgan has none on this program.
    expect(got).toMatchObject({ hours: 84, allHours: 200, percent: 42 })
    expect(got.reserved).toEqual([{ name: 'Jordan Sample', percent: 10, hours: 6 }])
    expect(got.note).toBe(
      '42.00% of December 2026 payroll hours: 84 of 200 hours on the time report, less reserved time (Jordan Sample 10%)'
    )
  })

  it('finds an engagement not linked by its name', () => {
    const got = hoursShare({
      period: '2026-12',
      engagement: { id: 'e-ait', name: 'Adult IT' },
      programs,
      files: [{ fileName: 'job report dec.csv', hours }],
    })
    expect(got).toMatchObject({ hours: 60, allHours: 200, percent: 30 })
  })

  it('says why there is no figure: no time report, or none with hours by program', () => {
    const base = { period: '2026-12', engagement: { id: 'e-ycp', name: 'x' }, programs }
    expect(hoursShare({ ...base, files: [] }).why).toBe(
      "December 2026 has no time report saved yet. Match the month's payroll first."
    )
    const pdfOnly = hoursShare({ ...base, files: [{ fileName: 'timesheets.pdf', hours: [] }] })
    expect(pdfOnly).toMatchObject({ percent: null, note: null })
    expect(pdfOnly.why).toContain('Only a time report with a program column')
  })
})
