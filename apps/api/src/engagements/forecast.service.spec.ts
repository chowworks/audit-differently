import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { addMonths, awardForecast, forecastOf } from '@ad/types'
import { member, scoped, stranger, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { aiDraftExplanations } from './draft-explanations'
import { ForecastService } from './forecast.service'

jest.mock('./draft-explanations', () => ({ aiDraftExplanations: jest.fn() }))

/** Burn rate and forecast (#97): the math, the months it counts, and who may see it. */
describe('forecast math', () => {
  const award = (byMonth: number[], budget = 96000, counted = 5) =>
    awardForecast({
      engagement: {
        id: 'e-1',
        name: 'Youth Jobs Pathways',
        workspaceId: W,
        workspaceName: 'Riverbend',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
      },
      counted: ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].slice(0, counted),
      lines: [{ id: 'b-1', name: 'Staff wages', reportLine: 'staff-salaries', budget, byMonth }],
    })

  it('projects the burn rate to the end of the award and names the month it runs out', () => {
    const f = award([8800, 9100, 8900, 9200, 9000])
    expect(f.notReady).toBeNull()
    expect(f.monthsTotal).toBe(12)
    expect(f.monthsLeft).toBe(7)
    expect(f.lines[0]).toMatchObject({
      spent: 45000,
      rate: 9000,
      projected: 108000,
      left: -12000,
      runsOut: '2027-05',
      status: 'over',
    })
  })

  it('calls any leftover an underspend and any overrun over, with no percent', () => {
    // $1,200 of $30,000 left: under, however small a share.
    expect(award([2100, 2600, 2300, 2500, 2500], 30000).lines[0]).toMatchObject({
      status: 'under',
      left: 1200,
    })
    expect(award([500, 500, 500, 500, 500], 6000).lines[0]).toMatchObject({ status: 'ok', left: 0 })
    expect(award([500, 500, 500, 500, 500], 5999.99).lines[0].status).toBe('over')
    expect(award([500, 500, 500, 500, 500], 6000).lines[0]).not.toHaveProperty('leftPercent')
  })

  it('shows no burn rate for a line with no spending, not zero', () => {
    expect(award([0, 0, 0, 0, 0], 4000).lines[0]).toMatchObject({
      status: 'none',
      rate: null,
      projected: null,
    })
  })

  it('needs two counted months and the award dates', () => {
    expect(award([9000], 96000, 1).notReady).toBe('too-few')
    // Two months are enough for a trend: the forecast starts from the second.
    expect(award([9000, 9000], 96000, 2)).toMatchObject({ notReady: null, total: { rate: 9000 } })
    const f = awardForecast({
      engagement: {
        id: 'e-1',
        name: 'x',
        workspaceId: W,
        workspaceName: 'x',
        periodStart: null,
        periodEnd: null,
      },
      counted: [],
      lines: [],
    })
    expect(f.notReady).toBe('no-dates')
  })

  it('says a line spent past its budget already runs out in its last counted month', () => {
    expect(forecastOf(1000, 1500, 3, 4, '2026-09').runsOut).toBe('2026-09')
  })

  it('reads a line spent to the cent as nothing left, never over its budget', () => {
    // 3 × 6,076.64 adds up in floating point to a hair less than 18,229.92.
    const f = forecastOf(18229.92, 6076.64 + 6076.64 + 6076.64, 3, 0, '2026-09')
    expect(f).toMatchObject({ left: 0, status: 'ok', runsOut: null })
  })

  it('shows no burn rate when the counted months net to nothing', () => {
    const f = award([800, -800, 0], 4000, 3)
    expect(f.notReady).toBeNull()
    expect(f.total).toMatchObject({ rate: null, projected: null, left: null, status: 'none' })
  })

  it('adds months across a year', () => {
    expect(addMonths('2026-11', 2)).toBe('2027-01')
    expect(addMonths('2027-01', -1)).toBe('2026-12')
  })
})

