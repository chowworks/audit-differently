import type { PrismaClient } from '@prisma/client'
import {
  earlierRematchOf,
  payrollNotLinkedOf,
  payrollRematchOf,
  payrollUnclearOf,
} from './checks.service'

// Which kinds of a month's payroll are blocked for an unclear line (#138): told apart by the line's key, and staff pay
// counted on a matched month of an engagement with staff even when the match wrote no line for it.
describe('payrollUnclearOf', () => {
  // Staff pay and both taxes list two names the engagement has; participant pay is on WEX.
  const entries = [
    ...['staff-pay', 'staff-taxes', 'participant-taxes'].flatMap((k) =>
      ['Staff Salaries', 'Personnel'].map((n) => ({
        name: k,
        engagementId: null,
        budgetLineName: n,
        unallowable: false,
      }))
    ),
    { name: 'participant-pay', engagementId: null, budgetLineName: 'WEX', unallowable: false },
  ]
  const prisma = (staff: number) =>
    ({
      lineAlias: { findMany: jest.fn().mockResolvedValue(entries) },
      staffAssignment: { count: jest.fn().mockResolvedValue(staff) },
    }) as unknown as PrismaClient
  const report = (
    expenses: { payrollKey: string | null; payrollKind: string | null }[],
    payrollMatchedAt: Date | null = null
  ) => ({
    engagementId: 'e-1',
    engagement: {
      name: 'Youth Jobs',
      workspaceId: 'ws-1',
      workspace: { name: 'Riverbend' },
      budgetLines: [
        { name: 'Staff Salaries', reportLine: 'staff-salaries' },
        { name: 'Personnel', reportLine: 'staff-salaries' },
        { name: 'WEX', reportLine: 'wex' },
      ],
    },
    expenses,
    wexPayments: [] as { grossAmount?: unknown }[],
    payrollMatchedAt,
  })
  const labels = async (p: PrismaClient, r: ReturnType<typeof report>) =>
    (await payrollUnclearOf(p, r)).map((u) => u.label)

  it('tells staff pay from staff and participant taxes by the line key', async () => {
    expect(
      await labels(
        prisma(0),
        report([{ payrollKey: 'staff:s1:2026-09-15:taxes', payrollKind: null }])
      )
    ).toEqual(['Staff taxes and benefits'])
    expect(
      await labels(
        prisma(0),
        report([{ payrollKey: 'participants:2026-09-15:taxes', payrollKind: null }])
      )
    ).toEqual(['Participant taxes'])
    expect(
      await labels(
        prisma(0),
        report([{ payrollKey: 'staff:s1:2026-09-15:pay', payrollKind: null }])
      )
    ).toEqual(['Staff pay'])
  })

  it('blocks staff pay on a matched month with staff even when no staff line was written', async () => {
    expect(await labels(prisma(2), report([], new Date('2026-10-01')))).toEqual([
      'Staff pay',
      'Staff taxes and benefits',
    ])
    expect(await labels(prisma(0), report([], new Date('2026-10-01')))).toEqual([])
    expect(await labels(prisma(2), report([]))).toEqual([])
    // Participants paid on a matched month: their taxes are asked about too.
    const paid = { ...report([], new Date('2026-10-01')), wexPayments: [{}] }
    expect(await labels(prisma(0), paid)).toEqual(['Participant taxes'])
  })
})

