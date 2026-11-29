import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { member, stranger, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { PayrollRollupService } from './payroll-rollup.service'

/**
 * Two fictional engagements: Adult IT holds staff pay on Staff Salaries; Youth Jobs on Personnel, and participant pay
 * on Work Experience, with participant payments from October; its August and October are closed, September submitted.
 */
const engagements = () => [
  {
    id: 'e-1',
    name: 'Adult IT',
    budgetLines: [
      { id: 'b-1', name: 'Staff Salaries', reportLine: 'staff-salaries', payroll: ['staff-pay'] },
      { id: 'b-2', name: 'Program Costs', reportLine: 'program-costs', payroll: [] },
    ],
    monthlyReports: [] as { period: string; status: string; _count: { wexPayments: number } }[],
  },
  {
    id: 'e-2',
    name: 'Youth Jobs',
    budgetLines: [
      { id: 'b-3', name: 'Personnel', reportLine: 'staff-salaries', payroll: ['staff-pay'] },
      { id: 'b-4', name: 'Staff Salaries', reportLine: 'program-costs', payroll: [] },
      { id: 'b-5', name: 'Work Experience', reportLine: 'wex', payroll: ['participant-pay'] },
    ],
    monthlyReports: [
      { period: '2026-08', status: 'closed', _count: { wexPayments: 0 } },
      { period: '2026-09', status: 'submitted', _count: { wexPayments: 0 } },
      { period: '2026-10', status: 'closed', _count: { wexPayments: 3 } },
      { period: '2026-11', status: 'draft', _count: { wexPayments: 2 } },
    ],
  },
]

/** A books' payroll row on a draft month, as `firstChangedMonth` reads it. */
type BooksRow = {
  engagementId: string
  payrollKind: string
  budgetLineId: string | null
  monthlyReportId: string
  monthlyReport: { period: string; status: string }
  payrollKey?: string
}

function service(
  rows = [
    { name: 'staff-pay', engagementId: null, budgetLineName: 'Staff Salaries', unallowable: false },
    {
      name: 'staff-pay',
      engagementId: 'e-2' as string | null,
      budgetLineName: 'Personnel',
      unallowable: false,
    },
  ],
  books: BooksRow[] = [],
  months = engagements()
) {
  const prisma = {
    lineAlias: {
      findMany: jest.fn(async () => rows),
      deleteMany: jest.fn(async () => ({ count: 2 })),
      createMany: jest.fn(async () => ({ count: 1 })),
    },
    engagement: { findMany: jest.fn(async () => months) },
    monthlyReport: {
      // The first month with participant payments.
      findFirst: jest.fn(
        async ({ where }: { where: { engagementId: string; payrollLeftOff?: unknown } }) => {
          // No month here had payroll the match left off (#146).
          if (where.payrollLeftOff) return null
          const m = months
            .find((e) => e.id === where.engagementId)
            ?.monthlyReports.find((r) => r._count.wexPayments > 0)
          return m ? { period: m.period } : null
        }
      ),
    },
    expense: {
      // The moved draft rows (`payrollKind`), or the match's own lines on those months (`payrollKey`).
      findMany: jest.fn(
        async ({
          where,
        }: {
          where: {
            engagementId?: string
            payrollKind?: string
            budgetLineId?: unknown
            OR?: unknown
            monthlyReportId?: { in: string[] }
          }
        }) =>
          where.monthlyReportId
            ? books.filter(
                (b) => b.payrollKey && where.monthlyReportId!.in.includes(b.monthlyReportId)
              )
            : books.filter((b) => {
                const lineId = (where.OR as { budgetLineId: { not: string } }[])[1]!.budgetLineId
                  .not
                return (
                  !b.payrollKey &&
                  b.engagementId === where.engagementId &&
                  b.payrollKind === where.payrollKind &&
                  b.monthlyReport.status === 'draft' &&
                  b.budgetLineId !== lineId
                )
              })
      ),
    },
    $queryRaw: jest.fn(async () => [{ locked: 1 }]),
  }
  const budget = {
    applyRollup: jest.fn(async (_tx: unknown, _c: unknown, e: { id: string }) =>
      e.id === 'e-2'
        ? {
            changed: true,
            rows: { moved: 2, stayed: 0 },
            backed: [{ id: 'r-9', period: '2026-09', was: 'closed' }],
          }
        : { changed: false, rows: { moved: 0, stayed: 0 }, backed: [] }
    ),
    recheck: jest.fn(async () => undefined),
  }
  const log = fakeLog(prisma)
  return {
    s: new PayrollRollupService(prisma as never, budget as never, log as never),
    prisma,
    budget,
    log,
  }
}

describe('PayrollRollupService', () => {
  it('is kept by owners and bookkeepers only; another workspace is a 404', async () => {
    const { s, prisma } = service()
    await expect(s.list(stranger(), W)).rejects.toThrow(NotFoundException)
    await expect(s.list(member('auditor'), W)).rejects.toThrow(ForbiddenException)
    await expect(
      s.save(member('auditor'), W, 'staff-pay', { every: null, own: [] })
    ).rejects.toThrow(ForbiddenException)
    expect(prisma.lineAlias.deleteMany).not.toHaveBeenCalled()
    expect((await s.list(member('bookkeeper'), W)).entries).toEqual([
      { kind: 'staff-pay', engagementId: null, budgetLineName: 'Staff Salaries' },
      { kind: 'staff-pay', engagementId: 'e-2', budgetLineName: 'Personnel' },
    ])
  })

  it('refuses a kind it does not know and a line no engagement has, every problem at once', async () => {
    const { s } = service()
    await expect(s.preview(member('owner'), W, 'bonus', { every: null, own: [] })).rejects.toThrow(
      NotFoundException
    )
    await expect(
      s.save(member('owner'), W, 'staff-pay', {
        every: ['Mileage'],
        own: [{ engagementId: 'e-1', budgetLineName: 'Personnel' }],
      })
    ).rejects.toThrow(
      new BadRequestException(
        'No engagement has a budget line named Mileage. Adult IT has no budget line named Personnel'
      )
    )
  })

  it('lists, before Save, each engagement whose line would change and only the months whose numbers change', async () => {
    const { s } = service()
    // Dropping Youth Jobs' own entry: its Staff Salaries line takes staff pay; Adult IT is unchanged. Staff pay on a
    // closed or submitted month stays where it is, so no month goes back to draft.
    expect(
      await s.preview(member('owner'), W, 'staff-pay', { every: ['staff salaries'], own: [] })
    ).toEqual({
      changes: [
        {
          engagementId: 'e-2',
          name: 'Youth Jobs',
          from: 'Personnel',
          to: 'Staff Salaries',
          backToDraft: [],
        },
      ],
      unclear: [],
    })
    // Participant pay off the budget: from October, the first month with participant payments, it counted there.
    expect(
      await s.preview(member('owner'), W, 'participant-pay', { every: null, own: [] })
    ).toEqual({
      changes: [
        {
          engagementId: 'e-2',
          name: 'Youth Jobs',
          from: 'Work Experience',
          to: null,
          backToDraft: [{ period: '2026-10', was: 'closed' }],
        },
      ],
      unclear: [],
    })
    // Not linked to a Budget Line Item for every engagement: both lose it.
    const none = await s.preview(member('owner'), W, 'staff-pay', { every: null, own: [] })
    expect(none.changes.map((c) => [c.name, c.to])).toEqual([
      ['Adult IT', null],
      ['Youth Jobs', null],
    ])
  })

  it('names each engagement that has two of the listed names, and Save waits for its own choice', async () => {
    const { s, prisma } = service()
    const both = { every: ['Staff Salaries', 'Personnel'], own: [] }
    expect((await s.preview(member('owner'), W, 'staff-pay', both)).unclear).toEqual([
      { engagementId: 'e-2', name: 'Youth Jobs', choices: ['Personnel', 'Staff Salaries'] },
    ])
    await expect(s.save(member('owner'), W, 'staff-pay', both)).rejects.toThrow(
      new BadRequestException('Choose which line holds staff pay on Youth Jobs')
    )
    expect(prisma.lineAlias.deleteMany).not.toHaveBeenCalled()
    // Its own choice settles it.
    const chosen = {
      ...both,
      own: [{ engagementId: 'e-2', budgetLineName: 'Personnel' }],
    }
    const p = await s.preview(member('owner'), W, 'staff-pay', chosen)
    expect([p.unclear, p.changes]).toEqual([[], []])
  })

  it('asks only about engagements this change leaves unclear, not one that already was', async () => {
    // Youth Jobs has both listed names and no row of its own: unclear before anyone edits anything.
    const { s } = service([
      {
        name: 'staff-pay',
        engagementId: null,
        budgetLineName: 'Staff Salaries',
        unallowable: false,
      },
      { name: 'staff-pay', engagementId: null, budgetLineName: 'Personnel', unallowable: false },
    ])
    // Adult IT gets a row of its own: Youth Jobs is left to its own Choose and the month check.
    const own = {
      every: ['Staff Salaries', 'Personnel'],
      own: [{ engagementId: 'e-1', budgetLineName: 'Staff Salaries' }],
    }
    expect((await s.preview(member('owner'), W, 'staff-pay', own)).unclear).toEqual([])
    await expect(s.save(member('owner'), W, 'staff-pay', own)).resolves.toBeDefined()
  })

  it("keeps another engagement's own entry whose line has gone, so this row can still be saved", async () => {
    const { s, prisma } = service([
      {
        name: 'staff-pay',
        engagementId: null,
        budgetLineName: 'Staff Salaries',
        unallowable: false,
      },
      {
        name: 'staff-pay',
        engagementId: 'e-2',
        budgetLineName: 'Removed Line',
        unallowable: false,
      },
    ])
    await s.save(member('owner'), W, 'staff-pay', {
      every: ['Staff Salaries'],
      own: [{ engagementId: 'e-2', budgetLineName: 'Removed Line' }],
    })
    expect(prisma.$queryRaw).toHaveBeenCalled()
    expect(prisma.lineAlias.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ engagementId: 'e-2', budgetLineName: 'Removed Line' }),
      ]),
    })
    // A line that never was there is still refused.
    await expect(
      s.save(member('owner'), W, 'staff-pay', {
        every: ['Staff Salaries'],
        own: [{ engagementId: 'e-1', budgetLineName: 'Removed Line' }],
      })
    ).rejects.toThrow('Adult IT has no budget line named Removed Line')
  })

  it("saves the kind's entries as a whole, puts every engagement in step, and logs it in the screen's words", async () => {
    const { s, prisma, budget, log } = service()
    const saved = await s.save(member('owner'), W, 'staff-pay', {
      every: ['Staff Salaries', 'Personnel'],
      own: [
        { engagementId: 'e-1', budgetLineName: null },
        { engagementId: 'e-2', budgetLineName: 'Staff Salaries' },
      ],
    })
    expect(prisma.lineAlias.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: W, list: 'payroll', name: 'staff-pay' },
    })
    expect(prisma.lineAlias.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          engagementId: null,
          key: 'staff-pay|staff salaries',
          budgetLineName: 'Staff Salaries',
          unallowable: false,
        }),
        expect.objectContaining({
          engagementId: null,
          key: 'staff-pay|personnel',
          budgetLineName: 'Personnel',
        }),
        expect.objectContaining({
          engagementId: 'e-1',
          key: 'staff-pay',
          budgetLineName: null,
          unallowable: true,
        }),
        expect.objectContaining({ engagementId: 'e-2', key: 'staff-pay' }),
      ],
    })
    expect(budget.applyRollup).toHaveBeenCalledTimes(2)
    expect(budget.recheck).toHaveBeenCalledWith('e-2')
    expect(saved.backToDraft).toEqual([
      { engagementName: 'Youth Jobs', period: '2026-09', was: 'closed' },
    ])
    expect(log.entries.at(-1)).toMatchObject({
      description: 'Changed where Staff pay goes on the budget',
      changes: expect.arrayContaining([
        { field: 'Staff pay: every engagement', after: 'Staff Salaries, Personnel' },
        { field: 'Staff pay: Adult IT', after: 'Not linked to a Budget Line Item' },
        { field: 'Imported payroll rows moved', after: '2' },
      ]),
    })
  })

  /** Youth Jobs with September a draft: October and later are locked, so a moved September row changes them. */
  const septemberDraft = () =>
    engagements().map((e) =>
      e.id === 'e-2'
        ? {
            ...e,
            monthlyReports: [
              { period: '2026-08', status: 'closed', _count: { wexPayments: 0 } },
              { period: '2026-09', status: 'draft', _count: { wexPayments: 0 } },
              { period: '2026-10', status: 'submitted', _count: { wexPayments: 0 } },
              { period: '2026-11', status: 'closed', _count: { wexPayments: 0 } },
            ],
          }
        : e
    )
  const septemberRow = (over: Partial<BooksRow> = {}): BooksRow => ({
    engagementId: 'e-2',
    payrollKind: 'staff-pay',
    budgetLineId: 'b-3',
    monthlyReportId: 'r-09',
    monthlyReport: { period: '2026-09', status: 'draft' },
    ...over,
  })

  it('a staff pay move lists the locked months after a draft row it moves, as their totals change (#147)', async () => {
    const { s } = service(undefined, [septemberRow()], septemberDraft())
    // Personnel to Staff Salaries on Youth Jobs: September's imported staff pay moves line, so October's and November's
    // spending to date change; August, before it, does not.
    const p = await s.preview(member('owner'), W, 'staff-pay', {
      every: ['staff salaries'],
      own: [],
    })
    expect(p.changes).toEqual([
      {
        engagementId: 'e-2',
        name: 'Youth Jobs',
        from: 'Personnel',
        to: 'Staff Salaries',
        backToDraft: [
          { period: '2026-10', was: 'submitted' },
          { period: '2026-11', was: 'closed' },
        ],
      },
    ])
  })

  it('a staff pay move that changes no locked month reopens nothing (#147)', async () => {
    const move = { every: ['staff salaries'], own: [] }
    // No draft row of the kind to move.
    const none = service(undefined, [], septemberDraft())
    expect(
      (await none.s.preview(member('owner'), W, 'staff-pay', move)).changes[0]!.backToDraft
    ).toEqual([])
    // Only staff taxes rows: staff pay's move does not touch them.
    const taxes = service(
      undefined,
      [septemberRow({ payrollKind: 'staff-taxes' })],
      septemberDraft()
    )
    expect(
      (await taxes.s.preview(member('owner'), W, 'staff-pay', move)).changes[0]!.backToDraft
    ).toEqual([])
    // September's row is hidden from the budget because the match covered staff pay that month: moving it changes nothing.
    const covered = service(
      undefined,
      [
        septemberRow(),
        septemberRow({
          payrollKind: 'staff-pay',
          payrollKey: 'staff:s-1:2026-09-30:pay',
          budgetLineId: 'b-3',
        }),
      ],
      septemberDraft()
    )
    expect(
      (await covered.s.preview(member('owner'), W, 'staff-pay', move)).changes[0]!.backToDraft
    ).toEqual([])
  })
})
