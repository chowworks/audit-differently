import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import {
  addMonths,
  awardForecast,
  draftExplanation,
  forecastOf,
  planToDate,
  evenPlan,
  scalePlan,
  spendPlanProblem,
} from '@ad/types'
import { member, scoped, stranger, W } from '../core/testing/callers'
import { fakeLog } from '../core/testing/log'
import { ForecastService } from './forecast.service'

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

  it('takes an open month as what it has charged or a usual month, whichever is higher', () => {
    const three = (amount: number, period = '2026-10') =>
      forecastOf(12000, 3000, 3, 9, '2026-09', [{ period, amount }])
    // Half entered: the pace and the end stay as they were, and it counts as spent.
    expect(three(200)).toMatchObject({ spent: 3200, rate: 1000, projected: 12000, status: 'ok' })
    // More than a usual month: the forecast moves now, not when the month closes.
    expect(three(4000)).toMatchObject({ rate: 1000, projected: 15000, left: -3000 })
    expect(three(4000).runsOut).toBe('2027-03')
    // Skipped over by a later closed month: never counted, so added as it stands.
    expect(three(500, '2026-08')).toMatchObject({ projected: 12500 })
  })

  it("adds an award's lines up to its own forecast, an open month included", () => {
    const f = awardForecast({
      engagement: {
        id: 'e-1',
        name: 'x',
        workspaceId: W,
        workspaceName: 'x',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
      },
      counted: ['2026-07', '2026-08'],
      open: ['2026-09'],
      lines: [
        {
          id: 'a',
          name: 'a',
          reportLine: 'program-costs',
          budget: 9000,
          byMonth: [100, 100],
          openByMonth: [900],
        },
        {
          id: 'b',
          name: 'b',
          reportLine: 'program-costs',
          budget: 9000,
          byMonth: [500, 500],
          openByMonth: [0],
        },
      ],
    })
    expect(f.total.projected).toBe(f.lines[0].projected! + f.lines[1].projected!)
    expect(f.total).toMatchObject({ spent: 2100, projected: 8000 })
  })

  it('is not over by a cent when each line uses its budget exactly', () => {
    const line = (id: string) => ({
      id,
      name: id,
      reportLine: 'program-costs' as const,
      budget: 8,
      byMonth: [1, 1, 0],
      openByMonth: [0],
    })
    const f = awardForecast({
      engagement: {
        id: 'e-1',
        name: 'x',
        workspaceId: W,
        workspaceName: 'x',
        periodStart: '2026-07-01',
        periodEnd: '2027-06-30',
      },
      counted: ['2026-07', '2026-08', '2026-09'],
      open: ['2026-10'],
      lines: [line('a'), line('b')],
    })
    expect(f.lines.map((l) => l.status)).toEqual(['ok', 'ok'])
    expect(f.total).toMatchObject({ projected: 16, left: 0, status: 'ok' })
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

  /** The counted months with their explanations, oldest first (#115). */
  let latest: { id: string; period: string; status: string; explanations: object[] }[]

  function setup() {
    latest = [{ id: 'r-8', period: '2026-08', status: 'closed', explanations: [] }]
    const prisma = {
      engagement: { ...scoped(engagement), findMany: jest.fn().mockResolvedValue([engagement]) },
      monthlyReport: {
        // The burn rate's months, or (selecting their explanations) the months the explanations are written for.
        findMany: jest.fn(
          (args?: { select?: { explanations?: object }; where?: { OR: object[] } }) =>
            Promise.resolve(args?.select?.explanations ? latest : months)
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
      spendPlan: {
        findMany: jest.fn().mockResolvedValue([] as object[]),
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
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

  it('counts the closed and submitted months, as the month pages count spending', async () => {
    const { prisma, svc } = setup()
    const d = await svc.get(member('bookkeeper'), 'e-1')
    expect(prisma.monthlyReport.findMany.mock.calls[0][0]!.where!.OR[0]).toMatchObject({
      engagementId: 'e-1',
      period: { gte: '2026-07', lte: '2027-06' },
    })
    expect(d.counted).toEqual(['2026-07', '2026-08'])
    expect(d.lines.find((l) => l.id === 'b-1')!.byMonth).toEqual([250, 300])
    // The payments count on the line that holds participant pay; the books' covered row does not.
    expect(d.lines.find((l) => l.id === 'b-2')!.byMonth).toEqual([1000, 0])
    expect(d.transactions.map((t) => t.key)).toEqual(['x-1', 'pay:r-7', 'x-2'])
  })

  it("counts submitted months alone on a funder link's page, and lists no transaction (#237)", async () => {
    const { prisma, svc } = setup()
    const d = await svc.submittedOnly('e-1', W)
    expect(prisma.monthlyReport.findMany.mock.calls[0][0]!.where!.OR[0]).toMatchObject({
      status: { in: ['submitted'] },
    })
    expect(Object.keys(d!)).toEqual(['engagement', 'counted', 'lines'])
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

  it('is not another read when the page fetches it again after a change, unless it was never opened', async () => {
    const { svc, log } = setup()
    const who = member('owner')
    // The engagement's own page is another read: it does not stand in for this one.
    log.entries.push({
      workspaceId: W,
      resource: 'engagement',
      action: 'read',
      subjectId: 'e-1',
      description: 'Viewed Award',
    } as never)
    log.actors.push(who)
    await svc.get(who, 'e-1', undefined, true)
    expect(log.entries).toHaveLength(2)
    await svc.get(who, 'e-1', undefined, true)
    expect(log.entries).toHaveLength(2)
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

  it("gives the Every award view each award's budget and spending by month, without a log line (#90)", async () => {
    const { svc, log, prisma } = setup()
    const list = await svc.funds(member('bookkeeper'), 'ws-1')
    // Every line added up: July's supplies and participants' pay, August's supplies; the covered books row never counts.
    expect(list).toEqual([
      {
        engagementId: 'e-1',
        name: 'Youth Jobs Pathways',
        number: null,
        closed: false,
        periodStart: expect.stringMatching(/^2026-07-01/),
        periodEnd: expect.stringMatching(/^2027-06-30/),
        budget: 80000,
        counted: ['2026-07', '2026-08'],
        spent: [1250, 300],
        open: [],
        openSpent: [],
        lines: expect.any(Array),
        planned: null,
      },
    ])
    // Its lines over every month add up to the same money.
    expect(list[0]!.lines.reduce((t, l) => t + l.spent, 0)).toBe(1550)
    expect(list[0]!.lines.reduce((t, l) => t + l.budget, 0)).toBe(80000)
    // A proposal has nothing to spend yet.
    expect(prisma.engagement.findMany.mock.calls[0]![0].where.status).toEqual({
      notIn: ['proposed', 'lost'],
    })
    // A closed one keeps its budget and spending, marked closed.
    prisma.engagement.findMany.mockResolvedValue([{ ...engagement, status: 'closed' }])
    expect(await svc.funds(member('bookkeeper'), 'ws-1')).toEqual([{ ...list[0], closed: true }])
    expect(log.entries).toHaveLength(0)
    await expect(svc.funds(member('auditor'), 'ws-1')).rejects.toThrow('Not Found')
    await expect(svc.funds(member('owner'), 'ws-other')).rejects.toThrow('Not Found')
    // Only the workspace asked for is read, though the person keeps the books of two.
    prisma.engagement.findMany.mockClear()
    const two = member('owner')
    two.memberships.push({ ...two.memberships[0]!, workspaceId: 'ws-2' })
    await svc.funds(two, 'ws-1')
    expect(prisma.engagement.findMany.mock.calls[0]![0].where.workspaceId).toEqual({ in: ['ws-1'] })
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

  it('counts the open months as spent, never in the burn rate', async () => {
    const { svc, prisma } = setup()
    prisma.monthlyReport.findMany.mockResolvedValue([
      ...months,
      { id: 'r-9', period: '2026-09', engagementId: 'e-1', status: 'draft' } as never,
    ])
    prisma.expense.findMany.mockResolvedValue([
      expense({}),
      expense({ id: 'x-4', monthlyReportId: 'r-9', allocatedAmount: 90000 }),
    ])
    prisma.wexPayment.findMany.mockResolvedValue([])
    const [w] = await svc.watch(member('owner'))
    expect(w).toMatchObject({
      counted: 2,
      total: { spent: 90250, rate: 125, status: 'over', runsOut: '2026-09' },
    })
    const [a] = await svc.funds(member('owner'), 'ws-1')
    expect(a).toMatchObject({ spent: [250, 0], open: ['2026-09'], openSpent: [90000] })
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
    it('explains the latest counted month, one entry for each budget line', async () => {
      const { svc } = setup()
      const d = await svc.get(member('owner'), 'e-1')
      expect(d.explain).toEqual({
        reportId: 'r-8',
        period: '2026-08',
        editable: true,
        lines: [
          { budgetLineId: 'b-1', text: null, confirmedAt: null, confirmedBy: null },
          { budgetLineId: 'b-2', text: null, confirmedAt: null, confirmedBy: null },
        ],
      })
      // The page writes the draft from the transactions: each says whether it is payroll.
      expect(d.transactions.find((t) => t.key === 'x-1')).toMatchObject({ payroll: false })
      expect(d.transactions.find((t) => t.kind === 'participant-pay')).toMatchObject({
        payroll: true,
      })
    })

    it("confirms a person's explanation in their name, logs it and re-checks the month", async () => {
      const { svc, prisma, log, checks } = setup()
      await svc.saveExplanation(
        member('bookkeeper'),
        'e-1',
        'b-1',
        'r-8',
        '  More gloves for a bigger crew. '
      )
      const arg = prisma.budgetLineExplanation.upsert.mock.calls[0][0]
      expect(arg.where).toEqual({
        monthlyReportId_budgetLineId: { monthlyReportId: 'r-8', budgetLineId: 'b-1' },
      })
      expect(arg.create).toMatchObject({
        text: 'More gloves for a bigger crew.',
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

    it("keeps a submitted month as printed, and refuses an empty one or another engagement's line", async () => {
      const { svc, prisma } = setup()
      latest[0].status = 'submitted'
      await expect(
        svc.saveExplanation(member('owner'), 'e-1', 'b-1', 'r-8', 'x')
      ).rejects.toBeInstanceOf(ConflictException)
      latest[0].status = 'closed'
      await expect(
        svc.saveExplanation(member('owner'), 'e-1', 'b-1', 'r-8', '  ')
      ).rejects.toBeInstanceOf(BadRequestException)
      await expect(
        svc.saveExplanation(member('owner'), 'e-1', 'b-9', 'r-8', 'x')
      ).rejects.toBeInstanceOf(NotFoundException)
      expect(prisma.budgetLineExplanation.upsert).not.toHaveBeenCalled()
    })

    it('shows the oldest closed month not yet submitted, or the one asked for, and saves to the month shown', async () => {
      const { svc, prisma } = setup()
      // July was closed and not sent; August closed since.
      latest = [
        { id: 'r-6', period: '2026-06', status: 'submitted', explanations: [] },
        { id: 'r-7', period: '2026-07', status: 'closed', explanations: [] },
        { id: 'r-8', period: '2026-08', status: 'closed', explanations: [] },
      ]
      expect((await svc.get(member('owner'), 'e-1')).explain?.reportId).toBe('r-7')
      expect((await svc.get(member('owner'), 'e-1', 'r-8')).explain?.reportId).toBe('r-8')
      // A month that is not this engagement's counted month: the default.
      expect((await svc.get(member('owner'), 'e-1', 'r-other')).explain?.reportId).toBe('r-7')
      // Confirm lands on the month the person read, never on whichever closed last.
      await svc.saveExplanation(member('owner'), 'e-1', 'b-1', 'r-7', 'Waiting on the vendor.')
      expect(prisma.budgetLineExplanation.upsert.mock.calls[0][0].where).toEqual({
        monthlyReportId_budgetLineId: { monthlyReportId: 'r-7', budgetLineId: 'b-1' },
      })
      await expect(
        svc.saveExplanation(member('owner'), 'e-1', 'b-1', 'r-other', 'x')
      ).rejects.toBeInstanceOf(NotFoundException)
      await expect(
        svc.saveExplanation(member('owner'), 'e-1', 'b-1', 'r-6', 'x')
      ).rejects.toBeInstanceOf(ConflictException)
    })

    it('answers in plain words when the month was submitted while saving, and names the confirmer by email only', async () => {
      const { svc, prisma } = setup()
      prisma.budgetLineExplanation.upsert.mockRejectedValueOnce(
        new Prisma.PrismaClientUnknownRequestError(
          'ERROR: a budget line explanation is written only for a closed month (SQLSTATE 23514)',
          { clientVersion: 'test' }
        )
      )
      await expect(svc.saveExplanation(member('owner'), 'e-1', 'b-1', 'r-8', 'x')).rejects.toThrow(
        /was just submitted/
      )
      await expect(
        svc.saveExplanation({ ...member('owner'), email: null }, 'e-1', 'b-1', 'r-8', 'x')
      ).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('is not there for an auditor', async () => {
      const { svc } = setup()
      await expect(
        svc.saveExplanation(member('auditor'), 'e-1', 'b-1', 'r-8', 'x')
      ).rejects.toBeInstanceOf(NotFoundException)
    })
  })

  describe('spend plans (#233)', () => {
    // Supplies, $8,000 over the award's 12 months. July and August are closed, so they keep the even spread a line
    // with no plan starts from ($666.66 each); from September, $2,000 a quarter in its last month. It plans $9,333.32 in
    // all, more than approved: saved, and its forecast says it runs over.
    const months = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [
        addMonths('2026-07', i),
        i < 2 ? 666.66 : i % 3 === 2 ? 2000 : 0,
      ])
    )

    it('saves a plan, over or under the approved amount, in the saver’s name, and logs it', async () => {
      const { svc, prisma, log } = setup()
      await svc.savePlan(member('bookkeeper'), 'e-1', 'b-1', months)
      const arg = prisma.spendPlan.upsert.mock.calls[0][0]
      expect(arg.where).toEqual({ budgetLineId: 'b-1' })
      expect(arg.create).toMatchObject({ months, total: 8000, savedByEmail: expect.any(String) })
      expect(log.entries).toHaveLength(1)
      expect(log.entries[0]).toMatchObject({
        subjectId: 'e-1',
        action: 'create',
        description: 'Saved the spend plan for Supplies on the Budget tab',
        changes: [{ field: 'Spend plan' }],
      })
      // Under the approved amount too: the forecast says it leaves money unspent.
      await svc.savePlan(member('bookkeeper'), 'e-1', 'b-1', { ...months, '2027-06': 0 })
      expect(prisma.spendPlan.upsert).toHaveBeenCalledTimes(2)
    })

    it('refuses a changed closed month, a negative month or a month outside the award', async () => {
      const { svc, prisma } = setup()
      await expect(
        svc.savePlan(member('owner'), 'e-1', 'b-1', { ...months, '2026-08': 700 })
      ).rejects.toThrow(/closed month changed/)
      await expect(
        svc.savePlan(member('owner'), 'e-1', 'b-1', { ...months, '2026-07': -100, '2026-09': 2100 })
      ).rejects.toBeInstanceOf(BadRequestException)
      await expect(
        svc.savePlan(member('owner'), 'e-1', 'b-1', { ...months, '2027-07': 0 })
      ).rejects.toThrow(/not a month of the award/)
      await expect(svc.savePlan(member('owner'), 'e-1', 'b-9', months)).rejects.toBeInstanceOf(
        NotFoundException
      )
      await expect(svc.savePlan(member('auditor'), 'e-1', 'b-1', months)).rejects.toBeInstanceOf(
        NotFoundException
      )
      expect(prisma.spendPlan.upsert).not.toHaveBeenCalled()
    })

    it('refuses a plan drawn for an old approved amount, or over one saved meanwhile', async () => {
      const { svc, prisma } = setup()
      await expect(
        svc.savePlan(member('owner'), 'e-1', 'b-1', months, { total: 9000 })
      ).rejects.toThrow(/approved amount changed to \$8,000\.00/)
      // Opened with no plan; someone saved one meanwhile.
      prisma.spendPlan.findUnique.mockResolvedValue({ savedAt: new Date('2026-09-02') })
      await expect(
        svc.savePlan(member('owner'), 'e-1', 'b-1', months, { total: 8000, savedAt: null })
      ).rejects.toBeInstanceOf(ConflictException)
      expect(prisma.spendPlan.upsert).not.toHaveBeenCalled()
      // Opened on that same plan: saved.
      await svc.savePlan(member('owner'), 'e-1', 'b-1', months, {
        total: 8000,
        savedAt: new Date('2026-09-02').toISOString(),
      })
      expect(prisma.spendPlan.upsert).toHaveBeenCalledTimes(1)
    })

    it('answers two first plans saved at once with a conflict, not a server error', async () => {
      const { svc, prisma } = setup()
      prisma.spendPlan.upsert.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        })
      )
      await expect(svc.savePlan(member('owner'), 'e-1', 'b-1', months)).rejects.toBeInstanceOf(
        ConflictException
      )
    })

    it('reads a saved plan into its line, and the award is measured against it', async () => {
      const { svc, prisma } = setup()
      prisma.spendPlan.findMany.mockResolvedValue([
        {
          budgetLineId: 'b-1',
          months,
          total: new Prisma.Decimal(8000),
          savedAt: new Date('2026-09-02'),
          savedByEmail: 'book@example.org',
        },
      ])
      const d = await svc.get(member('owner'), 'e-1')
      const plan = d.lines.find((l) => l.id === 'b-1')!.plan!
      expect(plan).toMatchObject({ scaled: false, savedBy: 'book@example.org' })
      expect(planToDate(plan, '2026-08')).toBe(1333.32)
      // The award by August: Supplies' plan and the other line's even pace (2 of 12 months of $72,000).
      const [funds] = await svc.funds(member('owner'), W)
      expect(funds.planned).toBe(13333.32)
    })

    it('removes a plan, logged, and answers 404 when there was none', async () => {
      const { svc, prisma, log } = setup()
      await svc.removePlan(member('owner'), 'e-1', 'b-1')
      expect(log.entries[0]).toMatchObject({
        action: 'delete',
        description: 'Removed the spend plan for Supplies on the Budget tab',
      })
      prisma.spendPlan.deleteMany.mockResolvedValueOnce({ count: 0 })
      await expect(svc.removePlan(member('owner'), 'e-1', 'b-1')).rejects.toBeInstanceOf(
        NotFoundException
      )
    })
  })
})

describe('spend plan math (#233)', () => {
  it('grows or shrinks each month with the approved amount, to the cent', () => {
    const s = scalePlan({ '2026-07': 100, '2026-08': 200 }, 300, '2026-07-01', '2026-09-30', 1000)!
    expect(s.months).toEqual(['2026-07', '2026-08', '2026-09'])
    expect(s.amounts).toEqual([333.33, 666.67, 0])
    expect(s.scaled).toBe(true)
    expect(scalePlan({ '2026-07': 100 }, 100, '2026-07-01', '2026-07-31', 100)!.scaled).toBe(false)
    // Nothing planned inside the award: no plan.
    expect(scalePlan({ '2025-01': 100 }, 100, '2026-07-01', '2026-07-31', 100)).toBeNull()
  })

  it('never scales a month below zero, and calls a plan with a new month scaled', () => {
    const saved = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [addMonths('2026-01', i), i < 59 ? 100.05 : 0.01])
    )
    const total = Object.values(saved).reduce((t, v) => t + v, 0)
    const s = scalePlan(saved, total, '2026-01-01', '2030-12-31', 5000)!
    expect(Math.min(...s.amounts)).toBeGreaterThanOrEqual(0)
    expect(s.amounts[0]).toBeCloseTo((100.05 * 5000) / total, 2)
    // Same amount, the award one month longer: the new month is planned at $0 and the plan reads scaled.
    const longer = scalePlan({ '2026-07': 100 }, 100, '2026-07-01', '2026-08-31', 100)!
    expect(longer.amounts).toEqual([100, 0])
    expect(longer.scaled).toBe(true)
  })

  it('counts the first month of the plan when nothing is counted yet', () => {
    const f = awardForecast({
      engagement: {
        id: 'e',
        name: 'E',
        workspaceId: W,
        workspaceName: 'R',
        periodStart: '2026-07-01',
        periodEnd: '2026-09-30',
      },
      counted: [],
      lines: [
        {
          id: 'a',
          name: 'A',
          reportLine: 'program-costs',
          budget: 900,
          byMonth: [],
          plan: {
            months: ['2026-07', '2026-08', '2026-09'],
            amounts: [300, 300, 300],
            scaled: false,
            savedAt: '2026-06-30',
            savedBy: 'x@example.org',
          },
        },
      ],
    })
    expect(f.lines[0]).toMatchObject({ projected: 900, status: 'ok' })
  })

  it('takes any total, but keeps the closed months as the plan had them', () => {
    const locked = { lastCounted: '2026-07', amounts: [500, 500] }
    const p = (m: Record<string, number>) => spendPlanProblem(m, '2026-07-01', '2026-08-31', locked)
    expect(p({ '2026-07': 500, '2026-08': 600 })).toBeNull()
    expect(p({ '2026-07': 500, '2026-08': 0 })).toBeNull()
    expect(p({ '2026-07': 400, '2026-08': 600 })).toMatch(/closed month changed/)
    expect(p({ '2026-07': 500, '2026-08': 1000.001 })).toMatch(/two decimals/)
    // Nothing closed yet: every month is open.
    expect(
      spendPlanProblem({ '2026-07': 1 }, '2026-07-01', '2026-08-31', {
        lastCounted: null,
        amounts: [],
      })
    ).toBeNull()
  })

  it('starts a line with no plan at an even spread, the cents on the last month', () => {
    expect(evenPlan('2026-07-01', '2026-09-30', 1000)).toEqual([333.33, 333.33, 333.34])
    expect(evenPlan('2026-07-01', '2026-06-30', 1000)).toEqual([])
  })

  it('projects spent plus what the plan still expects', () => {
    const plan = new Map([
      ['2026-10', 0],
      ['2026-11', 0],
      ['2026-12', 6000],
    ])
    // $3,000 spent in three months, a plan that puts the rest in December: on plan, not under.
    const f = forecastOf(9000, 3000, 3, 3, '2026-09', [], (m) => plan.get(m) ?? 0)
    expect(f).toMatchObject({ projected: 9000, left: 0, status: 'ok' })
    // Without it, the pace of $1,000 a month lands on $6,000.
    expect(forecastOf(9000, 3000, 3, 3, '2026-09').status).toBe('under')
  })

  it("keeps the award's forecast the sum of its lines' when one has a plan", () => {
    const f = awardForecast({
      engagement: {
        id: 'e',
        name: 'E',
        workspaceId: W,
        workspaceName: 'R',
        periodStart: '2026-07-01',
        periodEnd: '2026-12-31',
      },
      counted: ['2026-07', '2026-08', '2026-09'],
      lines: [
        {
          id: 'a',
          name: 'A',
          reportLine: 'program-costs',
          budget: 600,
          byMonth: [100, 100, 100],
        },
        {
          id: 'b',
          name: 'B',
          reportLine: 'program-costs',
          budget: 1200,
          byMonth: [0, 0, 0],
          plan: {
            months: ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'],
            amounts: [0, 0, 0, 0, 0, 1200],
            scaled: false,
            savedAt: '2026-09-30',
            savedBy: 'x@example.org',
          },
        },
      ],
    })
    expect(f.lines.map((l) => l.projected)).toEqual([600, 1200])
    expect(f.total.projected).toBe(1800)
    expect(f.total.status).toBe('ok')
  })
})

/** The app's draft of a line's explanation (#115): how far from the plan, and what caused it, in one sentence. */
describe('draftExplanation', () => {
  // A 12-month award, $12,000 approved: the plan is $1,000 a month.
  const tx = (
    period: string,
    amount: number,
    description: string,
    over: Record<string, unknown> = {}
  ) => ({
    key: `${period}-${description}-${amount}`,
    kind: 'expense' as const,
    reportId: `r-${period}`,
    period,
    itemNumber: '1',
    date: `${period}-10`,
    vendor: 'Maple Street Supply',
    description,
    budgetLineId: 'b-1',
    amount,
    files: 1,
    payroll: false,
    ...over,
  })
  const draft = (byMonth: number[], transactions: ReturnType<typeof tx>[] = []) =>
    draftExplanation(
      {
        engagement: {
          id: 'e-1',
          name: 'Youth Jobs Pathways',
          workspaceId: W,
          workspaceName: 'Riverbend',
          periodStart: '2026-01-01',
          periodEnd: '2026-12-31',
        },
        counted: ['2026-01', '2026-02', '2026-03', '2026-04'].slice(0, byMonth.length),
        transactions,
      },
      { id: 'b-1', name: 'Supplies', budget: 12000, byMonth }
    )
  // A month's payroll: one row a pay run, on the given days.
  const payroll = (period: string, days: string[], each: number) =>
    days.map((day) => tx(period, each, 'Pay', { payroll: true, date: `${period}-${day}` }))

  it('names the largest costs of the month that put a line over the plan', () => {
    expect(
      draft(
        [900, 4000, 1000, 900],
        [
          tx('2026-02', 2600, 'Laptops for the fall cohort'),
          tx('2026-02', 1100, 'Classroom chairs'),
          tx('2026-02', 300, 'Printer paper'),
        ]
      )
    ).toBe(
      '$2,800 over the plan because of Laptops for the fall cohort ($2,600) and Classroom chairs ($1,100) in February 2026.'
    )
  })

  it('names an extra pay run when payroll put it over', () => {
    expect(
      draft(
        [1000, 1000, 1000, 1500],
        [
          ...payroll('2026-01', ['09', '23'], 500),
          ...payroll('2026-02', ['06', '20'], 500),
          ...payroll('2026-03', ['06', '20'], 500),
          ...payroll('2026-04', ['03', '17', '30'], 500),
        ]
      )
    ).toBe('$500 over the plan because of April 2026 payroll: 3 pay runs. The other months had 2.')
  })

  it("names a month's higher pay when the pay runs are the same", () => {
    expect(
      draft(
        [1000, 1000, 1000, 1600],
        [...payroll('2026-01', ['09', '23'], 500), ...payroll('2026-04', ['03', '17'], 800)]
      )
    ).toBe(
      '$600 over the plan because April 2026 payroll was $1,600. The other months were $1,000 on average.'
    )
  })

  it('says over budget once a line has spent past its approved amount', () => {
    expect(draft([1000, 12000], [tx('2026-02', 12000, 'Van for the program')])).toBe(
      '$1,000 over budget because of Van for the program ($12,000) in February 2026.'
    )
  })

  it('names the months with no spending, or the monthly rate, when a line is under the plan', () => {
    expect(
      draft([1000, 0, 0, 1000], [tx('2026-01', 1000, 'Gloves'), tx('2026-04', 1000, 'Gloves')])
    ).toBe('$2,000 under the plan because there was no spending in February 2026 and March 2026.')
    expect(
      draft(
        [500, 500, 500, 500],
        ['2026-01', '2026-02', '2026-03', '2026-04'].map((p) => tx(p, 500, 'Gloves'))
      )
    ).toBe(
      '$2,000 under the plan because spending is $500 a month, and the plan is $1,000 a month.'
    )
  })

  it('never calls a month whose charge a refund netted to nothing a month with no spending (#115 review)', () => {
    expect(
      draft(
        [1000, 0, 0, 1000],
        [
          tx('2026-01', 1000, 'Gloves'),
          tx('2026-02', 1000, 'Laptop'),
          tx('2026-02', -1000, 'Laptop returned', { kind: 'refund' }),
          tx('2026-04', 1000, 'Gloves'),
        ]
      )
    ).toBe('$2,000 under the plan because there was no spending in March 2026.')
  })

  it('says "at most" when the other months had different numbers of pay runs (#115 review)', () => {
    expect(
      draft(
        [500, 1000, 1000, 2000],
        [
          ...payroll('2026-01', ['23'], 500),
          ...payroll('2026-02', ['06', '20'], 500),
          ...payroll('2026-03', ['06', '20'], 500),
          ...payroll('2026-04', ['03', '10', '17', '30'], 500),
        ]
      )
    ).toBe(
      '$500 over the plan because of April 2026 payroll: 4 pay runs. The other months had at most 2.'
    )
  })

  it('never says "$0 over the plan" on a tiny budget', () => {
    expect(
      draftExplanation(
        {
          engagement: {
            id: 'e-1',
            name: 'Youth Jobs Pathways',
            workspaceId: W,
            workspaceName: 'Riverbend',
            periodStart: '2026-01-01',
            periodEnd: '2026-12-31',
          },
          counted: ['2026-01'],
          transactions: [],
        },
        { id: 'b-1', name: 'Stamps', budget: 12, byMonth: [1.4] }
      )
    ).toMatch(/^\$0\.40 over the plan/)
  })

  it('says a line is on plan only to the cent (no band, #233)', () => {
    expect(draft([1000, 1000, 1000, 1000])).toBe('On plan to date.')
    expect(draft([1000, 1100, 900, 1050])).toMatch(/^\$50 over the plan/)
  })

  it('measures against the spend plan when the line has one (#233)', () => {
    const plan = {
      months: Array.from({ length: 12 }, (_, i) => addMonths('2026-01', i)),
      amounts: [500, 500, 500, 500, 1250, 1250, 1250, 1250, 1250, 1250, 1250, 1250],
    }
    const with4 = (byMonth: number[]) =>
      draftExplanation(
        {
          engagement: {
            id: 'e-1',
            name: 'Youth Jobs Pathways',
            workspaceId: W,
            workspaceName: 'Riverbend',
            periodStart: '2026-01-01',
            periodEnd: '2026-12-31',
          },
          counted: ['2026-01', '2026-02', '2026-03', '2026-04'],
          transactions: ['2026-01', '2026-02', '2026-03', '2026-04'].map((p) =>
            tx(p, byMonth[0], 'Gloves')
          ),
        },
        { id: 'b-1', name: 'Supplies', budget: 12000, byMonth, plan }
      )
    // $2,000 spent by April is what the plan expected, though an even pace wanted $4,000.
    expect(with4([500, 500, 500, 500])).toBe('On plan to date.')
    expect(with4([400, 400, 400, 400])).toBe(
      '$400 under the plan because $1,600 was spent by April 2026, and the plan expected $2,000.'
    )
  })
})