// Payroll set to Not linked to a Budget Line Item counts on no line (#144): only pay that truly counts nowhere.
describe('payrollNotLinkedOf', () => {
  const report = (
    over: {
      expenses?: { payrollKey: string | null; payrollKind: string | null }[]
      matched?: boolean
      paid?: number[]
    } = {}
  ) => ({
    engagementId: 'e-1',
    engagement: {
      name: 'Adult IT',
      workspaceId: 'ws-1',
      workspace: { name: 'Riverbend' },
      budgetLines: [
        { name: 'Staff Salaries', reportLine: 'staff-salaries' },
        { name: 'WEX', reportLine: 'wex' },
      ],
    },
    expenses: over.expenses ?? [],
    wexPayments: (over.paid ?? []).map((g) => ({ grossAmount: g })),
    payrollMatchedAt: over.matched ? new Date('2026-10-01') : null,
  })
  const prisma = (
    rows: { name: string; engagementId: string | null; budgetLineName: string | null }[],
    staff = 1
  ) =>
    ({
      lineAlias: {
        findMany: jest
          .fn()
          .mockResolvedValue(rows.map((r) => ({ ...r, unallowable: r.budgetLineName === null }))),
      },
      staffAssignment: { count: jest.fn().mockResolvedValue(staff) },
    }) as unknown as PrismaClient
  // Every engagement: staff pay and staff taxes on Staff Salaries, participant pay on WEX, participant taxes Not linked.
  // Adult IT's own rows: staff taxes and participant pay Not linked, though it has both lines.
  const rows = [
    { name: 'staff-pay', engagementId: null, budgetLineName: 'Staff Salaries' },
    { name: 'staff-taxes', engagementId: null, budgetLineName: 'Staff Salaries' },
    { name: 'staff-taxes', engagementId: 'e-1', budgetLineName: null },
    { name: 'participant-pay', engagementId: null, budgetLineName: 'WEX' },
    { name: 'participant-pay', engagementId: 'e-1', budgetLineName: null },
    { name: 'participant-taxes', engagementId: null, budgetLineName: null },
  ]

  it("names participants' pay with its amount, and matched staff taxes the match wrote no line for", async () => {
    // Participant taxes is Not linked for every engagement: a workspace-wide choice, never warned about.
    expect(
      await payrollNotLinkedOf(prisma(rows), report({ matched: true, paid: [100, 25.5] }))
    ).toEqual([
      {
        label: 'Staff taxes and benefits',
        line: 'Staff Salaries',
        amount: null,
        engagement: 'Adult IT',
        workspace: 'Riverbend',
      },
      {
        label: 'Participant pay',
        line: 'WEX',
        amount: 125.5,
        engagement: 'Adult IT',
        workspace: 'Riverbend',
      },
    ])
  })

  it("names participants' pay though the books have a row of it: the payments hide that row (#146)", async () => {
    expect(
      await payrollNotLinkedOf(
        prisma(rows),
        report({ paid: [50], expenses: [{ payrollKey: null, payrollKind: 'participant-pay' }] })
      )
    ).toEqual([
      {
        label: 'Participant pay',
        line: 'WEX',
        amount: 50,
        engagement: 'Adult IT',
        workspace: 'Riverbend',
      },
    ])
  })

  it('says nothing for pay that still counts on a line, or a month with no such pay', async () => {
    // Not matched, no participants: an imported staff taxes row still counts on the line it was imported to.
    expect(
      await payrollNotLinkedOf(
        prisma(rows),
        report({ expenses: [{ payrollKey: null, payrollKind: 'staff-taxes' }] })
      )
    ).toEqual([])
    // Matched, but the match wrote its staff taxes line earlier: that line counts where it is.
    expect(
      await payrollNotLinkedOf(
        prisma(rows),
        report({
          matched: true,
          expenses: [{ payrollKey: 'staff:s1:2026-09-30:taxes', payrollKind: null }],
        })
      )
    ).toEqual([])
    // Its own Not linked row, but no line the workspace lists for that pay: a program that doesn't budget it.
    const noWex = report({ paid: [50] })
    noWex.engagement.budgetLines = noWex.engagement.budgetLines.filter((l) => l.name !== 'WEX')
    expect(await payrollNotLinkedOf(prisma(rows), noWex)).toEqual([])
    // An imported staff taxes row still counts on the line it was imported to.
    expect(
      await payrollNotLinkedOf(
        prisma(rows),
        report({ matched: true, expenses: [{ payrollKey: null, payrollKind: 'staff-taxes' }] })
      )
    ).toEqual([])
    // Matched, no staff on the engagement.
    expect(await payrollNotLinkedOf(prisma(rows, 0), report({ matched: true }))).toEqual([])
  })
})

describe('payrollRematchOf', () => {
  const at = new Date('2026-10-01')
  it('blocks a month a mapping change put back to not matched, whose match handled payroll (#146)', () => {
    expect(
      payrollRematchOf({ payrollMatchedAt: null, payrollLeftOff: ['staff-pay'], expenses: [] })
    ).toBe(true)
    expect(
      payrollRematchOf({
        payrollMatchedAt: null,
        payrollLeftOff: [],
        expenses: [{ payrollKey: 'staff:s1:2026-09-30:pay' }],
      })
    ).toBe(true)
  })
  it('says nothing for a month still matched, or one the match never handled', () => {
    expect(
      payrollRematchOf({ payrollMatchedAt: at, payrollLeftOff: ['staff-pay'], expenses: [] })
    ).toBe(false)
    expect(
      payrollRematchOf({
        payrollMatchedAt: null,
        payrollLeftOff: [],
        expenses: [{ payrollKey: null }],
      })
    ).toBe(false)
  })
})

describe('earlierRematchOf', () => {
  it('names the first earlier month of the engagement waiting to be matched again', async () => {
    const findFirst = jest.fn().mockResolvedValue({ period: '2026-09' })
    const prisma = { monthlyReport: { findFirst } } as unknown as PrismaClient
    expect(await earlierRematchOf(prisma, { engagementId: 'e-1', period: '2026-10' })).toBe(
      '2026-09'
    )
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      engagementId: 'e-1',
      period: { lt: '2026-10' },
      payrollMatchedAt: null,
    })
  })
})