describe('ForecastService', () => {
  const engagement = {
    id: 'e-1',
    workspaceId: W,
    name: 'Youth Jobs Pathways',
    status: 'active',
    workspace: { name: 'Riverbend' },
    periodStart: new Date('2026-07-01'),
    periodEnd: new Date('2027-06-30'),
    budgetLines: [
      {
        id: 'b-1',
        name: 'Supplies',
        reportLine: 'program-costs',
        engagementId: 'e-1',
        amount: 8000,
        sortOrder: 0,
        payroll: [],
      },
      {
        id: 'b-2',
        name: 'Participant wages',
        reportLine: 'participant-wages',
        engagementId: 'e-1',
        amount: 72000,
        sortOrder: 1,
        payroll: ['participant-pay'],
      },
    ],
  }
  const months = [
    { id: 'r-7', period: '2026-07', engagementId: 'e-1' },
    { id: 'r-8', period: '2026-08', engagementId: 'e-1' },
  ]
  const expense = (over: Record<string, unknown>) => ({
    id: 'x-1',
    monthlyReportId: 'r-7',
    itemNumber: '2001',
    date: new Date('2026-07-04'),
    vendor: 'Maple Street Supply',
    memo: 'Work gloves',
    account: null,
    allocatedAmount: 250,
    budgetLineId: 'b-1',
    payrollKey: null,
    payrollKind: null,
    _count: { documents: 1 },
    ...over,
  })

  /** The latest two counted months, newest first, with their explanations (#115). */
  let latest: { id: string; period: string; status: string; explanations: object[] }[]

  function setup() {
    latest = [
      { id: 'r-8', period: '2026-08', status: 'closed', explanations: [] },
      {
        id: 'r-7',
        period: '2026-07',
        status: 'submitted',
        explanations: [
          {
            budgetLineId: 'b-1',
            text: 'Gloves bought for the summer crew.',
            draftedByAi: false,
            confirmedAt: new Date('2026-08-05'),
            confirmedByEmail: 'maria@example.org',
          },
        ],
      },
    ]
    const prisma = {
      engagement: { ...scoped(engagement), findMany: jest.fn().mockResolvedValue([engagement]) },
      monthlyReport: {
        // The burn rate's months, or (with take: 2) the latest two for the explanations.
        findMany: jest.fn((args?: { take?: number; where?: { OR: object[] } }) =>
          Promise.resolve(args?.take ? latest : months)
        ),
      },
      budgetLineExplanation: {
        upsert: jest.fn().mockResolvedValue({}),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      expense: {
        findMany: jest.fn().mockResolvedValue([
          expense({}),
          expense({ id: 'x-2', monthlyReportId: 'r-8', allocatedAmount: 300 }),
          // A books' participant pay row, covered on July by its payments: kept for reconciliation, never counted.
          expense({
            id: 'x-3',
            budgetLineId: 'b-2',
            payrollKind: 'participant-pay',
            allocatedAmount: 999,
          }),
        ]),
      },
      wexPayment: {
        findMany: jest.fn().mockResolvedValue([
          {
            monthlyReportId: 'r-7',
            grossAmount: 400,
            payPeriodEnd: new Date('2026-07-15'),
            _count: { documents: 2 },
          },
          {
            monthlyReportId: 'r-7',
            grossAmount: 600,
            payPeriodEnd: new Date('2026-07-31'),
            _count: { documents: 2 },
          },
        ]),
      },
      budgetModificationLine: { groupBy: jest.fn().mockResolvedValue([]) },
    }
    const log = fakeLog(prisma)
    const checks = { refresh: jest.fn().mockResolvedValue([]) }
    return {
      prisma,
      log,
      checks,
      svc: new ForecastService(prisma as never, log as never, checks as never),
    }
  }

  it('counts only closed and submitted months, as the month pages count spending', async () => {
    const { prisma, svc } = setup()
    const d = await svc.get(member('bookkeeper'), 'e-1')
    expect(prisma.monthlyReport.findMany.mock.calls[0][0]!.where!.OR[0]).toMatchObject({
      engagementId: 'e-1',
      status: { in: ['closed', 'submitted'] },
      period: { gte: '2026-07', lte: '2027-06' },
    })
    expect(d.counted).toEqual(['2026-07', '2026-08'])
    expect(d.lines.find((l) => l.id === 'b-1')!.byMonth).toEqual([250, 300])
    // The payments count on the line that holds participant pay; the books' covered row does not.
    expect(d.lines.find((l) => l.id === 'b-2')!.byMonth).toEqual([1000, 0])
    expect(d.transactions.map((t) => t.key)).toEqual(['x-1', 'pay:r-7', 'x-2'])
  })

  it('lists the participants pay as one row a month, with no names', async () => {
    const { svc } = setup()
    const d = await svc.get(member('owner'), 'e-1')
    expect(d.transactions.find((t) => t.kind === 'participant-pay')).toMatchObject({
      vendor: 'Participants',
      description: "Participants' pay, 2 payments",
      amount: 1000,
      files: 4,
    })
  })

  it('writes one line when the page is opened', async () => {
    const { svc, log } = setup()
    await svc.get(member('owner'), 'e-1')
    expect(log.entries).toHaveLength(1)
    expect(log.entries[0]).toMatchObject({ workspaceId: W, action: 'read', subjectId: 'e-1' })
  })

  it('is not there for an auditor or another workspace', async () => {
    const { svc, log } = setup()
    await expect(svc.get(member('auditor'), 'e-1')).rejects.toBeInstanceOf(NotFoundException)
    await expect(svc.get(stranger(), 'e-1')).rejects.toBeInstanceOf(NotFoundException)
    expect(log.entries).toHaveLength(0)
  })

  it("lists nothing on an auditor's Overview", async () => {
    const { svc, prisma } = setup()
    expect(await svc.watch(member('auditor'))).toEqual([])
    expect(prisma.engagement.findMany).not.toHaveBeenCalled()
  })

  it("gives the Overview each engagement's forecast, without a log line", async () => {
    const { svc, log } = setup()
    const [w] = await svc.watch(member('owner'))
    expect(w).toMatchObject({ engagementId: 'e-1', notReady: null, counted: 2 })
    expect(log.entries).toHaveLength(0)
  })

  it('reads every engagement of the Overview in one query per table', async () => {
    const { svc, prisma } = setup()
    const other = {
      ...engagement,
      id: 'e-2',
      budgetLines: [{ ...engagement.budgetLines[0], id: 'b-9', engagementId: 'e-2' }],
    }
    prisma.engagement.findMany.mockResolvedValue([engagement, other])
    const list = await svc.watch(member('owner'))
    expect(list.map((w) => w.engagementId)).toEqual(['e-1', 'e-2'])
    expect(prisma.monthlyReport.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.expense.findMany).toHaveBeenCalledTimes(1)
    expect(prisma.wexPayment.findMany).toHaveBeenCalledTimes(1)
    // e-2 has no counted month of its own: e-1's months and spending never count on it.
    expect(list[1]).toMatchObject({ counted: 0 })
  })

  it("names an award's underspending line for the Overview, when the award as a whole is on track", async () => {
    const { svc, prisma } = setup()
    // Three counted months: Supplies spends 1,600 of 8,000 (far under); nothing else is spent.
    prisma.monthlyReport.findMany.mockResolvedValue([
      ...months,
      { id: 'r-9', period: '2026-09', engagementId: 'e-1' },
    ])
    prisma.expense.findMany.mockResolvedValue([
      expense({ allocatedAmount: 200 }),
      expense({ id: 'x-2', monthlyReportId: 'r-8', allocatedAmount: 200 }),
      expense({ id: 'x-4', monthlyReportId: 'r-9', allocatedAmount: 200 }),
    ])
    prisma.wexPayment.findMany.mockResolvedValue([])
    const [w] = await svc.watch(member('owner'))
    expect(w.firstUnder).toEqual({ name: 'Supplies', left: 5600 })
  })

  it('groups many rows of one month without losing any', async () => {
    const { svc, prisma } = setup()
    prisma.expense.findMany.mockResolvedValue(
      Array.from({ length: 2000 }, (_, i) => expense({ id: `x-${i}`, allocatedAmount: 1 }))
    )
    prisma.wexPayment.findMany.mockResolvedValue([])
    const d = await svc.get(member('owner'), 'e-1')
    expect(d.lines.find((l) => l.id === 'b-1')!.byMonth).toEqual([2000, 0])
  })

  it('leaves out an expense on no budget line, so the lines add up to the whole award', async () => {
    const { svc, prisma } = setup()
    prisma.expense.findMany.mockResolvedValue([
      expense({}),
      expense({ id: 'x-9', budgetLineId: null, allocatedAmount: 5000 }),
    ])
    const d = await svc.get(member('owner'), 'e-1')
    expect(d.transactions.map((t) => t.key)).not.toContain('x-9')
    expect(d.lines.flatMap((l) => l.byMonth).reduce((a, v) => a + v, 0)).toBe(1250)
  })

  describe('budget line explanations (#115)', () => {
    const env = process.env.ANTHROPIC_API_KEY
    afterEach(() => {
      if (env === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = env
      ;(aiDraftExplanations as jest.Mock).mockReset()
    })

    it("explains the latest counted month, offering the month before's confirmed text", async () => {
      const { svc } = setup()
      const d = await svc.get(member('owner'), 'e-1')
      expect(d.explain).toMatchObject({ reportId: 'r-8', period: '2026-08', editable: true })
      expect(d.explain!.lines[0]).toMatchObject({
        budgetLineId: 'b-1',
        text: null,
        carried: { period: '2026-07', text: 'Gloves bought for the summer crew.' },
      })
      expect(d.explain!.lines[1]).toMatchObject({ budgetLineId: 'b-2', carried: null })
    })

    it("confirms a person's explanation in their name, logs it and re-checks the month", async () => {
      const { svc, prisma, log, checks } = setup()
      await svc.saveExplanation(
        member('bookkeeper'),
        'e-1',
        'b-1',
        '  More gloves for a bigger crew. '
      )
      const arg = prisma.budgetLineExplanation.upsert.mock.calls[0][0]
      expect(arg.where).toEqual({
        monthlyReportId_budgetLineId: { monthlyReportId: 'r-8', budgetLineId: 'b-1' },
      })
      expect(arg.create).toMatchObject({
        text: 'More gloves for a bigger crew.',
        draftedByAi: false,
        confirmedByEmail: expect.any(String),
      })
      expect(log.entries).toHaveLength(1)
      expect(log.entries[0]).toMatchObject({
        subjectId: 'r-8',
        description: 'Explained Supplies for August 2026 on the burn rate page',
        changes: [{ field: 'Explanation' }],
      })
      // The free text never goes into the log.
      expect(JSON.stringify(log.entries[0])).not.toContain('gloves')
      expect(checks.refresh).toHaveBeenCalledWith('r-8')
    })

    it("says so when the person confirms the AI's draft as it was", async () => {
      const { svc, log } = setup()
      latest[0].explanations = [
        {
          budgetLineId: 'b-1',
          text: 'Draft text.',
          draftedByAi: true,
          confirmedAt: null,
          confirmedByEmail: null,
        },
      ]
      await svc.saveExplanation(member('owner'), 'e-1', 'b-1', 'Draft text.')
      expect(log.entries[0].description).toMatch(
        /^Confirmed the AI's draft explanation of Supplies/
      )
    })

    it("keeps a submitted month as printed, and refuses an empty one or another engagement's line", async () => {
      const { svc, prisma } = setup()
      latest[0].status = 'submitted'
      await expect(svc.saveExplanation(member('owner'), 'e-1', 'b-1', 'x')).rejects.toBeInstanceOf(
        ConflictException
      )
      latest[0].status = 'closed'
      await expect(svc.saveExplanation(member('owner'), 'e-1', 'b-1', '  ')).rejects.toBeInstanceOf(
        BadRequestException
      )
      await expect(svc.saveExplanation(member('owner'), 'e-1', 'b-9', 'x')).rejects.toBeInstanceOf(
        NotFoundException
      )
      expect(prisma.budgetLineExplanation.upsert).not.toHaveBeenCalled()
    })

    it('is not there for an auditor', async () => {
      const { svc } = setup()
      await expect(
        svc.saveExplanation(member('auditor'), 'e-1', 'b-1', 'x')
      ).rejects.toBeInstanceOf(NotFoundException)
    })

    it('drafts with AI only the lines with nothing written, sending no payroll row and no vendor', async () => {
      process.env.ANTHROPIC_API_KEY = 'test-key'
      const { svc, prisma, log } = setup()
      latest[0].explanations = [
        {
          budgetLineId: 'b-2',
          text: 'Written.',
          draftedByAi: false,
          confirmedAt: new Date(),
          confirmedByEmail: 'maria@example.org',
        },
      ]
      ;(aiDraftExplanations as jest.Mock).mockResolvedValue(new Map([['b-1', 'A draft.']]))
      await svc.draftExplanations(member('owner'), 'e-1')
      // The books' own spending only: a payroll row names a person and their pay.
      const spending = prisma.expense.findMany.mock.calls.at(-1)[0]
      expect(spending.where).toMatchObject({ payrollKey: null, payrollKind: null })
      expect(spending.select).not.toHaveProperty('vendor')
      const [month, , , input] = (aiDraftExplanations as jest.Mock).mock.calls[0]
      expect(month).toBe('August 2026')
      expect(input.map((l: { id: string }) => l.id)).toEqual(['b-1'])
      expect(prisma.budgetLineExplanation.createMany.mock.calls[0][0]).toMatchObject({
        data: [
          { monthlyReportId: 'r-8', budgetLineId: 'b-1', text: 'A draft.', draftedByAi: true },
        ],
        skipDuplicates: true,
      })
      expect(log.entries[0].description).toBe(
        'Drafted 1 explanation with AI for August 2026 on the burn rate page'
      )
    })

    it('sends nothing when the server has no AI key', async () => {
      delete process.env.ANTHROPIC_API_KEY
      const { svc } = setup()
      await expect(svc.draftExplanations(member('owner'), 'e-1')).rejects.toBeInstanceOf(
        BadRequestException
      )
      expect(aiDraftExplanations).not.toHaveBeenCalled()
    })
  })
})
